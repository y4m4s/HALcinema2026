package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"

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

// 再発券しない座席は直前の版から発券元を引き継ぐ。初期版は自身が発券元。
func carryTicketSeats(ctx context.Context, tx *sql.Tx, id, oldID, newID int64, seats []string) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO ticket_seat_sources(issue_id,seat_code,source_id)
 SELECT ?,st.seat_code,COALESCE(src.source_id,?) FROM reservation_details rd
 JOIN reservation_seats rs ON rs.reservation_detail_id=rd.id JOIN seats st ON st.id=rs.seat_id
 LEFT JOIN ticket_seat_sources src ON src.issue_id=? AND src.seat_code=st.seat_code
 WHERE rd.reservation_id=?`, newID, oldID, oldID, id)
	if err != nil {
		return err
	}
	for _, seat := range seats {
		res, err := tx.ExecContext(ctx, `UPDATE ticket_seat_sources SET source_id=issue_id
 WHERE issue_id=? AND seat_code=? AND source_id<>issue_id AND NOT EXISTS
 (SELECT 1 FROM ticket_admissions WHERE reservation_id=? AND seat_code=?)`, newID, seat, id, seat)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n != 1 {
			return validationError("対象座席が存在しないか、重複または入場済みです。")
		}
	}
	return nil
}

func (s *reservationStore) fillSeatQR(ctx context.Context, id int64, view *ticketView, issue *ticketIssue) error {
	rows, err := s.db.QueryContext(ctx, `SELECT st.seat_code,tt.name,origin.issue_no,origin.issued_at,origin.qr_token,origin.issue_type,ad.seat_code IS NOT NULL
 FROM reservation_details rd JOIN ticket_types tt ON tt.id=rd.ticket_type_id
 JOIN reservation_seats rs ON rs.reservation_detail_id=rd.id JOIN seats st ON st.id=rs.seat_id
 JOIN ticket_issues current_issue ON current_issue.reservation_id=rd.reservation_id AND current_issue.issue_no=?
 LEFT JOIN ticket_seat_sources src ON src.issue_id=current_issue.id AND src.seat_code=st.seat_code
 JOIN ticket_issues origin ON origin.id=COALESCE(src.source_id,current_issue.id)
 LEFT JOIN ticket_admissions ad ON ad.reservation_id=rd.reservation_id AND ad.seat_code=st.seat_code
 WHERE rd.reservation_id=?`, issue.IssueNo, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	view.Admitted = map[string]bool{}
	view.SeatReissued = map[string]bool{}
	view.SeatTypes = map[string]string{}
	view.SeatIssues = map[string]string{}
	view.SeatIssuedAt = map[string]string{}
	view.SeatQR = map[string]string{}
	issue.QRPayload = ""
	for rows.Next() {
		var seat, name, no, issued, token, kind string
		var used bool
		if err := rows.Scan(&seat, &name, &no, &issued, &token, &kind, &used); err != nil {
			return err
		}
		view.SeatReissued[seat] = kind == "reissue"
		view.SeatTypes[seat] = name
		view.SeatIssues[seat] = no
		view.SeatIssuedAt[seat] = issued
		if used {
			view.Admitted[seat] = true
		}
		if used || !view.Issuable {
			continue
		}
		payload := ticketQRPrefix + ":" + no + ":" + seatToken(token, seat, len(view.Seats))
		view.SeatQR[seat] = payload
		if len(view.Seats) == 1 {
			issue.QRPayload = payload
		}
	}
	return rows.Err()
}

const admissionAllowed = `r.status='confirmed' AND sch.status='published'
 AND unixepoch(sch.start_at)-900<=? AND unixepoch(sch.end_at)>?`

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
 SELECT r.id,?,?,?,? FROM ticket_issues ti JOIN reservations r ON r.id=ti.reservation_id
 JOIN schedules sch ON sch.id=r.schedule_id
 WHERE ti.issue_no=? AND ti.status='active' AND `+admissionAllowed+`
 ON CONFLICT(reservation_id,seat_code) DO NOTHING`, result.Seat, result.Ticket.SeatIssues[result.Seat], adminID, now.UTC().Format(time.RFC3339), result.Ticket.Issue.IssueNo, now.Unix(), now.Unix())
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
	// 同時に別席を処理した窓口の入場も含めて、確定時点の状態を返す。
	rows, err := tx.QueryContext(ctx, `SELECT ad.seat_code,r.status FROM ticket_admissions ad JOIN reservations r ON r.id=ad.reservation_id WHERE r.reservation_no=?`, result.Ticket.ReservationNo)
	if err != nil {
		return ticketVerifyResult{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var seat string
		if err := rows.Scan(&seat, &result.Ticket.Status); err != nil {
			return ticketVerifyResult{}, err
		}
		result.Ticket.Admitted[seat] = true
	}
	if err := rows.Err(); err != nil {
		return ticketVerifyResult{}, err
	}
	result.Ticket.Issuable = result.Ticket.Status == "confirmed"
	if err = tx.Commit(); err != nil {
		return ticketVerifyResult{}, err
	}
	result.Message = "入場を確定しました。"
	return result, nil
}
