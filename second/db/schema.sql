PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

-- ============================================================
-- HAL Cinema second schema
-- 関連ファイル：D_IA33_03_データ項目一覧.xlsx / D_IA33_04_テーブル定義書.xlsx
-- ============================================================

-- ============================================================
-- DROP (再作成用)
-- ============================================================
DROP TRIGGER IF EXISTS trg_schedules_no_overlap_insert;
DROP TRIGGER IF EXISTS trg_schedules_no_overlap_update;

DROP TABLE IF EXISTS member_sessions;
DROP TABLE IF EXISTS admin_sessions;
DROP TABLE IF EXISTS admin_audit_log;
DROP TABLE IF EXISTS admin_users;
DROP TABLE IF EXISTS ticket_seat_sources;
DROP TABLE IF EXISTS admission_history;
DROP TABLE IF EXISTS ticket_admissions;
DROP TABLE IF EXISTS ticket_voids;
DROP TABLE IF EXISTS ticket_issues;
DROP TABLE IF EXISTS reservation_idempotency_keys;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS reservation_seat_history;
DROP TABLE IF EXISTS reservation_seats;
DROP TABLE IF EXISTS reservation_details;
DROP TABLE IF EXISTS reservations;
DROP TABLE IF EXISTS seats;
DROP TABLE IF EXISTS schedules;
DROP TABLE IF EXISTS schedule_settings;
DROP TABLE IF EXISTS movie_people;
DROP TABLE IF EXISTS movies;
DROP TABLE IF EXISTS people;
DROP TABLE IF EXISTS screens;
DROP TABLE IF EXISTS screen_types;
DROP TABLE IF EXISTS coupons;
DROP TABLE IF EXISTS payment_methods;
DROP TABLE IF EXISTS ticket_types;
DROP TABLE IF EXISTS inquiries;
DROP TABLE IF EXISTS news;
DROP TABLE IF EXISTS members;

BEGIN;

