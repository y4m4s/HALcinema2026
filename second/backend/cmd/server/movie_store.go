package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

var (
	errMovieNotFound     = errors.New("movie not found")
	errMovieHasSchedules = errors.New("movie has schedules")
)

const (
	movieTitleMaxRunes    = 100
	movieSynopsisMaxRunes = 400
	moviePersonMaxRunes   = 50
	movieGenreMaxRunes    = 100
	movieGenreMaxCount    = 10
	movieCastMaxCount     = 20
	movieDurationMax      = 999
	movieRoleDirector     = "監督"
	movieRoleCast         = "出演"
)

var (
	movieRatings  = map[string]bool{"G": true, "PG12": true, "R15+": true, "R18+": true}
	movieStatuses = map[string]bool{"now": true, "coming": true, "ended": true}
)

type adminMovie struct {
	ID                 string   `json:"id"`
	Title              string   `json:"title"`
	TitleEn            string   `json:"titleEn"`
	Rating             string   `json:"rating"`
	DurationMin        int      `json:"durationMin"`
	Genre              string   `json:"genre"`
	Director           string   `json:"director"`
	Cast               []string `json:"cast"`
	Synopsis           string   `json:"synopsis"`
	PosterURL          string   `json:"posterUrl"`
	ScreeningStartDate string   `json:"screeningStartDate"`
	Status             string   `json:"status"`
	Publication        string   `json:"publication"`
	UpdatedAt          string   `json:"updatedAt"`
}

type adminMovieInput struct {
	Title              string   `json:"title"`
	Rating             string   `json:"rating"`
	ScreeningStartDate string   `json:"screeningStartDate"`
	DurationMin        int      `json:"durationMin"`
	Genre              string   `json:"genre"`
	Director           string   `json:"director"`
	Cast               []string `json:"cast"`
	Synopsis           string   `json:"synopsis"`
	Status             string   `json:"status"`
	Publication        string   `json:"publication"`
}

// 項目ごとのエラー。キーはフロントの入力欄名に合わせる。
type movieValidationError struct {
	Fields map[string]string
}

func (e movieValidationError) Error() string {
	return "入力内容を確認してください。"
}

type movieStore struct {
	db *sql.DB
}

func newMovieStore(db *sql.DB) (*movieStore, error) {
	store := &movieStore{db: db}
	if err := store.migrate(context.Background()); err != nil {
		return nil, err
	}
	return store, nil
}

