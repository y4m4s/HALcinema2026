package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// 通常の売上テストは5月の基本シードのみを読み、11〜12月に検証用データを作る。
// 11〜12月の追加シードは TestSalesSupplementalSeed で個別に検証する。

type salesTestEnv struct {
	t     *testing.T
	db    *sql.DB
	store *salesStore
	// 上映回ごとに次に使う座席の位置
	seatOffset map[int64]int
}

func openTestSalesEnv(t *testing.T) *salesTestEnv {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "halcinema.sqlite3")
	applySQLFile(t, dbPath, filepath.Join("..", "..", "..", "db", "schema.sql"))
	applySQLFile(t, dbPath, filepath.Join("..", "..", "..", "db", "seed.sql"))

	members, err := openMemberStore(dbPath)
	if err != nil {
		t.Fatalf("openMemberStore() error = %v", err)
	}
	t.Cleanup(func() { members.Close() })

	store, err := newSalesStore(members.db)
	if err != nil {
		t.Fatal(err)
	}
	return &salesTestEnv{t: t, db: members.db, store: store, seatOffset: map[int64]int{}}
}

func TestSalesSeedPaymentsMatchReservations(t *testing.T) {
	env := openTestSalesEnv(t)
	var reservations, invalid int
	if err := env.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(CASE WHEN
		(SELECT COUNT(*) FROM payments p WHERE p.reservation_id = r.id) != 1
		OR NOT EXISTS (
			SELECT 1 FROM payments p WHERE p.reservation_id = r.id AND p.status = 'paid'
			AND p.amount = (
				SELECT SUM(d.subtotal + r.surcharge_unit_price * d.quantity)
				FROM reservation_details d WHERE d.reservation_id = r.id
			) - r.discount_amount
		)
		THEN 1 ELSE 0 END), 0) FROM reservations r`).Scan(&reservations, &invalid); err != nil {
		t.Fatal(err)
	}
	if reservations == 0 || invalid != 0 {
		t.Fatalf("seed payments: reservations = %d, missing, duplicate or incorrect payments = %d", reservations, invalid)
	}

	var methods, paidDates, nonUTC int
	if err := env.db.QueryRow(`SELECT COUNT(DISTINCT payment_method_id),
		COUNT(DISTINCT date(paid_at, '+9 hours')),
		SUM(CASE WHEN paid_at LIKE '%Z' THEN 0 ELSE 1 END)
		FROM payments WHERE status = 'paid'`).Scan(&methods, &paidDates, &nonUTC); err != nil {
		t.Fatal(err)
	}
	if methods != 2 || paidDates < 2 || nonUTC != 0 {
		t.Fatalf("seed payment distribution: methods = %d, paid dates = %d, non-UTC = %d", methods, paidDates, nonUTC)
	}
}

func (e *salesTestEnv) exec(query string, args ...any) sql.Result {
	e.t.Helper()
	result, err := e.db.Exec(query, args...)
	if err != nil {
		e.t.Fatalf("exec %q error = %v", query, err)
	}
	return result
}

func (e *salesTestEnv) addSchedule(movieID, screenID, startAt, endAt string) int64 {
	e.t.Helper()
	result := e.exec(`INSERT INTO schedules (movie_id, screen_id, start_at, end_at) VALUES (?, ?, ?, ?)`,
		movieID, screenID, startAt, endAt)
	id, _ := result.LastInsertId()
	return id
}

type testSaleLine struct {
	ticketTypeID int
	quantity     int
	unitPrice    int
}

type testSale struct {
	scheduleID        int64
	reservationStatus string
	paymentStatus     string
	paymentMethodID   string
	paidAt            string
	lines             []testSaleLine
	surchargeUnit     int
	couponID          string
	discount          int
	holdExpiresAt     string
}

// addSale は予約・明細・座席・支払いを1件登録し、予約番号を返す。
func (e *salesTestEnv) addSale(sale testSale) string {
	e.t.Helper()
	if sale.reservationStatus == "" {
		sale.reservationStatus = "confirmed"
	}
	if sale.paymentStatus == "" {
		sale.paymentStatus = "paid"
	}
	if sale.paymentMethodID == "" {
		sale.paymentMethodID = "PT001"
	}

	var coupon, hold any
	if sale.couponID != "" {
		coupon = sale.couponID
	}
	if sale.holdExpiresAt != "" {
		hold = sale.holdExpiresAt
	}
	result := e.exec(`INSERT INTO reservations
		(schedule_id, coupon_id, customer_name, customer_email, customer_tel, status,
		 seat_hold_expires_at, surcharge_unit_price, discount_amount)
		VALUES (?, ?, 'テスト', 'sales-test@example.com', '09000000000', ?, ?, ?, ?)`,
		sale.scheduleID, coupon, sale.reservationStatus, hold, sale.surchargeUnit, sale.discount)
	reservationID, _ := result.LastInsertId()

	var screenID string
	if err := e.db.QueryRow(`SELECT screen_id FROM schedules WHERE id = ?`, sale.scheduleID).Scan(&screenID); err != nil {
		e.t.Fatalf("schedule lookup error = %v", err)
	}

	total, seats := 0, 0
	for _, line := range sale.lines {
		subtotal := line.unitPrice * line.quantity
		total += subtotal
		res := e.exec(`INSERT INTO reservation_details (reservation_id, ticket_type_id, quantity, unit_price, subtotal)
			VALUES (?, ?, ?, ?, ?)`, reservationID, line.ticketTypeID, line.quantity, line.unitPrice, subtotal)
		detailID, _ := res.LastInsertId()
		for i := 0; i < line.quantity; i++ {
			var seatID int64
			if err := e.db.QueryRow(`SELECT id FROM seats WHERE screen_id = ? AND is_active = 1 ORDER BY id LIMIT 1 OFFSET ?`,
				screenID, e.seatOffset[sale.scheduleID]).Scan(&seatID); err != nil {
				e.t.Fatalf("seat lookup error = %v", err)
			}
			e.seatOffset[sale.scheduleID]++
			e.exec(`INSERT INTO reservation_seats (reservation_detail_id, schedule_id, seat_id) VALUES (?, ?, ?)`,
				detailID, sale.scheduleID, seatID)
			seats++
		}
	}
	total += sale.surchargeUnit*seats - sale.discount

	var paidAt any
	if sale.paidAt != "" {
		paidAt = sale.paidAt
	}
	e.exec(`INSERT INTO payments (reservation_id, payment_method_id, amount, status, paid_at)
		VALUES (?, ?, ?, ?, ?)`, reservationID, sale.paymentMethodID, total, sale.paymentStatus, paidAt)

	var no string
	if err := e.db.QueryRow(`SELECT reservation_no FROM reservations WHERE id = ?`, reservationID).Scan(&no); err != nil {
		e.t.Fatalf("reservation_no lookup error = %v", err)
	}
	return no
}

func mustSalesFilter(t *testing.T, query string) salesFilter {
	t.Helper()
	values, err := url.ParseQuery(query)
	if err != nil {
		t.Fatalf("ParseQuery error = %v", err)
	}
	filter, err := parseSalesFilter(values)
	if err != nil {
		t.Fatalf("parseSalesFilter(%q) error = %v", query, err)
	}
	return filter
}

func adult(quantity int) testSaleLine {
	return testSaleLine{ticketTypeID: 2, quantity: quantity, unitPrice: 1800}
}

func TestSalesSummaryAvailablePeriod(t *testing.T) {
	env := openTestSalesEnv(t)
	env.exec(`DELETE FROM payments`)
	ctx := context.Background()
	const emptyRange = "from=2027-01-01&to=2027-01-31"

	check := func(query string, want *salesAvailablePeriod) {
		t.Helper()
		summary, err := env.store.Summary(ctx, mustSalesFilter(t, query))
		if err != nil {
			t.Fatal(err)
		}
		if summary.Current != (salesTotals{}) {
			t.Fatalf("empty period totals = %+v", summary.Current)
		}
		got := summary.AvailablePeriod
		if (got == nil) != (want == nil) || (got != nil && want != nil && *got != *want) {
			t.Fatalf("available period for %s = %+v, want %+v", query, got, want)
		}
	}
	check(emptyRange, nil)

	first := env.addSchedule("M001", "SCR004", "2026-12-05T10:00:00+09:00", "2026-12-05T12:00:00+09:00")
	last := env.addSchedule("M002", "SCR004", "2026-12-06T10:00:00+09:00", "2026-12-06T12:00:00+09:00")
	env.addSale(testSale{scheduleID: first, paidAt: "2026-11-30T15:00:00Z", lines: []testSaleLine{adult(1)}})
	env.addSale(testSale{scheduleID: last, paidAt: "2026-12-31T14:59:59Z", lines: []testSaleLine{child(2)}})
	env.addSale(testSale{scheduleID: last, paymentStatus: "failed", paidAt: "2027-01-20T00:00:00Z", lines: []testSaleLine{adult(1)}})
	check(emptyRange, &salesAvailablePeriod{From: "2026-12-01", To: "2026-12-31"})
	check(emptyRange+"&basis=screening", &salesAvailablePeriod{From: "2026-12-05", To: "2026-12-06"})
	check(emptyRange+"&movieId=M002", &salesAvailablePeriod{From: "2026-12-31", To: "2026-12-31"})
	check(emptyRange+"&movieId=unknown", nil)
	query := url.Values{"from": {"2027-01-01"}, "to": {"2027-01-31"}, "scheduleId": {itoa(int(first))}}
	check(query.Encode(), &salesAvailablePeriod{From: "2026-12-01", To: "2026-12-01"})

	// 画面から案内された月を指定すると、DBの金額・枚数・件数が取得できる。
	summary, err := env.store.Summary(ctx, mustSalesFilter(t, "from=2026-12-01&to=2026-12-31"))
	if err != nil {
		t.Fatal(err)
	}
	if want := (salesTotals{Sales: 3800, Tickets: 3, Reservations: 2}); summary.Current != want {
		t.Fatalf("latest month totals = %+v, want %+v", summary.Current, want)
	}
}

func TestSalesSupplementalSeed(t *testing.T) {
	env := openTestSalesEnv(t)
	contents, err := os.ReadFile(filepath.Join("..", "..", "..", "db", "seed-sales-2026.sql"))
	if err != nil {
		t.Fatal(err)
	}
	env.exec(`UPDATE reservations SET customer_name = '保持対象' WHERE id = 1`)
	env.exec(string(contents))
	ctx := context.Background()
	for _, month := range []struct {
		from, to            string
		sales, reservations int
	}{
		{"2026-11-01", "2026-11-30", 1698400, 446},
		{"2026-12-01", "2026-12-31", 1756900, 466},
	} {
		filter := mustSalesFilter(t, "from="+month.from+"&to="+month.to)
		summary, err := env.store.Summary(ctx, filter)
		if err != nil {
			t.Fatal(err)
		}
		if summary.Current.Sales != month.sales || summary.Current.Reservations != month.reservations {
			t.Fatalf("%s totals = %+v", month.from, summary.Current)
		}
		trends, err := env.store.Trends(ctx, filter, salesIntervalDay)
		if err != nil {
			t.Fatal(err)
		}
		for _, point := range trends.Points {
			if point.Sales <= 0 {
				t.Fatalf("missing daily sales: %+v", point)
			}
		}
		methods, err := env.store.breakdownByPaymentMethod(ctx, filter)
		if err != nil || len(methods) != 2 || methods[0].Sales+methods[1].Sales != summary.Current.Sales {
			t.Fatalf("payment breakdown = %+v, error = %v", methods, err)
		}
	}
	var before, after int
	if err := env.db.QueryRow(`SELECT COUNT(*) FROM reservations`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	env.exec(string(contents))
	if err := env.db.QueryRow(`SELECT COUNT(*) FROM reservations`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatalf("reapplying sales seed duplicates reservations: %d -> %d", before, after)
	}
	var retained string
	if err := env.db.QueryRow(`SELECT customer_name FROM reservations WHERE id = 1`).Scan(&retained); err != nil || retained != "保持対象" {
		t.Fatalf("existing reservation changed: %s, error = %v", retained, err)
	}
	var invalidSeats int
	if err := env.db.QueryRow(`SELECT COUNT(*) FROM reservations r JOIN reservation_details d ON d.reservation_id = r.id
		WHERE r.customer_email LIKE 'seed-sales-2026+%' AND r.status = 'confirmed'
		AND d.quantity != (SELECT COUNT(*) FROM reservation_seats s WHERE s.reservation_detail_id = d.id)`).Scan(&invalidSeats); err != nil || invalidSeats != 0 {
		t.Fatalf("seat quantity mismatches = %d, error = %v", invalidSeats, err)
	}
}
func child(quantity int) testSaleLine {
	return testSaleLine{ticketTypeID: 5, quantity: quantity, unitPrice: 1000}
}

// T-SAL-01: paid だけが売上に入り、コンビニ払いの unpaid・期限切れの cancelled・failed は入らない。
func TestSalesSummaryCountsOnlyPaid(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	sch := env.addSchedule("M001", "SCR004", "2026-12-05T10:00:00+09:00", "2026-12-05T12:00:00+09:00")

	env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-01T03:00:00Z", lines: []testSaleLine{adult(2)}})
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-01T04:00:00Z", paymentMethodID: "PT002", lines: []testSaleLine{adult(1)}})
	env.addSale(testSale{scheduleID: sch, reservationStatus: "pending", paymentStatus: "unpaid", paymentMethodID: "PT003",
		holdExpiresAt: "2026-12-01T05:30:00Z", lines: []testSaleLine{adult(3)}})
	env.addSale(testSale{scheduleID: sch, reservationStatus: "expired", paymentStatus: "cancelled", paymentMethodID: "PT003",
		lines: []testSaleLine{adult(4)}})
	env.addSale(testSale{scheduleID: sch, paymentStatus: "failed", paidAt: "2026-12-01T06:00:00Z", lines: []testSaleLine{adult(5)}})

	summary, err := env.store.Summary(ctx, mustSalesFilter(t, "from=2026-12-01&to=2026-12-31"))
	if err != nil {
		t.Fatalf("Summary() error = %v", err)
	}
	want := salesTotals{Sales: 5400, Tickets: 3, Reservations: 2}
	if summary.Current != want {
		t.Fatalf("Summary().Current = %+v, want %+v", summary.Current, want)
	}
	if summary.Timezone != "Asia/Tokyo" || summary.Basis != salesBasisPurchase {
		t.Fatalf("meta = %+v", summary.salesMeta)
	}

	methods, err := env.store.breakdownByPaymentMethod(ctx, mustSalesFilter(t, "from=2026-12-01&to=2026-12-31"))
	if err != nil {
		t.Fatalf("breakdownByPaymentMethod() error = %v", err)
	}
	if len(methods) != 2 || methods[0].Name != "クレジットカード" || methods[0].Sales != 3600 ||
		methods[1].Name != "QR決済" || methods[1].Sales != 1800 {
		t.Fatalf("payment methods = %+v", methods)
	}
}

// T-SAL-02: 明細が複数ある予約でも金額が二重に数えられない。
func TestSalesDoesNotMultiplyAmountsAcrossDetails(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	sch := env.addSchedule("M002", "SCR004", "2026-12-06T10:00:00+09:00", "2026-12-06T12:00:00+09:00")
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-02T01:00:00Z", lines: []testSaleLine{adult(2), child(1)}})

	filter := mustSalesFilter(t, "from=2026-12-01&to=2026-12-31")
	summary, err := env.store.Summary(ctx, filter)
	if err != nil {
		t.Fatalf("Summary() error = %v", err)
	}
	if summary.Current.Sales != 4600 || summary.Current.Tickets != 3 || summary.Current.Reservations != 1 {
		t.Fatalf("Summary().Current = %+v, want sales 4600 / tickets 3 / reservations 1", summary.Current)
	}

	movies, err := env.store.breakdownByMovie(ctx, filter)
	if err != nil {
		t.Fatalf("breakdownByMovie() error = %v", err)
	}
	if len(movies) != 1 || movies[0].Sales != 4600 || movies[0].Tickets != 3 || movies[0].Schedules != 1 {
		t.Fatalf("movies = %+v", movies)
	}

	tickets, err := env.store.breakdownByTicketType(ctx, filter)
	if err != nil {
		t.Fatalf("breakdownByTicketType() error = %v", err)
	}
	if len(tickets) != 2 || tickets[0].Name != "一般" || tickets[0].Tickets != 2 || tickets[0].Subtotal != 3600 ||
		tickets[1].Name != "小学生・幼児" || tickets[1].Subtotal != 1000 {
		t.Fatalf("ticket types = %+v", tickets)
	}
}

// T-SAL-03: 日本時間の0時をまたぐ支払いが正しい日に入る。
func TestSalesUsesJapanDateBoundaries(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	sch := env.addSchedule("M001", "SCR004", "2026-12-10T10:00:00+09:00", "2026-12-10T12:00:00+09:00")
	// 2026-11-30 23:59:59 JST と 2026-12-01 00:00:00 JST
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-11-30T14:59:59Z", lines: []testSaleLine{adult(1)}})
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-11-30T15:00:00Z", lines: []testSaleLine{child(1)}})

	nov, err := env.store.Summary(ctx, mustSalesFilter(t, "from=2026-11-30&to=2026-11-30"))
	if err != nil {
		t.Fatalf("Summary(nov) error = %v", err)
	}
	if nov.Current.Sales != 1800 {
		t.Fatalf("2026-11-30 sales = %d, want 1800", nov.Current.Sales)
	}

	dec, err := env.store.Summary(ctx, mustSalesFilter(t, "from=2026-12-01&to=2026-12-01"))
	if err != nil {
		t.Fatalf("Summary(dec) error = %v", err)
	}
	if dec.Current.Sales != 1000 {
		t.Fatalf("2026-12-01 sales = %d, want 1000", dec.Current.Sales)
	}
	// 前期間（11/30）として前日の売上が入る
	if dec.Previous.Sales != 1800 || dec.PreviousFrom != "2026-11-30" || dec.PreviousTo != "2026-11-30" {
		t.Fatalf("previous = %+v (%s〜%s)", dec.Previous, dec.PreviousFrom, dec.PreviousTo)
	}

	trends, err := env.store.Trends(ctx, mustSalesFilter(t, "from=2026-11-29&to=2026-12-02"), salesIntervalDay)
	if err != nil {
		t.Fatalf("Trends() error = %v", err)
	}
	got := map[string]int{}
	for _, p := range trends.Points {
		got[p.Period] = p.Sales
	}
	if len(trends.Points) != 4 || got["2026-11-29"] != 0 || got["2026-11-30"] != 1800 || got["2026-12-01"] != 1000 || got["2026-12-02"] != 0 {
		t.Fatalf("trend points = %+v", trends.Points)
	}

	filter := mustSalesFilter(t, "from=2026-11-01&to=2026-12-31")
	midMonth, err := env.store.trendsAt(ctx, filter, salesIntervalMonth, filter.To.AddDate(0, 0, -16))
	if err != nil || len(midMonth.Points) != 2 || midMonth.Points[1].Previous.Sales != 0 {
		t.Fatalf("mid-month comparison: %+v %v", midMonth.Points, err)
	}
	months, err := env.store.trendsAt(ctx, filter, salesIntervalMonth, filter.To.AddDate(0, 0, 1))
	if err != nil {
		t.Fatalf("Trends(month) error = %v", err)
	}
	if len(months.Points) != 2 || months.Points[0].Period != "2026-11" || months.Points[0].Sales != 1800 ||
		months.Points[1].Period != "2026-12" || months.Points[1].Sales != 1000 || months.Points[1].Previous.Sales != 1800 {
		t.Fatalf("month points = %+v", months.Points)
	}
}

// T-SAL-04: 購入日基準と上映日基準で、それぞれ正しい期間に入る。
func TestSalesBasisPurchaseAndScreening(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	sch := env.addSchedule("M003", "SCR004", "2026-12-01T10:00:00+09:00", "2026-12-01T12:00:00+09:00")
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-11-30T03:00:00Z", lines: []testSaleLine{adult(1)}})

	cases := []struct {
		query string
		want  int
	}{
		{"from=2026-11-01&to=2026-11-30&basis=purchase", 1800},
		{"from=2026-12-01&to=2026-12-31&basis=purchase", 0},
		{"from=2026-11-01&to=2026-11-30&basis=screening", 0},
		{"from=2026-12-01&to=2026-12-31&basis=screening", 1800},
	}
	for _, tc := range cases {
		summary, err := env.store.Summary(ctx, mustSalesFilter(t, tc.query))
		if err != nil {
			t.Fatalf("Summary(%s) error = %v", tc.query, err)
		}
		if summary.Current.Sales != tc.want {
			t.Fatalf("Summary(%s).Sales = %d, want %d", tc.query, summary.Current.Sales, tc.want)
		}
	}
}

// T-SAL-05: 3D追加料金・クーポン・サービスデーは保存された金額で集計する（料金マスタ変更の影響を受けない）。
func TestSalesUsesStoredPricesForDiscountsAndSurcharge(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	// SCR001 は大スクリーン（3D追加料金 400円）。12/13 はサービスデー。
	sch := env.addSchedule("M001", "SCR001", "2026-12-13T10:00:00+09:00", "2026-12-13T12:00:00+09:00")
	no := env.addSale(testSale{
		scheduleID:    sch,
		paidAt:        "2026-12-10T03:00:00Z",
		lines:         []testSaleLine{{ticketTypeID: 2, quantity: 2, unitPrice: 1300}, child(1)},
		surchargeUnit: 400,
		couponID:      "C0000000004",
		discount:      900,
	})
	// 予約後に料金マスタが変わっても、売上は保存された金額のまま。
	env.exec(`UPDATE ticket_types SET price = 9999 WHERE id = 2`)
	env.exec(`UPDATE screen_types SET surcharge = 9999`)

	filter := mustSalesFilter(t, "from=2026-12-01&to=2026-12-31")
	summary, err := env.store.Summary(ctx, filter)
	if err != nil {
		t.Fatalf("Summary() error = %v", err)
	}
	// 1300*2 + 1000 + 400*3 - 900 = 3900
	if summary.Current.Sales != 3900 {
		t.Fatalf("sales = %d, want 3900", summary.Current.Sales)
	}

	rows, err := env.store.breakdownByDiscount(ctx, filter)
	if err != nil {
		t.Fatalf("breakdownByDiscount() error = %v", err)
	}
	byKind := map[string]salesDiscountRow{}
	for _, row := range rows {
		byKind[row.Kind] = row
	}
	if c := byKind["coupon"]; c.Label != "ウェルカムクーポン" || c.Count != 1 || c.Amount != 900 {
		t.Fatalf("coupon row = %+v", c)
	}
	if s := byKind["surcharge"]; s.Count != 3 || s.Amount != 1200 {
		t.Fatalf("surcharge row = %+v", s)
	}
	if d := byKind["serviceDay"]; d.Count != 2 || d.Amount != 2600 {
		t.Fatalf("service day row = %+v", d)
	}

	detail, err := env.store.TransactionDetail(ctx, no)
	if err != nil {
		t.Fatalf("TransactionDetail() error = %v", err)
	}
	if detail.TicketSubtotal != 3600 || detail.SurchargeTotal != 1200 || detail.DiscountAmount != 900 ||
		detail.Total != 3900 || len(detail.Seats) != 3 || len(detail.Lines) != 2 || detail.CouponName != "ウェルカムクーポン" {
		t.Fatalf("detail = %+v", detail)
	}
}

// 13日の上映回でも、通常料金で販売した明細はサービスデーに数えない。
func TestSalesServiceDayCountsOnlyServiceDayPrice(t *testing.T) {
	env := openTestSalesEnv(t)
	sch := env.addSchedule("M002", "SCR004", "2026-12-13T18:00:00+09:00", "2026-12-13T20:00:00+09:00")
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-10T03:00:00Z", lines: []testSaleLine{adult(2)}})
	env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-10T04:00:00Z", lines: []testSaleLine{{ticketTypeID: 3, quantity: 1, unitPrice: 1300}}})

	rows, err := env.store.breakdownByDiscount(context.Background(), mustSalesFilter(t, "from=2026-12-01&to=2026-12-31"))
	if err != nil {
		t.Fatalf("breakdownByDiscount() error = %v", err)
	}
	if len(rows) != 1 || rows[0].Kind != "serviceDay" || rows[0].Count != 1 || rows[0].Amount != 1300 {
		t.Fatalf("rows = %+v, want only the 1300円 ticket", rows)
	}
}

// T-SAL-06: サマリー・内訳・推移・明細の合計が一致する（seed の売上を含めて確認）。
func TestSalesTotalsAreConsistentAcrossViews(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()

	var seedPayments, seedReservations int
	if err := env.db.QueryRow(`SELECT COUNT(*) FROM payments WHERE status = 'paid'`).Scan(&seedPayments); err != nil {
		t.Fatalf("count payments error = %v", err)
	}
	if err := env.db.QueryRow(`SELECT COUNT(*) FROM reservations`).Scan(&seedReservations); err != nil {
		t.Fatalf("count reservations error = %v", err)
	}
	if seedPayments == 0 || seedPayments != seedReservations {
		t.Fatalf("seed payments = %d, reservations = %d; seed の予約にはすべて支払いが必要", seedPayments, seedReservations)
	}

	for _, basis := range []string{salesBasisPurchase, salesBasisScreening} {
		filter := mustSalesFilter(t, "from=2026-05-01&to=2026-05-31&basis="+basis)
		summary, err := env.store.Summary(ctx, filter)
		if err != nil {
			t.Fatalf("Summary() error = %v", err)
		}
		if summary.Current.Sales == 0 || summary.Current.Reservations != seedReservations {
			t.Fatalf("[%s] summary = %+v, want all %d seed reservations", basis, summary.Current, seedReservations)
		}

		movies, err := env.store.breakdownByMovie(ctx, filter)
		if err != nil {
			t.Fatalf("breakdownByMovie() error = %v", err)
		}
		movieTotal := 0
		for _, row := range movies {
			movieTotal += row.Sales
		}

		schedules, err := env.store.breakdownBySchedule(ctx, filter)
		if err != nil {
			t.Fatalf("breakdownBySchedule() error = %v", err)
		}
		scheduleTotal := 0
		for _, row := range schedules {
			scheduleTotal += row.Sales
			if row.SoldSeats > row.Capacity || row.Capacity == 0 {
				t.Fatalf("schedule row seats = %d / %d", row.SoldSeats, row.Capacity)
			}
		}

		methods, err := env.store.breakdownByPaymentMethod(ctx, filter)
		if err != nil {
			t.Fatalf("breakdownByPaymentMethod() error = %v", err)
		}
		methodTotal := 0
		for _, row := range methods {
			methodTotal += row.Sales
		}

		trends, err := env.store.Trends(ctx, filter, salesIntervalDay)
		if err != nil {
			t.Fatalf("Trends() error = %v", err)
		}
		trendTotal := 0
		for _, p := range trends.Points {
			trendTotal += p.Sales
		}

		list, err := env.store.Transactions(ctx, filter, salesPageParams{Page: 1, PageSize: salesExportMaxRows})
		if err != nil {
			t.Fatalf("Transactions() error = %v", err)
		}
		listTotal := 0
		for _, row := range list.Rows {
			listTotal += row.Amount
		}

		want := summary.Current.Sales
		if movieTotal != want || scheduleTotal != want || methodTotal != want || trendTotal != want || listTotal != want || list.Total != summary.Current.Reservations {
			t.Fatalf("[%s] totals mismatch: summary=%d movie=%d schedule=%d method=%d trend=%d list=%d (rows %d)",
				basis, want, movieTotal, scheduleTotal, methodTotal, trendTotal, listTotal, list.Total)
		}
	}
}

func TestSalesTransactionsPagingAndSearch(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	sch := env.addSchedule("M001", "SCR004", "2026-12-20T10:00:00+09:00", "2026-12-20T12:00:00+09:00")
	var last string
	for i := 0; i < 3; i++ {
		last = env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-1" + string(rune('0'+i)) + "T03:00:00Z", lines: []testSaleLine{adult(1)}})
	}
	filter := mustSalesFilter(t, "from=2026-12-01&to=2026-12-31")
	page, err := env.store.Transactions(ctx, filter, salesPageParams{Page: 2, PageSize: 2})
	if err != nil {
		t.Fatalf("Transactions() error = %v", err)
	}
	if page.Total != 3 || len(page.Rows) != 1 {
		t.Fatalf("page 2 = total %d rows %d", page.Total, len(page.Rows))
	}

	found, err := env.store.Transactions(ctx, filter, salesPageParams{Page: 1, PageSize: 20, ReservationNo: last[3:]})
	if err != nil {
		t.Fatalf("Transactions(search) error = %v", err)
	}
	if found.Total != 1 || found.Rows[0].ReservationNo != last {
		t.Fatalf("search %q = %+v", last[3:], found.Rows)
	}

	// 新しい購入日時から並ぶ
	all, err := env.store.Transactions(ctx, filter, salesPageParams{Page: 1, PageSize: 20})
	if err != nil {
		t.Fatalf("Transactions(all) error = %v", err)
	}
	if all.Rows[0].ReservationNo != last {
		t.Fatalf("first row = %s, want latest %s", all.Rows[0].ReservationNo, last)
	}
}

func TestSalesTransactionDetailNotFoundForUnpaid(t *testing.T) {
	env := openTestSalesEnv(t)
	sch := env.addSchedule("M001", "SCR004", "2026-12-21T10:00:00+09:00", "2026-12-21T12:00:00+09:00")
	no := env.addSale(testSale{scheduleID: sch, reservationStatus: "pending", paymentStatus: "unpaid", paymentMethodID: "PT003",
		holdExpiresAt: "2026-12-01T00:00:00Z", lines: []testSaleLine{adult(1)}})

	for _, value := range []string{no, "R9999999999", "abc';--", ""} {
		if _, err := env.store.TransactionDetail(context.Background(), value); !errors.Is(err, errSalesTransactionNotFound) {
			t.Fatalf("TransactionDetail(%q) error = %v, want not found", value, err)
		}
	}
}

// T-SAL-07: 不正な検索条件は項目ごとのエラーになる。
func TestParseSalesFilterValidation(t *testing.T) {
	cases := []struct {
		query string
		field string
	}{
		{"to=2026-12-01", "from"},
		{"from=2026-12-01", "to"},
		{"from=2026-02-30&to=2026-03-01", "from"},
		{"from=2026-12-02&to=2026-12-01", "to"},
		{"from=2025-01-01&to=2026-01-02", "to"}, // 367日
		{"from=2026-12-01&to=2026-12-31&basis=refund", "basis"},
		{"from=2026-12-01&to=2026-12-31&scheduleId=-1", "scheduleId"},
	}
	for _, tc := range cases {
		values, _ := url.ParseQuery(tc.query)
		_, err := parseSalesFilter(values)
		var validation salesValidationError
		if !errors.As(err, &validation) || validation.Fields[tc.field] == "" {
			t.Fatalf("parseSalesFilter(%q) error = %v, want field %q", tc.query, err, tc.field)
		}
	}

	// うるう年の 366 日は許可する
	values, _ := url.ParseQuery("from=2024-01-01&to=2024-12-31")
	if _, err := parseSalesFilter(values); err != nil {
		t.Fatalf("366 days error = %v", err)
	}

	pageCases := []string{"page=0", "pageSize=101", "reservationNo=R0000%25", "reservationNo=R000000000012"}
	for _, query := range pageCases {
		values, _ := url.ParseQuery(query)
		if _, err := parseSalesPageParams(values); err == nil {
			t.Fatalf("parseSalesPageParams(%q) error = nil", query)
		}
	}
	if _, err := parseSalesBreakdownBy("customer"); err == nil {
		t.Fatalf("parseSalesBreakdownBy(customer) error = nil")
	}
}

// T-SAL-08: 集計APIを呼んでもDBは変わらない（期限切れの仮予約も自動失効させない）。
func TestSalesQueriesAreReadOnly(t *testing.T) {
	env := openTestSalesEnv(t)
	ctx := context.Background()
	sch := env.addSchedule("M001", "SCR004", "2026-12-22T10:00:00+09:00", "2026-12-22T12:00:00+09:00")
	env.addSale(testSale{scheduleID: sch, reservationStatus: "pending", paymentStatus: "unpaid", paymentMethodID: "PT003",
		holdExpiresAt: "2026-12-01T00:00:00Z", lines: []testSaleLine{adult(1)}})

	snapshot := func() string {
		var out string
		if err := env.db.QueryRow(`SELECT
			(SELECT COUNT(*) || ':' || COALESCE(GROUP_CONCAT(status), '') FROM reservations) || '|' ||
			(SELECT COUNT(*) || ':' || COALESCE(GROUP_CONCAT(status), '') FROM payments) || '|' ||
			(SELECT COUNT(*) FROM reservation_seats)`).Scan(&out); err != nil {
			t.Fatalf("snapshot error = %v", err)
		}
		return out
	}
	before := snapshot()

	filter := mustSalesFilter(t, "from=2026-12-01&to=2026-12-31")
	if _, err := env.store.Summary(ctx, filter); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.Trends(ctx, filter, salesIntervalDay); err != nil {
		t.Fatal(err)
	}
	for _, by := range []string{salesByMovie, salesBySchedule, salesByTicketType, salesByPaymentMethod, salesByDiscount} {
		if _, err := env.store.Breakdown(ctx, filter, by); err != nil {
			t.Fatalf("Breakdown(%s) error = %v", by, err)
		}
	}
	if _, err := env.store.Transactions(ctx, filter, salesPageParams{Page: 1, PageSize: 20}); err != nil {
		t.Fatal(err)
	}

	if after := snapshot(); after != before {
		t.Fatalf("DB changed by sales queries:\nbefore %s\nafter  %s", before, after)
	}
}

func TestSalesHandlers(t *testing.T) {
	gin.SetMode(gin.TestMode)
	env := openTestSalesEnv(t)
	sch := env.addSchedule("M001", "SCR004", "2026-12-05T10:00:00+09:00", "2026-12-05T12:00:00+09:00")
	no := env.addSale(testSale{scheduleID: sch, paidAt: "2026-12-01T03:00:00Z", lines: []testSaleLine{adult(1)}})
	// 表計算ソフトの数式として実行されないことを確認するためのタイトル
	env.exec(`UPDATE movies SET title = '=HYPERLINK("x")' WHERE id = 'M001'`)

	router := gin.New()
	registerSalesAdminRoutes(router.Group("/api/admin"), env.store)
	get := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec
	}

	rec := get("/api/admin/sales/summary?from=2026-12-01&to=2026-12-31")
	if rec.Code != http.StatusOK {
		t.Fatalf("summary status = %d body = %s", rec.Code, rec.Body)
	}
	var summary salesSummaryResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &summary); err != nil || summary.Current.Sales != 1800 || summary.From != "2026-12-01" ||
		summary.AvailablePeriod == nil || summary.AvailablePeriod.To != "2026-12-01" {
		t.Fatalf("summary = %+v err = %v", summary, err)
	}

	rec = get("/api/admin/sales/summary?from=2026-13-01&to=2026-12-31")
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"from"`) {
		t.Fatalf("invalid summary = %d %s", rec.Code, rec.Body)
	}

	rec = get("/api/admin/sales/breakdown?from=2026-12-01&to=2026-12-31&by=movie")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"rows":[{`) {
		t.Fatalf("breakdown = %d %s", rec.Code, rec.Body)
	}

	rec = get("/api/admin/sales/breakdown?from=2026-12-01&to=2026-12-31&by=unknown")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("breakdown invalid = %d", rec.Code)
	}

	rec = get("/api/admin/sales/transactions?from=2026-11-01&to=2026-11-30")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"rows":[]`) {
		t.Fatalf("empty transactions = %d %s", rec.Code, rec.Body)
	}

	rec = get("/api/admin/sales/transactions/" + no)
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "sales-test@example.com") {
		t.Fatalf("detail = %d %s", rec.Code, rec.Body)
	}

	rec = get("/api/admin/sales/transactions/R9999999999")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("detail not found = %d", rec.Code)
	}

	rec = get("/api/admin/sales/export.csv?from=2026-12-01&to=2026-12-31&view=transactions")
	if rec.Code != http.StatusOK {
		t.Fatalf("csv status = %d body = %s", rec.Code, rec.Body)
	}
	body := rec.Body.Bytes()
	if !bytes.HasPrefix(body, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("csv has no BOM")
	}
	text := string(body[3:])
	if !strings.HasPrefix(text, "予約番号,購入日時,上映日時") || !strings.Contains(text, no+",2026/12/01 12:00,2026/12/05 10:00,") {
		t.Fatalf("csv body = %s", text)
	}
	if !strings.Contains(text, `'=HYPERLINK`) {
		t.Fatalf("csv formula is not escaped: %s", text)
	}
	if disposition := rec.Header().Get("Content-Disposition"); !strings.Contains(disposition, "sales_transactions_purchase_20261201-20261231.csv") {
		t.Fatalf("Content-Disposition = %q", disposition)
	}

	rec = get("/api/admin/sales/export.csv?from=2026-12-01&to=2026-12-31&view=customers")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("csv invalid view = %d", rec.Code)
	}
}

func TestOccupancyPercentAndAverage(t *testing.T) {
	if got := occupancyPercent(1, 3); got != "33.3" {
		t.Fatalf("occupancyPercent(1,3) = %s", got)
	}
	if got := occupancyPercent(2, 3); got != "66.7" {
		t.Fatalf("occupancyPercent(2,3) = %s", got)
	}
	if got := occupancyPercent(0, 0); got != "" {
		t.Fatalf("occupancyPercent(0,0) = %s", got)
	}
	if got := roundedAverage(5, 2); got != 3 {
		t.Fatalf("roundedAverage(5,2) = %d", got)
	}
	if got := formatSalesTimestamp("2026-11-30T15:00:00Z"); got != "2026/12/01 00:00" {
		t.Fatalf("formatSalesTimestamp = %s", got)
	}
}
