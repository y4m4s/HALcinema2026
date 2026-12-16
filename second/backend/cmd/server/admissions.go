package main

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

func (s *reservationStore) migrateAdmissionHistory(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS admission_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
    seat_code TEXT NOT NULL,
    issue_no TEXT NOT NULL,
    admin_id INTEGER NOT NULL,
    admitted_at TEXT NOT NULL,
    corrected_at TEXT,
    corrected_by INTEGER,
    reason TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_current_admission ON admission_history(reservation_id,seat_code) WHERE corrected_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_admission_reservation ON admission_history(reservation_id);
CREATE TRIGGER IF NOT EXISTS log_ticket_admission AFTER INSERT ON ticket_admissions BEGIN
    INSERT INTO admission_history(reservation_id,seat_code,issue_no,admin_id,admitted_at)
    VALUES(NEW.reservation_id,NEW.seat_code,NEW.issue_no,NEW.admin_id,NEW.admitted_at);
END;
 INSERT INTO admission_history(reservation_id,seat_code,issue_no,admin_id,admitted_at)
 SELECT reservation_id,seat_code,issue_no,admin_id,admitted_at FROM ticket_admissions WHERE true
 ON CONFLICT(reservation_id,seat_code) WHERE corrected_at IS NULL DO NOTHING;`)
	return err
}

type admissionShowing struct {
	ID       int64  `json:"id"`
	StartAt  string `json:"startAt"`
	Movie    string `json:"movie"`
	Screen   string `json:"screen"`
	Reserved int    `json:"reserved"`
	Admitted int    `json:"admitted"`
}
type admissionEvent struct {
	ID            int64  `json:"id"`
	ScheduleID    int64  `json:"scheduleId"`
	ReservationNo string `json:"reservationNo"`
	IssueNo       string `json:"issueNo"`
	Seat          string `json:"seat"`
	AdmittedAt    string `json:"admittedAt"`
	Operator      string `json:"operator"`
	CorrectedAt   string `json:"correctedAt"`
	CorrectedBy   string `json:"correctedBy"`
	Reason        string `json:"reason"`
}
type admissionReport struct {
	Showings []admissionShowing `json:"showings"`
	History  []admissionEvent   `json:"history"`
}

// 人数は確定・入場済み予約の座席数。訂正履歴を含めて二重集計しない。
func (s *reservationStore) admissions(ctx context.Context, date string) (admissionReport, error) {
	report := admissionReport{Showings: []admissionShowing{}, History: []admissionEvent{}}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return report, err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT sch.id,sch.start_at,m.title,scr.name,COUNT(st.id),
 COUNT(CASE WHEN r.status='used' OR ad.seat_code IS NOT NULL THEN st.id END)
 FROM schedules sch JOIN movies m ON m.id=sch.movie_id JOIN screens scr ON scr.id=sch.screen_id
 LEFT JOIN reservations r ON r.schedule_id=sch.id AND r.status IN ('confirmed','used')
 LEFT JOIN reservation_details rd ON rd.reservation_id=r.id
 LEFT JOIN reservation_seats rs ON rs.reservation_detail_id=rd.id
 LEFT JOIN seats st ON st.id=rs.seat_id
 LEFT JOIN ticket_admissions ad ON ad.reservation_id=r.id AND ad.seat_code=st.seat_code
 WHERE date(sch.start_at,'+9 hours')=? AND sch.status='published'
 GROUP BY sch.id ORDER BY unixepoch(sch.start_at),scr.name`, date)
	if err != nil {
		return report, err
	}
	defer rows.Close()
	for rows.Next() {
		var v admissionShowing
		if err := rows.Scan(&v.ID, &v.StartAt, &v.Movie, &v.Screen, &v.Reserved, &v.Admitted); err != nil {
			return report, err
		}
		report.Showings = append(report.Showings, v)
	}
	if err := rows.Err(); err != nil {
		return report, err
	}
	events, err := tx.QueryContext(ctx, `SELECT h.id,r.schedule_id,r.reservation_no,h.issue_no,h.seat_code,h.admitted_at,
 COALESCE(a.login_id,CAST(h.admin_id AS TEXT)),COALESCE(h.corrected_at,''),COALESCE(c.login_id,CAST(h.corrected_by AS TEXT),''),h.reason
 FROM admission_history h JOIN reservations r ON r.id=h.reservation_id JOIN schedules sch ON sch.id=r.schedule_id
 LEFT JOIN admin_users a ON a.id=h.admin_id LEFT JOIN admin_users c ON c.id=h.corrected_by
 WHERE date(sch.start_at,'+9 hours')=? ORDER BY h.id DESC`, date)
	if err != nil {
		return report, err
	}
	defer events.Close()
	for events.Next() {
		var v admissionEvent
		if err := events.Scan(&v.ID, &v.ScheduleID, &v.ReservationNo, &v.IssueNo, &v.Seat, &v.AdmittedAt, &v.Operator, &v.CorrectedAt, &v.CorrectedBy, &v.Reason); err != nil {
			return report, err
		}
		report.History = append(report.History, v)
	}
	return report, events.Err()
}