// status 列を持たない既存DBには列を追加する（既存の作品は「上映中」扱い）。
func (s *movieStore) migrate(ctx context.Context) error {
	rows, err := s.db.QueryContext(ctx, `PRAGMA table_info(movies)`)
	if err != nil {
		return err
	}
	defer rows.Close()

	hasPublication := false
	found, hasStatus := false, false
	for rows.Next() {
		var (
			cid, notNull, pk int
			name, colType    string
			defaultValue     sql.NullString
		)
		if err := rows.Scan(&cid, &name, &colType, &notNull, &defaultValue, &pk); err != nil {
			return err
		}
		found = true
		if name == "publication" {
			hasPublication = true
		}
		if name == "status" {
			hasStatus = true
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if !found {
		return errReservationSchemaMissing
	}
	if !hasPublication {
		if _, err = s.db.ExecContext(ctx, `ALTER TABLE movies ADD COLUMN publication TEXT NOT NULL DEFAULT 'published' CHECK(publication IN ('draft','published','hidden'))`); err != nil {
			return err
		}
	}
	if hasStatus {
		return nil
	}

	_, err = s.db.ExecContext(ctx, `ALTER TABLE movies ADD COLUMN status TEXT NOT NULL DEFAULT 'now' CHECK (status IN ('now', 'coming', 'ended'))`)
	return err
}

func normalizeMovieInput(in adminMovieInput) (adminMovieInput, error) {
	fields := map[string]string{}
	in.Title = strings.TrimSpace(in.Title)
	in.Director = strings.TrimSpace(in.Director)
	in.Synopsis = strings.TrimSpace(in.Synopsis)

	switch {
	case in.Title == "":
		fields["title"] = "タイトルを入力してください"
	case exceedsRunes(in.Title, movieTitleMaxRunes) || hasControlChars(in.Title):
		fields["title"] = fmt.Sprintf("タイトルは%d文字以内で入力してください", movieTitleMaxRunes)
	}

	if !movieRatings[in.Rating] {
		fields["rating"] = "年齢制限を選択してください"
	}
	switch in.Publication {
	case "", "published", "draft", "hidden":
	default:
		fields["publication"] = "掲載状態を選択してください"
	}
	if !movieStatuses[in.Status] {
		fields["status"] = "状態を選択してください"
	}

	if in.ScreeningStartDate == "" {
		fields["screeningStartDate"] = "公開日を入力してください"
	} else if _, err := time.Parse("2006-01-02", in.ScreeningStartDate); err != nil {
		fields["screeningStartDate"] = "公開日の形式が正しくありません"
	}

	if in.DurationMin < 1 || in.DurationMin > movieDurationMax {
		fields["durationMin"] = fmt.Sprintf("1〜%dの整数で入力してください", movieDurationMax)
	}

	// ジャンルは複数選択を "ホラー,謎" のようなカンマ区切りで保存する。
	genres := []string{}
	seenGenres := map[string]bool{}
	for _, genre := range strings.Split(in.Genre, ",") {
		genre = strings.TrimSpace(genre)
		if genre == "" || seenGenres[genre] {
			continue
		}
		seenGenres[genre] = true
		genres = append(genres, genre)
	}
	in.Genre = strings.Join(genres, ",")
	switch {
	case len(genres) > movieGenreMaxCount:
		fields["genre"] = fmt.Sprintf("ジャンルは%d個以内で選択してください", movieGenreMaxCount)
	case exceedsRunes(in.Genre, movieGenreMaxRunes) || hasControlChars(in.Genre):
		fields["genre"] = "ジャンルが正しくありません"
	}
	if exceedsRunes(in.Director, moviePersonMaxRunes) || hasControlChars(in.Director) {
		fields["director"] = fmt.Sprintf("監督名は%d文字以内で入力してください", moviePersonMaxRunes)
	}
	if exceedsRunes(in.Synopsis, movieSynopsisMaxRunes) {
		fields["synopsis"] = fmt.Sprintf("あらすじは%d文字以内で入力してください", movieSynopsisMaxRunes)
	}

	cast := make([]string, 0, len(in.Cast))
	seen := map[string]bool{}
	for _, name := range in.Cast {
		name = strings.TrimSpace(name)
		if name == "" || seen[name] {
			continue
		}
		if exceedsRunes(name, moviePersonMaxRunes) || hasControlChars(name) {
			fields["cast"] = fmt.Sprintf("出演者名は1人%d文字以内で入力してください", moviePersonMaxRunes)
			break
		}
		seen[name] = true
		cast = append(cast, name)
	}
	if len(cast) > movieCastMaxCount {
		fields["cast"] = fmt.Sprintf("出演者は%d人以内で入力してください", movieCastMaxCount)
	}
	in.Cast = cast

	if len(fields) > 0 {
		return in, movieValidationError{Fields: fields}
	}
	return in, nil
}

const adminMovieSelect = `
	SELECT m.id, m.title, COALESCE(m.title_en, ''), COALESCE(m.rating, ''), m.duration_min,
	       COALESCE(m.genre, ''), COALESCE(d.name, ''), COALESCE(m.synopsis, ''),
	       COALESCE(m.poster_url, ''), m.screening_start_date, m.status, m.publication, m.updated_at
	  FROM movies AS m
	  LEFT JOIN people AS d ON d.id = m.director_person_id`

func scanAdminMovie(scanner interface{ Scan(...any) error }) (adminMovie, error) {
	var movie adminMovie
	err := scanner.Scan(
		&movie.ID, &movie.Title, &movie.TitleEn, &movie.Rating, &movie.DurationMin,
		&movie.Genre, &movie.Director, &movie.Synopsis,
		&movie.PosterURL, &movie.ScreeningStartDate, &movie.Status, &movie.Publication, &movie.UpdatedAt,
	)
	movie.Cast = []string{}
	return movie, err
}

func (s *movieStore) List(ctx context.Context) ([]adminMovie, error) {
	rows, err := s.db.QueryContext(ctx, adminMovieSelect+` ORDER BY m.updated_at DESC, m.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	movies := []adminMovie{}
	index := map[string]int{}
	for rows.Next() {
		movie, err := scanAdminMovie(rows)
		if err != nil {
			return nil, err
		}
		index[movie.ID] = len(movies)
		movies = append(movies, movie)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	castRows, err := s.db.QueryContext(ctx, `
		SELECT mp.movie_id, p.name
		  FROM movie_people AS mp
		  JOIN people AS p ON p.id = mp.person_id
		 WHERE mp.role = ?
		 ORDER BY mp.movie_id, mp.display_order`, movieRoleCast)
	if err != nil {
		return nil, err
	}
	defer castRows.Close()
	for castRows.Next() {
		var movieID, name string
		if err := castRows.Scan(&movieID, &name); err != nil {
			return nil, err
		}
		if i, ok := index[movieID]; ok {
			movies[i].Cast = append(movies[i].Cast, name)
		}
	}
	return movies, castRows.Err()
}

func (s *movieStore) Get(ctx context.Context, id string) (adminMovie, error) {
	movie, err := scanAdminMovie(s.db.QueryRowContext(ctx, adminMovieSelect+` WHERE m.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return adminMovie{}, errMovieNotFound
	}
	if err != nil {
		return adminMovie{}, err
	}

	rows, err := s.db.QueryContext(ctx, `
		SELECT p.name
		  FROM movie_people AS mp
		  JOIN people AS p ON p.id = mp.person_id
		 WHERE mp.movie_id = ? AND mp.role = ?
		 ORDER BY mp.display_order`, id, movieRoleCast)
	if err != nil {
		return adminMovie{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return adminMovie{}, err
		}
		movie.Cast = append(movie.Cast, name)
	}
	return movie, rows.Err()
}

// Create は入力を検証して作品を登録する。posterURL が空ならポスターなし。
func (s *movieStore) Create(ctx context.Context, in adminMovieInput, posterURL string) (adminMovie, error) {
	in, err := normalizeMovieInput(in)
	if err != nil {
		return adminMovie{}, err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return adminMovie{}, err
	}
	defer tx.Rollback()

	id, err := nextMovieID(ctx, tx)
	if err != nil {
		return adminMovie{}, err
	}
	directorID, castIDs, err := resolveMoviePeople(ctx, tx, in)
	if err != nil {
		return adminMovie{}, err
	}

	_, err = tx.ExecContext(ctx, `
		INSERT INTO movies (
			id, director_person_id, main_actor_person_id, title, rating, duration_min,
			poster_url, synopsis, genre, screening_start_date, status, publication
		) VALUES (?,?,?,?,?,?,?,?,?,?,?,COALESCE(NULLIF(?,''),'draft'))`,
		id, directorID, firstPersonID(castIDs), in.Title, in.Rating, in.DurationMin,
		nullIfEmpty(posterURL), nullIfEmpty(in.Synopsis), nullIfEmpty(in.Genre), in.ScreeningStartDate, in.Status, in.Publication,
	)
	if err != nil {
		return adminMovie{}, err
	}
	if err := replaceMoviePeople(ctx, tx, id, directorID, castIDs); err != nil {
		return adminMovie{}, err
	}
	if err := tx.Commit(); err != nil {
		return adminMovie{}, err
	}
	return s.Get(ctx, id)
}

// Update は作品を更新する。posterURL が空なら今のポスターを残す。
// 置き換え前のポスターURLを返す（呼び出し側で古い画像を消すため）。
func (s *movieStore) Update(ctx context.Context, id string, in adminMovieInput, posterURL string) (adminMovie, string, error) {
	in, err := normalizeMovieInput(in)
	if err != nil {
		return adminMovie{}, "", err
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return adminMovie{}, "", err
	}
	defer tx.Rollback()

	var oldDuration int
	var oldPoster sql.NullString
	if err := tx.QueryRowContext(ctx, `SELECT poster_url,duration_min FROM movies WHERE id = ?`, id).Scan(&oldPoster, &oldDuration); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return adminMovie{}, "", errMovieNotFound
		}
		return adminMovie{}, "", err
	}

	directorID, castIDs, err := resolveMoviePeople(ctx, tx, in)
	if err != nil {
		return adminMovie{}, "", err
	}

	if in.Status != "now" || (in.Publication != "" && in.Publication != "published") {
		var reserved bool
		err := tx.QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM schedules s JOIN movies m ON m.id=s.movie_id
			WHERE s.movie_id=? AND m.status='now' AND m.publication='published'
			AND s.status='published' AND unixepoch(s.end_at)>unixepoch('now')
			AND `+activeReservationsSQL+`)`, id).Scan(&reserved)
		if err != nil {
			return adminMovie{}, "", err
		}
		if reserved {
			field := "status"
			if in.Status == "now" {
				field = "publication"
			}
			return adminMovie{}, "", movieValidationError{Fields: map[string]string{
				field: "予約または仮押さえのある上映回があるため、上映中・公開のままにしてください。",
			}}
		}
	}
	if oldDuration != in.DurationMin {
		if err := resizeShowings(ctx, tx, id, in.DurationMin); err != nil {
			return adminMovie{}, "", err
		}
	}
	newPoster := oldPoster
	if posterURL != "" {
		newPoster = sql.NullString{String: posterURL, Valid: true}
	}
	_, err = tx.ExecContext(ctx, `
		UPDATE movies
		   SET director_person_id = ?, main_actor_person_id = ?, title = ?, rating = ?, duration_min = ?,
		       poster_url = ?, synopsis = ?, genre = ?, screening_start_date = ?, status = ?, publication = COALESCE(NULLIF(?,''),publication),
		       updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
		 WHERE id = ?`,
		directorID, firstPersonID(castIDs), in.Title, in.Rating, in.DurationMin,
		newPoster, nullIfEmpty(in.Synopsis), nullIfEmpty(in.Genre), in.ScreeningStartDate, in.Status, in.Publication, id,
	)
	if err != nil {
		return adminMovie{}, "", err
	}
	if err := replaceMoviePeople(ctx, tx, id, directorID, castIDs); err != nil {
		return adminMovie{}, "", err
	}
	if err := tx.Commit(); err != nil {
		return adminMovie{}, "", err
	}

	movie, err := s.Get(ctx, id)
	replaced := ""
	if posterURL != "" && oldPoster.Valid {
		replaced = oldPoster.String
	}
	return movie, replaced, err
}

// Delete は作品を削除し、削除した作品のポスターURLを返す。
// 上映スケジュールが残っている作品は削除できない。
func (s *movieStore) Delete(ctx context.Context, id string) (string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	var poster sql.NullString
	if err := tx.QueryRowContext(ctx, `SELECT poster_url FROM movies WHERE id = ?`, id).Scan(&poster); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", errMovieNotFound
		}
		return "", err
	}

	var schedules int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM schedules WHERE movie_id = ?`, id).Scan(&schedules); err != nil {
		return "", err
	}
	if schedules > 0 {
		return "", errMovieHasSchedules
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM movies WHERE id = ?`, id); err != nil {
		return "", err
	}
	return poster.String, tx.Commit()
}

func nextMovieID(ctx context.Context, tx *sql.Tx) (string, error) {
	rows, err := tx.QueryContext(ctx, `SELECT id FROM movies WHERE id GLOB 'M[0-9]*'`)
	if err != nil {
		return "", err
	}
	defer rows.Close()

	maxNumber := 0
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return "", err
		}
		if n, err := strconv.Atoi(id[1:]); err == nil && n > maxNumber {
			maxNumber = n
		}
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	return fmt.Sprintf("M%03d", maxNumber+1), nil
}

// 名前で人物を探し、いなければ登録する。
func findOrCreatePerson(ctx context.Context, tx *sql.Tx, name string) (int64, error) {
	var id int64
	err := tx.QueryRowContext(ctx, `SELECT id FROM people WHERE name = ? ORDER BY id LIMIT 1`, name).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	result, err := tx.ExecContext(ctx, `INSERT INTO people (name) VALUES (?)`, name)
	if err != nil {
		return 0, err
	}
	return result.LastInsertId()
}

func resolveMoviePeople(ctx context.Context, tx *sql.Tx, in adminMovieInput) (sql.NullInt64, []int64, error) {
	var directorID sql.NullInt64
	if in.Director != "" {
		id, err := findOrCreatePerson(ctx, tx, in.Director)
		if err != nil {
			return directorID, nil, err
		}
		directorID = sql.NullInt64{Int64: id, Valid: true}
	}

	castIDs := make([]int64, 0, len(in.Cast))
	for _, name := range in.Cast {
		id, err := findOrCreatePerson(ctx, tx, name)
		if err != nil {
			return directorID, nil, err
		}
		castIDs = append(castIDs, id)
	}
	return directorID, castIDs, nil
}

func replaceMoviePeople(ctx context.Context, tx *sql.Tx, movieID string, directorID sql.NullInt64, castIDs []int64) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM movie_people WHERE movie_id = ? AND role IN (?, ?)`, movieID, movieRoleDirector, movieRoleCast); err != nil {
		return err
	}
	if directorID.Valid {
		if _, err := tx.ExecContext(ctx, `INSERT INTO movie_people (movie_id, person_id, role, display_order) VALUES (?, ?, ?, 1)`, movieID, directorID.Int64, movieRoleDirector); err != nil {
			return err
		}
	}
	for i, personID := range castIDs {
		if _, err := tx.ExecContext(ctx, `INSERT INTO movie_people (movie_id, person_id, role, display_order) VALUES (?, ?, ?, ?)`, movieID, personID, movieRoleCast, i+1); err != nil {
			return err
		}
	}
	return nil
}

func firstPersonID(ids []int64) sql.NullInt64 {
	if len(ids) == 0 {
		return sql.NullInt64{}
	}
	return sql.NullInt64{Int64: ids[0], Valid: true}
}

func nullIfEmpty(value string) sql.NullString {
	return sql.NullString{String: value, Valid: value != ""}
}
