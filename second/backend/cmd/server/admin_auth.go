package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

const adminCookie = "halcinema_admin_session"

type adminAuth struct {
	db        *sql.DB
	mu        sync.Mutex
	attempts  map[string]adminAttempt
	dummyHash []byte
	now       func() time.Time
}
type adminAttempt struct {
	count    int
	inFlight int
	until    time.Time
}
type adminIdentity struct {
	ID      int64  `json:"id"`
	LoginID string `json:"loginId"`
}

func newAdminAuth(db *sql.DB) (*adminAuth, error) {
	for _, statement := range []string{
		`CREATE TABLE IF NOT EXISTS admin_users (id INTEGER PRIMARY KEY, login_id TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE, csrf_token TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL)`,
		`CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id)`,
		`CREATE TABLE IF NOT EXISTS admin_audit_log (id INTEGER PRIMARY KEY, admin_id INTEGER NOT NULL, method TEXT NOT NULL, path TEXT NOT NULL, status INTEGER NOT NULL, created_at INTEGER NOT NULL)`,
	} {
		if _, err := db.Exec(statement); err != nil {
			return nil, err
		}
	}
	hash, err := bcrypt.GenerateFromPassword([]byte("invalid-admin-login"), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	return &adminAuth{db: db, attempts: make(map[string]adminAttempt), dummyHash: hash, now: time.Now}, nil
}

func configureAdminProxies(router *gin.Engine) error {
	var proxies []string
	if configured := strings.TrimSpace(os.Getenv("ADMIN_TRUSTED_PROXIES")); configured != "" {
		for _, proxy := range strings.Split(configured, ",") {
			proxies = append(proxies, strings.TrimSpace(proxy))
		}
	}
	return router.SetTrustedProxies(proxies)
}

// Provisioning is explicit; normal startup never creates or resets credentials.
func (a *adminAuth) provision(ctx context.Context, loginID, password string, reset bool) error {
	if loginID == "" || len(loginID) > 128 || password == "" || len(password) > 72 {
		return errors.New("invalid admin credentials (password: 1-72 bytes)")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if reset {
		result, err := tx.ExecContext(ctx, `UPDATE admin_users SET password_hash = ? WHERE login_id = ?`, string(hash), loginID)
		if err != nil {
			return err
		}
		n, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if n != 1 {
			return errors.New("admin account not found")
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM admin_sessions WHERE admin_id = (SELECT id FROM admin_users WHERE login_id = ?)`, loginID); err != nil {
			return err
		}
	} else {
		if _, err := tx.ExecContext(ctx, `INSERT INTO admin_users (login_id,password_hash,created_at) VALUES (?,?,?)`, loginID, string(hash), time.Now().Unix()); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func adminSecureCookie() bool { return os.Getenv("ADMIN_COOKIE_SECURE") != "false" }

func setAdminCookie(c *gin.Context, token string, maxAge int) {
	http.SetCookie(c.Writer, &http.Cookie{Name: adminCookie, Value: token, Path: "/api/admin", HttpOnly: true, Secure: adminSecureCookie(), SameSite: http.SameSiteLaxMode, MaxAge: maxAge})
}

func adminOriginAllowed(c *gin.Context) bool {
	origin := c.GetHeader("Origin")
	if configured := os.Getenv("ADMIN_ORIGIN"); configured != "" {
		return origin == configured
	}
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || u.RawQuery != "" || u.Path != "" || u.Fragment != "" {
		return false
	}
	scheme := "http"
	if c.Request.TLS != nil {
		scheme = "https"
	}
	return origin == scheme+"://"+c.Request.Host
}

func (a *adminAuth) allowAttempt(ip string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	for key, item := range a.attempts {
		if !now.Before(item.until) && item.inFlight == 0 {
			delete(a.attempts, key)
		}
	}
	item := a.attempts[ip]
	if item.count+item.inFlight >= 5 || len(a.attempts) >= 10000 && item.count+item.inFlight == 0 {
		return false
	}
	if item.count+item.inFlight == 0 {
		item.until = now.Add(15 * time.Minute)
	}
	item.inFlight++
	a.attempts[ip] = item
	return true
}

// Reserve in-flight attempts to prevent parallel requests bypassing the limit.
func (a *adminAuth) finishAttempt(key string, failed, valid bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	item := a.attempts[key]
	item.inFlight--
	if failed {
		item.count++
	}
	if valid {
		item.count = 0
	}
	if item.count+item.inFlight == 0 {
		delete(a.attempts, key)
	} else {
		a.attempts[key] = item
	}
}

func (a *adminAuth) register(api *gin.RouterGroup) {
	api.POST("/admin/auth/login", a.login)
}

func (a *adminAuth) login(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if !adminOriginAllowed(c) {
		c.AbortWithStatusJSON(403, gin.H{"error": "許可されていない送信元です。"})
		return
	}
	limitJSONBody(c)
	var req struct {
		ID       string `json:"id"`
		Password string `json:"password"`
	}
	if c.ShouldBindJSON(&req) != nil || len(req.ID) > 128 || len(req.Password) > 72 {
		writeAPIError(c, 400, "入力内容を確認してください。")
		return
	}
	// ClientIP only accepts forwarded addresses from explicitly trusted proxies.
	key := c.ClientIP() + "\x00" + req.ID
	if !a.allowAttempt(key) {
		c.Header("Retry-After", "900")
		writeAPIError(c, 429, "ログイン試行が多すぎます。15分後に再度お試しください。")
		return
	}
	failed, valid := false, false
	defer func() { a.finishAttempt(key, failed, valid) }()
	var user adminIdentity
	var hash string
	err := a.db.QueryRowContext(c.Request.Context(), `SELECT id, login_id, password_hash FROM admin_users WHERE login_id = ? AND enabled = 1`, req.ID).Scan(&user.ID, &user.LoginID, &hash)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		writeAPIError(c, 500, "認証処理に失敗しました。")
		return
	}
	if err != nil {
		hash = string(a.dummyHash)
	}
	passwordErr := bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password))
	if err != nil || passwordErr != nil {
		failed = true
		writeAPIError(c, 401, "IDまたはパスワードが正しくありません。")
		return
	}
	valid = true
	token, err := randomToken(32)
	if err != nil {
		writeAPIError(c, 500, "認証処理に失敗しました。")
		return
	}
	csrf, err := randomToken(32)
	if err != nil {
		writeAPIError(c, 500, "認証処理に失敗しました。")
		return
	}
	now := a.now().Unix()
	tx, err := a.db.BeginTx(c.Request.Context(), nil)
	if err != nil {
		writeAPIError(c, 500, "認証処理に失敗しました。")
		return
	}
	defer tx.Rollback()
	old, _ := c.Cookie(adminCookie)
	_, err = tx.ExecContext(c.Request.Context(), `DELETE FROM admin_sessions WHERE token_hash = ? OR expires_at <= ? OR last_seen <= ?`, hashToken(old), now, now-1800)
	if err == nil {
		// Recheck credentials inside the transaction so a concurrent password
		// reset or account disable cannot issue a session from an old password.
		var result sql.Result
		result, err = tx.ExecContext(c.Request.Context(), `INSERT INTO admin_sessions (token_hash,admin_id,csrf_token,created_at,last_seen,expires_at) SELECT ?,id,?,?,?,? FROM admin_users WHERE id=? AND password_hash=? AND enabled=1`, hashToken(token), csrf, now, now, now+28800, user.ID, hash)
		if err == nil {
			var count int64
			count, err = result.RowsAffected()
			if err == nil && count != 1 {
				writeAPIError(c, 401, "IDまたはパスワードが正しくありません。")
				return
			}
		}
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		writeAPIError(c, 500, "認証処理に失敗しました。")
		return
	}
	setAdminCookie(c, token, 28800)
	c.JSON(200, gin.H{"admin": user, "csrfToken": csrf, "idleExpiresAt": (now + 1800) * 1000, "expiresAt": (now + 28800) * 1000})
}

func (a *adminAuth) require(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	token, _ := c.Cookie(adminCookie)
	var user adminIdentity
	var csrf string
	var lastSeen, expiresAt int64
	now := a.now().Unix()
	err := a.db.QueryRowContext(c.Request.Context(), `SELECT u.id,u.login_id,s.csrf_token,s.last_seen,s.expires_at FROM admin_sessions s JOIN admin_users u ON u.id=s.admin_id WHERE s.token_hash=? AND u.enabled=1 AND s.expires_at>? AND s.last_seen>?`, hashToken(token), now, now-1800).Scan(&user.ID, &user.LoginID, &csrf, &lastSeen, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		setAdminCookie(c, "", -1)
		c.AbortWithStatusJSON(401, gin.H{"error": "管理者ログインが必要です。"})
		return
	}
	if err != nil {
		c.AbortWithStatusJSON(500, gin.H{"error": "認証処理に失敗しました。"})
		return
	}
	unsafe := c.Request.Method != "GET" && c.Request.Method != "HEAD" && c.Request.Method != "OPTIONS"
	if unsafe && (!adminOriginAllowed(c) || subtle.ConstantTimeCompare([]byte(csrf), []byte(c.GetHeader("X-CSRF-Token"))) != 1) {
		c.AbortWithStatusJSON(403, gin.H{"error": "送信内容を確認できませんでした。ページを再読み込みしてください。"})
		return
	}
	c.Set("admin", user)
	c.Set("adminCSRF", csrf)
	c.Set("adminIdleExpiresAt", (lastSeen+1800)*1000)
	c.Set("adminExpiresAt", expiresAt*1000)
	c.Next()
	if unsafe {
		if _, err := a.db.Exec(`INSERT INTO admin_audit_log (admin_id,method,path,status,created_at) VALUES (?,?,?,?,?)`, user.ID, c.Request.Method, c.Request.URL.Path, c.Writer.Status(), now); err != nil {
			log.Printf("admin audit failed: %v", err)
		}
	}
}

func (a *adminAuth) registerProtected(admin *gin.RouterGroup) {
	admin.GET("/auth/me", func(c *gin.Context) {
		c.JSON(200, gin.H{"admin": c.MustGet("admin"), "csrfToken": c.MustGet("adminCSRF"), "idleExpiresAt": c.MustGet("adminIdleExpiresAt"), "expiresAt": c.MustGet("adminExpiresAt")})
	})
	// Only explicit user activity extends the idle timeout; background reads do not.
	admin.POST("/auth/activity", func(c *gin.Context) {
		token, _ := c.Cookie(adminCookie)
		now := a.now().Unix()
		result, err := a.db.ExecContext(c.Request.Context(), `UPDATE admin_sessions SET last_seen=? WHERE token_hash=? AND last_seen>? AND expires_at>?`, now, hashToken(token), now-1800, now)
		if err != nil {
			writeAPIError(c, 500, "認証処理に失敗しました。")
			return
		}
		count, err := result.RowsAffected()
		if err != nil {
			writeAPIError(c, 500, "認証処理に失敗しました。")
			return
		}
		if count != 1 {
			writeAPIError(c, 401, "管理者ログインが必要です。")
			return
		}
		c.JSON(200, gin.H{"idleExpiresAt": (now + 1800) * 1000, "expiresAt": c.MustGet("adminExpiresAt")})
	})
	admin.POST("/auth/logout", func(c *gin.Context) {
		token, _ := c.Cookie(adminCookie)
		if _, err := a.db.ExecContext(c.Request.Context(), `DELETE FROM admin_sessions WHERE token_hash=?`, hashToken(token)); err != nil {
			writeAPIError(c, 500, "ログアウトに失敗しました。")
			return
		}
		setAdminCookie(c, "", -1)
		c.Status(204)
	})
}
