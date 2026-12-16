package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// チケット発券（四次開発）。
// 発券は ticket_issues に1件ずつ記録し、有効な発券は予約ごとに常に1件だけにする。
// 再発券すると以前の発券は voided になり、古いQRコードは照合で無効と判定される。
// PDF はブラウザ側（仮想プリンタ）で作るので、サーバーは券面に載せる情報とQRの値だけ返す。

const (
	ticketChannelMember = "member"
	ticketChannelGuest  = "guest"
	ticketChannelAdmin  = "admin"

	ticketQRPrefix       = "HALCINEMA-TICKET"
	maxTicketReasonRunes = 100
)

var (
	errTicketChanged     = errors.New("ticket changed")
	errTicketNotIssuable = errors.New("ticket not issuable")
	errTicketNotFound    = errors.New("ticket not found")
	errTicketVoided      = errors.New("ticket voided")
)

type ticketIssue struct {
	IssueNo    string `json:"issueNo"`
	IssueType  string `json:"issueType"`
	Channel    string `json:"channel,omitempty"`
	IssuedBy   string `json:"issuedBy,omitempty"`
	Reason     string `json:"reason,omitempty"`
	VoidedBy   string `json:"voidedBy,omitempty"`
	VoidReason string `json:"voidReason,omitempty"`
	Status     string `json:"status"`
	IssuedAt   string `json:"issuedAt"`
	VoidedAt   string `json:"voidedAt,omitempty"`
	QRPayload  string `json:"qrPayload,omitempty"`
}

type ticketView struct {
	SeatReissued map[string]bool   `json:"seatReissued,omitempty"`
	SeatTypes    map[string]string `json:"seatTypes"`
	SeatIssues   map[string]string `json:"seatIssues"`
	SeatIssuedAt map[string]string `json:"seatIssuedAt"`

	SeatQR        map[string]string         `json:"seatQR,omitempty"`
	Admitted      map[string]bool           `json:"admitted,omitempty"`
	ReservationNo string                    `json:"reservationNo"`
	Status        string                    `json:"status"`
	MovieTitle    string                    `json:"movieTitle"`
	Date          string                    `json:"date"`
	Start         string                    `json:"start"`
	End           string                    `json:"end"`
	Screen        string                    `json:"screen"`
	Seats         []string                  `json:"seats"`
	Tickets       []reservationLookupTicket `json:"tickets"`
	CustomerName  string                    `json:"customerName"`
	PaymentMethod string                    `json:"paymentMethod"`
	PaymentStatus string                    `json:"paymentStatus"`
	Amount        int                       `json:"amount"`
	Issuable      bool                      `json:"issuable"`
	Issue         *ticketIssue              `json:"issue"`
	History       []ticketIssue             `json:"history,omitempty"`
}

type ticketAdminListItem struct {
	ReservationNo string `json:"reservationNo"`
	Status        string `json:"status"`
	CustomerName  string `json:"customerName"`
	MovieTitle    string `json:"movieTitle"`
	Screen        string `json:"screen"`
	StartAt       string `json:"startAt"`
	PaymentStatus string `json:"paymentStatus"`
	TicketStatus  string `json:"ticketStatus"` // none | issued | reissued | voided
	IssueCount    int    `json:"issueCount"`
	LastIssuedAt  string `json:"lastIssuedAt"`
}

type ticketVerifyResult struct {
	Seat    string      `json:"seat,omitempty"`
	Valid   bool        `json:"valid"`
	Message string      `json:"message"`
	Ticket  *ticketView `json:"ticket,omitempty"`
}

type ticketIssueRequest struct {
	ExpectedIssueNo string   `json:"expectedIssueNo"`
	Seats           []string `json:"seats"`
	Reason          string   `json:"reason"`
}

type ticketVerifyRequest struct {
	Payload string `json:"payload"`
}

