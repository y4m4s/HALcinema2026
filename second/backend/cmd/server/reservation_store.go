package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	errReservationSchemaMissing = errors.New("reservation schema missing")
	errShowtimeNotFound         = errors.New("showtime not found")
	errSeatNotFound             = errors.New("seat not found")
	errSeatAlreadyReserved      = errors.New("seat already reserved")
	errTicketTypeNotFound       = errors.New("ticket type not found")
	errPaymentMethodNotFound    = errors.New("payment method not found")
	errReservationNotFound      = errors.New("reservation not found")
	errIdempotencyConflict      = errors.New("idempotency key already used with different request")
)

// 鑑賞日は上映回の特定に使うため YYYY-MM-DD のみ受け付ける。
var reservationDatePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

// サービスデー価格と 3D 追加料金は DB (ticket_types / screen_types) が正の定義。
// 以下の定数は列を持たない古いDBを移行するときの初期値としてのみ使う。
const (
	legacyServiceDayPrice = 1300
	legacyScreenSurcharge = 400
)

const (
	reservationSeatHoldDuration = 30 * time.Minute
	minIdempotencyKeyLength     = 16
	maxIdempotencyKeyLength     = 128
)

type reservationStore struct {
	db              *sql.DB
	bookingNow      func() time.Time
	scheduleLocksMu sync.Mutex
	scheduleLocks   map[int64]*reservationScheduleLock
}

type reservationScheduleLock struct {
	mu   sync.Mutex
	refs int
}

type idempotencyQueryRower interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

type reservationCreateRequest struct {
	MovieID       string              `json:"movieId"`
	Screen        string              `json:"screen"`
	Start         string              `json:"start"`
	End           string              `json:"end"`
	Date          string              `json:"date"`
	Seats         []string            `json:"seats"`
	Tickets       map[string]int      `json:"tickets"`
	CouponCode    string              `json:"couponCode"`
	PaymentMethod string              `json:"paymentMethod"`
	Customer      reservationCustomer `json:"customer"`
}

type couponPreviewRequest struct {
	MovieID    string         `json:"movieId"`
	Screen     string         `json:"screen"`
	Start      string         `json:"start"`
	End        string         `json:"end"`
	Date       string         `json:"date"`
	Seats      []string       `json:"seats"`
	Tickets    map[string]int `json:"tickets"`
	CouponCode string         `json:"couponCode"`
}

