package main

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// 売上管理（/admin/sales）の集計。DBは読むだけで、更新は一切しない。
//
// 売上の定義:
//   - payments.status = 'paid' の金額を売上とする（クレジットカード・QR決済）。
//   - コンビニ払いは入金確定処理が対象外のため paid にならず、売上に含まれない。
//   - 返金・キャンセルは仕様上発生しない（利用規約で払い戻し不可）。
//   - 集計日は「購入日（支払日時 paid_at）」か「上映日（schedules.start_at）」を選ぶ。
//   - 日付の区切りは日本時間（Asia/Tokyo）。

const (
	salesTimezoneName     = "Asia/Tokyo"
	salesMaxRangeDays     = 366
	salesDefaultPageSize  = 20
	salesMaxPageSize      = 100
	salesExportMaxRows    = 10000
	salesReservationNoMax = 11

	salesBasisPurchase  = "purchase"
	salesBasisScreening = "screening"

	salesIntervalDay   = "day"
	salesIntervalMonth = "month"

	salesByMovie         = "movie"
	salesBySchedule      = "schedule"
	salesByTicketType    = "ticket-type"
	salesByPaymentMethod = "payment-method"
	salesByDiscount      = "discount"
)

// 日本は夏時間がないため固定オフセットで扱う（実行環境のタイムゾーンDBに依存しない）。
var salesLocation = time.FixedZone("JST", 9*60*60)

var (
	errSalesTransactionNotFound = errors.New("sales transaction not found")
	salesReservationNoPattern   = regexp.MustCompile(`^[A-Z0-9]*$`)
)

// 項目ごとの入力エラー。キーはクエリパラメータ名に合わせる。
type salesValidationError struct {
	Fields map[string]string
}

func (e salesValidationError) Error() string {
	return "検索条件を確認してください。"
}

type salesStore struct {
	db *sql.DB
}