func (s *reservationStore) migrateTicketIssues(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS ticket_issues (
		id             INTEGER PRIMARY KEY AUTOINCREMENT,
		issue_no       TEXT    GENERATED ALWAYS AS ('T' || printf('%010d', id)) STORED UNIQUE,
		reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
		issue_type     TEXT    NOT NULL CHECK (issue_type IN ('issue', 'reissue')),
		channel        TEXT    NOT NULL CHECK (channel IN ('member', 'guest', 'admin')),
		admin_id       INTEGER,
		reason         TEXT    NOT NULL DEFAULT '',
		qr_token       TEXT    NOT NULL UNIQUE,
		status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
		issued_at      TEXT    NOT NULL,
		voided_at      TEXT
	)`)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `CREATE UNIQUE INDEX IF NOT EXISTS idx_ticket_issues_active
		ON ticket_issues(reservation_id) WHERE status = 'active'`)
	if err != nil {
		return err
	}
	if _, err = s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS ticket_voids (
    issue_id INTEGER PRIMARY KEY REFERENCES ticket_issues(id) ON DELETE CASCADE,
    admin_id INTEGER NOT NULL,
    reason TEXT NOT NULL
);`); err != nil {
		return err
	}
	if _, err = s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS ticket_admissions (
    reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    seat_code TEXT NOT NULL,
    issue_no TEXT NOT NULL,
    admin_id INTEGER NOT NULL,
    admitted_at TEXT NOT NULL,
    PRIMARY KEY(reservation_id,seat_code)
);`); err != nil {
		return err
	}
	if _, err = s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS ticket_seat_sources (
    issue_id INTEGER NOT NULL REFERENCES ticket_issues(id) ON DELETE CASCADE,
    seat_code TEXT NOT NULL,
    source_id INTEGER NOT NULL REFERENCES ticket_issues(id) ON DELETE CASCADE,
    PRIMARY KEY(issue_id,seat_code)
);`); err != nil {
		return err
	}
	if err := s.migrateAdmissionHistory(ctx); err != nil {
		return err
	}
	// 一覧の発券回数・最終発券日時の集計用（全履歴が対象）。
	_, err = s.db.ExecContext(ctx, `CREATE INDEX IF NOT EXISTS idx_ticket_issues_reservation
		ON ticket_issues(reservation_id, issued_at)`)
	return err
}

// ticketIssuableStatus は券面を出せる予約状態か。used は表示のみ許可し、新規発券はさせない。
func ticketIssuableStatus(status string) bool {
	return status == "confirmed"
}

// ---- お客様側 ----

// MemberTicket は会員本人の予約について、有効な発券を返す。未発券なら初回発券する。
func (s *reservationStore) MemberTicket(ctx context.Context, memberID int64, no string) (ticketView, error) {
	no = strings.ToUpper(strings.TrimSpace(no))
	if !validReservationNo(no) {
		return ticketView{}, validationError("予約番号を確認してください。")
	}
	var id int64
	err := s.db.QueryRowContext(ctx, `SELECT id FROM reservations WHERE reservation_no = ? AND member_id = ?`, no, memberID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return ticketView{}, errReservationNotFound
	}
	if err != nil {
		return ticketView{}, err
	}
	return s.customerTicket(ctx, id, ticketChannelMember)
}

// GuestTicket は予約照会と同じ本人確認（予約番号・メール・電話）で発券する。
func (s *reservationStore) GuestTicket(ctx context.Context, req reservationLookupRequest) (ticketView, error) {
	req = normalizeReservationLookupRequest(req)
	if err := validateReservationLookupRequest(req); err != nil {
		return ticketView{}, err
	}
	var id int64
	err := s.db.QueryRowContext(ctx, `SELECT id FROM reservations WHERE reservation_no = ? AND lower(customer_email) = ? AND customer_tel = ?`,
		req.ReservationID, req.Email, req.Tel).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return ticketView{}, errReservationNotFound
	}
	if err != nil {
		return ticketView{}, err
	}
	return s.customerTicket(ctx, id, ticketChannelGuest)
}