type couponPreviewResponse struct {
	Code        string `json:"code"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Discount    int    `json:"discount"`
}

type reservationCustomer struct {
	Name     string `json:"name"`
	NameKana string `json:"nameKana"`
	Email    string `json:"email"`
	Tel      string `json:"tel"`
}

type reservationAvailabilityResponse struct {
	ScheduleID    string   `json:"scheduleId"`
	ReservedSeats []string `json:"reservedSeats"`
	ActiveSeats   []string `json:"activeSeats"`
}

type scheduleAvailabilityItem struct {
	ScheduleID string `json:"scheduleId"`
	MovieID    int    `json:"movieId"`
	Screen     int    `json:"screen"`
	Date       string `json:"date"`
	Start      string `json:"start"`
	End        string `json:"end"`
	Capacity   int    `json:"capacity"`
	Reserved   int    `json:"reserved"`
	Remaining  int    `json:"remaining"`
	Status     string `json:"status"`
}

type reservationCreateResponse struct {
	ReservationID  string `json:"reservationId"`
	ConfirmationNo string `json:"confirmationNo"`
	Amount         int    `json:"amount"`
	Status         string `json:"status"`
	PaymentDueAt   string `json:"paymentDueAt,omitempty"`
	Replayed       bool   `json:"-"`
}

type reservationLookupRequest struct {
	ReservationID  string `json:"reservationId"`
	ConfirmationNo string `json:"confirmationNo"`
	Email          string `json:"email"`
	Tel            string `json:"tel"`
}

type reservationLookupResponse struct {
	TicketState   string                     `json:"ticketState"`
	ReservationID string                     `json:"reservationId"`
	Status        string                     `json:"status"`
	MovieTitle    string                     `json:"movieTitle"`
	Date          string                     `json:"date"`
	Start         string                     `json:"start"`
	End           string                     `json:"end"`
	Screen        string                     `json:"screen"`
	Seats         []string                   `json:"seats"`
	Tickets       []reservationLookupTicket  `json:"tickets"`
	Surcharge     reservationLookupSurcharge `json:"surcharge"`
	Discount      int                        `json:"discount"`
	Payment       reservationLookupPayment   `json:"payment"`
	Customer      reservationLookupCustomer  `json:"customer"`
}

type reservationLookupSurcharge struct {
	UnitPrice int `json:"unitPrice"`
	Units     int `json:"units"`
	Amount    int `json:"amount"`
}

type reservationLookupTicket struct {
	Code  string `json:"code"`
	Name  string `json:"name"`
	Count int    `json:"count"`
	Price int    `json:"price"`
}

type reservationLookupPayment struct {
	Method string `json:"method"`
	Status string `json:"status"`
	Amount int    `json:"amount"`
	DueAt  string `json:"dueAt,omitempty"`
}

type reservationLookupCustomer struct {
	Name  string `json:"name"`
	Email string `json:"email"`
	Tel   string `json:"tel"`
}

type resolvedShowtime struct {
	id       int64
	movieID  string
	screenID string
	startAt  string
}

type resolvedSeat struct {
	id   int64
	code string
}

type resolvedTicket struct {
	id                int64
	code              string
	price             int
	serviceDayPrice   int
	requiredSeatCount int
	count             int
}

// priceOn returns the ticket price for the showtime. ticket_types に登録された
// サービスデー価格を、13日の上映回にだけ適用する。
func (t resolvedTicket) priceOn(startAt string) int {
	if t.serviceDayPrice > 0 && isServiceDay(startAt) {
		return t.serviceDayPrice
	}
	return t.price
}

type resolvedCoupon struct {
	id             string
	code           string
	ruleCode       string
	name           string
	description    string
	discountAmount int
}

func newReservationStore(db *sql.DB) (*reservationStore, error) {
	store := &reservationStore{
		db:            db,
		bookingNow:    time.Now,
		scheduleLocks: make(map[int64]*reservationScheduleLock),
	}
	if err := store.init(context.Background()); err != nil {
		return nil, err
	}
	return store, nil
}

func (s *reservationStore) init(ctx context.Context) error {
	// foreign_keys / busy_timeout は sqliteDSN() で接続ごとに設定している。
	required := []string{
		"schedules",
		"seats",
		"ticket_types",
		"reservations",
		"reservation_details",
		"reservation_seats",
		"coupons",
		"payment_methods",
		"payments",
	}
	for _, table := range required {
		var name string
		err := s.db.QueryRowContext(
			ctx,
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
			table,
		).Scan(&name)
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("%w: %s", errReservationSchemaMissing, table)
		}
		if err != nil {
			return err
		}
	}

	if err := s.migrateCouponCodeFormat(ctx); err != nil {
		return err
	}
	if err := s.migrateScheduleDateTimeFormat(ctx); err != nil {
		return err
	}
	if err := s.migrateReservationDetails(ctx); err != nil {
		return err
	}
	if err := s.migrateReservationDeadlines(ctx); err != nil {
		return err
	}
	if err := s.migratePaymentIDs(ctx); err != nil {
		return err
	}
	if err := s.migrateReservationIdempotency(ctx); err != nil {
		return err
	}
	if err := s.migrateTicketServiceDayPrice(ctx); err != nil {
		return err
	}
	if err := s.migrateScreenTypeSurcharge(ctx); err != nil {
		return err
	}
	if err := s.migrateReservationPriceSnapshot(ctx); err != nil {
		return err
	}
	if err := s.migrateReservationSeatHistory(ctx); err != nil {
		return err
	}
	if err := s.migrateTicketIssues(ctx); err != nil {
		return err
	}
	if _, err := newMovieStore(s.db); err != nil {
		return err
	}
	if _, err := newScheduleStore(s.db); err != nil {
		return err
	}
	return s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339))
}

// migrateReservationPriceSnapshot adds reservations.surcharge_unit_price / discount_amount
// so 予約確認の内訳 uses the amounts fixed at reservation time instead of the current masters.
// 列を持たない既存の予約は、移行時点の料金マスタから予約作成時と同じ計算で値を埋める。
func (s *reservationStore) migrateReservationPriceSnapshot(ctx context.Context) error {
	columns, err := s.tableColumns(ctx, "reservations")
	if err != nil {
		return err
	}
	statements := []string{}
	if !columns["surcharge_unit_price"] {
		statements = append(statements,
			`ALTER TABLE reservations ADD COLUMN surcharge_unit_price INTEGER NOT NULL DEFAULT 0 CHECK (surcharge_unit_price >= 0)`,
			`UPDATE reservations
			    SET surcharge_unit_price = COALESCE((
			            SELECT st.surcharge
			              FROM schedules AS sch
			              JOIN screens AS scr ON scr.id = sch.screen_id
			              JOIN screen_types AS st ON st.id = scr.screen_type_id
			             WHERE sch.id = reservations.schedule_id
			        ), 0)`,
		)
	}
	if !columns["discount_amount"] {
		statements = append(statements,
			`ALTER TABLE reservations ADD COLUMN discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0)`,
			// couponDiscount と同じく「1席あたりの割引額 x 座席数」を券種の小計で頭打ちにする。
			`UPDATE reservations
			    SET discount_amount = COALESCE((
			            SELECT MIN(
			                       c.discount_amount * (
			                           SELECT COALESCE(SUM(rd.quantity * tt.required_seat_count), 0)
			                             FROM reservation_details AS rd
			                             JOIN ticket_types AS tt ON tt.id = rd.ticket_type_id
			                            WHERE rd.reservation_id = reservations.id
			                       ),
			                       (
			                           SELECT COALESCE(SUM(rd.subtotal), 0)
			                             FROM reservation_details AS rd
			                            WHERE rd.reservation_id = reservations.id
			                       )
			                   )
			              FROM coupons AS c
			             WHERE c.id = reservations.coupon_id
			        ), 0)
			  WHERE coupon_id IS NOT NULL`,
		)
	}
	if len(statements) == 0 {
		return nil
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, statement := range statements {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *reservationStore) migrateReservationIdempotency(ctx context.Context) error {
	statements := []string{
		`CREATE TABLE IF NOT EXISTS reservation_idempotency_keys (
			idempotency_key         TEXT PRIMARY KEY,
			request_fingerprint     TEXT NOT NULL,
			reservation_id          INTEGER UNIQUE REFERENCES reservations(id) ON DELETE RESTRICT,
			response_reservation_no TEXT,
			response_amount         INTEGER CHECK (response_amount IS NULL OR response_amount >= 0),
			response_status         TEXT,
			created_at              TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
		)`,
		`CREATE INDEX IF NOT EXISTS idx_reservation_idempotency_created_at
			ON reservation_idempotency_keys(created_at)`,
	}
	for _, statement := range statements {
		if _, err := s.db.ExecContext(ctx, statement); err != nil {
			return err
		}
	}
	return nil
}

func (s *reservationStore) migrateCouponCodeFormat(ctx context.Context) error {
	tableSQL, err := s.tableSQL(ctx, "coupons")
	if err != nil {
		return err
	}
	columns, err := s.tableColumns(ctx, "coupons")
	if err != nil {
		return err
	}

	needsRebuild := strings.Contains(tableSQL, "GLOB '[A-Z][A-Z][A-Z][A-Z][0-9][0-9][0-9]'") ||
		!columns["rule_code"] ||
		!columns["name"] ||
		!columns["description"] ||
		strings.Contains(tableSQL, "A-Z0-9_-") ||
		!strings.Contains(tableSQL, "id GLOB 'C[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'")
	if needsRebuild {
		return s.rebuildCouponsForRandomCodes(ctx)
	}
	return nil
}

func (s *reservationStore) rebuildCouponsForRandomCodes(ctx context.Context) error {
	conn, err := s.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF`); err != nil {
		return err
	}
	defer conn.ExecContext(context.Background(), `PRAGMA foreign_keys = ON`)

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	statements := []string{
		`DROP TABLE IF EXISTS coupons_new`,
		`DROP TABLE IF EXISTS _coupon_id_map`,
		`CREATE TEMP TABLE _coupon_id_map (
			old_id TEXT PRIMARY KEY,
			new_id TEXT NOT NULL UNIQUE
		)`,
		`INSERT INTO _coupon_id_map (old_id, new_id)
		 SELECT id,
		        CASE
		            WHEN id GLOB 'C[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]' THEN id
		            WHEN id GLOB 'C[0-9][0-9][0-9]' THEN 'C' || printf('%010d', CAST(substr(id, 2) AS INTEGER))
		            ELSE 'C' || printf('%010d', rn)
		        END
		   FROM (
		        SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS rn
		          FROM coupons
		   )`,
		`CREATE TABLE coupons_new (
			id               TEXT    PRIMARY KEY,
			code             TEXT    NOT NULL UNIQUE
			                         CHECK (
			                             length(code) BETWEEN 8 AND 20
			                             AND code = upper(code)
			                             AND code NOT GLOB '*[^A-Z0-9]*'
			                         ),
			rule_code        TEXT    NOT NULL DEFAULT 'per_seat'
			                         CHECK (rule_code IN ('per_seat', 'late_show', 'group')),
			name             TEXT    NOT NULL DEFAULT '',
			description      TEXT,
			discount_amount  INTEGER NOT NULL CHECK (discount_amount >= 0),
			is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
			created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
			updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
			CHECK (id GLOB 'C[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]')
		)`,
		`INSERT INTO coupons_new
			(id, code, rule_code, name, description, discount_amount, is_active, created_at, updated_at)
		 SELECT m.new_id,
		        CASE
		            WHEN c.id IN ('C001', 'C0000000001') OR c.code = 'LATE100' THEN 'Q7M4X9KD2P'
		            WHEN c.id IN ('C002', 'C0000000002') OR c.code IN ('GROUP200', 'GRUP200') THEN 'Z8N3K6TP4A'
		            WHEN c.id IN ('C003', 'C0000000003') OR c.code = 'HORS100' THEN 'H6R2V8XM9Q'
		            WHEN c.id IN ('C004', 'C0000000004') OR c.code = 'WELC300' THEN 'W4C9L2NP7D'
		            WHEN c.id IN ('C005', 'C0000000005') OR c.code = 'BDAY500' THEN 'B5D8Y3QK6M'
		            WHEN c.id IN ('C006', 'C0000000006') OR c.code = 'WEEK150' THEN 'K3W7E5T9LA'
		            WHEN c.id IN ('C007', 'C0000000007') OR c.code = 'MEMS300' THEN 'M9S2C6V4NX'
		            WHEN c.id IN ('C008', 'C0000000008') OR c.code = 'SUMM200' THEN 'S2U8M4R7QP'
		            WHEN c.id IN ('C009', 'C0000000009') OR c.code = 'WINT200' THEN 'T6W2N9R5KC'
		            WHEN c.id IN ('C010', 'C0000000010') OR c.code = 'HOLI150' THEN 'H4L9D2V8QA'
		            ELSE c.code
		        END,
		        CASE
		            WHEN c.id IN ('C001', 'C0000000001') OR c.code = 'LATE100' THEN 'late_show'
		            WHEN c.id IN ('C002', 'C0000000002') OR c.code IN ('GROUP200', 'GRUP200') THEN 'group'
		            ELSE 'per_seat'
		        END,
		        CASE
		            WHEN c.id IN ('C001', 'C0000000001') OR c.code = 'LATE100' THEN 'レイトショー割引'
		            WHEN c.id IN ('C002', 'C0000000002') OR c.code IN ('GROUP200', 'GRUP200') THEN 'グループ割引'
		            WHEN c.id IN ('C003', 'C0000000003') OR c.code = 'HORS100' THEN 'ホラーコスプレ割引'
		            WHEN c.id IN ('C004', 'C0000000004') OR c.code = 'WELC300' THEN 'ウェルカムクーポン'
		            WHEN c.id IN ('C005', 'C0000000005') OR c.code = 'BDAY500' THEN '誕生日クーポン'
		            WHEN c.id IN ('C006', 'C0000000006') OR c.code = 'WEEK150' THEN '平日割引'
		            WHEN c.id IN ('C007', 'C0000000007') OR c.code = 'MEMS300' THEN '会員特典'
		            WHEN c.id IN ('C008', 'C0000000008') OR c.code = 'SUMM200' THEN '夏季特別割引'
		            WHEN c.id IN ('C009', 'C0000000009') OR c.code = 'WINT200' THEN '冬季特別割引'
		            WHEN c.id IN ('C010', 'C0000000010') OR c.code = 'HOLI150' THEN '祝日割引'
		            ELSE ''
		        END,
		        CASE
		            WHEN c.id IN ('C001', 'C0000000001') OR c.code = 'LATE100' THEN '20:00以降の回で1席100円引き'
		            WHEN c.id IN ('C002', 'C0000000002') OR c.code IN ('GROUP200', 'GRUP200') THEN '4席以上で1席200円引き'
		            ELSE '1席' || c.discount_amount || '円引き'
		        END,
		        c.discount_amount,
		        c.is_active,
		        c.created_at,
		        c.updated_at
		   FROM coupons AS c
		   JOIN _coupon_id_map AS m ON m.old_id = c.id`,
		`UPDATE reservations
		    SET coupon_id = (
		        SELECT m.new_id
		          FROM _coupon_id_map AS m
		         WHERE m.old_id = reservations.coupon_id
		    )
		  WHERE coupon_id IS NOT NULL
		    AND EXISTS (
		        SELECT 1
		          FROM _coupon_id_map AS m
		         WHERE m.old_id = reservations.coupon_id
		    )`,
		`DROP TABLE coupons`,
		`ALTER TABLE coupons_new RENAME TO coupons`,
		`DROP TABLE IF EXISTS _coupon_id_map`,
	}
	for _, statement := range statements {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return err
		}
	}

	return tx.Commit()
}

