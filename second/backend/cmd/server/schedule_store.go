package main

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed schedule_rules.sql
var scheduleRulesSQL string

var (
	errScheduleNotFound       = errors.New("上映回が見つかりません。")
	errScheduleConflict       = errors.New("同じスクリーンの上映と重複しています。清掃・入れ替え時間も確保してください。")
	errScheduleLocked         = errors.New("終了済みの上映回は編集・削除できません。")
	errScheduleStatusReserved = errors.New("予約または仮押さえがあるため公開状態を変更できません。最新の予約状況を確認してください。")
	errScheduleReserved       = errors.New("予約履歴がある上映回は作品・日時・スクリーンを変更できず、削除もできません。")
	errScheduleCancelled      = errors.New("中止した上映回は履歴として保持します。備考のみ変更できます。")
	errScheduleStartHistory   = errors.New("同じスクリーン・開始日時の上映履歴が存在します。開始時刻を変更してください。")
)

var scheduleJST = time.FixedZone("Asia/Tokyo", 9*60*60)

type scheduleStore struct{ db *sql.DB }
type scheduleInput struct {
	MovieID   string `json:"movieId"`
	ScreenID  string `json:"screenId"`
	Date      string `json:"date"`
	StartTime string `json:"startTime"`
	Status    string `json:"status"`
	Notes     string `json:"notes"`
}
type scheduleFieldError struct{ Fields map[string]string }

func (e scheduleFieldError) Error() string { return "入力内容を確認してください。" }

type adminSchedule struct {
	ID                    int64  `json:"id"`
	MovieID               string `json:"movieId"`
	MovieTitle            string `json:"movieTitle"`
	MoviePosterURL        string `json:"moviePosterUrl"`
	ScreenID              string `json:"screenId"`
	ScreenName            string `json:"screenName"`
	StartAt               string `json:"startAt"`
	EndAt                 string `json:"endAt"`
	Status                string `json:"status"`
	DisplayStatus         string `json:"displayStatus"`
	Notes                 string `json:"notes"`
	HasActiveReservations bool   `json:"hasActiveReservations"`
	ReservationCount      int    `json:"reservationCount"`
	CreatedAt             string `json:"createdAt"`
	UpdatedAt             string `json:"updatedAt"`
}
type adminScreen struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Type     string `json:"type"`
	Capacity int    `json:"capacity"`
}
type scheduleFilter struct{ Date, ScreenID, Query, Status, Order string }

func newScheduleStore(db *sql.DB) (*scheduleStore, error) {
	s := &scheduleStore{db: db}
	if err := s.migrate(context.Background()); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *scheduleStore) migrate(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `PRAGMA table_info(schedules)`)
	if err != nil {
		return err
	}
	columns := map[string]bool{}
	for rows.Next() {
		var cid, notnull, pk int
		var name, typ string
		var def sql.NullString
		if err := rows.Scan(&cid, &name, &typ, &notnull, &def, &pk); err != nil {
			rows.Close()
			return err
		}
		columns[name] = true
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if !columns["id"] {
		return errReservationSchemaMissing
	}
	for _, column := range []struct{ name, definition string }{
		{"status", `TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'cancelled'))`},
		{"notes", `TEXT NOT NULL DEFAULT ''`},
	} {
		if !columns[column.name] {
			if _, err := tx.ExecContext(ctx, `ALTER TABLE schedules ADD COLUMN `+column.name+` `+column.definition); err != nil {
				return err
			}
		}
	}
	if _, err := tx.ExecContext(ctx, scheduleRulesSQL); err != nil {
		return err
	}
	return tx.Commit()
}

const activeReservationsSQL = `EXISTS (SELECT 1 FROM reservations r WHERE r.schedule_id = s.id
    AND r.status IN ('pending','confirmed','used'))`