func (s *reservationStore) customerTicket(ctx context.Context, id int64, channel string) (ticketView, error) {
	if err := s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return ticketView{}, err
	}
	view, err := s.ticketView(ctx, id, false)
	if err != nil {
		return view, err
	}
	if !view.Issuable {
		return ticketView{}, errTicketNotIssuable
	}
	if view.Issue != nil {
		return view, nil
	}
	if _, err := s.issueTicket(ctx, id, channel, 0, nil); err != nil {
		return ticketView{}, err
	}
	return s.ticketView(ctx, id, false)
}

// ---- 管理者側 ----

type ticketPage struct {
	Items []ticketAdminListItem `json:"items"`
	Total int                   `json:"total"`
	Page  int                   `json:"page"`
	Pages int                   `json:"pages"`
}

func (s *reservationStore) AdminTickets(ctx context.Context, query, ticketStatus, date string, page int) (ticketPage, error) {
	const size = 20
	result := ticketPage{Items: []ticketAdminListItem{}}
	if page < 1 {
		return result, validationError("ページ番号が正しくありません。")
	}
	if date != "" {
		if _, err := time.Parse("2006-01-02", date); err != nil {
			return result, validationError("上映日が正しくありません。")
		}
	}
	query = strings.TrimSpace(query)
	if exceedsRunes(query, 100) {
		return result, validationError("検索語が長すぎます。")
	}
	if ticketStatus != "" && ticketStatus != "none" && ticketStatus != "issued" && ticketStatus != "reissued" && ticketStatus != "voided" {
		return result, validationError("発券状態を確認してください。")
	}
	if err := s.expireStaleSeatHolds(ctx, time.Now().UTC().Format(time.RFC3339)); err != nil {
		return result, err
	}
	like := "%" + query + "%"
	filtered := ` FROM (
		SELECT r.reservation_no, r.status, r.customer_name, m.title, scr.name, sch.start_at,
		       COALESCE((SELECT status FROM payments WHERE reservation_id = r.id ORDER BY id DESC LIMIT 1), ''),
		       (SELECT COUNT(*) FROM ticket_issues ti WHERE ti.reservation_id = r.id) AS issue_count,
		       COALESCE((SELECT MAX(issued_at) FROM ticket_issues ti WHERE ti.reservation_id = r.id), ''),
		       EXISTS(SELECT 1 FROM ticket_issues ti WHERE ti.reservation_id = r.id AND ti.status = 'active') AS has_active,
		       r.created_at AS created_at, r.id AS rid
		  FROM reservations r
		  JOIN schedules sch ON sch.id = r.schedule_id
		  JOIN movies m ON m.id = sch.movie_id
		  JOIN screens scr ON scr.id = sch.screen_id
		 WHERE r.status IN ('confirmed', 'used')
		   AND (?='' OR date(sch.start_at,'+9 hours')=?) AND (? = '' OR r.reservation_no LIKE ? OR r.customer_name LIKE ? OR r.customer_email LIKE ? OR r.customer_tel LIKE ?
		        OR EXISTS(SELECT 1 FROM ticket_issues ti WHERE ti.reservation_id = r.id AND ti.issue_no LIKE ?))
		) WHERE (? = ''
		     OR (? = 'none' AND issue_count = 0)
		     OR (? = 'voided' AND has_active = 0 AND issue_count > 0)
		     OR (? = 'issued' AND has_active = 1 AND issue_count = 1)
		     OR (? = 'reissued' AND has_active = 1 AND issue_count > 1))
`
	args := []any{date, date, query, like, like, like, like, like, ticketStatus, ticketStatus, ticketStatus, ticketStatus, ticketStatus}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*)"+filtered, args...).Scan(&result.Total); err != nil {
		return result, err
	}
	result.Pages = max(1, (result.Total+size-1)/size)
	result.Page = min(page, result.Pages)
	rows, err := tx.QueryContext(ctx, "SELECT *"+filtered+" ORDER BY created_at DESC,rid DESC LIMIT ? OFFSET ?", append(args, size, (result.Page-1)*size)...)
	if err != nil {
		return result, err
	}
	defer rows.Close()

	for rows.Next() {
		var item ticketAdminListItem
		var hasActive bool
		var createdAt string
		var rid int64
		if err := rows.Scan(&item.ReservationNo, &item.Status, &item.CustomerName, &item.MovieTitle, &item.Screen, &item.StartAt,
			&item.PaymentStatus, &item.IssueCount, &item.LastIssuedAt, &hasActive, &createdAt, &rid); err != nil {
			return result, err
		}
		switch {
		case item.IssueCount == 0:
			item.TicketStatus = "none"
		case !hasActive:
			item.TicketStatus = "voided"
		case item.IssueCount > 1:
			item.TicketStatus = "reissued"
		default:
			item.TicketStatus = "issued"
		}
		result.Items = append(result.Items, item)
	}
	return result, rows.Err()
}