func (s *reservationStore) migrateScheduleDateTimeFormat(ctx context.Context) error {
	_, err := s.db.ExecContext(
		ctx,
		`UPDATE schedules
		    SET start_at = CASE
		            WHEN substr(start_at, 11, 1) = ' ' AND length(start_at) = 16
		                THEN substr(start_at, 1, 10) || 'T' || substr(start_at, 12, 5) || ':00+09:00'
		            WHEN substr(start_at, 11, 1) = ' ' AND length(start_at) = 19
		                THEN substr(start_at, 1, 10) || 'T' || substr(start_at, 12, 8) || '+09:00'
		            ELSE start_at
		        END,
		        end_at = CASE
		            WHEN substr(end_at, 11, 1) = ' ' AND length(end_at) = 16
		                THEN substr(end_at, 1, 10) || 'T' || substr(end_at, 12, 5) || ':00+09:00'
		            WHEN substr(end_at, 11, 1) = ' ' AND length(end_at) = 19
		                THEN substr(end_at, 1, 10) || 'T' || substr(end_at, 12, 8) || '+09:00'
		            ELSE end_at
		        END
		  WHERE substr(start_at, 11, 1) = ' '
		     OR substr(end_at, 11, 1) = ' '`,
	)
	return err
}

func (s *reservationStore) migrateReservationDetails(ctx context.Context) error {
	columns, err := s.tableColumns(ctx, "reservation_details")
	if err != nil {
		return err
	}

	statements := []string{}
	if !columns["quantity"] {
		statements = append(statements, `ALTER TABLE reservation_details ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1`)
	}
	if !columns["unit_price"] {
		statements = append(statements, `ALTER TABLE reservation_details ADD COLUMN unit_price INTEGER NOT NULL DEFAULT 0`)
	}
	if !columns["subtotal"] {
		statements = append(statements, `ALTER TABLE reservation_details ADD COLUMN subtotal INTEGER NOT NULL DEFAULT 0`)
	}
	for _, statement := range statements {
		if _, err := s.db.ExecContext(ctx, statement); err != nil {
			return err
		}
	}

	_, err = s.db.ExecContext(
		ctx,
		`UPDATE reservation_details
		    SET quantity = COALESCE((
		            SELECT CASE
		                WHEN COUNT(rs.seat_id) / CASE WHEN tt.required_seat_count > 0 THEN tt.required_seat_count ELSE 1 END > 0
		                    THEN COUNT(rs.seat_id) / CASE WHEN tt.required_seat_count > 0 THEN tt.required_seat_count ELSE 1 END
		                ELSE 1
		            END
		              FROM ticket_types AS tt
		              LEFT JOIN reservation_seats AS rs ON rs.reservation_detail_id = reservation_details.id
		             WHERE tt.id = reservation_details.ticket_type_id
		             GROUP BY tt.required_seat_count
		        ), quantity)
		  WHERE quantity <= 1`,
	)
	if err != nil {
		return err
	}

	if columns["price"] {
		if _, err := s.db.ExecContext(ctx, `UPDATE reservation_details SET subtotal = price WHERE subtotal = 0 AND price >= 0`); err != nil {
			return err
		}
	}
	_, err = s.db.ExecContext(
		ctx,
		`UPDATE reservation_details
		    SET unit_price = CASE WHEN quantity > 0 THEN subtotal / quantity ELSE subtotal END
		  WHERE unit_price = 0
		    AND subtotal > 0`,
	)
	return err
}

func (s *reservationStore) migrateReservationDeadlines(ctx context.Context) error {
	reservationColumns, err := s.tableColumns(ctx, "reservations")
	if err != nil {
		return err
	}
	if !reservationColumns["seat_hold_expires_at"] {
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE reservations ADD COLUMN seat_hold_expires_at TEXT`); err != nil {
			return err
		}
	}
	reservationTimeColumn := "created_at"
	if !reservationColumns["created_at"] && reservationColumns["reserved_at"] {
		reservationTimeColumn = "reserved_at"
	}
	reservationPaymentPredicate := "r.id = payments.reservation_id"
	if reservationColumns["reservation_no"] {
		reservationPaymentPredicate += " OR r.reservation_no = payments.reservation_id"
	}

	paymentColumns, err := s.tableColumns(ctx, "payments")
	if err != nil {
		return err
	}
	if !paymentColumns["payment_due_at"] {
		if _, err := s.db.ExecContext(ctx, `ALTER TABLE payments ADD COLUMN payment_due_at TEXT`); err != nil {
			return err
		}
	}

	if _, err := s.db.ExecContext(
		ctx,
		fmt.Sprintf(`UPDATE reservations
		    SET seat_hold_expires_at = strftime('%%Y-%%m-%%dT%%H:%%M:%%SZ', %s, '+30 minutes')
		  WHERE status = 'pending'
		    AND (seat_hold_expires_at IS NULL OR seat_hold_expires_at = '')`, reservationTimeColumn),
	); err != nil {
		return err
	}
	if _, err := s.db.ExecContext(
		ctx,
		fmt.Sprintf(`UPDATE payments
		    SET payment_due_at = (
		            SELECT r.seat_hold_expires_at
		              FROM reservations AS r
		             WHERE %s
		        )
		  WHERE status = 'unpaid'
		    AND (payment_due_at IS NULL OR payment_due_at = '')`, reservationPaymentPredicate),
	); err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS idx_reservations_status_hold_expires_at ON reservations(status, seat_hold_expires_at)`)
	return err
}

func (s *reservationStore) migratePaymentIDs(ctx context.Context) error {
	tableSQL, err := s.tableSQL(ctx, "payments")
	if err != nil {
		return err
	}
	if !strings.Contains(tableSQL, "GLOB 'P[0-9]") && !strings.Contains(tableSQL, "id                 TEXT") {
		return nil
	}

	conn, err := s.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()

	if _, err := conn.ExecContext(ctx, `PRAGMA foreign_keys = OFF`); err != nil {
		return err
	}
	defer conn.ExecContext(context.Background(), `PRAGMA foreign_keys = ON`)

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	statements := []string{
		`DROP TABLE IF EXISTS payments_new`,
		`CREATE TABLE payments_new (
			id                 INTEGER PRIMARY KEY AUTOINCREMENT,
			reservation_id     INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
			payment_method_id  TEXT    NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
			amount             INTEGER NOT NULL CHECK (amount >= 0),
			status             TEXT    NOT NULL DEFAULT 'unpaid'
			                        CHECK (status IN ('unpaid', 'paid', 'failed', 'refunded', 'cancelled')),
			paid_at            TEXT,
			payment_due_at     TEXT,
			created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
			updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
		)`,
		`INSERT INTO payments_new
			(id, reservation_id, payment_method_id, amount, status, paid_at, payment_due_at, created_at, updated_at)
		 SELECT CASE
		            WHEN id GLOB 'P[0-9]*' THEN CAST(substr(id, 2) AS INTEGER)
		            WHEN id GLOB '[0-9]*' THEN CAST(id AS INTEGER)
		            ELSE NULL
		        END,
		        COALESCE(
		            (SELECT r.id FROM reservations AS r WHERE r.reservation_no = payments.reservation_id),
		            CASE
		                WHEN reservation_id GLOB '[0-9]*' THEN CAST(reservation_id AS INTEGER)
		                ELSE NULL
		            END
		        ),
		        payment_method_id,
		        amount,
		        status,
		        paid_at,
		        payment_due_at,
		        created_at,
		        updated_at
		   FROM payments`,
		`DROP TABLE payments`,
		`ALTER TABLE payments_new RENAME TO payments`,
		`CREATE INDEX IF NOT EXISTS idx_payments_reservation_id ON payments(reservation_id)`,
	}
	for _, statement := range statements {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return err
		}
	}

	return tx.Commit()
}

// migrateTicketServiceDayPrice adds ticket_types.service_day_price so the
// サービスデー価格 is defined in the database instead of the Go source.
func (s *reservationStore) migrateTicketServiceDayPrice(ctx context.Context) error {
	columns, err := s.tableColumns(ctx, "ticket_types")
	if err != nil {
		return err
	}
	if columns["service_day_price"] {
		return nil
	}
	if _, err := s.db.ExecContext(ctx, `ALTER TABLE ticket_types ADD COLUMN service_day_price INTEGER`); err != nil {
		return err
	}
	_, err = s.db.ExecContext(
		ctx,
		`UPDATE ticket_types SET service_day_price = ? WHERE code IN ('adult', 'university', 'student')`,
		legacyServiceDayPrice,
	)
	return err
}

// migrateScreenTypeSurcharge adds screen_types.surcharge so the 3D 追加料金 is
// defined in the database instead of a hard-coded screen list.
func (s *reservationStore) migrateScreenTypeSurcharge(ctx context.Context) error {
	columns, err := s.tableColumns(ctx, "screen_types")
	if err != nil {
		return err
	}
	if columns["surcharge"] {
		return nil
	}
	if _, err := s.db.ExecContext(ctx, `ALTER TABLE screen_types ADD COLUMN surcharge INTEGER NOT NULL DEFAULT 0`); err != nil {
		return err
	}
	_, err = s.db.ExecContext(
		ctx,
		`UPDATE screen_types SET surcharge = ? WHERE name = '大スクリーン'`,
		legacyScreenSurcharge,
	)
	return err
}