const scheduleSelect = `SELECT s.id, s.movie_id, m.title, COALESCE(m.poster_url, ''), s.screen_id, scr.name,
    s.start_at, s.end_at, s.status, s.notes, ` + activeReservationsSQL + `,
    (SELECT COUNT(*) FROM reservations r WHERE r.schedule_id = s.id), s.created_at, s.updated_at
    FROM schedules s JOIN movies m ON m.id = s.movie_id JOIN screens scr ON scr.id = s.screen_id`

func scanSchedule(row interface{ Scan(...any) error }) (adminSchedule, error) {
	var s adminSchedule
	err := row.Scan(&s.ID, &s.MovieID, &s.MovieTitle, &s.MoviePosterURL, &s.ScreenID, &s.ScreenName,
		&s.StartAt, &s.EndAt, &s.Status, &s.Notes, &s.HasActiveReservations, &s.ReservationCount, &s.CreatedAt, &s.UpdatedAt)
	s.DisplayStatus = s.Status
	if end, e := time.Parse(time.RFC3339, s.EndAt); e == nil && !end.After(time.Now()) && s.Status != "cancelled" {
		s.DisplayStatus = "ended"
	}
	return s, err
}

func (s *scheduleStore) Get(ctx context.Context, id int64) (adminSchedule, error) {
	result, err := scanSchedule(s.db.QueryRowContext(ctx, scheduleSelect+` WHERE s.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return result, errScheduleNotFound
	}
	return result, err
}

func (s *scheduleStore) List(ctx context.Context, f scheduleFilter) ([]adminSchedule, error) {
	fields := map[string]string{}
	if f.Date != "" {
		if _, err := time.Parse("2006-01-02", f.Date); err != nil {
			fields["date"] = "正しい日付を指定してください"
		}
	}
	if f.Status != "" && f.Status != "draft" && f.Status != "published" && f.Status != "cancelled" && f.Status != "ended" {
		fields["status"] = "公開状態が正しくありません"
	}
	if f.Order != "" && f.Order != "asc" && f.Order != "desc" {
		fields["order"] = "並び順が正しくありません"
	}
	if len(fields) > 0 {
		return nil, scheduleFieldError{fields}
	}
	query := scheduleSelect + ` WHERE 1=1`
	args := []any{}
	if f.Date != "" {
		// SQLite's local date is explicitly shifted to JST, independent of host timezone.
		query += ` AND date(s.start_at, '+9 hours') = ?`
		args = append(args, f.Date)
	}
	if f.ScreenID != "" {
		query += ` AND s.screen_id = ?`
		args = append(args, f.ScreenID)
	}
	if f.Query != "" {
		escaped := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(strings.TrimSpace(f.Query))
		query += ` AND m.title LIKE ? ESCAPE '\'`
		args = append(args, "%"+escaped+"%")
	}
	if f.Status == "ended" {
		query += ` AND s.status <> 'cancelled' AND unixepoch(s.end_at) <= unixepoch('now')`
	} else if f.Status != "" {
		query += ` AND s.status = ?`
		args = append(args, f.Status)
		if f.Status != "cancelled" {
			query += ` AND unixepoch(s.end_at) > unixepoch('now')`
		}
	}
	query += ` ORDER BY unixepoch(s.start_at)`
	if f.Order == "desc" {
		query += ` DESC`
	}
	query += `, s.screen_id, s.id`
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []adminSchedule{}
	for rows.Next() {
		item, err := scanSchedule(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

func (s *scheduleStore) Screens(ctx context.Context) ([]adminScreen, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT scr.id, scr.name, st.name, COUNT(seat.id)
        FROM screens scr JOIN screen_types st ON st.id = scr.screen_type_id
        LEFT JOIN seats seat ON seat.screen_id = scr.id AND seat.is_active = 1
        GROUP BY scr.id ORDER BY scr.id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	screens := []adminScreen{}
	for rows.Next() {
		var scr adminScreen
		if err := rows.Scan(&scr.ID, &scr.Name, &scr.Type, &scr.Capacity); err != nil {
			return nil, err
		}
		screens = append(screens, scr)
	}
	return screens, rows.Err()
}

func (s *scheduleStore) PreparationMinutes(ctx context.Context) (int, error) {
	var minutes int
	err := s.db.QueryRowContext(ctx, `SELECT preparation_minutes FROM schedule_settings WHERE id = 1`).Scan(&minutes)
	return minutes, err
}

// Acquire SQLite's write lock before reading validation inputs, across processes and
// reservation writers too. No deferred read -> write upgrade or in-process-only lock.
func (s *scheduleStore) beginWrite(ctx context.Context) (*sql.Tx, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE schedule_settings SET next_schedule_id = next_schedule_id WHERE id = 1`); err != nil {
		tx.Rollback()
		return nil, err
	}
	return tx, nil
}

func validateSchedule(ctx context.Context, tx *sql.Tx, in scheduleInput) (scheduleInput, time.Time, time.Time, error) {
	fields := map[string]string{}
	in.Notes = strings.TrimSpace(in.Notes)
	var duration int
	err := tx.QueryRowContext(ctx, `SELECT duration_min FROM movies WHERE id = ?`, in.MovieID).Scan(&duration)
	if errors.Is(err, sql.ErrNoRows) {
		fields["movieId"] = "登録済みの作品を選択してください"
	} else if err != nil {
		return in, time.Time{}, time.Time{}, err
	}
	var exists int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM screens WHERE id = ?`, in.ScreenID).Scan(&exists); err != nil {
		return in, time.Time{}, time.Time{}, err
	}
	if exists == 0 {
		fields["screenId"] = "スクリーンを選択してください"
	}
	if _, err := time.Parse("2006-01-02", in.Date); err != nil {
		fields["date"] = "正しい上映日を入力してください"
	}
	if _, err := time.Parse("15:04", in.StartTime); err != nil {
		fields["startTime"] = "正しい開始時刻を入力してください"
	}
	if in.Status != "draft" && in.Status != "published" && in.Status != "cancelled" {
		fields["status"] = "公開状態を選択してください"
	}
	if utf8.RuneCountInString(in.Notes) > 1000 {
		fields["notes"] = "備考は1000文字以内で入力してください"
	}
	if len(fields) > 0 {
		return in, time.Time{}, time.Time{}, scheduleFieldError{fields}
	}
	start, err := time.ParseInLocation("2006-01-02T15:04", in.Date+"T"+in.StartTime, scheduleJST)
	if err != nil {
		return in, time.Time{}, time.Time{}, scheduleFieldError{map[string]string{"date": "上映日時が正しくありません"}}
	}
	return in, start, start.Add(time.Duration(duration) * time.Minute), nil
}

func checkScheduleOverlap(ctx context.Context, tx *sql.Tx, id int64, screen, start, end, status string) error {
	if status == "cancelled" {
		return nil
	}
	var count int
	err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM schedules WHERE id <> ? AND screen_id = ? AND status <> 'cancelled'
        AND unixepoch(start_at) < unixepoch(?) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1)
        AND unixepoch(end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1) > unixepoch(?)`, id, screen, end, start).Scan(&count)
	if err != nil {
		return err
	}
	if count > 0 {
		return errScheduleConflict
	}
	return nil
}

func (s *scheduleStore) Save(ctx context.Context, id int64, input scheduleInput) (adminSchedule, error) {
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return adminSchedule{}, err
	}
	defer tx.Rollback()
	var old adminSchedule
	if id > 0 {
		old, err = scanSchedule(tx.QueryRowContext(ctx, scheduleSelect+` WHERE s.id = ?`, id))
		if errors.Is(err, sql.ErrNoRows) {
			return old, errScheduleNotFound
		}
		if err != nil {
			return old, err
		}
		if end, e := time.Parse(time.RFC3339, old.EndAt); e != nil || !end.After(time.Now()) {
			return old, errScheduleLocked
		}
	}
	in, start, end, err := validateSchedule(ctx, tx, input)
	if err != nil {
		return adminSchedule{}, err
	}
	startAt, endAt := start.Format(time.RFC3339), end.Format(time.RFC3339)
	oldStart, _ := time.Parse(time.RFC3339, old.StartAt)
	structural := id == 0 || old.MovieID != in.MovieID || old.ScreenID != in.ScreenID || !oldStart.Equal(start)
	// Preserve the duration snapshot when changing only notes/publication status.
	if !structural {
		startAt = old.StartAt
		endAt = old.EndAt
	}
	if id > 0 && old.Status == "cancelled" && (structural || in.Status != "cancelled") {
		return old, errScheduleCancelled
	}
	if old.HasActiveReservations && old.Status != in.Status {
		return old, errScheduleStatusReserved
	}
	if id > 0 && old.ReservationCount > 0 && structural {
		return old, errScheduleReserved
	}
	if structural && !start.After(time.Now()) {
		return old, scheduleFieldError{map[string]string{"startTime": "未来の上映日時を指定してください"}}
	}
	if id == 0 && in.Status == "cancelled" {
		return old, scheduleFieldError{map[string]string{"status": "新規登録は下書きまたは公開を選択してください"}}
	}
	if structural {
		// Preserve the existing UNIQUE(screen_id,start_at) contract, including
		// cancelled history, without rebuilding reservation-referenced tables.
		var sameStart int
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM schedules WHERE id <> ? AND screen_id = ? AND start_at = ?`, id, in.ScreenID, startAt).Scan(&sameStart); err != nil {
			return old, err
		}
		if sameStart > 0 {
			var active int
			if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM schedules WHERE id <> ? AND screen_id = ? AND start_at = ? AND status <> 'cancelled'`, id, in.ScreenID, startAt).Scan(&active); err != nil {
				return old, err
			}
			if active > 0 {
				return old, errScheduleConflict
			}
			return old, errScheduleStartHistory
		}
		if err := checkScheduleOverlap(ctx, tx, id, in.ScreenID, startAt, endAt, in.Status); err != nil {
			return old, err
		}
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	if id == 0 {
		err = tx.QueryRowContext(ctx, `UPDATE schedule_settings SET next_schedule_id = max(next_schedule_id, (SELECT COALESCE(MAX(id), 0) FROM schedules)) + 1 WHERE id = 1 RETURNING next_schedule_id`).Scan(&id)
		if err == nil {
			_, err = tx.ExecContext(ctx, `INSERT INTO schedules (id, movie_id, screen_id, start_at, end_at, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, in.MovieID, in.ScreenID, startAt, endAt, in.Status, in.Notes, now, now)
		}
	} else {
		_, err = tx.ExecContext(ctx, `UPDATE schedules SET movie_id=?, screen_id=?, start_at=?, end_at=?, status=?, notes=?, updated_at=? WHERE id=?`, in.MovieID, in.ScreenID, startAt, endAt, in.Status, in.Notes, now, id)
	}
	if err != nil {
		return old, fmt.Errorf("save schedule: %w", err)
	}
	saved, err := scanSchedule(tx.QueryRowContext(ctx, scheduleSelect+` WHERE s.id = ?`, id))
	if err != nil {
		return old, err
	}
	if err := tx.Commit(); err != nil {
		return old, err
	}
	return saved, nil
}

func (s *scheduleStore) Delete(ctx context.Context, id int64) error {
	tx, err := s.beginWrite(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	old, err := scanSchedule(tx.QueryRowContext(ctx, scheduleSelect+` WHERE s.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return errScheduleNotFound
	}
	if err != nil {
		return err
	}
	if end, e := time.Parse(time.RFC3339, old.EndAt); e != nil || !end.After(time.Now()) {
		return errScheduleLocked
	}
	if old.Status == "cancelled" {
		return errScheduleCancelled
	}
	if old.ReservationCount > 0 {
		return errScheduleReserved
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM schedules WHERE id = ?`, id); err != nil {
		return err
	}
	return tx.Commit()
}