func (s *reservationStore) AdminTicket(ctx context.Context, no string) (ticketView, error) {
	id, err := s.reservationIDByNo(ctx, no)
	if err != nil {
		return ticketView{}, err
	}
	return s.ticketView(ctx, id, true)
}

// AdminIssueTicket は窓口からの発券。発券履歴が1件でもあれば（取消後も含めて）理由必須の再発券として扱う。
func (s *reservationStore) AdminIssueTicket(ctx context.Context, no string, adminID int64, req ticketIssueRequest) (ticketView, error) {
	reason := strings.TrimSpace(req.Reason)
	if exceedsRunes(reason, maxTicketReasonRunes) || hasControlChars(reason) {
		return ticketView{}, validationError("理由は100文字以内で入力してください。")
	}
	id, err := s.reservationIDByNo(ctx, no)
	if err != nil {
		return ticketView{}, err
	}
	view, err := s.ticketView(ctx, id, true)
	if err != nil {
		return view, err
	}
	if !view.Issuable {
		return view, errTicketNotIssuable
	}
	if len(view.History) > 0 && reason == "" {
		return ticketView{}, validationError("再発券の理由を入力してください。")
	}
	req.Reason = reason
	number, err := s.issueTicket(ctx, id, ticketChannelAdmin, adminID, &req)
	if err != nil {
		return ticketView{}, err
	}
	updated, err := s.ticketView(ctx, id, true)
	if err == nil && (updated.Issue == nil || updated.Issue.IssueNo != number) {
		return ticketView{}, errTicketChanged
	}
	return updated, err
}

