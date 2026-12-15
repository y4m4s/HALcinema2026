package main

import (
	"context"
	"database/sql"
	"github.com/gin-gonic/gin"
	"time"
)

func catalogHandler(movies *movieStore, reservations *reservationStore) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		ctx := c.Request.Context()
		items, err := movies.List(ctx)
		if err != nil {
			c.Status(500)
			return
		}
		public := []adminMovie{}
		for _, m := range items {
			if m.Publication == "published" && m.Status != "ended" {
				public = append(public, m)
			}
		}
		slots, err := reservations.SchedulesAvailability(ctx)
		if err != nil {
			c.Status(500)
			return
		}
		c.JSON(200, gin.H{"movies": public, "slots": slots, "today": reservations.bookingNow().In(time.FixedZone("JST", 9*3600)).Format("2006-01-02")})
	}
}

// 映画の更新と同じトランザクションで、未開始の上映回だけを変更する。
func resizeShowings(ctx context.Context, tx *sql.Tx, movie string, minutes int) error {
	rows, err := tx.QueryContext(ctx, `SELECT s.id,s.screen_id,s.start_at,unixepoch(s.start_at)<=unixepoch('now'),
 EXISTS(SELECT 1 FROM reservations r WHERE r.schedule_id=s.id)
 FROM schedules s WHERE s.movie_id=? AND s.status!='cancelled' AND unixepoch(s.end_at)>unixepoch('now')`, movie)
	if err != nil {
		return err
	}
	defer rows.Close()
	type change struct {
		id                 int64
		screen, start, end string
	}
	var edits []change
	invalid := func(msg string) error { return movieValidationError{Fields: map[string]string{"durationMin": msg}} }
	for rows.Next() {
		var x change
		var started, reserved bool
		if err := rows.Scan(&x.id, &x.screen, &x.start, &started, &reserved); err != nil {
			return err
		}
		if started || reserved {
			return invalid("上映中または予約履歴のある上映回があるため変更できません")
		}
		t, err := time.Parse(time.RFC3339, x.start)
		if err != nil {
			return err
		}
		x.end = t.Add(time.Duration(minutes) * time.Minute).Format(time.RFC3339)
		edits = append(edits, x)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, x := range edits {
		if err := checkScheduleOverlap(ctx, tx, x.id, x.screen, x.start, x.end, "published"); err != nil {
			if err == errScheduleConflict {
				return invalid(x.screen + " " + x.start + " の上映が準備時間を含めて他の回と重なります")
			}
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE schedules SET end_at=?,updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=?`, x.end, x.id); err != nil {
			return err
		}
	}
	return nil
}
