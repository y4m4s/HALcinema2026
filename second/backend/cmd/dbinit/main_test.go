package main

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestScheduleSeedPreservesHistoryAndPreparationTime(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "schedules.sqlite3")
	dir := filepath.Join("..", "..", "..", "db")
	if err := run(dbPath, filepath.Join(dir, "schema.sql"), filepath.Join(dir, "seed.sql"), filepath.Join(dir, "seed-sales-2026.sql")); err != nil {
		t.Fatal(err)
	}
	db, err := sql.Open("sqlite", dbPath+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := applySQLFile(db, filepath.Join("..", "server", "schedule_rules.sql")); err != nil {
		t.Fatal(err)
	}
	var oldMax, reservations, payments int
	if err := db.QueryRow(`SELECT (SELECT MAX(id) FROM schedules), (SELECT COUNT(*) FROM reservations), (SELECT SUM(amount) FROM payments)`).Scan(&oldMax, &reservations, &payments); err != nil {
		t.Fatal(err)
	}
	seed := filepath.Join(dir, "seed-schedules-2026.sql")
	if err := applySQLFile(db, seed); err != nil {
		t.Fatal(err)
	}
	var shows, overlaps, days, retained, afterReservations, afterPayments int
	if err := db.QueryRow(`SELECT COUNT(*) FROM schedules WHERE start_at >= '2026-11-01' AND start_at < '2027-01-01'`).Scan(&shows); err != nil {
		t.Fatal(err)
	}
	if shows != 1513 {
		t.Fatalf("November/December showtimes = %d, want 1513", shows)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM schedules a JOIN schedules b ON a.id < b.id AND a.screen_id = b.screen_id
		WHERE a.start_at >= '2026-11-01' AND a.status <> 'cancelled' AND b.status <> 'cancelled'
		AND unixepoch(a.start_at) < unixepoch(b.end_at) + 900 AND unixepoch(a.end_at) + 900 > unixepoch(b.start_at)`).Scan(&overlaps); err != nil || overlaps != 0 {
		t.Fatalf("overlaps = %d, error = %v", overlaps, err)
	}
	if err := db.QueryRow(`SELECT COUNT(*) FROM (SELECT substr(start_at,1,10), COUNT(DISTINCT screen_id) n FROM schedules
		WHERE start_at >= '2026-11-01' AND start_at < '2027-01-01' GROUP BY 1 HAVING n = 8)`).Scan(&days); err != nil || days != 61 {
		t.Fatalf("days using all eight screens = %d, error = %v", days, err)
	}
	if err := applySQLFile(db, seed); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT (SELECT COUNT(*) FROM schedules WHERE id <= ?), (SELECT COUNT(*) FROM reservations), (SELECT SUM(amount) FROM payments)`, oldMax).Scan(&retained, &afterReservations, &afterPayments); err != nil {
		t.Fatal(err)
	}
	if retained != 278 || reservations != afterReservations || payments != afterPayments {
		t.Fatal("existing showtimes, reservations or payments changed")
	}
	var total int
	if err := db.QueryRow(`SELECT COUNT(*) FROM schedules`).Scan(&total); err != nil || total != 1669 {
		t.Fatalf("second application changed showtime count: %d, error = %v", total, err)
	}
}