var errAdmissionChanged = errors.New("admission already corrected")

func (s *reservationStore) correctAdmission(ctx context.Context, eventID, adminID int64, reason string) error {
	reason = strings.TrimSpace(reason)
	if adminID <= 0 || eventID <= 0 || reason == "" || exceedsRunes(reason, 200) || hasControlChars(reason) {
		return validationError("訂正理由を1〜200文字で入力してください。")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := s.bookingNow().UTC().Format(time.RFC3339)
	var id int64
	var seat string
	// 履歴IDを指定して、再入場後の別の記録への訂正を防ぐ。
	err = tx.QueryRowContext(ctx, `UPDATE admission_history SET corrected_at=?,corrected_by=?,reason=?
 WHERE id=? AND corrected_at IS NULL RETURNING reservation_id,seat_code`, now, adminID, reason, eventID).Scan(&id, &seat)
	if errors.Is(err, sql.ErrNoRows) {
		return errAdmissionChanged
	}
	if err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `DELETE FROM ticket_admissions WHERE reservation_id=? AND seat_code=?`, id, seat)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return errAdmissionChanged
	}
	if _, err = tx.ExecContext(ctx, `UPDATE reservations SET status='confirmed',updated_at=? WHERE id=? AND status='used'`, now, id); err != nil {
		return err
	}
	return tx.Commit()
}

func registerAdmissionRoutes(admin *gin.RouterGroup, s *reservationStore) {
	group := admin.Group("/admissions")
	group.GET("", func(c *gin.Context) {
		date := c.Query("date")
		if _, err := time.Parse("2006-01-02", date); err != nil {
			writeAPIError(c, 400, "上映日を指定してください。")
			return
		}
		report, err := s.admissions(c.Request.Context(), date)
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.Header("Cache-Control", "no-store")
		c.JSON(200, report)
	})
	group.POST("/:id/correct", func(c *gin.Context) {
		limitJSONBody(c)
		var req struct {
			Reason string `json:"reason"`
		}
		id, err := strconv.ParseInt(c.Param("id"), 10, 64)
		if err != nil || c.ShouldBindJSON(&req) != nil {
			writeAPIError(c, 400, "訂正対象と理由を指定してください。")
			return
		}
		user := c.MustGet("admin").(adminIdentity)
		err = s.correctAdmission(c.Request.Context(), id, user.ID, req.Reason)
		if errors.Is(err, errAdmissionChanged) {
			writeAPIError(c, 409, "入場記録はすでに変更されています。履歴を更新してください。")
			return
		}
		if err != nil {
			writeTicketError(c, err)
			return
		}
		c.Status(204)
	})
}
