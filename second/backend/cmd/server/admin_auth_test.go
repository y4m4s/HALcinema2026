package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func testAdminAuth(t *testing.T) (*adminAuth, *gin.Engine) {
	t.Helper()
	t.Setenv("ADMIN_ORIGIN", "https://cinema.example")
	t.Setenv("ADMIN_COOKIE_SECURE", "true")
	t.Setenv("ADMIN_TRUSTED_PROXIES", "")
	store, err := openMemberStore(filepath.Join(t.TempDir(), "auth.sqlite3"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	auth, err := newAdminAuth(store.db)
	if err != nil {
		t.Fatal(err)
	}
	if err := auth.provision(context.Background(), "admin", "admin", false); err != nil {
		t.Fatal(err)
	}
	gin.SetMode(gin.TestMode)
	r := gin.New()
	if err := configureAdminProxies(r); err != nil {
		t.Fatal(err)
	}
	registerAdminRoutes(r.Group("/api"), auth, nil, nil, posterStorage{}, nil, nil)
	r.Group("/api/admin", auth.require).POST("/probe", func(c *gin.Context) { c.Status(204) })
	return auth, r
}

func TestAdminSuccessfulLoginsAndFailureReset(t *testing.T) {
	_, r := testAdminAuth(t)
	for i := 0; i < 7; i++ {
		adminTestLogin(t, r)
	}
	for cycle := 0; cycle < 2; cycle++ {
		for i := 0; i < 4; i++ {
			w := adminRequest(r, "POST", "/api/admin/auth/login", `{"id":"admin","password":"wrong"}`, "https://cinema.example", "", nil)
			if w.Code != 401 {
				t.Fatal(w.Code)
			}
		}
		adminTestLogin(t, r)
	}
}

func TestAdminProxyLimitsAreIsolatedAndCannotBeSpoofed(t *testing.T) {
	_, r := testAdminAuth(t)
	request := func(client, id string) int {
		req := httptest.NewRequest("POST", "/api/admin/auth/login", strings.NewReader(`{"id":"`+id+`","password":"wrong"}`))
		req.RemoteAddr = "192.0.2.1:1234"
		req.Header.Set("Origin", "https://cinema.example")
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", client)
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w.Code
	}
	for i := 0; i < 5; i++ {
		if request("198.51.100.1", "admin") != 401 {
			t.Fatal("unexpected login response")
		}
	}
	if request("198.51.100.2", "admin") != 429 {
		t.Fatal("untrusted X-Forwarded-For bypassed rate limit")
	}
	if request("198.51.100.2", "other-admin") != 401 {
		t.Fatal("another account must have a separate failure limit")
	}
	t.Setenv("ADMIN_TRUSTED_PROXIES", "192.0.2.1")
	if err := configureAdminProxies(r); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		if request("198.51.100.1", "admin") != 401 {
			t.Fatal("unexpected proxy response")
		}
	}
	if request("198.51.100.1", "admin") != 429 {
		t.Fatal("expected failed client to be limited")
	}
	if request("198.51.100.2", "admin") != 401 {
		t.Fatal("another client behind proxy was blocked")
	}
}

func TestAdminInFlightAttemptsCannotBypassLimit(t *testing.T) {
	a, _ := testAdminAuth(t)
	for i := 0; i < 5; i++ {
		if !a.allowAttempt("client") {
			t.Fatal("unexpected limit")
		}
	}
	if a.allowAttempt("client") {
		t.Fatal("parallel attempt bypassed limit")
	}
	for i := 0; i < 5; i++ {
		a.finishAttempt("client", false, true)
	}
	if !a.allowAttempt("client") {
		t.Fatal("successful attempts must not exhaust limit")
	}
	a.finishAttempt("client", false, true)
}

func TestAdminBackgroundReadsDoNotExtendIdleTimeout(t *testing.T) {
	a, r := testAdminAuth(t)
	now := time.Now().Truncate(time.Second)
	a.now = func() time.Time { return now }
	cookie, _ := adminTestLogin(t, r)
	for minute := 1; minute <= 30; minute++ {
		now = now.Add(time.Minute)
		w := adminRequest(r, "GET", "/api/admin/auth/me", "", "", "", cookie)
		want := 200
		if minute == 30 {
			want = 401
		}
		if w.Code != want {
			t.Fatalf("minute %d: got %d, want %d", minute, w.Code, want)
		}
	}
}

func TestAdminActivityExtendsIdleButNotAbsoluteExpiry(t *testing.T) {
	a, r := testAdminAuth(t)
	start := time.Now().Truncate(time.Second)
	now := start
	a.now = func() time.Time { return now }
	cookie, csrf := adminTestLogin(t, r)
	for interval := 1; interval <= 24; interval++ {
		now = start.Add(time.Duration(interval) * 20 * time.Minute)
		w := adminRequest(r, "POST", "/api/admin/auth/activity", "", "https://cinema.example", csrf, cookie)
		want := 200
		if interval == 24 {
			want = 401
		}
		if w.Code != want {
			t.Fatalf("interval %d: got %d, want %d", interval, w.Code, want)
		}
		if want == 200 {
			var response struct {
				Idle     int64 `json:"idleExpiresAt"`
				Absolute int64 `json:"expiresAt"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if response.Idle != now.Add(30*time.Minute).UnixMilli() || response.Absolute != start.Add(8*time.Hour).UnixMilli() {
				t.Fatal("incorrect session deadlines")
			}
		}
	}
}

func TestAdminActivityRequiresCSRFAndCannotReviveExpiredSession(t *testing.T) {
	a, r := testAdminAuth(t)
	now := time.Now().Truncate(time.Second)
	a.now = func() time.Time { return now }
	cookie, csrf := adminTestLogin(t, r)
	now = now.Add(29 * time.Minute)
	for _, pair := range [][2]string{{"https://cinema.example", ""}, {"https://evil.example", csrf}} {
		w := adminRequest(r, "POST", "/api/admin/auth/activity", "", pair[0], pair[1], cookie)
		if w.Code != 403 {
			t.Fatal(w.Code)
		}
	}
	now = now.Add(time.Minute)
	if w := adminRequest(r, "POST", "/api/admin/auth/activity", "", "https://cinema.example", csrf, cookie); w.Code != 401 {
		t.Fatal("expired session was revived", w.Code)
	}
}

func adminRequest(r http.Handler, method, path, body, origin, csrf string, cookie *http.Cookie) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.RemoteAddr = "192.0.2.1:1234"
	req.Header.Set("Content-Type", "application/json")
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	if csrf != "" {
		req.Header.Set("X-CSRF-Token", csrf)
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func adminTestLogin(t *testing.T, r http.Handler) (*http.Cookie, string) {
	t.Helper()
	w := adminRequest(r, "POST", "/api/admin/auth/login", `{"id":"admin","password":"admin"}`, "https://cinema.example", "", nil)
	if w.Code != 200 {
		t.Fatalf("login: %d %s", w.Code, w.Body)
	}
	var body struct {
		CSRF string `json:"csrfToken"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	cookies := w.Result().Cookies()
	if len(cookies) != 1 || body.CSRF == "" {
		t.Fatal("missing session or CSRF token")
	}
	return cookies[0], body.CSRF
}

func TestAdminRoutesRejectAnonymous(t *testing.T) {
	_, r := testAdminAuth(t)
	for _, path := range []string{"/api/admin/auth/me", "/api/admin/movies", "/api/admin/movies/1", "/api/admin/schedules", "/api/admin/schedules/options", "/api/admin/reservations/meta", "/api/admin/seats", "/api/admin/sales/summary", "/api/admin/sales/export.csv"} {
		w := adminRequest(r, "GET", path, "", "", "", nil)
		if w.Code != 401 {
			t.Errorf("%s: %d", path, w.Code)
		}
	}
	for _, method := range []string{"POST", "PUT", "DELETE"} {
		path := "/api/admin/movies"
		if method != "POST" {
			path += "/1"
		}
		if w := adminRequest(r, method, path, "{}", "https://cinema.example", "", nil); w.Code != 401 {
			t.Errorf("%s: %d", method, w.Code)
		}
	}
	// A bearer token alone (including a member token) cannot authenticate an admin.
	req := httptest.NewRequest("GET", "/api/admin/auth/me", nil)
	req.Header.Set("Authorization", "Bearer member-token")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != 401 {
		t.Fatal(w.Code)
	}
}

func TestAdminSessionAndCSRF(t *testing.T) {
	a, r := testAdminAuth(t)
	cookie, csrf := adminTestLogin(t, r)
	if !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteLaxMode || cookie.Path != "/api/admin" {
		t.Fatalf("cookie attributes: %+v", cookie)
	}
	var stored string
	if err := a.db.QueryRow(`SELECT token_hash FROM admin_sessions`).Scan(&stored); err != nil || stored == cookie.Value || stored != hashToken(cookie.Value) {
		t.Fatal("session must be hashed", err)
	}
	if w := adminRequest(r, "GET", "/api/admin/auth/me", "", "", "", cookie); w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal(w.Code)
	}
	for _, pair := range [][2]string{{"https://evil.example", csrf}, {"https://cinema.example", ""}, {"https://cinema.example", "wrong"}} {
		if w := adminRequest(r, "POST", "/api/admin/probe", "{}", pair[0], pair[1], cookie); w.Code != 403 {
			t.Fatal(w.Code)
		}
	}
	if w := adminRequest(r, "POST", "/api/admin/probe", "{}", "https://cinema.example", csrf, cookie); w.Code != 204 {
		t.Fatal(w.Code)
	}
	var count int
	a.db.QueryRow(`SELECT count(*) FROM admin_audit_log WHERE path='/api/admin/probe' AND status=204`).Scan(&count)
	if count != 1 {
		t.Fatal("missing audit entry")
	}
	if w := adminRequest(r, "POST", "/api/admin/auth/logout", "{}", "https://cinema.example", csrf, cookie); w.Code != 204 {
		t.Fatal(w.Code)
	}
	if w := adminRequest(r, "GET", "/api/admin/auth/me", "", "", "", cookie); w.Code != 401 {
		t.Fatal("logout did not revoke session")
	}
}

func TestAdminLoginThrottlingAndOrigin(t *testing.T) {
	_, r := testAdminAuth(t)
	for _, origin := range []string{"", "https://evil.example"} {
		if w := adminRequest(r, "POST", "/api/admin/auth/login", `{"id":"admin","password":"admin"}`, origin, "", nil); w.Code != 403 {
			t.Fatal(w.Code)
		}
	}
	for i := 0; i < 5; i++ {
		if w := adminRequest(r, "POST", "/api/admin/auth/login", `{"id":"admin","password":"wrong"}`, "https://cinema.example", "", nil); w.Code != 401 {
			t.Fatal(w.Code)
		}
	}
	if w := adminRequest(r, "POST", "/api/admin/auth/login", `{"id":"admin","password":"admin"}`, "https://cinema.example", "", nil); w.Code != 429 {
		t.Fatal(w.Code)
	}
}

func TestAdminExpiryDisableAndPasswordReset(t *testing.T) {
	a, r := testAdminAuth(t)
	for _, statement := range []string{
		`UPDATE admin_sessions SET last_seen = 0`,
		`UPDATE admin_sessions SET expires_at = 0`,
		`UPDATE admin_users SET enabled = 0`,
	} {
		cookie, _ := adminTestLogin(t, r)
		if _, err := a.db.Exec(statement); err != nil {
			t.Fatal(err)
		}
		if w := adminRequest(r, "GET", "/api/admin/auth/me", "", "", "", cookie); w.Code != 401 {
			t.Fatal(statement, w.Code)
		}
		a.db.Exec(`UPDATE admin_users SET enabled = 1`)
	}
	cookie, _ := adminTestLogin(t, r)
	if err := a.provision(context.Background(), "admin", "changed", true); err != nil {
		t.Fatal(err)
	}
	if w := adminRequest(r, "GET", "/api/admin/auth/me", "", "", "", cookie); w.Code != 401 {
		t.Fatal("reset did not revoke sessions")
	}
	if err := a.provision(context.Background(), "admin", "admin", false); err == nil {
		t.Fatal("provision must not overwrite existing credentials")
	}
	var hash string
	a.db.QueryRow(`SELECT password_hash FROM admin_users`).Scan(&hash)
	if hash == "changed" {
		t.Fatal("plaintext password")
	}
	// Expired throttles are removed and attempts may resume.
	a.attempts["192.0.2.1"] = adminAttempt{count: 5, until: time.Now().Add(-time.Minute)}
	if !a.allowAttempt("192.0.2.1") {
		t.Fatal("expired limiter")
	}
}