// AdminVoidTicket は有効な発券を取り消す（QRコードを無効にする）。
func (s *reservationStore) AdminVoidTicket(ctx context.Context, no, issueNo string, adminID int64, reason string) (ticketView, error) {
	reason = strings.TrimSpace(reason)
	if adminID <= 0 || issueNo == "" || reason == "" || exceedsRunes(reason, maxTicketReasonRunes) || hasControlChars(reason) {
		return ticketView{}, validationError("取消対象と取消理由（100文字以内）を指定してください。")
	}
	id, err := s.reservationIDByNo(ctx, no)
	if err != nil {
		return ticketView{}, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return ticketView{}, err
	}
	defer tx.Rollback()
	var issueID int64
	err = tx.QueryRowContext(ctx, `UPDATE ticket_issues SET status='voided',voided_at=? WHERE reservation_id=? AND issue_no=? AND status='active' AND EXISTS(SELECT 1 FROM reservations WHERE id=? AND status='confirmed') RETURNING id`, time.Now().UTC().Format(time.RFC3339), id, issueNo, id).Scan(&issueID)
	if errors.Is(err, sql.ErrNoRows) {
		return ticketView{}, errTicketNotFound
	}
	if err != nil {
		return ticketView{}, err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO ticket_voids(issue_id,admin_id,reason) VALUES(?,?,?)`, issueID, adminID, reason); err != nil {
		return ticketView{}, err
	}
	if err = tx.Commit(); err != nil {
		return ticketView{}, err
	}
	return s.ticketView(ctx, id, true)
}

// VerifyTicket はQRコードの値を照合する。発券番号とトークンの両方が有効な発券と一致したときだけ有効。
func (s *reservationStore) VerifyTicket(ctx context.Context, payload string) (ticketVerifyResult, error) {
	parts := strings.Split(strings.TrimSpace(payload), ":")
	if len(parts) != 3 || parts[0] != ticketQRPrefix || len(parts[1]) != 11 || len(parts[2]) == 0 || len(parts[2]) > 64 {
		return ticketVerifyResult{Valid: false, Message: "HALシネマのチケットQRコードではありません。"}, nil
	}
	var reservationID int64
	var token string
	err := s.db.QueryRowContext(ctx, `SELECT reservation_id, qr_token FROM ticket_issues WHERE issue_no = ?`, parts[1]).Scan(&reservationID, &token)
	if errors.Is(err, sql.ErrNoRows) {
		return ticketVerifyResult{Valid: false, Message: "発券記録が見つかりません。"}, nil
	}
	if err != nil {
		return ticketVerifyResult{}, err
	}
	view, err := s.ticketView(ctx, reservationID, false)
	if err != nil {
		return ticketVerifyResult{}, err
	}
	// 有効判定は、返す発券情報（view.Issue）が照合したQRそのものかどうかで行う。
	// 別々に読んだ状態を組み合わせると、照合中の再発券で旧QRを有効と返すおそれがある。
	var seat string
	for _, code := range view.Seats {
		if subtle.ConstantTimeCompare([]byte(seatToken(token, code, len(view.Seats))), []byte(parts[2])) == 1 {
			seat = code
			break
		}
	}
	if seat == "" {
		if len(view.Seats) > 1 && subtle.ConstantTimeCompare([]byte(token), []byte(parts[2])) == 1 {
			return ticketVerifyResult{Message: "旧形式の共通券です。座席別QRを再表示するか、PDFを再出力してください。"}, nil
		}
		return ticketVerifyResult{Message: "発券記録が見つかりません。"}, nil
	}
	view.SeatQR = nil
	if view.Issue != nil {
		view.Issue.QRPayload = ""
	}
	switch {
	case view.Issue == nil || view.SeatIssues[seat] != parts[1]:
		return ticketVerifyResult{Valid: false, Message: "再発券または取消により無効になったチケットです。", Ticket: &view}, nil
	case view.Status == "used" || view.Admitted[seat]:
		return ticketVerifyResult{Valid: false, Message: "入場済みのチケットです。", Ticket: &view}, nil
	case view.Status != "confirmed":
		return ticketVerifyResult{Valid: false, Message: "予約が有効ではありません。", Ticket: &view}, nil
	}
	now := s.bookingNow().Unix()
	var allowed bool
	if err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM schedules sch JOIN reservations r ON r.schedule_id=sch.id WHERE r.id=? AND `+admissionAllowed+`)`, reservationID, now, now).Scan(&allowed); err != nil {
		return ticketVerifyResult{}, err
	}
	if !allowed {
		return ticketVerifyResult{Message: "入場は上映開始15分前から終了までです。上映中止・非公開の場合も入場できません。", Ticket: &view}, nil
	}
	return ticketVerifyResult{Valid: true, Seat: seat, Message: "有効なチケットです。", Ticket: &view}, nil
}

// ---- 共通 ----

func (s *reservationStore) reservationIDByNo(ctx context.Context, no string) (int64, error) {
	no = strings.ToUpper(strings.TrimSpace(no))
	if !validReservationNo(no) {
		return 0, validationError("予約番号を確認してください。")
	}
	var id int64
	err := s.db.QueryRowContext(ctx, `SELECT id FROM reservations WHERE reservation_no = ?`, no).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, errReservationNotFound
	}
	return id, err
}

