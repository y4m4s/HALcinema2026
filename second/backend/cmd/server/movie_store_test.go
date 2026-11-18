package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func openTestMovieStore(t *testing.T) *movieStore {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "halcinema.sqlite3")
	applySQLFile(t, dbPath, filepath.Join("..", "..", "..", "db", "schema.sql"))
	applySQLFile(t, dbPath, filepath.Join("..", "..", "..", "db", "seed.sql"))

	members, err := openMemberStore(dbPath)
	if err != nil {
		t.Fatalf("openMemberStore() error = %v", err)
	}
	t.Cleanup(func() { members.Close() })

	store, err := newMovieStore(members.db)
	if err != nil {
		t.Fatalf("newMovieStore() error = %v", err)
	}
	return store
}

func validMovieInput() adminMovieInput {
	return adminMovieInput{
		Title:              "  夜明けのレクイエム ",
		Rating:             "PG12",
		ScreeningStartDate: "2026-10-01",
		DurationMin:        142,
		Genre:              " ドラマ, 謎,,ドラマ ",
		Director:           "高橋 誠",
		Cast:               []string{"中村 美咲", " 田中 翔太 ", "中村 美咲", ""},
		Synopsis:           "あらすじ",
		Status:             "coming",
	}
}

func TestMovieStoreCreateUpdateDelete(t *testing.T) {
	store := openTestMovieStore(t)
	ctx := context.Background()

	created, err := store.Create(ctx, validMovieInput(), "")
	if err != nil {
		t.Fatalf("Create() error = %v", err)
	}
	if created.ID != "M011" || created.Title != "夜明けのレクイエム" || created.Status != "coming" {
		t.Fatalf("Create() = %+v", created)
	}
	if created.Genre != "ドラマ,謎" {
		t.Fatalf("Create() genre = %q, want %q", created.Genre, "ドラマ,謎")
	}
	if created.Director != "高橋 誠" || strings.Join(created.Cast, ",") != "中村 美咲,田中 翔太" {
		t.Fatalf("Create() people = %q / %q", created.Director, created.Cast)
	}

	in := validMovieInput()
	in.Title = "夜明けのレクイエム 完全版"
	in.Director = ""
	in.Cast = []string{"小林 蒼"}
	in.Status = "now"
	updated, replaced, err := store.Update(ctx, created.ID, in, "/api/uploads/posters/a.png")
	if err != nil {
		t.Fatalf("Update() error = %v", err)
	}
	if replaced != "" || updated.Title != in.Title || updated.Director != "" || strings.Join(updated.Cast, ",") != "小林 蒼" || updated.PosterURL != "/api/uploads/posters/a.png" {
		t.Fatalf("Update() = %+v, replaced %q", updated, replaced)
	}

	// 新しい画像を指定しなければ今のポスターを残す。
	kept, _, err := store.Update(ctx, created.ID, in, "")
	if err != nil || kept.PosterURL != "/api/uploads/posters/a.png" {
		t.Fatalf("Update() without poster = %+v, %v", kept, err)
	}

	list, err := store.List(ctx)
	if err != nil {
		t.Fatalf("List() error = %v", err)
	}
	if len(list) != 11 {
		t.Fatalf("List() len = %d, want 11", len(list))
	}
	found := false
	for _, movie := range list {
		if movie.ID == created.ID {
			found = movie.Title == in.Title && strings.Join(movie.Cast, ",") == "小林 蒼"
		}
	}
	if !found {
		t.Fatalf("List() does not contain updated movie %s", created.ID)
	}

	poster, err := store.Delete(ctx, created.ID)
	if err != nil || poster != "/api/uploads/posters/a.png" {
		t.Fatalf("Delete() = %q, %v", poster, err)
	}
	if _, err := store.Get(ctx, created.ID); !errors.Is(err, errMovieNotFound) {
		t.Fatalf("Get() after delete error = %v", err)
	}
}

func TestMovieStoreRejectsInvalidInputAndScheduledDelete(t *testing.T) {
	store := openTestMovieStore(t)
	ctx := context.Background()

	in := validMovieInput()
	in.Title = " "
	in.DurationMin = 0
	in.Rating = "PG99"
	in.Status = "unknown"
	in.ScreeningStartDate = "2026/10/01"
	in.Synopsis = strings.Repeat("あ", movieSynopsisMaxRunes+1)
	_, err := store.Create(ctx, in, "")
	var validation movieValidationError
	if !errors.As(err, &validation) {
		t.Fatalf("Create() error = %v, want validation error", err)
	}
	for _, field := range []string{"title", "durationMin", "rating", "status", "screeningStartDate", "synopsis"} {
		if validation.Fields[field] == "" {
			t.Errorf("field %q has no error: %v", field, validation.Fields)
		}
	}

	if _, err := store.Delete(ctx, "M001"); !errors.Is(err, errMovieHasSchedules) {
		t.Fatalf("Delete(M001) error = %v, want errMovieHasSchedules", err)
	}
	if _, _, err := store.Update(ctx, "M999", validMovieInput(), ""); !errors.Is(err, errMovieNotFound) {
		t.Fatalf("Update(M999) error = %v, want errMovieNotFound", err)
	}
}