func (s *reservationStore) tableSQL(ctx context.Context, table string) (string, error) {
	var tableSQL string
	err := s.db.QueryRowContext(
		ctx,
		`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`,
		table,
	).Scan(&tableSQL)
	return tableSQL, err
}

func (s *reservationStore) tableColumns(ctx context.Context, table string) (map[string]bool, error) {
	rows, err := s.db.QueryContext(ctx, fmt.Sprintf("PRAGMA table_info(%s)", table))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	columns := map[string]bool{}
	for rows.Next() {
		var (
			cid        int
			name       string
			columnType string
			notNull    int
			defaultVal sql.NullString
			pk         int
		)
		if err := rows.Scan(&cid, &name, &columnType, &notNull, &defaultVal, &pk); err != nil {
			return nil, err
		}
		columns[name] = true
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return columns, nil
}

func (s *reservationStore) expireStaleSeatHolds(ctx context.Context, now string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if err := expireStaleSeatHoldsTx(ctx, tx, now); err != nil {
		return err
	}
	return tx.Commit()
}

func expireStaleSeatHoldsTx(ctx context.Context, tx *sql.Tx, now string) error {
	_, err := tx.ExecContext(
		ctx,
		`DELETE FROM reservation_seats
		  WHERE reservation_detail_id IN (
		      SELECT rd.id
		        FROM reservation_details AS rd
		        JOIN reservations AS r ON r.id = rd.reservation_id
		       WHERE r.status = 'pending'
		         AND r.seat_hold_expires_at IS NOT NULL
		         AND r.seat_hold_expires_at <= ?
		  )`,
		now,
	)
	if err != nil {
		return err
	}

	_, err = tx.ExecContext(
		ctx,
		`UPDATE payments
		    SET status = 'cancelled',
		        updated_at = ?
		  WHERE status = 'unpaid'
		    AND reservation_id IN (
		        SELECT id
		          FROM reservations
		         WHERE status = 'pending'
		           AND seat_hold_expires_at IS NOT NULL
		           AND seat_hold_expires_at <= ?
		    )`,
		now,
		now,
	)
	if err != nil {
		return err
	}

	_, err = tx.ExecContext(
		ctx,
		`UPDATE reservations
		    SET status = 'expired',
		        updated_at = ?
		  WHERE status = 'pending'
		    AND seat_hold_expires_at IS NOT NULL
		    AND seat_hold_expires_at <= ?`,
		now,
		now,
	)
	return err
}

func (s *reservationStore) Availability(ctx context.Context, req reservationCreateRequest) (reservationAvailabilityResponse, error) {
	showtime, err := s.resolveShowtime(ctx, req)
	if err != nil {
		return reservationAvailabilityResponse{}, err
	}

	now := time.Now().UTC().Format(time.RFC3339)
	if err := s.expireStaleSeatHolds(ctx, now); err != nil {
		return reservationAvailabilityResponse{}, err
	}

	// The purchase screen must also exclude seats stopped or removed by admins.
	activeRows, err := s.db.QueryContext(ctx, `SELECT seat_code FROM seats WHERE screen_id = ? AND is_active = 1 ORDER BY seat_code`, showtime.screenID)
	if err != nil {
		return reservationAvailabilityResponse{}, err
	}
	activeSeats := []string{}
	for activeRows.Next() {
		var code string
		if err := activeRows.Scan(&code); err != nil {
			activeRows.Close()
			return reservationAvailabilityResponse{}, err
		}
		activeSeats = append(activeSeats, code)
	}
	err = activeRows.Err()
	activeRows.Close()
	if err != nil {
		return reservationAvailabilityResponse{}, err
	}

	rows, err := s.db.QueryContext(
		ctx,
		`SELECT st.seat_code
		   FROM reservation_seats AS rs
		   JOIN seats AS st ON st.id = rs.seat_id
		   JOIN reservation_details AS rd ON rd.id = rs.reservation_detail_id
		   JOIN reservations AS r ON r.id = rd.reservation_id
		  WHERE rs.schedule_id = ?
		    AND (
		        r.status IN ('confirmed', 'used')
		        OR (r.status = 'pending' AND r.seat_hold_expires_at > ?)
		    )
		  ORDER BY st.seat_code`,
		showtime.id,
		now,
	)
	if err != nil {
		return reservationAvailabilityResponse{}, err
	}
	defer rows.Close()

	reservedSeats := []string{}
	for rows.Next() {
		var seatCode string
		if err := rows.Scan(&seatCode); err != nil {
			return reservationAvailabilityResponse{}, err
		}
		reservedSeats = append(reservedSeats, seatCode)
	}
	if err := rows.Err(); err != nil {
		return reservationAvailabilityResponse{}, err
	}

	return reservationAvailabilityResponse{
		ScheduleID:    strconv.FormatInt(showtime.id, 10),
		ReservedSeats: reservedSeats,
		ActiveSeats:   activeSeats,
	}, nil
}

// SchedulesAvailability returns the seat occupancy of every showtime so the
// schedule page can display 余裕あり / 残りわずか / 販売終了 from live data.
func (s *reservationStore) SchedulesAvailability(ctx context.Context) ([]scheduleAvailabilityItem, error) {
	now := time.Now().UTC().Format(time.RFC3339)
	if err := s.expireStaleSeatHolds(ctx, now); err != nil {
		return nil, err
	}

	rows, err := s.db.QueryContext(
		ctx,
		`SELECT sch.id, sch.movie_id, sch.screen_id, datetime(sch.start_at,'+9 hours'), datetime(sch.end_at,'+9 hours'),
		        (SELECT COUNT(*)
		           FROM seats AS seat
		          WHERE seat.screen_id = sch.screen_id
		            AND seat.is_active = 1) AS capacity,
		        (SELECT COUNT(*)
		           FROM reservation_seats AS rs
		           JOIN reservation_details AS rd ON rd.id = rs.reservation_detail_id
		           JOIN reservations AS r ON r.id = rd.reservation_id
		          WHERE rs.schedule_id = sch.id
		            AND (
		                r.status IN ('confirmed', 'used')
		                OR (r.status = 'pending' AND r.seat_hold_expires_at > ?)
		            )) AS reserved
		   FROM schedules AS sch
		   JOIN screens AS scr ON scr.id = sch.screen_id
		  JOIN movies m ON m.id=sch.movie_id AND m.publication='published' AND m.status='now' WHERE sch.status = 'published' AND unixepoch(sch.end_at) > unixepoch(?)
		  ORDER BY sch.start_at, sch.id`,
		now,
		s.bookingNow().UTC().Format(time.RFC3339),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := []scheduleAvailabilityItem{}
	for rows.Next() {
		var (
			id                 int64
			movieID, screenID  string
			startAt, endAt     string
			capacity, reserved int
		)
		if err := rows.Scan(&id, &movieID, &screenID, &startAt, &endAt, &capacity, &reserved); err != nil {
			return nil, err
		}
		remaining := capacity - reserved
		if remaining < 0 {
			remaining = 0
		}
		items = append(items, scheduleAvailabilityItem{
			ScheduleID: strconv.FormatInt(id, 10),
			MovieID:    trailingInt(movieID),
			Screen:     trailingInt(screenID),
			Date:       dateFromTimestamp(startAt),
			Start:      clockFromTimestamp(startAt),
			End:        clockFromTimestamp(endAt),
			Capacity:   capacity,
			Reserved:   reserved,
			Remaining:  remaining,
			Status:     occupancyStatus(capacity, reserved),
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

// occupancyStatus maps seat occupancy to the schedule page status keys.
// Thresholds are kept in sync with db/seed.sql の占有目標.
func occupancyStatus(capacity, reserved int) string {
	remaining := capacity - reserved
	if capacity <= 0 {
		return "ok"
	}
	if remaining <= 0 {
		return "soldout"
	}
	if remaining*100 <= capacity*15 {
		return "few"
	}
	return "ok"
}

// trailingInt extracts the trailing numeric part of an ID such as "M001" -> 1
// or "SCR012" -> 12, so the schedule page can match its numeric mock data.
func trailingInt(id string) int {
	start := len(id)
	for start > 0 && id[start-1] >= '0' && id[start-1] <= '9' {
		start--
	}
	number, err := strconv.Atoi(id[start:])
	if err != nil {
		return 0
	}
	return number
}

// clockFromTimestamp returns the "HH:MM" portion of "2026-05-23 10:00".
func clockFromTimestamp(value string) string {
	if len(value) >= 16 {
		return value[11:16]
	}
	return value
}

func dateFromTimestamp(value string) string {
	if len(value) >= 10 {
		return value[:10]
	}
	return value
}

func (s *reservationStore) Lookup(ctx context.Context, req reservationLookupRequest) (reservationLookupResponse, error) {
	req = normalizeReservationLookupRequest(req)
	if err := validateReservationLookupRequest(req); err != nil {
		return reservationLookupResponse{}, err
	}

	return s.lookupReservation(ctx, req, 0)
}

// 会員照会は認証済みの会員ID、ゲスト照会は購入時の連絡先で絞り込む。
func (s *reservationStore) lookupReservation(ctx context.Context, req reservationLookupRequest, memberID int64) (reservationLookupResponse, error) {
	if err := s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return reservationLookupResponse{}, err
	}

	var (
		response              reservationLookupResponse
		reservationID         int64
		startAt, endAt        string
		surchargeUnitPrice    int
		paymentMethod, status string
		amount                int
		paymentDueAt          string
	)
	err := s.db.QueryRowContext(
		ctx,
		`SELECT r.id, r.reservation_no, r.status, `+ticketStateSQL+`, r.customer_name, r.customer_email, r.customer_tel,
		        sch.start_at, sch.end_at, m.title, scr.name, r.surcharge_unit_price, r.discount_amount,
		        COALESCE(pm.name, ''), COALESCE(p.status, ''), COALESCE(p.amount, 0), COALESCE(p.payment_due_at, '')
		   FROM reservations AS r
		   JOIN schedules AS sch ON sch.id = r.schedule_id
		   JOIN movies AS m ON m.id = sch.movie_id
		   JOIN screens AS scr ON scr.id = sch.screen_id
		   LEFT JOIN payments AS p ON p.reservation_id = r.id
		   LEFT JOIN payment_methods AS pm ON pm.id = p.payment_method_id
		  WHERE r.reservation_no = ?
		    AND ((? > 0 AND r.member_id = ?) OR
                 (? = 0 AND lower(r.customer_email) = ? AND r.customer_tel = ?))
		  ORDER BY p.created_at DESC
		  LIMIT 1`,
		req.ReservationID,
		memberID, memberID, memberID,
		req.Email,
		req.Tel,
	).Scan(
		&reservationID,
		&response.ReservationID,
		&response.Status, &response.TicketState,
		&response.Customer.Name,
		&response.Customer.Email,
		&response.Customer.Tel,
		&startAt,
		&endAt,
		&response.MovieTitle,
		&response.Screen,
		&surchargeUnitPrice,
		&response.Discount,
		&paymentMethod,
		&status,
		&amount,
		&paymentDueAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return reservationLookupResponse{}, errReservationNotFound
	}
	if err != nil {
		return reservationLookupResponse{}, err
	}

	response.Date = dateFromTimestamp(startAt)
	response.Start = clockFromTimestamp(startAt)
	response.End = clockFromTimestamp(endAt)
	response.Payment = reservationLookupPayment{
		Method: paymentMethod,
		Status: status,
		Amount: amount,
		DueAt:  paymentDueAt,
	}

	seats, err := s.reservationSeatCodes(ctx, reservationID)
	if err != nil {
		return reservationLookupResponse{}, err
	}
	response.Seats = seats

	tickets, err := s.reservationTickets(ctx, reservationID)
	if err != nil {
		return reservationLookupResponse{}, err
	}
	response.Tickets = tickets

	// 追加料金の単価と割引額は、料金マスタの変更に左右されないよう予約作成時に保存した値を使う。
	// 座席数は、期限切れで予約座席が解放された予約でも変わらないよう明細の必要座席数から求める。
	seatUnits, err := s.reservationSeatUnits(ctx, reservationID)
	if err != nil {
		return reservationLookupResponse{}, err
	}
	response.Surcharge = reservationLookupSurcharge{
		UnitPrice: surchargeUnitPrice,
		Units:     seatUnits,
		Amount:    surchargeUnitPrice * seatUnits,
	}

	return response, nil
}

func (s *reservationStore) reservationSeatUnits(ctx context.Context, reservationID int64) (int, error) {
	var units int
	err := s.db.QueryRowContext(
		ctx,
		`SELECT COALESCE(SUM(rd.quantity * tt.required_seat_count), 0)
		   FROM reservation_details AS rd
		   JOIN ticket_types AS tt ON tt.id = rd.ticket_type_id
		  WHERE rd.reservation_id = ?`,
		reservationID,
	).Scan(&units)
	return units, err
}

func (s *reservationStore) PreviewCoupon(ctx context.Context, req couponPreviewRequest) (couponPreviewResponse, error) {
	createReq := normalizeReservationRequest(reservationCreateRequest{
		MovieID:    req.MovieID,
		Screen:     req.Screen,
		Start:      req.Start,
		End:        req.End,
		Date:       req.Date,
		Seats:      req.Seats,
		Tickets:    req.Tickets,
		CouponCode: req.CouponCode,
	})
	if createReq.MovieID == "" || createReq.Screen == "" || createReq.Start == "" {
		return couponPreviewResponse{}, validationError("上映回を指定してください。")
	}
	if createReq.CouponCode == "" {
		return couponPreviewResponse{}, validationError("クーポンコードを入力してください。")
	}
	if len(createReq.CouponCode) > maxCouponCodeLength || !couponCodePattern.MatchString(createReq.CouponCode) {
		return couponPreviewResponse{}, validationError("クーポンコードを正しく入力してください。")
	}

	showtime, err := s.resolveShowtime(ctx, createReq)
	if err != nil {
		return couponPreviewResponse{}, err
	}
	tickets, err := s.resolveTickets(ctx, createReq.Tickets)
	if err != nil {
		return couponPreviewResponse{}, err
	}

	requiredSeatCount := 0
	ticketSubtotal := 0
	for _, ticket := range tickets {
		requiredSeatCount += ticket.requiredSeatCount * ticket.count
		ticketSubtotal += ticket.priceOn(showtime.startAt) * ticket.count
	}
	seatCount := len(createReq.Seats)
	if seatCount == 0 {
		seatCount = requiredSeatCount
	}

	coupon, discount, err := s.resolveCouponInfo(ctx, createReq.CouponCode, showtime.startAt, seatCount, ticketSubtotal)
	if err != nil {
		return couponPreviewResponse{}, err
	}
	return couponPreviewResponse{
		Code:        coupon.code,
		Name:        coupon.name,
		Description: coupon.description,
		Discount:    discount,
	}, nil
}

func (s *reservationStore) reservationSeatCodes(ctx context.Context, reservationID int64) ([]string, error) {
	rows, err := s.db.QueryContext(
		ctx,
		`SELECT st.seat_code
		   FROM reservation_seats AS rs
		   JOIN seats AS st ON st.id = rs.seat_id
		   JOIN reservation_details AS rd ON rd.id = rs.reservation_detail_id
		  WHERE rd.reservation_id = ?
		  ORDER BY st.seat_code`,
		reservationID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	seats := []string{}
	for rows.Next() {
		var seat string
		if err := rows.Scan(&seat); err != nil {
			return nil, err
		}
		seats = append(seats, seat)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return seats, nil
}

func (s *reservationStore) reservationTickets(ctx context.Context, reservationID int64) ([]reservationLookupTicket, error) {
	rows, err := s.db.QueryContext(
		ctx,
		`SELECT tt.code, tt.name, rd.quantity, rd.subtotal
		   FROM reservation_details AS rd
		   JOIN ticket_types AS tt ON tt.id = rd.ticket_type_id
		  WHERE rd.reservation_id = ?
		  ORDER BY tt.display_order, rd.id`,
		reservationID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	tickets := []reservationLookupTicket{}
	for rows.Next() {
		var ticket reservationLookupTicket
		if err := rows.Scan(&ticket.Code, &ticket.Name, &ticket.Count, &ticket.Price); err != nil {
			return nil, err
		}
		if ticket.Count <= 0 {
			ticket.Count = 1
		}
		tickets = append(tickets, ticket)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return tickets, nil
}

func (s *reservationStore) Create(ctx context.Context, req reservationCreateRequest, member *memberResponse, idempotencyKey string) (reservationCreateResponse, error) {
	req = normalizeReservationRequest(req)
	if err := validateReservationRequest(req); err != nil {
		return reservationCreateResponse{}, err
	}
	idempotencyKey, err := normalizeIdempotencyKey(idempotencyKey)
	if err != nil {
		return reservationCreateResponse{}, err
	}
	requestFingerprint, err := reservationRequestFingerprint(req, member)
	if err != nil {
		return reservationCreateResponse{}, err
	}
	if response, found, err := loadIdempotencyResponse(ctx, s.db, idempotencyKey, requestFingerprint); err != nil {
		return reservationCreateResponse{}, err
	} else if found {
		return response, nil
	}

	showtime, err := s.resolveShowtime(ctx, req)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	seats, err := s.resolveSeats(ctx, showtime.screenID, req.Seats)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	tickets, err := s.resolveTickets(ctx, req.Tickets)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	requiredSeatCount := 0
	ticketSubtotal := 0
	for _, ticket := range tickets {
		requiredSeatCount += ticket.requiredSeatCount * ticket.count
		ticketSubtotal += ticket.priceOn(showtime.startAt) * ticket.count
	}
	if requiredSeatCount != len(seats) {
		return reservationCreateResponse{}, validationError("券種の必要座席数と選択座席数が一致していません。")
	}

	paymentMethodID, err := s.resolvePaymentMethod(ctx, req.PaymentMethod)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	couponID, discount, err := s.resolveCoupon(ctx, req.CouponCode, showtime.startAt, len(seats), ticketSubtotal)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	surcharge, err := s.screenSurcharge(ctx, showtime.screenID)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	total := ticketSubtotal + surcharge*len(seats) - discount
	if total < 0 {
		total = 0
	}

	// Serialize bookings for the same showtime inside this server process. The
	// database UNIQUE(schedule_id, seat_id) constraint remains the final guard
	// when more than one server process writes to the same database.
	unlockSchedule := s.lockSchedule(showtime.id)
	defer unlockSchedule()

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return reservationCreateResponse{}, err
	}
	defer tx.Rollback()

	nowTime := time.Now().UTC()
	now := nowTime.Format(time.RFC3339)
	replayedResponse, claimed, err := claimIdempotencyKeyTx(ctx, tx, idempotencyKey, requestFingerprint, now)
	if err != nil {
		return reservationCreateResponse{}, err
	}
	if !claimed {
		return replayedResponse, nil
	}

	// Recheck after the idempotency claim acquires SQLite's write lock: an
	// administrator may have changed/cancelled the showtime during the lookup.
	bookingNow := s.bookingNow()
	var endAtUnix int64
	err = tx.QueryRowContext(ctx, `SELECT unixepoch(end_at) FROM schedules
		WHERE id = ? AND movie_id = ? AND screen_id = ? AND start_at = ? AND status = 'published' AND movie_id IN (SELECT id FROM movies WHERE publication='published' AND status='now')
		AND unixepoch(end_at) > unixepoch(?)`,
		showtime.id, showtime.movieID, showtime.screenID, showtime.startAt, bookingNow.UTC().Format(time.RFC3339)).Scan(&endAtUnix)
	if errors.Is(err, sql.ErrNoRows) {
		return reservationCreateResponse{}, errShowtimeNotFound
	}
	if err != nil {
		return reservationCreateResponse{}, err
	}

	if err := expireStaleSeatHoldsTx(ctx, tx, now); err != nil {
		return reservationCreateResponse{}, err
	}

	if err := ensureSeatsAvailable(ctx, tx, showtime.id, seats, now); err != nil {
		return reservationCreateResponse{}, err
	}

	customer := req.Customer
	var memberID any = nil
	if member != nil {
		memberID = member.ID
		if customer.Name == "" {
			customer.Name = member.Name
		}
		if customer.NameKana == "" {
			customer.NameKana = member.NameKana
		}
		if customer.Email == "" {
			customer.Email = member.Email
		}
		if customer.Tel == "" {
			customer.Tel = member.Tel
		}
	}

	status := "confirmed"
	var seatHoldExpiresAt any = nil
	paymentDueAt := ""
	if req.PaymentMethod == "konbini" {
		status = "pending"
		// 上映終了後は発券できないため、支払期限も上映終了までとする。
		hold := min(reservationSeatHoldDuration, time.Unix(endAtUnix, 0).Sub(bookingNow))
		paymentDueAt = nowTime.Add(hold).Format(time.RFC3339)
		seatHoldExpiresAt = paymentDueAt
	}

	reservationResult, err := tx.ExecContext(
		ctx,
		`INSERT INTO reservations
			(schedule_id, member_id, coupon_id, customer_name, customer_name_kana,
			 customer_email, customer_tel, status, seat_hold_expires_at,
			 surcharge_unit_price, discount_amount, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		showtime.id,
		memberID,
		nullableString(couponID),
		customer.Name,
		customer.NameKana,
		customer.Email,
		customer.Tel,
		status,
		seatHoldExpiresAt,
		surcharge,
		discount,
		now,
		now,
	)
	if err != nil {
		return reservationCreateResponse{}, err
	}
	reservationID, err := reservationResult.LastInsertId()
	if err != nil {
		return reservationCreateResponse{}, err
	}
	var reservationNo string
	if err := tx.QueryRowContext(ctx, `SELECT reservation_no FROM reservations WHERE id = ?`, reservationID).Scan(&reservationNo); err != nil {
		return reservationCreateResponse{}, err
	}

	nextSeat := 0
	for _, ticket := range tickets {
		detailSeatCount := ticket.requiredSeatCount * ticket.count
		detailSeats := seats[nextSeat : nextSeat+detailSeatCount]
		nextSeat += detailSeatCount

		detailResult, err := tx.ExecContext(
			ctx,
			`INSERT INTO reservation_details
				(reservation_id, ticket_type_id, quantity, unit_price, subtotal)
			 VALUES (?, ?, ?, ?, ?)`,
			reservationID,
			ticket.id,
			ticket.count,
			ticket.priceOn(showtime.startAt),
			ticket.priceOn(showtime.startAt)*ticket.count,
		)
		if err != nil {
			return reservationCreateResponse{}, err
		}
		detailID, err := detailResult.LastInsertId()
		if err != nil {
			return reservationCreateResponse{}, err
		}

		for _, seat := range detailSeats {
			_, err = tx.ExecContext(
				ctx,
				`INSERT INTO reservation_seats
					(reservation_detail_id, schedule_id, seat_id, created_at)
				 VALUES (?, ?, ?, ?)`,
				detailID,
				showtime.id,
				seat.id,
				now,
			)
			if err != nil {
				if isUniqueConstraintError(err) {
					return reservationCreateResponse{}, errSeatAlreadyReserved
				}
				return reservationCreateResponse{}, err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO reservation_seat_history(reservation_id,seat_code) VALUES(?,?)`, reservationID, seat.code); err != nil {
				return reservationCreateResponse{}, err
			}
		}
	}

	paymentStatus := "paid"
	var paidAt any = now
	if req.PaymentMethod == "konbini" {
		paymentStatus = "unpaid"
		paidAt = nil
	}
	_, err = tx.ExecContext(
		ctx,
		`INSERT INTO payments
			(reservation_id, payment_method_id, amount, status, paid_at, payment_due_at, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		reservationID,
		paymentMethodID,
		total,
		paymentStatus,
		paidAt,
		seatHoldExpiresAt,
		now,
		now,
	)
	if err != nil {
		return reservationCreateResponse{}, err
	}

	response := reservationCreateResponse{
		ReservationID:  reservationNo,
		ConfirmationNo: reservationNo,
		Amount:         total,
		Status:         status,
		PaymentDueAt:   paymentDueAt,
	}
	if err := completeIdempotencyKeyTx(ctx, tx, idempotencyKey, requestFingerprint, reservationID, response); err != nil {
		return reservationCreateResponse{}, err
	}

	if err := tx.Commit(); err != nil {
		return reservationCreateResponse{}, err
	}

	return response, nil
}

func (s *reservationStore) lockSchedule(scheduleID int64) func() {
	s.scheduleLocksMu.Lock()
	if s.scheduleLocks == nil {
		s.scheduleLocks = make(map[int64]*reservationScheduleLock)
	}
	lock := s.scheduleLocks[scheduleID]
	if lock == nil {
		lock = &reservationScheduleLock{}
		s.scheduleLocks[scheduleID] = lock
	}
	lock.refs++
	s.scheduleLocksMu.Unlock()

	lock.mu.Lock()
	return func() {
		lock.mu.Unlock()

		s.scheduleLocksMu.Lock()
		lock.refs--
		if lock.refs == 0 {
			delete(s.scheduleLocks, scheduleID)
		}
		s.scheduleLocksMu.Unlock()
	}
}

func normalizeIdempotencyKey(value string) (string, error) {
	value = strings.TrimSpace(value)
	if len(value) < minIdempotencyKeyLength || len(value) > maxIdempotencyKeyLength {
		return "", validationError("Idempotency-Keyは16文字以上128文字以内で指定してください。")
	}
	for i := 0; i < len(value); i++ {
		char := value[i]
		if (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') || char == '-' || char == '_' || char == '.' || char == ':' {
			continue
		}
		return "", validationError("Idempotency-Keyの形式が正しくありません。")
	}
	return value, nil
}

func reservationRequestFingerprint(req reservationCreateRequest, member *memberResponse) (string, error) {
	memberID := int64(0)
	if member != nil {
		memberID = member.ID
	}
	payload := struct {
		Request  reservationCreateRequest `json:"request"`
		MemberID int64                    `json:"memberId,omitempty"`
	}{
		Request:  req,
		MemberID: memberID,
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(encoded)
	return hex.EncodeToString(digest[:]), nil
}

func loadIdempotencyResponse(
	ctx context.Context,
	queryer idempotencyQueryRower,
	idempotencyKey string,
	requestFingerprint string,
) (reservationCreateResponse, bool, error) {
	var (
		storedFingerprint string
		reservationNo     sql.NullString
		amount            sql.NullInt64
		status            sql.NullString
		paymentDueAt      string
	)
	err := queryer.QueryRowContext(
		ctx,
		`SELECT request_fingerprint, response_reservation_no, response_amount, response_status,
		        COALESCE((SELECT p.payment_due_at
		                    FROM payments AS p
		                   WHERE p.reservation_id = reservation_idempotency_keys.reservation_id
		                   ORDER BY p.id
		                   LIMIT 1), '')
		   FROM reservation_idempotency_keys
		  WHERE idempotency_key = ?`,
		idempotencyKey,
	).Scan(&storedFingerprint, &reservationNo, &amount, &status, &paymentDueAt)
	if errors.Is(err, sql.ErrNoRows) {
		return reservationCreateResponse{}, false, nil
	}
	if err != nil {
		return reservationCreateResponse{}, false, err
	}
	if storedFingerprint != requestFingerprint {
		return reservationCreateResponse{}, false, errIdempotencyConflict
	}
	if !reservationNo.Valid || reservationNo.String == "" || !amount.Valid || !status.Valid || status.String == "" {
		return reservationCreateResponse{}, false, errors.New("idempotency response is incomplete")
	}
	return reservationCreateResponse{
		ReservationID:  reservationNo.String,
		ConfirmationNo: reservationNo.String,
		Amount:         int(amount.Int64),
		Status:         status.String,
		PaymentDueAt:   paymentDueAt,
		Replayed:       true,
	}, true, nil
}

func claimIdempotencyKeyTx(
	ctx context.Context,
	tx *sql.Tx,
	idempotencyKey string,
	requestFingerprint string,
	now string,
) (reservationCreateResponse, bool, error) {
	result, err := tx.ExecContext(
		ctx,
		`INSERT INTO reservation_idempotency_keys
			(idempotency_key, request_fingerprint, created_at)
		 VALUES (?, ?, ?)
		 ON CONFLICT(idempotency_key) DO NOTHING`,
		idempotencyKey,
		requestFingerprint,
		now,
	)
	if err != nil {
		return reservationCreateResponse{}, false, err
	}
	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return reservationCreateResponse{}, false, err
	}
	if rowsAffected == 1 {
		return reservationCreateResponse{}, true, nil
	}

	response, found, err := loadIdempotencyResponse(ctx, tx, idempotencyKey, requestFingerprint)
	if err != nil {
		return reservationCreateResponse{}, false, err
	}
	if !found {
		return reservationCreateResponse{}, false, errors.New("idempotency key exists without a response")
	}
	return response, false, nil
}

func completeIdempotencyKeyTx(
	ctx context.Context,
	tx *sql.Tx,
	idempotencyKey string,
	requestFingerprint string,
	reservationID int64,
	response reservationCreateResponse,
) error {
	result, err := tx.ExecContext(
		ctx,
		`UPDATE reservation_idempotency_keys
		    SET reservation_id = ?,
		        response_reservation_no = ?,
		        response_amount = ?,
		        response_status = ?
		  WHERE idempotency_key = ?
		    AND request_fingerprint = ?
		    AND reservation_id IS NULL`,
		reservationID,
		response.ReservationID,
		response.Amount,
		response.Status,
		idempotencyKey,
		requestFingerprint,
	)
	if err != nil {
		return err
	}
	rowsAffected, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rowsAffected != 1 {
		return errors.New("failed to complete idempotency key")
	}
	return nil
}

func (s *reservationStore) resolveShowtime(ctx context.Context, req reservationCreateRequest) (resolvedShowtime, error) {
	movieID, err := normalizeMovieID(req.MovieID)
	if err != nil {
		return resolvedShowtime{}, err
	}
	screenID, err := normalizeScreenID(req.Screen)
	if err != nil {
		return resolvedShowtime{}, err
	}
	startTime := normalizeClock(req.Start)
	if startTime == "" {
		return resolvedShowtime{}, validationError("上映開始時刻を指定してください。")
	}
	date := strings.TrimSpace(req.Date)
	if !reservationDatePattern.MatchString(date) {
		return resolvedShowtime{}, validationError("鑑賞日を指定してください。")
	}

	// 日付まで一致させないと、同じ開始時刻の別日程を取り違えて予約してしまう。
	var showtime resolvedShowtime
	err = s.db.QueryRowContext(
		ctx,
		`SELECT id, movie_id, screen_id, start_at
		   FROM schedules
		  WHERE movie_id = ?
		    AND screen_id = ?
		    AND date(start_at,'+9 hours') = ?
		    AND strftime('%H:%M',start_at,'+9 hours') = ?
		    AND status = 'published' AND movie_id IN (SELECT id FROM movies WHERE publication='published' AND status='now')
		    AND unixepoch(end_at) > unixepoch(?)
		  LIMIT 1`,
		movieID,
		screenID,
		date,
		startTime,
		s.bookingNow().UTC().Format(time.RFC3339),
	).Scan(&showtime.id, &showtime.movieID, &showtime.screenID, &showtime.startAt)
	if errors.Is(err, sql.ErrNoRows) {
		return resolvedShowtime{}, errShowtimeNotFound
	}
	if err != nil {
		return resolvedShowtime{}, err
	}
	return showtime, nil
}

func (s *reservationStore) resolveSeats(ctx context.Context, screenID string, seatCodes []string) ([]resolvedSeat, error) {
	if len(seatCodes) == 0 {
		return nil, validationError("座席を選択してください。")
	}

	seats := make([]resolvedSeat, 0, len(seatCodes))
	for _, seatCode := range seatCodes {
		var seat resolvedSeat
		err := s.db.QueryRowContext(
			ctx,
			`SELECT id, seat_code
			   FROM seats
			  WHERE screen_id = ?
			    AND seat_code = ?
			    AND is_active = 1`,
			screenID,
			seatCode,
		).Scan(&seat.id, &seat.code)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: %s", errSeatNotFound, seatCode)
		}
		if err != nil {
			return nil, err
		}
		seats = append(seats, seat)
	}

	return seats, nil
}

func (s *reservationStore) resolveTickets(ctx context.Context, requested map[string]int) ([]resolvedTicket, error) {
	tickets := []resolvedTicket{}
	for code, count := range requested {
		code = strings.TrimSpace(strings.ToLower(code))
		if code == "" || count <= 0 {
			continue
		}

		var ticket resolvedTicket
		err := s.db.QueryRowContext(
			ctx,
			`SELECT id, code, price, COALESCE(service_day_price, 0), required_seat_count
			   FROM ticket_types
			  WHERE code = ?
			    AND is_active = 1`,
			code,
		).Scan(&ticket.id, &ticket.code, &ticket.price, &ticket.serviceDayPrice, &ticket.requiredSeatCount)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: %s", errTicketTypeNotFound, code)
		}
		if err != nil {
			return nil, err
		}
		ticket.count = count
		tickets = append(tickets, ticket)
	}

	if len(tickets) == 0 {
		return nil, validationError("券種を選択してください。")
	}
	sort.Slice(tickets, func(i, j int) bool {
		return tickets[i].id < tickets[j].id
	})
	return tickets, nil
}

func (s *reservationStore) resolvePaymentMethod(ctx context.Context, code string) (string, error) {
	code = strings.TrimSpace(strings.ToLower(code))
	if code == "" {
		return "", validationError("支払方法を選択してください。")
	}

	var id string
	err := s.db.QueryRowContext(
		ctx,
		`SELECT id FROM payment_methods WHERE code = ? AND is_active = 1`,
		code,
	).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("%w: %s", errPaymentMethodNotFound, code)
	}
	if err != nil {
		return "", err
	}
	return id, nil
}

func (s *reservationStore) resolveCoupon(ctx context.Context, code string, startAt string, seatCount int, subtotal int) (string, int, error) {
	coupon, discount, err := s.resolveCouponInfo(ctx, code, startAt, seatCount, subtotal)
	if err != nil {
		return "", 0, err
	}
	return coupon.id, discount, nil
}

func (s *reservationStore) resolveCouponInfo(ctx context.Context, code string, startAt string, seatCount int, subtotal int) (resolvedCoupon, int, error) {
	code = strings.TrimSpace(strings.ToUpper(code))
	if code == "" {
		return resolvedCoupon{}, 0, nil
	}

	var coupon resolvedCoupon
	err := s.db.QueryRowContext(
		ctx,
		`SELECT id, code, rule_code, name, COALESCE(description, ''), discount_amount
		   FROM coupons
		  WHERE code = ?
		    AND is_active = 1`,
		code,
	).Scan(&coupon.id, &coupon.code, &coupon.ruleCode, &coupon.name, &coupon.description, &coupon.discountAmount)
	if errors.Is(err, sql.ErrNoRows) {
		return resolvedCoupon{}, 0, validationError("このクーポンコードは利用できません。")
	}
	if err != nil {
		return resolvedCoupon{}, 0, err
	}

	switch coupon.ruleCode {
	case "late_show":
		if showtimeHour(startAt) < 20 {
			return resolvedCoupon{}, 0, validationError("この上映回ではレイトショー割引を利用できません。")
		}
	case "group":
		if seatCount < 4 {
			return resolvedCoupon{}, 0, validationError("グループ割引は4席以上で利用できます。")
		}
	}

	return coupon, couponDiscount(coupon.discountAmount, seatCount, subtotal), nil
}

// couponDiscount は1席あたりの割引額に座席数を掛け、券種の小計を上限にした割引額を返す。
func couponDiscount(discountPerSeat int, seatCount int, subtotal int) int {
	discount := discountPerSeat * seatCount
	if discount > subtotal {
		discount = subtotal
	}
	return discount
}

func ensureSeatsAvailable(ctx context.Context, tx *sql.Tx, scheduleID int64, seats []resolvedSeat, now string) error {
	for _, seat := range seats {
		var active int
		if err := tx.QueryRowContext(ctx, `SELECT is_active FROM seats WHERE id = ?`, seat.id).Scan(&active); err != nil {
			return err
		}
		if active != 1 {
			return errSeatNotFound
		}
		var code string
		err := tx.QueryRowContext(
			ctx,
			`SELECT st.seat_code
			   FROM reservation_seats AS rs
			   JOIN seats AS st ON st.id = rs.seat_id
			   JOIN reservation_details AS rd ON rd.id = rs.reservation_detail_id
			   JOIN reservations AS r ON r.id = rd.reservation_id
			  WHERE rs.schedule_id = ?
			    AND rs.seat_id = ?
			    AND (
			        r.status IN ('confirmed', 'used')
			        OR (r.status = 'pending' AND r.seat_hold_expires_at > ?)
			    )
			  LIMIT 1`,
			scheduleID,
			seat.id,
			now,
		).Scan(&code)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		return fmt.Errorf("%w: %s", errSeatAlreadyReserved, code)
	}
	return nil
}

func normalizeReservationRequest(req reservationCreateRequest) reservationCreateRequest {
	req.MovieID = strings.TrimSpace(req.MovieID)
	req.Screen = strings.TrimSpace(req.Screen)
	req.Start = normalizeClock(req.Start)
	req.End = normalizeClock(req.End)
	req.Date = strings.TrimSpace(req.Date)
	req.CouponCode = strings.TrimSpace(strings.ToUpper(req.CouponCode))
	req.PaymentMethod = strings.TrimSpace(strings.ToLower(req.PaymentMethod))
	req.Customer.Name = strings.TrimSpace(req.Customer.Name)
	req.Customer.NameKana = strings.TrimSpace(req.Customer.NameKana)
	req.Customer.Email = strings.ToLower(strings.TrimSpace(req.Customer.Email))
	req.Customer.Tel = strings.TrimSpace(req.Customer.Tel)

	seenSeats := map[string]bool{}
	normalizedSeats := []string{}
	for _, seat := range req.Seats {
		seat = strings.ToUpper(strings.TrimSpace(seat))
		if seat == "" || seenSeats[seat] {
			continue
		}
		seenSeats[seat] = true
		normalizedSeats = append(normalizedSeats, seat)
	}
	req.Seats = normalizedSeats
	return req
}

func normalizeReservationLookupRequest(req reservationLookupRequest) reservationLookupRequest {
	if strings.TrimSpace(req.ReservationID) == "" {
		req.ReservationID = req.ConfirmationNo
	}
	req.ReservationID = strings.ToUpper(strings.TrimSpace(req.ReservationID))
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	req.Tel = strings.TrimSpace(req.Tel)
	return req
}

func validateReservationRequest(req reservationCreateRequest) error {
	if req.MovieID == "" || req.Screen == "" || req.Start == "" {
		return validationError("上映回を指定してください。")
	}
	if !reservationDatePattern.MatchString(req.Date) {
		return validationError("鑑賞日を YYYY-MM-DD 形式で指定してください。")
	}
	if req.Customer.Name == "" {
		return validationError("購入者氏名を入力してください。")
	}
	if req.Customer.NameKana == "" {
		return validationError("購入者氏名（かな）を入力してください。")
	}
	if exceedsRunes(req.Customer.Name, maxPersonNameRunes) {
		return validationError("購入者氏名は40文字以内で入力してください。")
	}
	if exceedsRunes(req.Customer.NameKana, maxPersonKanaRunes) {
		return validationError("購入者氏名（かな）は60文字以内で入力してください。")
	}
	if hasControlChars(req.Customer.Name) || hasControlChars(req.Customer.NameKana) {
		return validationError("購入者氏名を正しく入力してください。")
	}
	if !validEmailAddress(req.Customer.Email) {
		return validationError("メールアドレスを正しく入力してください。")
	}
	if !memberPhonePattern.MatchString(req.Customer.Tel) {
		return validationError("電話番号をハイフンなしで入力してください。")
	}
	if req.PaymentMethod == "" {
		return validationError("支払方法を選択してください。")
	}
	if len(req.PaymentMethod) > maxPaymentMethodLength || hasControlChars(req.PaymentMethod) {
		return validationError("支払方法を正しく指定してください。")
	}
	if req.CouponCode != "" {
		if len(req.CouponCode) > maxCouponCodeLength || !couponCodePattern.MatchString(req.CouponCode) {
			return validationError("クーポンコードを正しく入力してください。")
		}
	}
	if len(req.Tickets) > maxTicketTypeCount {
		return validationError("券種の指定数が多すぎます。")
	}
	for code, count := range req.Tickets {
		if len(code) > 32 || hasControlChars(code) {
			return validationError("券種を正しく指定してください。")
		}
		if count < 0 || count > 6 {
			return validationError("券種の枚数を正しく指定してください。")
		}
	}
	if len(req.Seats) == 0 {
		return validationError("座席を選択してください。")
	}
	if len(req.Seats) > 6 {
		return validationError("一度に予約できる座席は6席までです。")
	}
	for _, seat := range req.Seats {
		if len(seat) > maxSeatCodeLength || hasControlChars(seat) {
			return validationError("座席を正しく指定してください。")
		}
	}
	return nil
}

func validateReservationLookupRequest(req reservationLookupRequest) error {
	if !validReservationNo(req.ReservationID) {
		return validationError("予約番号を正しく入力してください。")
	}
	if !validEmailAddress(req.Email) {
		return validationError("メールアドレスを正しく入力してください。")
	}
	if !memberPhonePattern.MatchString(req.Tel) {
		return validationError("電話番号をハイフンなしで入力してください。")
	}
	return nil
}

func validReservationNo(value string) bool {
	if len(value) != 11 || hasControlChars(value) || !strings.HasPrefix(value, "R") {
		return false
	}
	for _, r := range value[1:] {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func normalizeMovieID(value string) (string, error) {
	value = strings.TrimSpace(strings.ToUpper(value))
	if value == "" {
		return "", validationError("作品IDを指定してください。")
	}
	if strings.HasPrefix(value, "M") {
		return value, nil
	}
	number, err := strconv.Atoi(value)
	if err != nil || number <= 0 {
		return "", validationError("作品IDを正しく指定してください。")
	}
	return fmt.Sprintf("M%03d", number), nil
}

func normalizeScreenID(value string) (string, error) {
	value = strings.TrimSpace(strings.ToUpper(value))
	if value == "" {
		return "", validationError("スクリーンIDを指定してください。")
	}
	if strings.HasPrefix(value, "SCR") {
		return value, nil
	}
	number, err := strconv.Atoi(value)
	if err != nil || number <= 0 {
		return "", validationError("スクリーンIDを正しく指定してください。")
	}
	return fmt.Sprintf("SCR%03d", number), nil
}

func normalizeClock(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	parts := strings.Split(value, ":")
	if len(parts) < 2 {
		return value
	}
	hour, errHour := strconv.Atoi(parts[0])
	minute, errMinute := strconv.Atoi(parts[1])
	if errHour != nil || errMinute != nil {
		return value
	}
	return fmt.Sprintf("%02d:%02d", hour, minute)
}

// isServiceDay reports whether the showtime is on the 13th (呪いのサービスデー).
// 判定は解決済みの上映回の開始日時から行う。リクエストの文字列では判定しない。
func isServiceDay(startAt string) bool {
	date := dateFromTimestamp(startAt)
	if len(date) != 10 {
		return false
	}
	return date[8:10] == "13"
}

// screenSurcharge returns the per-seat surcharge of the screen (3D 追加料金).
// 金額は screen_types.surcharge から引く。
func (s *reservationStore) screenSurcharge(ctx context.Context, screenID string) (int, error) {
	var surcharge int
	err := s.db.QueryRowContext(
		ctx,
		`SELECT COALESCE(st.surcharge, 0)
		   FROM screens AS scr
		   JOIN screen_types AS st ON st.id = scr.screen_type_id
		  WHERE scr.id = ?`,
		screenID,
	).Scan(&surcharge)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return surcharge, nil
}

func showtimeHour(startAt string) int {
	clock := startAt
	if len(startAt) >= 16 {
		clock = startAt[11:16]
	}
	parts := strings.Split(clock, ":")
	if len(parts) == 0 {
		return 0
	}
	hour, _ := strconv.Atoi(parts[0])
	return hour
}

func nullableString(value string) any {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return value
}