// issueTicket は発券を1件記録する。replace=true なら有効な発券を無効にしてから発券する（窓口の再発券）。
// 種別（発券/再発券）・理由の必須判定・予約状態の確認は、書込と同じトランザクション内で行う。
func (s *reservationStore) issueTicket(ctx context.Context, reservationID int64, channel string, adminID int64, req *ticketIssueRequest) (string, error) {
	token, err := randomToken(24)
	if err != nil {
		return "", err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	// SQLiteの書き込み権を取得してから、画面で確認された版と照合する。
	if _, err = tx.ExecContext(ctx, `UPDATE reservations SET status=status WHERE id=?`, reservationID); err != nil {
		return "", err
	}
	var count, active int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(status = 'active'), 0) FROM ticket_issues WHERE reservation_id = ?`, reservationID).Scan(&count, &active); err != nil {
		return "", err
	}
	if active > 0 && req == nil {
		// 同時に発券された場合は、先に確定した発券を使う。
		return "", nil
	}
	var previous int64
	reason := ""
	if req != nil {
		reason = req.Reason
		var expected string
		if count > 0 {
			if err := tx.QueryRowContext(ctx, `SELECT id,issue_no FROM ticket_issues WHERE reservation_id=? ORDER BY id DESC LIMIT 1`, reservationID).Scan(&previous, &expected); err != nil {
				return "", err
			}
		}
		if req.ExpectedIssueNo != expected || (active > 0) != (len(req.Seats) > 0) {
			return "", errTicketChanged
		}
	}
	issueType := "issue"
	if count > 0 {
		issueType = "reissue"
		if channel != ticketChannelAdmin {
			// 窓口で取り消された発券を、お客様の操作で復活させない。
			return "", errTicketVoided
		}
		if reason == "" {
			return "", validationError("再発券の理由を入力してください。")
		}
	}
	if req != nil {
		if _, err := tx.ExecContext(ctx, `UPDATE ticket_issues SET status = 'voided', voided_at = ? WHERE reservation_id = ? AND status = 'active'`, now, reservationID); err != nil {
			return "", err
		}
	}
	var admin any
	if adminID > 0 {
		admin = adminID
	}
	// 予約が確定状態のときだけ書き込む。確認後に予約が取り消された場合は発券しない。
	result, err := tx.ExecContext(ctx, `INSERT INTO ticket_issues(reservation_id, issue_type, channel, admin_id, reason, qr_token, status, issued_at)
		SELECT id, ?, ?, ?, ?, ?, 'active', ? FROM reservations WHERE id = ? AND status = 'confirmed' AND schedule_id IN (SELECT id FROM schedules WHERE status='published' AND unixepoch(end_at)>?)`,
		issueType, channel, admin, reason, token, now, reservationID, s.bookingNow().Unix())
	if err != nil {
		if isUniqueConstraintError(err) {
			return "", nil
		}
		return "", err
	}
	if n, err := result.RowsAffected(); err != nil {
		return "", err
	} else if n == 0 {
		return "", errTicketNotIssuable
	}
	var number string
	var newID int64
	if err := tx.QueryRowContext(ctx, `SELECT id,issue_no FROM ticket_issues WHERE qr_token=?`, token).Scan(&newID, &number); err != nil {
		return "", err
	}
	if active > 0 {
		if err := carryTicketSeats(ctx, tx, reservationID, previous, newID, req.Seats); err != nil {
			return "", err
		}
	}
	return number, tx.Commit()
}

func (s *reservationStore) ticketView(ctx context.Context, id int64, withHistory bool) (ticketView, error) {
	var view ticketView
	var startAt, endAt string
	err := s.db.QueryRowContext(ctx, `SELECT r.reservation_no, r.status, r.customer_name, m.title, scr.name, sch.start_at, sch.end_at,
		COALESCE(pm.name, ''), COALESCE(p.status, ''), COALESCE(p.amount, 0)
		FROM reservations r
		JOIN schedules sch ON sch.id = r.schedule_id
		JOIN movies m ON m.id = sch.movie_id
		JOIN screens scr ON scr.id = sch.screen_id
		LEFT JOIN payments p ON p.id = (SELECT id FROM payments WHERE reservation_id = r.id ORDER BY id DESC LIMIT 1)
		LEFT JOIN payment_methods pm ON pm.id = p.payment_method_id
		WHERE r.id = ?`, id).Scan(&view.ReservationNo, &view.Status, &view.CustomerName, &view.MovieTitle, &view.Screen, &startAt, &endAt,
		&view.PaymentMethod, &view.PaymentStatus, &view.Amount)
	if errors.Is(err, sql.ErrNoRows) {
		return view, errReservationNotFound
	}
	if err != nil {
		return view, err
	}
	view.Date = dateFromTimestamp(startAt)
	view.Start = clockFromTimestamp(startAt)
	view.End = clockFromTimestamp(endAt)
	var published bool
	if err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM schedules sch JOIN reservations r ON sch.id=r.schedule_id WHERE r.id=? AND sch.status='published' AND unixepoch(sch.end_at)>?)`, id, s.bookingNow().Unix()).Scan(&published); err != nil {
		return view, err
	}
	view.Issuable = ticketIssuableStatus(view.Status) && published
	if view.Seats, err = s.adminReservationSeatCodes(ctx, id); err != nil {
		return view, err
	}
	if view.Tickets, err = s.reservationTickets(ctx, id); err != nil {
		return view, err
	}
	issues, err := s.ticketIssues(ctx, id)
	if err != nil {
		return view, err
	}
	for i := range issues {
		if issues[i].Status == "active" && (view.Status == "confirmed" || view.Status == "used") {
			active := issues[i]
			if !withHistory {
				active = ticketIssue{IssueNo: active.IssueNo, IssueType: active.IssueType, IssuedAt: active.IssuedAt, Status: active.Status, QRPayload: active.QRPayload}
			}
			if err := s.fillSeatQR(ctx, id, &view, &active); err != nil {
				return view, err
			}
			view.Issue = &active
		}
		if withHistory {
			issues[i].QRPayload = ""
		}
	}
	if withHistory {
		view.History = issues
	}
	return view, nil
}