func newSalesStore(db *sql.DB) (*salesStore, error) {
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS sales_targets (
 period TEXT PRIMARY KEY, amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 999999999999)
 )`); err != nil {
		return nil, err
	}
	return &salesStore{db: db}, nil
}

// ---------- 検索条件 ----------

type salesFilter struct {
	From       time.Time // 開始日の 0:00（日本時間）
	To         time.Time // 終了日の 0:00（日本時間）。終了日当日を含む
	Basis      string
	MovieID    string
	ScheduleID int64
}

func (f salesFilter) days() int {
	return int(f.To.Sub(f.From).Hours()/24) + 1
}

// rangeUTC は [開始日 0:00, 終了日の翌日 0:00) をUTCの日時文字列で返す。
func (f salesFilter) rangeUTC() (string, string) {
	return f.From.UTC().Format(time.RFC3339), f.To.AddDate(0, 0, 1).UTC().Format(time.RFC3339)
}

// previous は同じ日数だけ前の期間を返す（前期間比の計算用）。
func (f salesFilter) previous() salesFilter {
	prev := f
	prev.To = f.From.AddDate(0, 0, -1)
	prev.From = prev.To.AddDate(0, 0, -(f.days() - 1))
	return prev
}

func parseSalesDate(value string) (time.Time, bool) {
	t, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(value), salesLocation)
	return t, err == nil
}

func formatSalesDate(t time.Time) string {
	return t.In(salesLocation).Format("2006-01-02")
}

func parseSalesFilter(values url.Values) (salesFilter, error) {
	fields := map[string]string{}
	var filter salesFilter

	from, fromOK := parseSalesDate(values.Get("from"))
	to, toOK := parseSalesDate(values.Get("to"))
	if !fromOK {
		fields["from"] = "開始日を正しく入力してください"
	}
	if !toOK {
		fields["to"] = "終了日を正しく入力してください"
	}
	if fromOK && toOK {
		switch {
		case to.Before(from):
			fields["to"] = "終了日は開始日以降の日付にしてください"
		case int(to.Sub(from).Hours()/24)+1 > salesMaxRangeDays:
			fields["to"] = "期間は366日以内で指定してください"
		}
	}
	filter.From, filter.To = from, to

	switch basis := values.Get("basis"); basis {
	case "", salesBasisPurchase:
		filter.Basis = salesBasisPurchase
	case salesBasisScreening:
		filter.Basis = salesBasisScreening
	default:
		fields["basis"] = "集計基準を選び直してください"
	}

	filter.MovieID = strings.TrimSpace(values.Get("movieId"))
	if len(filter.MovieID) > 32 {
		fields["movieId"] = "映画の指定が正しくありません"
	}

	if raw := strings.TrimSpace(values.Get("scheduleId")); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id <= 0 {
			fields["scheduleId"] = "上映回の指定が正しくありません"
		} else {
			filter.ScheduleID = id
		}
	}

	if len(fields) > 0 {
		return salesFilter{}, salesValidationError{Fields: fields}
	}
	return filter, nil
}

type salesPageParams struct {
	Page          int
	PageSize      int
	ReservationNo string
}

func parseSalesPageParams(values url.Values) (salesPageParams, error) {
	fields := map[string]string{}
	params := salesPageParams{Page: 1, PageSize: salesDefaultPageSize}

	if raw := strings.TrimSpace(values.Get("page")); raw != "" {
		page, err := strconv.Atoi(raw)
		if err != nil || page < 1 {
			fields["page"] = "ページ番号が正しくありません"
		} else {
			params.Page = page
		}
	}
	if raw := strings.TrimSpace(values.Get("pageSize")); raw != "" {
		size, err := strconv.Atoi(raw)
		if err != nil || size < 1 || size > salesMaxPageSize {
			fields["pageSize"] = "表示件数は1〜100件で指定してください"
		} else {
			params.PageSize = size
		}
	}

	no := strings.ToUpper(strings.TrimSpace(values.Get("reservationNo")))
	if len(no) > salesReservationNoMax || !salesReservationNoPattern.MatchString(no) {
		fields["reservationNo"] = "予約番号は英数字11文字以内で入力してください"
	} else {
		params.ReservationNo = no
	}

	if len(fields) > 0 {
		return salesPageParams{}, salesValidationError{Fields: fields}
	}
	return params, nil
}

func parseSalesInterval(value string) (string, error) {
	switch value {
	case "", salesIntervalDay:
		return salesIntervalDay, nil
	case salesIntervalMonth:
		return salesIntervalMonth, nil
	}
	return "", salesValidationError{Fields: map[string]string{"interval": "集計単位を選び直してください"}}
}

func parseSalesBreakdownBy(value string) (string, error) {
	switch value {
	case salesByMovie, salesBySchedule, salesByTicketType, salesByPaymentMethod, salesByDiscount:
		return value, nil
	}
	return "", salesValidationError{Fields: map[string]string{"by": "集計の種類を選び直してください"}}
}

// salesCTE は条件に合う売上（予約単位）を sales、その販売枚数を qty として定義する。
//
// 1つの予約に支払い行や明細行が複数あっても金額が重複しないよう、
// 支払いと明細はそれぞれ予約単位にまとめてから結合する。
func (f salesFilter) salesCTE() (string, []any) {
	return f.salesCTEWithDateRange(true)
}

// 期間外の売上を案内する場合も、支払い・映画・上映回の条件は通常の集計と共通にする。
func (f salesFilter) salesCTEWithDateRange(restrictDates bool) (string, []any) {
	// 集計日の列は固定の候補から選ぶ（利用者の入力をSQLに埋め込まない）。
	column := "pa.paid_at"
	if f.Basis == salesBasisScreening {
		column = "sch.start_at"
	}
	var args []any

	var b strings.Builder
	b.WriteString(`WITH paid AS (
	    SELECT reservation_id, SUM(amount) AS amount, MIN(paid_at) AS paid_at
	      FROM payments
	     WHERE status = 'paid'
	       AND paid_at IS NOT NULL
	       AND paid_at <> ''
	     GROUP BY reservation_id
	),
	sales AS (
	    SELECT r.id AS reservation_id,
	           r.reservation_no,
	           r.schedule_id,
	           r.coupon_id,
	           r.surcharge_unit_price,
	           r.discount_amount,
	           sch.movie_id,
	           sch.screen_id,
	           sch.start_at,
	           pa.amount,
	           pa.paid_at,
	           ` + column + ` AS basis_at
	      FROM paid AS pa
	      JOIN reservations AS r ON r.id = pa.reservation_id
	      JOIN schedules AS sch ON sch.id = r.schedule_id
	     WHERE julianday(` + column + `) IS NOT NULL`)
	if restrictDates {
		from, to := f.rangeUTC()
		b.WriteString(`
	       AND julianday(` + column + `) >= julianday(?)
	       AND julianday(` + column + `) < julianday(?)`)
		args = append(args, from, to)
	}
	if f.MovieID != "" {
		b.WriteString(`
	       AND sch.movie_id = ?`)
		args = append(args, f.MovieID)
	}
	if f.ScheduleID > 0 {
		b.WriteString(`
	       AND r.schedule_id = ?`)
		args = append(args, f.ScheduleID)
	}
	b.WriteString(`
	),
	qty AS (
	    SELECT reservation_id, SUM(quantity) AS tickets
	      FROM reservation_details
	     WHERE reservation_id IN (SELECT reservation_id FROM sales)
	     GROUP BY reservation_id
	)
	`)
	return b.String(), args
}

// ---------- 共通の応答項目 ----------

type salesMeta struct {
	From        string `json:"from"`
	To          string `json:"to"`
	Basis       string `json:"basis"`
	Timezone    string `json:"timezone"`
	GeneratedAt string `json:"generatedAt"`
}

func newSalesMeta(f salesFilter) salesMeta {
	return salesMeta{
		From:        formatSalesDate(f.From),
		To:          formatSalesDate(f.To),
		Basis:       f.Basis,
		Timezone:    salesTimezoneName,
		GeneratedAt: time.Now().In(salesLocation).Format(time.RFC3339),
	}
}

// ---------- サマリー ----------

type salesTotals struct {
	Sales        int `json:"sales"`
	Tickets      int `json:"tickets"`
	Reservations int `json:"reservations"`
}

type salesSummaryResponse struct {
	salesMeta
	Current         salesTotals           `json:"current"`
	Previous        salesTotals           `json:"previous"`
	PreviousFrom    string                `json:"previousFrom"`
	PreviousTo      string                `json:"previousTo"`
	AvailablePeriod *salesAvailablePeriod `json:"availablePeriod"`
}

type salesAvailablePeriod struct {
	From string `json:"from"`
	To   string `json:"to"`
}

func (s *salesStore) availablePeriod(ctx context.Context, f salesFilter) (*salesAvailablePeriod, error) {
	cte, args := f.salesCTEWithDateRange(false)
	var from, to sql.NullString
	err := s.db.QueryRowContext(ctx, cte+`
	    SELECT MIN(date(basis_at, '+9 hours')), MAX(date(basis_at, '+9 hours')) FROM sales`, args...).Scan(&from, &to)
	if err != nil {
		return nil, err
	}
	if !from.Valid || !to.Valid {
		return nil, nil
	}
	return &salesAvailablePeriod{From: from.String, To: to.String}, nil
}

func (s *salesStore) totals(ctx context.Context, f salesFilter) (salesTotals, error) {
	cte, args := f.salesCTE()
	var totals salesTotals
	err := s.db.QueryRowContext(ctx, cte+`
	    SELECT COALESCE(SUM(s.amount), 0), COUNT(*), COALESCE(SUM(q.tickets), 0)
	      FROM sales AS s
	      LEFT JOIN qty AS q ON q.reservation_id = s.reservation_id`, args...).
		Scan(&totals.Sales, &totals.Reservations, &totals.Tickets)
	if err != nil {
		return salesTotals{}, err
	}
	return totals, nil
}

// roundedAverage は整数円で四捨五入した平均を返す（浮動小数点を使わない）。CSVの「1回あたり平均」で使う。
func roundedAverage(total, count int) int {
	if count <= 0 {
		return 0
	}
	return (total + count/2) / count
}

func (s *salesStore) Summary(ctx context.Context, f salesFilter) (salesSummaryResponse, error) {
	current, err := s.totals(ctx, f)
	if err != nil {
		return salesSummaryResponse{}, err
	}
	prevFilter := f.previous()
	previous, err := s.totals(ctx, prevFilter)
	if err != nil {
		return salesSummaryResponse{}, err
	}
	available, err := s.availablePeriod(ctx, f)
	if err != nil {
		return salesSummaryResponse{}, err
	}
	return salesSummaryResponse{
		salesMeta:       newSalesMeta(f),
		Current:         current,
		Previous:        previous,
		PreviousFrom:    formatSalesDate(prevFilter.From),
		PreviousTo:      formatSalesDate(prevFilter.To),
		AvailablePeriod: available,
	}, nil
}

// ---------- 推移 ----------

type salesTrendPoint struct {
	Target       int64        `json:"target,omitempty"`
	Previous     salesTotals  `json:"previous"`
	LastYear     *salesTotals `json:"lastYear,omitempty"`
	Period       string       `json:"period"`
	Sales        int          `json:"sales"`
	Tickets      int          `json:"tickets"`
	Reservations int          `json:"reservations"`
}

type salesTrendsResponse struct {
	salesMeta
	Interval string            `json:"interval"`
	Points   []salesTrendPoint `json:"points"`
}

func (s *salesStore) Trends(ctx context.Context, f salesFilter, interval string) (salesTrendsResponse, error) {
	return s.trendsAt(ctx, f, interval, time.Now().In(salesLocation))
}

func (s *salesStore) trendsAt(ctx context.Context, f salesFilter, interval string, now time.Time) (salesTrendsResponse, error) {
	window := f
	window.From = f.From.AddDate(0, 0, -7)
	if interval == salesIntervalMonth {
		window.From = time.Date(f.From.Year()-1, f.From.Month(), 1, 0, 0, 0, 0, salesLocation)
	}
	// 比較期間もまとめて日別に集計。当日の比較用に現在時刻の前後を分ける。
	cte, args := window.salesCTE()
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT date(s.basis_at, '+9 hours') AS day,
	           time(s.basis_at, '+9 hours') <= ? AS elapsed,
	           SUM(s.amount), COALESCE(SUM(q.tickets), 0), COUNT(*)
	      FROM sales AS s
	      LEFT JOIN qty AS q ON q.reservation_id = s.reservation_id
	     GROUP BY day, elapsed`, append(args, now.Format("15:04:05"))...)
	if err != nil {
		return salesTrendsResponse{}, err
	}
	defer rows.Close()
	days := map[string]salesDay{}
	for rows.Next() {
		var key string
		var elapsed bool
		var totals salesTotals
		if err := rows.Scan(&key, &elapsed, &totals.Sales, &totals.Tickets, &totals.Reservations); err != nil {
			return salesTrendsResponse{}, err
		}
		day := days[key]
		day.full.add(totals)
		if elapsed {
			day.elapsed = totals
		}
		days[key] = day
	}
	if err := rows.Err(); err != nil {
		return salesTrendsResponse{}, err
	}
	points := trendPeriods(days, f, interval, now)
	if interval == salesIntervalMonth && f.Basis == salesBasisPurchase && f.MovieID == "" && f.ScheduleID == 0 {
		if err := s.loadTargets(ctx, points); err != nil {
			return salesTrendsResponse{}, err
		}
	}
	return salesTrendsResponse{salesMeta: newSalesMeta(f), Interval: interval, Points: points}, nil
}