-- 管理者は CLI (-init-admin) で作成する。seed に平文の認証情報を置かない。
CREATE TABLE admin_users (
    id INTEGER PRIMARY KEY,
    login_id TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
);
CREATE TABLE admin_sessions (
    token_hash TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_sessions_admin ON admin_sessions(admin_id);
CREATE TABLE admin_audit_log (
    id INTEGER PRIMARY KEY,
    admin_id INTEGER NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    created_at INTEGER NOT NULL
);

-- ============================================================
-- members: 会員
-- xlsx: 会員ID / メールアドレス / パスワードハッシュ / 氏名 / 氏名かな / 電話番号 / メールマガジン希望
-- created_at は会員登録日時として second/backend の会員機能で使用。
-- ============================================================
CREATE TABLE members (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    email          TEXT    NOT NULL COLLATE NOCASE UNIQUE,
    password_hash  TEXT    NOT NULL,
    name           TEXT    NOT NULL,
    name_kana      TEXT    NOT NULL,
    tel            TEXT    NOT NULL,
    mail_magazine  INTEGER NOT NULL DEFAULT 0 CHECK (mail_magazine IN (0, 1)),
    created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE member_sessions (
    token_hash  TEXT PRIMARY KEY,
    member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    created_at  TEXT    NOT NULL,
    expires_at  TEXT    NOT NULL
);

-- ============================================================
-- coupons: クーポン
-- xlsx: クーポンID / クーポンコード / 割引ルール / クーポン名 / 割引額
-- クーポンコードは利用者へ配布するランダム値。割引条件は rule_code で判定する。
-- ============================================================
CREATE TABLE coupons (
    id               TEXT    PRIMARY KEY,
    code             TEXT    NOT NULL UNIQUE
                             CHECK (
                                 length(code) BETWEEN 8 AND 20
                                 AND code = upper(code)
                                 AND code NOT GLOB '*[^A-Z0-9]*'
                             ),
    rule_code        TEXT    NOT NULL DEFAULT 'per_seat'
                             CHECK (rule_code IN ('per_seat', 'late_show', 'group')),
    name             TEXT    NOT NULL DEFAULT '',
    description      TEXT,
    discount_amount  INTEGER NOT NULL CHECK (discount_amount >= 0),
    is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    CHECK (id GLOB 'C[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]')
);

-- ============================================================
-- payment_methods: 支払い方法
-- xlsx: 支払い方法ID / 支払い方法名
-- ============================================================
CREATE TABLE payment_methods (
    id             TEXT    PRIMARY KEY,
    code           TEXT    NOT NULL UNIQUE,
    name           TEXT    NOT NULL UNIQUE,
    display_order  INTEGER NOT NULL DEFAULT 999,
    is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- screen_types: スクリーン種別
-- xlsx: スクリーン種別ID / スクリーン種別名
-- 座席数は seats の実数を正とし、screen_types では二重管理しない。
-- ============================================================
CREATE TABLE screen_types (
    id         TEXT    PRIMARY KEY,
    name       TEXT    NOT NULL UNIQUE,
    -- 1席あたりの追加料金（3D 追加料金）。
    surcharge  INTEGER NOT NULL DEFAULT 0 CHECK (surcharge >= 0)
);

-- ============================================================
-- screens: スクリーン
-- xlsx: スクリーンID / スクリーン種別ID / スクリーン名
-- ============================================================
CREATE TABLE screens (
    id              TEXT    PRIMARY KEY,
    screen_type_id  TEXT    NOT NULL REFERENCES screen_types(id) ON DELETE RESTRICT,
    name            TEXT    NOT NULL UNIQUE
);

-- ============================================================
-- seats: 座席情報
-- xlsx: 座席ID / スクリーンID / 座席コード
-- スクリーン定員は有効座席数から算出する。
-- ============================================================
CREATE TABLE seats (
    id          INTEGER PRIMARY KEY,
    screen_id   TEXT    NOT NULL REFERENCES screens(id) ON DELETE CASCADE,
    seat_code   TEXT    NOT NULL,
    is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    UNIQUE (screen_id, seat_code)
);

-- ============================================================
-- people: 人物
-- xlsx: 人物ID / 人物名
-- ============================================================
CREATE TABLE people (
    id         INTEGER PRIMARY KEY,
    name       TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- movies: 作品
-- xlsx: 作品ID / 監督 / 出演者 / タイトル / タイトルかな / 英語タイトル /
--       レーティング / 上映時間 / ポスター画像URL / キャッチコピー / あらすじ / 上映開始日 / 作成日時 / 更新日時
-- データ項目一覧の ジャンル も作品属性として保持。
-- ============================================================
CREATE TABLE movies (
    id                    TEXT    PRIMARY KEY,
    director_person_id    INTEGER REFERENCES people(id) ON DELETE SET NULL,
    main_actor_person_id  INTEGER REFERENCES people(id) ON DELETE SET NULL,
    title                 TEXT    NOT NULL,
    title_kana            TEXT,
    title_en              TEXT,
    rating                TEXT,
    duration_min          INTEGER NOT NULL CHECK (duration_min > 0),
    poster_url            TEXT,
    tagline               TEXT,
    synopsis              TEXT,
    genre                 TEXT,
    screening_start_date  TEXT    NOT NULL
                          CHECK (screening_start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    -- 管理画面で設定する上映状態（now: 上映中 / coming: 公開予定 / ended: 公開終了）
    publication           TEXT    NOT NULL DEFAULT 'published' CHECK (publication IN ('draft', 'published', 'hidden')),
    status                TEXT    NOT NULL DEFAULT 'now' CHECK (status IN ('now', 'coming', 'ended')),
    created_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- movie_people: 作品関係者
-- xlsx: 作品ID / 人物ID / 役割 / 表示順
-- ============================================================
CREATE TABLE movie_people (
    movie_id       TEXT    NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    person_id      INTEGER NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    role           TEXT    NOT NULL,
    display_order  INTEGER NOT NULL DEFAULT 999 CHECK (display_order > 0),
    PRIMARY KEY (movie_id, person_id, role)
);

-- ============================================================
-- schedules: スケジュール
-- xlsx: スケジュールID / 作品ID / スクリーンID / 上映開始日時 / 上映終了日時
-- ============================================================
CREATE TABLE schedules (
    id          INTEGER PRIMARY KEY,
    movie_id    TEXT NOT NULL REFERENCES movies(id) ON DELETE RESTRICT,
    screen_id   TEXT NOT NULL REFERENCES screens(id) ON DELETE RESTRICT,
    start_at    TEXT NOT NULL,
    end_at      TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'cancelled')),
    notes       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    CHECK (end_at > start_at),
    CHECK (start_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*'),
    CHECK (end_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*'),
    UNIQUE (screen_id, start_at)
);

-- Bootstrap triggers accept historical seed data. On server startup,
-- cmd/server/schedule_rules.sql installs the preparation-time-aware triggers.
CREATE TABLE schedule_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    preparation_minutes INTEGER NOT NULL DEFAULT 15 CHECK (preparation_minutes BETWEEN 0 AND 240),
    next_schedule_id INTEGER NOT NULL DEFAULT 0
);
INSERT INTO schedule_settings (id) VALUES (1);

CREATE TRIGGER trg_schedules_no_overlap_insert
BEFORE INSERT ON schedules
FOR EACH ROW
WHEN EXISTS (
    SELECT 1
      FROM schedules
     WHERE screen_id = NEW.screen_id
       AND start_at < NEW.end_at
       AND end_at > NEW.start_at
)
BEGIN
    SELECT RAISE(ABORT, 'schedule overlaps another showtime on the same screen');
END;

CREATE TRIGGER trg_schedules_no_overlap_update
BEFORE UPDATE OF screen_id, start_at, end_at ON schedules
FOR EACH ROW
WHEN EXISTS (
    SELECT 1
      FROM schedules
     WHERE id <> NEW.id
       AND screen_id = NEW.screen_id
       AND start_at < NEW.end_at
       AND end_at > NEW.start_at
)
BEGIN
    SELECT RAISE(ABORT, 'schedule overlaps another showtime on the same screen');
END;

-- ============================================================
-- ticket_types: 券種
-- xlsx: チケット種別ID / チケット種別名 / 料金 / 必要座席数
-- ============================================================
CREATE TABLE ticket_types (
    id                   INTEGER PRIMARY KEY,
    code                 TEXT    NOT NULL UNIQUE,
    name                 TEXT    NOT NULL UNIQUE,
    price                INTEGER NOT NULL CHECK (price >= 0),
    -- 呪いのサービスデー（毎月13日）の価格。NULL は対象外。
    service_day_price    INTEGER CHECK (service_day_price IS NULL OR service_day_price >= 0),
    required_seat_count  INTEGER NOT NULL DEFAULT 1 CHECK (required_seat_count > 0),
    display_order        INTEGER NOT NULL DEFAULT 999,
    is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

-- ============================================================
-- reservations: 予約
-- xlsx: 予約ID / 予約番号 / スケジュールID / 会員ID / クーポンID / 予約ステータス / 予約作成日時
-- id は内部参照用の整数主キー、reservation_no は画面・メール表示用の R + 数字10桁。
-- created_at を予約日時として扱う。
-- seat_hold_expires_at が過ぎた pending 予約は座席占有対象から外す。
-- surcharge_unit_price / discount_amount は予約作成時点の3D追加料金（1席あたり）と割引総額。
-- 料金マスタを変更しても、予約確認で作成時の内訳を再現できるよう保存する。
-- ============================================================
CREATE TABLE reservations (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_no      TEXT    GENERATED ALWAYS AS ('R' || printf('%010d', id)) STORED UNIQUE,
    schedule_id         INTEGER NOT NULL REFERENCES schedules(id) ON DELETE RESTRICT,
    member_id           INTEGER REFERENCES members(id) ON DELETE RESTRICT,
    coupon_id           TEXT    REFERENCES coupons(id) ON DELETE SET NULL,
    customer_name       TEXT    NOT NULL,
    customer_name_kana  TEXT,
    customer_email      TEXT    NOT NULL,
    customer_tel        TEXT    NOT NULL,
    status              TEXT    NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'confirmed', 'cancelled', 'used', 'expired')),
    seat_hold_expires_at TEXT,
    surcharge_unit_price INTEGER NOT NULL DEFAULT 0 CHECK (surcharge_unit_price >= 0),
    discount_amount     INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    created_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at          TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- reservation_details: 予約明細
-- xlsx: 予約明細ID / 予約ID / チケット種別ID / 数量 / 単価 / 小計
-- ============================================================
CREATE TABLE reservation_details (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id  INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    ticket_type_id  INTEGER NOT NULL REFERENCES ticket_types(id) ON DELETE RESTRICT,
    quantity        INTEGER NOT NULL CHECK (quantity > 0),
    unit_price      INTEGER NOT NULL CHECK (unit_price >= 0),
    subtotal        INTEGER NOT NULL CHECK (subtotal >= 0)
);

-- ============================================================
-- reservation_seats: 予約座席
-- xlsx: 予約明細ID / スケジュールID / 座席ID
-- ============================================================
CREATE TABLE reservation_seats (
    reservation_detail_id  INTEGER NOT NULL REFERENCES reservation_details(id) ON DELETE CASCADE,
    schedule_id            INTEGER NOT NULL REFERENCES schedules(id) ON DELETE RESTRICT,
    seat_id                INTEGER NOT NULL REFERENCES seats(id) ON DELETE RESTRICT,
    created_at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    PRIMARY KEY (reservation_detail_id, seat_id),
    UNIQUE (schedule_id, seat_id)
);

-- 取消・期限切れで割当座席を解放した後も、予約時の座席番号を表示する。
CREATE TABLE reservation_seat_history (
    reservation_id  INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    seat_code       TEXT    NOT NULL,
    PRIMARY KEY (reservation_id, seat_code)
);

-- ============================================================
-- payments: 支払い
-- xlsx: 支払いID / 予約ID / 支払い方法ID / 支払金額 / 支払いステータス / 支払い日時
-- ============================================================
CREATE TABLE payments (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    reservation_id     INTEGER NOT NULL REFERENCES reservations(id) ON DELETE RESTRICT,
    payment_method_id  TEXT    NOT NULL REFERENCES payment_methods(id) ON DELETE RESTRICT,
    amount             INTEGER NOT NULL CHECK (amount >= 0),
    status             TEXT    NOT NULL DEFAULT 'unpaid'
                            CHECK (status IN ('unpaid', 'paid', 'failed', 'refunded', 'cancelled')),
    paid_at            TEXT,
    payment_due_at     TEXT,
    created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- ticket_issues: チケット発券履歴（四次開発 チケット発券システム）
-- 有効(active)な発券は予約ごとに1件。再発券・取消で以前の発券は voided になる。
-- QRコードの値は HALCINEMA-TICKET:<issue_no>:<座席別トークン>。
-- ============================================================
CREATE TABLE ticket_issues (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_no       TEXT    GENERATED ALWAYS AS ('T' || printf('%010d', id)) STORED UNIQUE,
    reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    issue_type     TEXT    NOT NULL CHECK (issue_type IN ('issue', 'reissue')),
    channel        TEXT    NOT NULL CHECK (channel IN ('member', 'guest', 'admin')),
    admin_id       INTEGER,
    reason         TEXT    NOT NULL DEFAULT '',
    qr_token       TEXT    NOT NULL UNIQUE,
    status         TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
    issued_at      TEXT    NOT NULL,
    voided_at      TEXT
);
CREATE TABLE IF NOT EXISTS ticket_seat_sources (
    issue_id INTEGER NOT NULL REFERENCES ticket_issues(id) ON DELETE CASCADE,
    seat_code TEXT NOT NULL,
    source_id INTEGER NOT NULL REFERENCES ticket_issues(id) ON DELETE CASCADE,
    PRIMARY KEY(issue_id,seat_code)
);
CREATE TABLE IF NOT EXISTS ticket_admissions (
    reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
    seat_code TEXT NOT NULL,
    issue_no TEXT NOT NULL,
    admin_id INTEGER NOT NULL,
    admitted_at TEXT NOT NULL,
    PRIMARY KEY(reservation_id,seat_code)
);
CREATE TABLE IF NOT EXISTS admission_history (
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
CREATE TABLE IF NOT EXISTS ticket_voids (
    issue_id INTEGER PRIMARY KEY REFERENCES ticket_issues(id) ON DELETE CASCADE,
    admin_id INTEGER NOT NULL,
    reason TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_ticket_issues_active ON ticket_issues(reservation_id) WHERE status = 'active';
CREATE INDEX idx_ticket_issues_reservation ON ticket_issues(reservation_id, issued_at);

-- ============================================================
-- reservation_idempotency_keys: 予約作成APIの冪等性管理
-- 同じキー・同じリクエストの再送には、最初に確定した応答を返す。
-- ============================================================
CREATE TABLE reservation_idempotency_keys (
    idempotency_key        TEXT    PRIMARY KEY,
    request_fingerprint    TEXT    NOT NULL,
    reservation_id         INTEGER UNIQUE REFERENCES reservations(id) ON DELETE RESTRICT,
    response_reservation_no TEXT,
    response_amount        INTEGER CHECK (response_amount IS NULL OR response_amount >= 0),
    response_status        TEXT,
    created_at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- inquiries: 問い合わせ
-- xlsx: お問い合わせID / 氏名 / メールアドレス / カテゴリ / メッセージ /
--       受付日時 / ステータス / 対応内容 / 対応日時 / 対応者
-- ============================================================
CREATE TABLE inquiries (
    id             TEXT    PRIMARY KEY,
    name           TEXT    NOT NULL,
    email          TEXT    NOT NULL,
    category       TEXT    NOT NULL,
    message        TEXT    NOT NULL,
    received_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    status         TEXT    NOT NULL DEFAULT 'new'
                          CHECK (status IN ('new', 'in_progress', 'resolved', 'closed')),
    response_body  TEXT,
    responded_at   TEXT,
    respondent     TEXT
);

-- ============================================================
-- news: お知らせ
-- xlsx: お知らせID / タイトル / 本文 / タグ / 公開日時
-- ============================================================
CREATE TABLE news (
    id            TEXT    PRIMARY KEY,
    title         TEXT    NOT NULL,
    body          TEXT    NOT NULL,
    tag           TEXT,
    published_at  TEXT    NOT NULL,
    is_published  INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
    created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- ============================================================
-- INDEXES
-- ============================================================
CREATE INDEX idx_member_sessions_member_id ON member_sessions(member_id);
CREATE INDEX idx_member_sessions_expires_at ON member_sessions(expires_at);

CREATE INDEX idx_screens_screen_type_id ON screens(screen_type_id);
CREATE INDEX idx_seats_screen_id ON seats(screen_id);
CREATE INDEX idx_movies_title ON movies(title);
CREATE INDEX idx_movie_people_person_id ON movie_people(person_id);
CREATE INDEX idx_schedules_movie_start_at ON schedules(movie_id, start_at);
CREATE INDEX idx_schedules_screen_start_at ON schedules(screen_id, start_at);

CREATE INDEX idx_reservations_member_created_at ON reservations(member_id, created_at);
CREATE INDEX idx_reservations_schedule_id ON reservations(schedule_id);
CREATE INDEX idx_reservations_status_hold_expires_at ON reservations(status, seat_hold_expires_at);
CREATE INDEX idx_reservation_details_reservation_id ON reservation_details(reservation_id);
CREATE INDEX idx_reservation_seats_schedule_id ON reservation_seats(schedule_id);
CREATE INDEX idx_reservation_seats_seat_id ON reservation_seats(seat_id);
CREATE INDEX idx_payments_reservation_id ON payments(reservation_id);
CREATE INDEX idx_reservation_idempotency_created_at ON reservation_idempotency_keys(created_at);
CREATE INDEX idx_inquiries_status_received_at ON inquiries(status, received_at);
CREATE INDEX idx_news_published_at ON news(published_at);

COMMIT;