func (s *reservationStore) ticketIssues(ctx context.Context, reservationID int64) ([]ticketIssue, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT ti.issue_no, ti.issue_type, ti.channel, COALESCE(au.login_id, ''), ti.reason, ti.status, ti.issued_at, COALESCE(ti.voided_at, ''), ti.qr_token,COALESCE(va.login_id,CAST(tv.admin_id AS TEXT),''),COALESCE(tv.reason,'')
		FROM ticket_issues ti LEFT JOIN admin_users au ON au.id = ti.admin_id
		LEFT JOIN ticket_voids tv ON tv.issue_id=ti.id LEFT JOIN admin_users va ON va.id=tv.admin_id WHERE ti.reservation_id = ? ORDER BY ti.id DESC`, reservationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []ticketIssue{}
	for rows.Next() {
		var item ticketIssue
		var token string
		if err := rows.Scan(&item.IssueNo, &item.IssueType, &item.Channel, &item.IssuedBy, &item.Reason, &item.Status, &item.IssuedAt, &item.VoidedAt, &token, &item.VoidedBy, &item.VoidReason); err != nil {
			return nil, err
		}
		if item.Status == "active" {
			item.QRPayload = ticketQRPrefix + ":" + item.IssueNo + ":" + token
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// マイページと予約照会の表示を統一。発券時には再度状態を検査する。
const ticketStateSQL = `CASE
 WHEN sch.status='cancelled' THEN 'cancelled'
 WHEN sch.status<>'published' THEN 'unavailable'
 WHEN unixepoch(sch.end_at)<=unixepoch('now') THEN 'ended'
 WHEN (SELECT status FROM ticket_issues WHERE reservation_id=r.id ORDER BY id DESC LIMIT 1)='voided' THEN 'voided'
 ELSE 'available' END`