func TestMovieStoreMigratesMissingStatusColumn(t *testing.T) {
	store := openTestMovieStore(t)
	ctx := context.Background()
	if _, err := store.db.ExecContext(ctx, `ALTER TABLE movies DROP COLUMN status`); err != nil {
		t.Fatalf("drop status column: %v", err)
	}
	if _, err := newMovieStore(store.db); err != nil {
		t.Fatalf("newMovieStore() migrate error = %v", err)
	}
	movie, err := store.Get(ctx, "M001")
	if err != nil || movie.Status != "now" {
		t.Fatalf("Get() after migrate = %+v, %v", movie, err)
	}
}

var testPNG = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89")

func performMovieForm(t *testing.T, router http.Handler, method, path string, input adminMovieInput, poster []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	data, _ := json.Marshal(input)
	writer.WriteField("data", string(data))
	if poster != nil {
		part, _ := writer.CreateFormFile("poster", "poster.png")
		part.Write(poster)
	}
	writer.Close()

	req := httptest.NewRequest(method, path, &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestMovieAdminRoutes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	store := openTestMovieStore(t)
	posters := posterStorage{dir: filepath.Join(t.TempDir(), "posters")}
	router := gin.New()
	registerMovieAdminRoutes(router.Group("/api/admin"), store, posters)

	rec := performMovieForm(t, router, http.MethodPost, "/api/admin/movies", validMovieInput(), testPNG)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST status = %d, body = %s", rec.Code, rec.Body)
	}
	var created adminMovie
	json.Unmarshal(rec.Body.Bytes(), &created)
	if !strings.HasPrefix(created.PosterURL, posterPublicPathPrefix+"new-") || !strings.HasSuffix(created.PosterURL, ".png") {
		t.Fatalf("poster url = %q", created.PosterURL)
	}
	firstFile := filepath.Join(posters.dir, strings.TrimPrefix(created.PosterURL, posterPublicPathPrefix))
	if _, err := os.Stat(firstFile); err != nil {
		t.Fatalf("poster file not saved: %v", err)
	}

	// 画像を差し替えると古い画像は消える。
	rec = performMovieForm(t, router, http.MethodPut, "/api/admin/movies/"+created.ID, validMovieInput(), testPNG)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT status = %d, body = %s", rec.Code, rec.Body)
	}
	if _, err := os.Stat(firstFile); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("old poster still exists: %v", err)
	}

	// 画像以外は拒否し、ファイルも保存しない。
	rec = performMovieForm(t, router, http.MethodPost, "/api/admin/movies", validMovieInput(), []byte("<svg></svg>"))
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"poster"`) {
		t.Fatalf("invalid poster status = %d, body = %s", rec.Code, rec.Body)
	}

	// 入力エラーのときは画像を保存しない。
	bad := validMovieInput()
	bad.Title = ""
	rec = performMovieForm(t, router, http.MethodPost, "/api/admin/movies", bad, testPNG)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), `"title"`) {
		t.Fatalf("invalid input status = %d, body = %s", rec.Code, rec.Body)
	}
	if entries, _ := os.ReadDir(posters.dir); len(entries) != 1 {
		t.Fatalf("poster files = %d, want 1", len(entries))
	}

	req := httptest.NewRequest(http.MethodDelete, "/api/admin/movies/M001", nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("DELETE scheduled movie status = %d", rec.Code)
	}

	req = httptest.NewRequest(http.MethodDelete, "/api/admin/movies/"+created.ID, nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("DELETE status = %d, body = %s", rec.Code, rec.Body)
	}
	if entries, _ := os.ReadDir(posters.dir); len(entries) != 0 {
		t.Fatalf("poster files after delete = %d, want 0", len(entries))
	}

	req = httptest.NewRequest(http.MethodGet, "/api/admin/movies/"+created.ID, nil)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("GET deleted status = %d", rec.Code)
	}
}

func TestPosterStorageRemoveIgnoresForeignPaths(t *testing.T) {
	dir := t.TempDir()
	outside := filepath.Join(filepath.Dir(dir), "keep.txt")
	os.WriteFile(outside, []byte("x"), 0644)
	defer os.Remove(outside)

	posters := posterStorage{dir: dir}
	posters.remove("/api/uploads/posters/../keep.txt")
	posters.remove("https://image.tmdb.org/t/p/w500/a.jpg")
	if _, err := os.Stat(outside); err != nil {
		t.Fatalf("file outside poster dir was removed: %v", err)
	}
}
