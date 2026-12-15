package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func testScheduleStore(t *testing.T) *scheduleStore {
	t.Helper()
	movies := openTestMovieStore(t)
	store, err := newScheduleStore(movies.db)
	if err != nil {
		t.Fatal(err)
	}
	return store
}

func scheduleTestInput() scheduleInput {
	return scheduleInput{MovieID: "M001", ScreenID: "SCR001", Date: "2099-11-20", StartTime: "13:00", Status: "draft", Notes: " 管理用メモ "}
}

func mustSchedule(t *testing.T, store *scheduleStore, in scheduleInput) adminSchedule {
	t.Helper()
	item, err := store.Save(context.Background(), 0, in)
	if err != nil {
		t.Fatal(err)
	}
	return item
}

func TestScheduleCRUDAndFilters(t *testing.T) {
	s := testScheduleStore(t)
	ctx := context.Background()
	in := scheduleTestInput()
	created := mustSchedule(t, s, in)
	var duration int
	if err := s.db.QueryRow(`SELECT duration_min FROM movies WHERE id = ?`, in.MovieID).Scan(&duration); err != nil {
		t.Fatal(err)
	}
	start, _ := time.Parse(time.RFC3339, created.StartAt)
	end, _ := time.Parse(time.RFC3339, created.EndAt)
	if end.Sub(start) != time.Duration(duration)*time.Minute || created.Notes != "管理用メモ" || created.Status != "draft" {
		t.Fatalf("unexpected showtime: %+v", created)
	}
	for _, filter := range []scheduleFilter{
		{Date: in.Date}, {Date: in.Date, ScreenID: in.ScreenID},
		{Date: in.Date, Query: created.MovieTitle, Status: "draft"},
	} {
		list, err := s.List(ctx, filter)
		if err != nil || len(list) != 1 || list[0].ID != created.ID {
			t.Fatalf("filter %+v: %+v, %v", filter, list, err)
		}
	}
	list, err := s.List(ctx, scheduleFilter{Date: in.Date, Query: "%"})
	if err != nil || len(list) != 0 {
		t.Fatalf("literal wildcard search: %+v %v", list, err)
	}
	in.StartTime, in.Status, in.Notes = "18:00", "published", "更新"
	updated, err := s.Save(ctx, created.ID, in)
	if err != nil || updated.StartAt != "2099-11-20T18:00:00+09:00" || updated.Status != "published" {
		t.Fatalf("update: %+v %v", updated, err)
	}
	// Reopening the store on a new connection proves persistence and migration idempotency.
	var dbFile string
	var seq int
	var name string
	if err := s.db.QueryRow(`PRAGMA database_list`).Scan(&seq, &name, &dbFile); err != nil {
		t.Fatal(err)
	}
	reopened, err := sql.Open("sqlite", sqliteDSN(dbFile))
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	other, err := newScheduleStore(reopened)
	if err != nil {
		t.Fatal(err)
	}
	found, err := other.Get(ctx, created.ID)
	if err != nil || found.Notes != "更新" {
		t.Fatalf("persistence: %+v %v", found, err)
	}
	if err := s.Delete(ctx, created.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get(ctx, created.ID); !errors.Is(err, errScheduleNotFound) {
		t.Fatalf("deleted: %v", err)
	}
	replacement := mustSchedule(t, s, in)
	if replacement.ID <= created.ID {
		t.Fatal("showtime IDs must not be reused")
	}
	screens, err := s.Screens(ctx)
	capacity := 0
	for _, screen := range screens {
		capacity += screen.Capacity
	}
	if err != nil || len(screens) != 8 || capacity != 1050 {
		t.Fatalf("screens: %+v %v", screens, err)
	}
}

func TestScheduleOverlapBoundariesAndMidnight(t *testing.T) {
	s := testScheduleStore(t)
	ctx := context.Background()
	in := scheduleTestInput()
	first := mustSchedule(t, s, in)
	end, _ := time.Parse(time.RFC3339, first.EndAt)
	in.StartTime = end.Add(14 * time.Minute).In(scheduleJST).Format("15:04")
	if _, err := s.Save(ctx, 0, in); !errors.Is(err, errScheduleConflict) {
		t.Fatalf("14 minute gap: %v", err)
	}
	in.StartTime = end.Add(15 * time.Minute).In(scheduleJST).Format("15:04")
	second := mustSchedule(t, s, in)
	in.StartTime = "13:00"
	in.ScreenID = "SCR002"
	mustSchedule(t, s, in)
	in.ScreenID = "SCR001"
	if _, err := s.Save(ctx, second.ID, in); !errors.Is(err, errScheduleConflict) {
		t.Fatalf("edit overlap: %v", err)
	}
	if _, err := s.Save(ctx, first.ID, in); err != nil {
		t.Fatalf("self exclusion: %v", err)
	}
	in.StartTime = "23:30"
	late := mustSchedule(t, s, in)
	lateEnd, _ := time.Parse(time.RFC3339, late.EndAt)
	in.Date = lateEnd.In(scheduleJST).Format("2006-01-02")
	in.StartTime = lateEnd.Add(14 * time.Minute).In(scheduleJST).Format("15:04")
	if _, err := s.Save(ctx, 0, in); !errors.Is(err, errScheduleConflict) {
		t.Fatalf("midnight gap: %v", err)
	}
	// Database triggers are the final guard even if a writer bypasses the store.
	_, err := s.db.Exec(`INSERT INTO schedules (movie_id,screen_id,start_at,end_at) VALUES ('M001','SCR001',?,?)`, lateEnd.Add(14*time.Minute).Format(time.RFC3339), lateEnd.Add(time.Hour).Format(time.RFC3339))
	if err == nil || !strings.Contains(err.Error(), "schedule overlaps") {
		t.Fatalf("DB guard: %v", err)
	}
	// Configuration is read by both the API and triggers.
	if _, err := s.db.Exec(`UPDATE schedule_settings SET preparation_minutes = 30 WHERE id = 1`); err != nil {
		t.Fatal(err)
	}
	in.StartTime = lateEnd.Add(29 * time.Minute).In(scheduleJST).Format("15:04")
	if _, err := s.Save(ctx, 0, in); !errors.Is(err, errScheduleConflict) {
		t.Fatalf("configurable gap: %v", err)
	}
}

func TestScheduleConcurrentWrites(t *testing.T) {
	s := testScheduleStore(t)
	var seq int
	var name, path string
	if err := s.db.QueryRow(`PRAGMA database_list`).Scan(&seq, &name, &path); err != nil {
		t.Fatal(err)
	}
	// Separate pools exercise SQLite locking, not just the app's single connection.
	db, err := sql.Open("sqlite", sqliteDSN(path))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	other := &scheduleStore{db: db}
	var wg sync.WaitGroup
	results := make(chan error, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			store := s
			if i%2 == 0 {
				store = other
			}
			_, err := store.Save(context.Background(), 0, scheduleTestInput())
			results <- err
		}(i)
	}
	wg.Wait()
	close(results)
	successes := 0
	for err := range results {
		if err == nil {
			successes++
		} else if !errors.Is(err, errScheduleConflict) {
			t.Fatal(err)
		}
	}
	if successes != 1 {
		t.Fatalf("concurrent successful writes = %d", successes)
	}
}

