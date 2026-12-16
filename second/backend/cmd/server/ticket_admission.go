package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"strings"
	"time"
)

// 単席券は既存QRと互換。複数席券では発券ごとの秘密値を券面に出さない。
func seatToken(token, seat string, count int) string {
	if count == 1 {
		return token
	}
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte(seat))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}

func (s *reservationStore) fillSeatQR(ctx context.Context, id int64, view *ticketView, issue *ticketIssue) error {
	rows, err := s.db.QueryContext(ctx, `SELECT seat_code FROM ticket_admissions WHERE reservation_id=?`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	view.Admitted = map[string]bool{}
	for rows.Next() {
		var code string
		if err := rows.Scan(&code); err != nil {
			return err
		}
		view.Admitted[code] = true
	}
	if err := rows.Err(); err != nil {
		return err
	}
	prefix := ticketQRPrefix + ":" + issue.IssueNo + ":"
	token := strings.TrimPrefix(issue.QRPayload, prefix)
	view.SeatQR = map[string]string{}
	issue.QRPayload = ""
	for _, seat := range view.Seats {
		payload := prefix + seatToken(token, seat, len(view.Seats))
		view.SeatQR[seat] = payload
		if len(view.Seats) == 1 {
			issue.QRPayload = payload
		}
	}
	return nil
}

// 上映日（日本時間）の開始から上映終了直前まで入場可能。
const admissionAllowed = `r.status='confirmed' AND sch.status='published'
 AND date(sch.start_at,'+9 hours')<=date(?,'unixepoch','+9 hours') AND unixepoch(sch.end_at)>?`

func (s *reservationStore) AdmitTicket(ctx context.Context, payload string, adminID int64) (ticketVerifyResult, error) {
	result, err := s.VerifyTicket(ctx, payload)
	if err != nil || !result.Valid {
		return result, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return ticketVerifyResult{}, err
	}
	defer tx.Rollback()
	now := s.bookingNow()
	// 発券・予約・上映の状態を記録時にも再検証。再発券後も入場記録は予約と座席に残す。
	res, err := tx.ExecContext(ctx, `INSERT INTO ticket_admissions(reservation_id,seat_code,issue_no,admin_id,admitted_at)
 SELECT r.id,?,ti.issue_no,?,? FROM ticket_issues ti JOIN reservations r ON r.id=ti.reservation_id
 JOIN schedules sch ON sch.id=r.schedule_id
 WHERE ti.issue_no=? AND ti.status='active' AND `+admissionAllowed+`
 ON CONFLICT(reservation_id,seat_code) DO NOTHING`, result.Seat, adminID, now.UTC().Format(time.RFC3339), result.Ticket.Issue.IssueNo, now.Unix(), now.Unix())
	if err != nil {
		return ticketVerifyResult{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return ticketVerifyResult{}, err
	}
	if n == 0 {
		return ticketVerifyResult{Message: "入場済み、または発券状態が変わりました。再照合してください。"}, nil
	}
	_, err = tx.ExecContext(ctx, `UPDATE reservations SET status='used',updated_at=? WHERE reservation_no=? AND
 (SELECT COUNT(*) FROM ticket_admissions WHERE reservation_id=reservations.id)=
 (SELECT COUNT(*) FROM reservation_seats rs JOIN reservation_details rd ON rd.id=rs.reservation_detail_id WHERE rd.reservation_id=reservations.id)`, now.UTC().Format(time.RFC3339), result.Ticket.ReservationNo)
	if err != nil {
		return ticketVerifyResult{}, err
	}
	if err = tx.Commit(); err != nil {
		return ticketVerifyResult{}, err
	}
	result.Message = "入場を確定しました。"
	return result, nil
}