// ---------- 内訳 ----------

type salesBreakdownResponse struct {
	salesMeta
	By   string `json:"by"`
	Rows any    `json:"rows"`
}

type salesMovieRow struct {
	MovieID      string `json:"movieId"`
	Title        string `json:"title"`
	Sales        int    `json:"sales"`
	Tickets      int    `json:"tickets"`
	Reservations int    `json:"reservations"`
	Schedules    int    `json:"schedules"`
}

type salesScheduleRow struct {
	ScheduleID   int64  `json:"scheduleId"`
	MovieID      string `json:"movieId"`
	Title        string `json:"title"`
	StartAt      string `json:"startAt"`
	ScreenName   string `json:"screenName"`
	Sales        int    `json:"sales"`
	Tickets      int    `json:"tickets"`
	Reservations int    `json:"reservations"`
	SoldSeats    int    `json:"soldSeats"`
	Capacity     int    `json:"capacity"`
}

type salesTicketTypeRow struct {
	TicketTypeID int64  `json:"ticketTypeId"`
	Name         string `json:"name"`
	Tickets      int    `json:"tickets"`
	Subtotal     int    `json:"subtotal"`
	Reservations int    `json:"reservations"`
}

type salesPaymentMethodRow struct {
	PaymentMethodID string `json:"paymentMethodId"`
	Name            string `json:"name"`
	Payments        int    `json:"payments"`
	Sales           int    `json:"sales"`
}