func TestScheduleRestrictionsAndPublicAccess(t *testing.T) {
	s := testScheduleStore(t)
	ctx := context.Background()
	in := scheduleTestInput()
	item := mustSchedule(t, s, in)
	reservations, err := newReservationStore(s.db)
	if err != nil {
		t.Fatal(err)
	}
	req := reservationCreateRequest{MovieID: "1", Screen: "1", Date: in.Date, Start: in.StartTime}
	if _, err := reservations.resolveShowtime(ctx, req); !errors.Is(err, errShowtimeNotFound) {
		t.Fatalf("draft bookable: %v", err)
	}
	availability, err := reservations.SchedulesAvailability(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range availability {
		if a.ScheduleID == fmt.Sprint(item.ID) {
			t.Fatal("draft exposed publicly")
		}
	}
	in.Status = "published"
	if _, err := s.Save(ctx, item.ID, in); err != nil {
		t.Fatal(err)
	}
	if _, err := reservations.resolveShowtime(ctx, req); err != nil {
		t.Fatalf("published not bookable: %v", err)
	}
	if _, err := s.db.Exec(`INSERT INTO reservations (schedule_id,customer_name,customer_email,customer_tel,status) VALUES (?,'テスト','test@example.com','09012345678','confirmed')`, item.ID); err != nil {
		t.Fatal(err)
	}
	in.ScreenID = "SCR002"
	if _, err := s.Save(ctx, item.ID, in); !errors.Is(err, errScheduleReserved) {
		t.Fatalf("reserved move: %v", err)
	}
	if err := s.Delete(ctx, item.ID); !errors.Is(err, errScheduleReserved) {
		t.Fatalf("reserved delete: %v", err)
	}
	movies, err := newMovieStore(s.db)
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"publication", "status"} {
		change := validMovieInput()
		change.Status, change.Publication = "now", "hidden"
		if field == "status" {
			change.Status, change.Publication = "ended", "published"
		}
		_, _, err := movies.Update(ctx, item.MovieID, change, "")
		var invalid movieValidationError
		if !errors.As(err, &invalid) || invalid.Fields[field] == "" {
			t.Fatalf("reserved movie %s: %v", field, err)
		}
	}
	in.ScreenID, in.Notes = "SCR001", "確認済み"
	if saved, err := s.Save(ctx, item.ID, in); err != nil || !saved.HasActiveReservations || saved.Notes != in.Notes {
		t.Fatalf("reserved notes: %+v %v", saved, err)
	}
	for _, status := range []string{"draft", "cancelled"} {
		in.Status = status
		if _, err := s.Save(ctx, item.ID, in); !errors.Is(err, errScheduleStatusReserved) {
			t.Fatalf("reserved status %s: %v", status, err)
		}
	}
	if _, err := s.db.Exec(`UPDATE reservations SET status='cancelled' WHERE schedule_id=?`, item.ID); err != nil {
		t.Fatal(err)
	}
	in.Status = "cancelled"
	if _, err := s.Save(ctx, item.ID, in); err != nil {
		t.Fatalf("cancel: %v", err)
	}
	if _, err := reservations.resolveShowtime(ctx, req); !errors.Is(err, errShowtimeNotFound) {
		t.Fatalf("cancelled bookable: %v", err)
	}
	if err := s.Delete(ctx, item.ID); !errors.Is(err, errScheduleCancelled) {
		t.Fatalf("cancel history delete: %v", err)
	}
	in.Status = "published"
	if _, err := s.Save(ctx, item.ID, in); !errors.Is(err, errScheduleCancelled) {
		t.Fatalf("cancel history restore: %v", err)
	}
	// Cancelled history still retains the original DB's unique screen/start key.
	if _, err := s.Save(ctx, 0, in); !errors.Is(err, errScheduleStartHistory) {
		t.Fatalf("cancelled start history: %v", err)
	}
	in = scheduleTestInput()
	in.Date = "2099-11-21"
	old := mustSchedule(t, s, in)
	if _, err := s.db.Exec(`UPDATE schedules SET start_at='2000-01-01T10:00:00+09:00',end_at='2000-01-01T12:00:00+09:00' WHERE id=?`, old.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Save(ctx, old.ID, in); !errors.Is(err, errScheduleLocked) {
		t.Fatalf("ended update: %v", err)
	}
	if err := s.Delete(ctx, old.ID); !errors.Is(err, errScheduleLocked) {
		t.Fatalf("ended delete: %v", err)
	}
	ended, err := s.Get(ctx, old.ID)
	if err != nil || ended.DisplayStatus != "ended" {
		t.Fatalf("ended status: %+v %v", ended, err)
	}
	if _, err := s.db.Exec(`UPDATE schedules SET status='published' WHERE id=?`, old.ID); err != nil {
		t.Fatal(err)
	}
	pastReq := reservationCreateRequest{MovieID: "1", Screen: "1", Date: "2000-01-01", Start: "10:00"}
	if _, err := reservations.resolveShowtime(ctx, pastReq); !errors.Is(err, errShowtimeNotFound) {
		t.Fatalf("ended showtime bookable: %v", err)
	}
	availability, err = reservations.SchedulesAvailability(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range availability {
		if a.ScheduleID == fmt.Sprint(old.ID) {
			t.Fatal("ended showtime publicly exposed")
		}
	}
}

func TestScheduleValidationAndHTTP(t *testing.T) {
	s := testScheduleStore(t)
	gin.SetMode(gin.TestMode)
	router := gin.New()
	registerScheduleAdminRoutes(router.Group("/api/admin"), s)
	call := func(method, path, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(w, req)
		return w
	}
	for _, tc := range []struct {
		method, path, body string
		status             int
	}{
		{"POST", "/api/admin/schedules", `{}`, 400},
		{"POST", "/api/admin/schedules", `{"movieId":true}`, 400},
		{"GET", "/api/admin/schedules?date=2099-02-30", "", 400},
		{"GET", "/api/admin/schedules?status=invalid", "", 400},
		{"GET", "/api/admin/schedules?order=invalid", "", 400},
		{"GET", "/api/admin/schedules/invalid", "", 404},
		{"PUT", "/api/admin/schedules/999999", `{}`, 404},
		{"DELETE", "/api/admin/schedules/999999", "", 404},
		{"GET", "/api/admin/schedules/options", "", 200},
	} {
		if w := call(tc.method, tc.path, tc.body); w.Code != tc.status {
			t.Fatalf("%s %s: %d %s", tc.method, tc.path, w.Code, w.Body.String())
		}
	}
	for _, alter := range []func(*scheduleInput){
		func(in *scheduleInput) { in.MovieID = "missing" },
		func(in *scheduleInput) { in.ScreenID = "missing" },
		func(in *scheduleInput) { in.Date = "2099-02-30" },
		func(in *scheduleInput) { in.StartTime = "25:00" },
		func(in *scheduleInput) { in.Date = "2000-01-01" },
		func(in *scheduleInput) { in.Status = "ended" },
		func(in *scheduleInput) { in.Status = "cancelled" },
		func(in *scheduleInput) { in.Notes = strings.Repeat("あ", 1001) },
	} {
		in := scheduleTestInput()
		alter(&in)
		_, err := s.Save(context.Background(), 0, in)
		var fields scheduleFieldError
		if !errors.As(err, &fields) {
			t.Fatalf("invalid input %+v: %v", in, err)
		}
	}
	body, _ := json.Marshal(scheduleTestInput())
	w := call("POST", "/api/admin/schedules", string(body))
	if w.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	var created adminSchedule
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if w := call("POST", "/api/admin/schedules", string(body)); w.Code != 409 {
		t.Fatalf("conflict: %d %s", w.Code, w.Body.String())
	}
	path := fmt.Sprintf("/api/admin/schedules/%d", created.ID)
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		want := 200
		if method == "DELETE" {
			want = 204
		}
		if w := call(method, path, string(body)); w.Code != want {
			t.Fatalf("%s: %d %s", method, w.Code, w.Body.String())
		}
	}
}

func TestScheduleLegacyMigrationPreservesData(t *testing.T) {
	movies := openTestMovieStore(t)
	db := movies.db
	var schedulesBefore, reservationsBefore int
	if err := db.QueryRow(`SELECT COUNT(*) FROM schedules`).Scan(&schedulesBefore); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM reservations`).Scan(&reservationsBefore); err != nil {
		t.Fatal(err)
	}
	// Recreate the pre-feature shape without resetting existing data.
	for _, statement := range []string{`ALTER TABLE schedules DROP COLUMN status`, `ALTER TABLE schedules DROP COLUMN notes`, `DROP TABLE schedule_settings`} {
		if _, err := db.Exec(statement); err != nil {
			t.Fatal(err)
		}
	}
	s, err := newScheduleStore(db)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.migrate(context.Background()); err != nil {
		t.Fatal(err)
	}
	var schedulesAfter, reservationsAfter, published int
	db.QueryRow(`SELECT COUNT(*) FROM schedules`).Scan(&schedulesAfter)
	db.QueryRow(`SELECT COUNT(*) FROM reservations`).Scan(&reservationsAfter)
	db.QueryRow(`SELECT COUNT(*) FROM schedules WHERE status='published' AND notes=''`).Scan(&published)
	if schedulesAfter != schedulesBefore || reservationsAfter != reservationsBefore || published != schedulesBefore {
		t.Fatalf("migration changed records: %d/%d -> %d/%d published=%d", schedulesBefore, reservationsBefore, schedulesAfter, reservationsAfter, published)
	}
}