// kind: coupon（クーポン割引額）/ surcharge（3D追加料金）/ serviceDay（サービスデー料金での販売額）
type salesDiscountRow struct {
	Kind   string `json:"kind"`
	Label  string `json:"label"`
	Count  int    `json:"count"`
	Unit   string `json:"unit"`
	Amount int    `json:"amount"`
}

func (s *salesStore) Breakdown(ctx context.Context, f salesFilter, by string) (salesBreakdownResponse, error) {
	var (
		rows any
		err  error
	)
	switch by {
	case salesByMovie:
		rows, err = s.breakdownByMovie(ctx, f)
	case salesBySchedule:
		rows, err = s.breakdownBySchedule(ctx, f)
	case salesByTicketType:
		rows, err = s.breakdownByTicketType(ctx, f)
	case salesByPaymentMethod:
		rows, err = s.breakdownByPaymentMethod(ctx, f)
	case salesByDiscount:
		rows, err = s.breakdownByDiscount(ctx, f)
	default:
		return salesBreakdownResponse{}, salesValidationError{Fields: map[string]string{"by": "集計の種類を選び直してください"}}
	}
	if err != nil {
		return salesBreakdownResponse{}, err
	}
	return salesBreakdownResponse{salesMeta: newSalesMeta(f), By: by, Rows: rows}, nil
}

func (s *salesStore) breakdownByMovie(ctx context.Context, f salesFilter) ([]salesMovieRow, error) {
	cte, args := f.salesCTE()
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT s.movie_id,
	           m.title,
	           SUM(s.amount) AS sales,
	           COALESCE(SUM(q.tickets), 0),
	           COUNT(*),
	           COUNT(DISTINCT s.schedule_id)
	      FROM sales AS s
	      JOIN movies AS m ON m.id = s.movie_id
	      LEFT JOIN qty AS q ON q.reservation_id = s.reservation_id
	     GROUP BY s.movie_id, m.title
	     ORDER BY sales DESC, s.movie_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []salesMovieRow{}
	for rows.Next() {
		var row salesMovieRow
		if err := rows.Scan(&row.MovieID, &row.Title, &row.Sales, &row.Tickets, &row.Reservations, &row.Schedules); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

func (s *salesStore) breakdownBySchedule(ctx context.Context, f salesFilter) ([]salesScheduleRow, error) {
	cte, args := f.salesCTE()
	// 座席販売率は上映回全体の値（期間の絞り込みとは無関係に、確定済み予約の座席数 ÷ 有効座席数）。
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT s.schedule_id,
	           s.movie_id,
	           m.title,
	           s.start_at,
	           scr.name,
	           SUM(s.amount),
	           COALESCE(SUM(q.tickets), 0),
	           COUNT(*),
	           (SELECT COUNT(*)
	              FROM reservation_seats AS rs
	              JOIN reservation_details AS rd ON rd.id = rs.reservation_detail_id
	              JOIN reservations AS r2 ON r2.id = rd.reservation_id
	             WHERE rs.schedule_id = s.schedule_id
	               AND r2.status IN ('confirmed', 'used')),
	           (SELECT COUNT(*)
	              FROM seats AS se
	             WHERE se.screen_id = s.screen_id
	               AND se.is_active = 1)
	      FROM sales AS s
	      JOIN movies AS m ON m.id = s.movie_id
	      JOIN screens AS scr ON scr.id = s.screen_id
	      LEFT JOIN qty AS q ON q.reservation_id = s.reservation_id
	     GROUP BY s.schedule_id, s.movie_id, m.title, s.start_at, scr.name, s.screen_id
	     ORDER BY julianday(s.start_at), s.schedule_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []salesScheduleRow{}
	for rows.Next() {
		var row salesScheduleRow
		if err := rows.Scan(&row.ScheduleID, &row.MovieID, &row.Title, &row.StartAt, &row.ScreenName,
			&row.Sales, &row.Tickets, &row.Reservations, &row.SoldSeats, &row.Capacity); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

func (s *salesStore) breakdownByTicketType(ctx context.Context, f salesFilter) ([]salesTicketTypeRow, error) {
	cte, args := f.salesCTE()
	// 券種小計は明細に保存された販売時の金額（3D追加料金・クーポン割引を含まない）。
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT tt.id,
	           tt.name,
	           SUM(rd.quantity),
	           SUM(rd.subtotal),
	           COUNT(DISTINCT rd.reservation_id)
	      FROM sales AS s
	      JOIN reservation_details AS rd ON rd.reservation_id = s.reservation_id
	      JOIN ticket_types AS tt ON tt.id = rd.ticket_type_id
	     GROUP BY tt.id, tt.name
	     ORDER BY tt.display_order, tt.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []salesTicketTypeRow{}
	for rows.Next() {
		var row salesTicketTypeRow
		if err := rows.Scan(&row.TicketTypeID, &row.Name, &row.Tickets, &row.Subtotal, &row.Reservations); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

func (s *salesStore) breakdownByPaymentMethod(ctx context.Context, f salesFilter) ([]salesPaymentMethodRow, error) {
	cte, args := f.salesCTE()
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT pm.id,
	           pm.name,
	           COUNT(*),
	           SUM(p.amount) AS sales
	      FROM sales AS s
	      JOIN payments AS p ON p.reservation_id = s.reservation_id AND p.status = 'paid'
	      JOIN payment_methods AS pm ON pm.id = p.payment_method_id
	     GROUP BY pm.id, pm.name
	     ORDER BY pm.display_order, pm.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	result := []salesPaymentMethodRow{}
	for rows.Next() {
		var row salesPaymentMethodRow
		if err := rows.Scan(&row.PaymentMethodID, &row.Name, &row.Payments, &row.Sales); err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}

func (s *salesStore) breakdownByDiscount(ctx context.Context, f salesFilter) ([]salesDiscountRow, error) {
	cte, args := f.salesCTE()
	result := []salesDiscountRow{}

	// クーポン別の割引額。クーポンが削除されて紐付けが外れた予約もまとめて表示する。
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT COALESCE(NULLIF(c.name, ''), c.code, '削除されたクーポン') AS label,
	           COUNT(*),
	           SUM(s.discount_amount) AS discount
	      FROM sales AS s
	      LEFT JOIN coupons AS c ON c.id = s.coupon_id
	     WHERE s.discount_amount > 0
	     GROUP BY c.id, label
	     ORDER BY discount DESC, label`, args...)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		row := salesDiscountRow{Kind: "coupon", Unit: "件"}
		if err := rows.Scan(&row.Label, &row.Count, &row.Amount); err != nil {
			rows.Close()
			return nil, err
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	// 3D追加料金。予約時の1席あたり料金 × 予約した座席数。
	surcharge := salesDiscountRow{Kind: "surcharge", Label: "3D追加料金", Unit: "席"}
	err = s.db.QueryRowContext(ctx, cte+`
	    , seat_counts AS (
	        SELECT rd.reservation_id, COUNT(*) AS seats
	          FROM reservation_details AS rd
	          JOIN reservation_seats AS rs ON rs.reservation_detail_id = rd.id
	         WHERE rd.reservation_id IN (SELECT reservation_id FROM sales)
	         GROUP BY rd.reservation_id
	    )
	    SELECT COALESCE(SUM(sc.seats), 0), COALESCE(SUM(s.surcharge_unit_price * sc.seats), 0)
	      FROM sales AS s
	      JOIN seat_counts AS sc ON sc.reservation_id = s.reservation_id
	     WHERE s.surcharge_unit_price > 0`, args...).Scan(&surcharge.Count, &surcharge.Amount)
	if err != nil {
		return nil, err
	}
	if surcharge.Count > 0 {
		result = append(result, surcharge)
	}

	// サービスデー（毎月13日の上映回）に、実際にサービスデー料金で販売した分。
	// 明細にはサービスデーかどうかの印がないため、販売単価が券種のサービスデー料金と一致する明細を数える
	// （サービスデー料金を後から変更すると、変更前の販売分は数えられなくなる点に注意）。
	serviceDay := salesDiscountRow{Kind: "serviceDay", Label: "呪いのサービスデー（13日）", Unit: "枚"}
	err = s.db.QueryRowContext(ctx, cte+`
	    SELECT COALESCE(SUM(rd.quantity), 0), COALESCE(SUM(rd.subtotal), 0)
	      FROM sales AS s
	      JOIN reservation_details AS rd ON rd.reservation_id = s.reservation_id
	      JOIN ticket_types AS tt ON tt.id = rd.ticket_type_id
	     WHERE strftime('%d', s.start_at, '+9 hours') = '13'
	       AND tt.service_day_price IS NOT NULL
	       AND rd.unit_price = tt.service_day_price`, args...).Scan(&serviceDay.Count, &serviceDay.Amount)
	if err != nil {
		return nil, err
	}
	if serviceDay.Count > 0 {
		result = append(result, serviceDay)
	}

	return result, nil
}

// ---------- 明細 ----------

type salesTransaction struct {
	ReservationNo  string `json:"reservationNo"`
	PaidAt         string `json:"paidAt"`
	StartAt        string `json:"startAt"`
	MovieID        string `json:"movieId"`
	MovieTitle     string `json:"movieTitle"`
	ScreenName     string `json:"screenName"`
	Tickets        int    `json:"tickets"`
	Amount         int    `json:"amount"`
	PaymentMethods string `json:"paymentMethods"`
}

type salesTransactionsResponse struct {
	salesMeta
	Total    int                `json:"total"`
	Page     int                `json:"page"`
	PageSize int                `json:"pageSize"`
	Rows     []salesTransaction `json:"rows"`
}

func (s *salesStore) Transactions(ctx context.Context, f salesFilter, p salesPageParams) (salesTransactionsResponse, error) {
	cte, args := f.salesCTE()
	where := ""
	if p.ReservationNo != "" {
		// 英数字だけに制限済みなので LIKE の特殊文字は入らない。
		where = ` WHERE s.reservation_no LIKE '%' || ? || '%'`
		args = append(args, p.ReservationNo)
	}

	var total int
	if err := s.db.QueryRowContext(ctx, cte+`SELECT COUNT(*) FROM sales AS s`+where, args...).Scan(&total); err != nil {
		return salesTransactionsResponse{}, err
	}

	offset := (p.Page - 1) * p.PageSize
	listArgs := append(append([]any{}, args...), p.PageSize, offset)
	rows, err := s.db.QueryContext(ctx, cte+`
	    SELECT s.reservation_no,
	           s.paid_at,
	           s.start_at,
	           s.movie_id,
	           m.title,
	           scr.name,
	           COALESCE(q.tickets, 0),
	           s.amount,
	           COALESCE((
	               SELECT GROUP_CONCAT(DISTINCT pm.name)
	                 FROM payments AS p
	                 JOIN payment_methods AS pm ON pm.id = p.payment_method_id
	                WHERE p.reservation_id = s.reservation_id
	                  AND p.status = 'paid'
	           ), '')
	      FROM sales AS s
	      JOIN movies AS m ON m.id = s.movie_id
	      JOIN screens AS scr ON scr.id = s.screen_id
	      LEFT JOIN qty AS q ON q.reservation_id = s.reservation_id`+where+`
	     ORDER BY julianday(s.basis_at) DESC, s.reservation_id DESC
	     LIMIT ? OFFSET ?`, listArgs...)
	if err != nil {
		return salesTransactionsResponse{}, err
	}
	defer rows.Close()

	list := []salesTransaction{}
	for rows.Next() {
		var row salesTransaction
		if err := rows.Scan(&row.ReservationNo, &row.PaidAt, &row.StartAt, &row.MovieID, &row.MovieTitle,
			&row.ScreenName, &row.Tickets, &row.Amount, &row.PaymentMethods); err != nil {
			return salesTransactionsResponse{}, err
		}
		list = append(list, row)
	}
	if err := rows.Err(); err != nil {
		return salesTransactionsResponse{}, err
	}

	return salesTransactionsResponse{
		salesMeta: newSalesMeta(f),
		Total:     total,
		Page:      p.Page,
		PageSize:  p.PageSize,
		Rows:      list,
	}, nil
}

// ---------- 明細の詳細 ----------

type salesDetailLine struct {
	TicketType string `json:"ticketType"`
	Quantity   int    `json:"quantity"`
	UnitPrice  int    `json:"unitPrice"`
	Subtotal   int    `json:"subtotal"`
}

type salesDetailPayment struct {
	Method string `json:"method"`
	Amount int    `json:"amount"`
	Status string `json:"status"`
	PaidAt string `json:"paidAt"`
}

// 売上の確認に必要な項目だけを返す（氏名・連絡先などの個人情報は含めない）。
type salesTransactionDetail struct {
	ReservationNo      string               `json:"reservationNo"`
	ReservationStatus  string               `json:"reservationStatus"`
	MovieID            string               `json:"movieId"`
	MovieTitle         string               `json:"movieTitle"`
	StartAt            string               `json:"startAt"`
	EndAt              string               `json:"endAt"`
	ScreenName         string               `json:"screenName"`
	Seats              []string             `json:"seats"`
	Lines              []salesDetailLine    `json:"lines"`
	TicketSubtotal     int                  `json:"ticketSubtotal"`
	SurchargeUnitPrice int                  `json:"surchargeUnitPrice"`
	SurchargeTotal     int                  `json:"surchargeTotal"`
	CouponName         string               `json:"couponName"`
	DiscountAmount     int                  `json:"discountAmount"`
	Total              int                  `json:"total"`
	Payments           []salesDetailPayment `json:"payments"`
}

func (s *salesStore) TransactionDetail(ctx context.Context, reservationNo string) (salesTransactionDetail, error) {
	no := strings.ToUpper(strings.TrimSpace(reservationNo))
	if no == "" || len(no) > salesReservationNoMax || !salesReservationNoPattern.MatchString(no) {
		return salesTransactionDetail{}, errSalesTransactionNotFound
	}

	var (
		detail        salesTransactionDetail
		reservationID int64
	)
	err := s.db.QueryRowContext(ctx, `
	    SELECT r.id, r.reservation_no, r.status, r.surcharge_unit_price, r.discount_amount,
	           COALESCE(NULLIF(c.name, ''), c.code, CASE WHEN r.discount_amount > 0 THEN '削除されたクーポン' ELSE '' END),
	           m.id, m.title, sch.start_at, sch.end_at, scr.name
	      FROM reservations AS r
	      JOIN schedules AS sch ON sch.id = r.schedule_id
	      JOIN movies AS m ON m.id = sch.movie_id
	      JOIN screens AS scr ON scr.id = sch.screen_id
	      LEFT JOIN coupons AS c ON c.id = r.coupon_id
	     WHERE r.reservation_no = ?
	       AND EXISTS (SELECT 1 FROM payments AS p WHERE p.reservation_id = r.id AND p.status = 'paid')`, no).
		Scan(&reservationID, &detail.ReservationNo, &detail.ReservationStatus, &detail.SurchargeUnitPrice,
			&detail.DiscountAmount, &detail.CouponName, &detail.MovieID, &detail.MovieTitle,
			&detail.StartAt, &detail.EndAt, &detail.ScreenName)
	if errors.Is(err, sql.ErrNoRows) {
		return salesTransactionDetail{}, errSalesTransactionNotFound
	}
	if err != nil {
		return salesTransactionDetail{}, err
	}

	detail.Lines = []salesDetailLine{}
	lineRows, err := s.db.QueryContext(ctx, `
	    SELECT tt.name, rd.quantity, rd.unit_price, rd.subtotal
	      FROM reservation_details AS rd
	      JOIN ticket_types AS tt ON tt.id = rd.ticket_type_id
	     WHERE rd.reservation_id = ?
	     ORDER BY tt.display_order, rd.id`, reservationID)
	if err != nil {
		return salesTransactionDetail{}, err
	}
	for lineRows.Next() {
		var line salesDetailLine
		if err := lineRows.Scan(&line.TicketType, &line.Quantity, &line.UnitPrice, &line.Subtotal); err != nil {
			lineRows.Close()
			return salesTransactionDetail{}, err
		}
		detail.TicketSubtotal += line.Subtotal
		detail.Lines = append(detail.Lines, line)
	}
	if err := lineRows.Err(); err != nil {
		lineRows.Close()
		return salesTransactionDetail{}, err
	}
	lineRows.Close()

	detail.Seats = []string{}
	seatRows, err := s.db.QueryContext(ctx, `
	    SELECT se.seat_code
	      FROM reservation_seats AS rs
	      JOIN reservation_details AS rd ON rd.id = rs.reservation_detail_id
	      JOIN seats AS se ON se.id = rs.seat_id
	     WHERE rd.reservation_id = ?
	     ORDER BY se.id`, reservationID)
	if err != nil {
		return salesTransactionDetail{}, err
	}
	for seatRows.Next() {
		var code string
		if err := seatRows.Scan(&code); err != nil {
			seatRows.Close()
			return salesTransactionDetail{}, err
		}
		detail.Seats = append(detail.Seats, code)
	}
	if err := seatRows.Err(); err != nil {
		seatRows.Close()
		return salesTransactionDetail{}, err
	}
	seatRows.Close()
	detail.SurchargeTotal = detail.SurchargeUnitPrice * len(detail.Seats)

	detail.Payments = []salesDetailPayment{}
	payRows, err := s.db.QueryContext(ctx, `
	    SELECT pm.name, p.amount, p.status, COALESCE(p.paid_at, '')
	      FROM payments AS p
	      JOIN payment_methods AS pm ON pm.id = p.payment_method_id
	     WHERE p.reservation_id = ?
	     ORDER BY p.id`, reservationID)
	if err != nil {
		return salesTransactionDetail{}, err
	}
	defer payRows.Close()
	for payRows.Next() {
		var payment salesDetailPayment
		if err := payRows.Scan(&payment.Method, &payment.Amount, &payment.Status, &payment.PaidAt); err != nil {
			return salesTransactionDetail{}, err
		}
		if payment.Status == "paid" {
			detail.Total += payment.Amount
		}
		detail.Payments = append(detail.Payments, payment)
	}
	return detail, payRows.Err()
}

// formatSalesTimestamp は保存された日時を日本時間の "2006/01/02 15:04" にする（CSV用）。
func formatSalesTimestamp(value string) string {
	t, err := time.Parse(time.RFC3339, value)
	if err != nil {
		return value
	}
	return t.In(salesLocation).Format("2006/01/02 15:04")
}
