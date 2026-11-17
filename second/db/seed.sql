PRAGMA foreign_keys = ON;

-- ============================================================
-- HAL Cinema second seed data
-- mock/db/schema.sql のサンプルデータを second/db/schema.sql 用に変換。
-- schema.sql 適用後の空DBへ投入する想定。
-- ============================================================

BEGIN;

-- ============================================================
-- screen_types / screens
-- ============================================================
-- surcharge は1席あたりの3D追加料金。frontend/src/data/pricing.ts と揃える。
INSERT INTO screen_types (id, name, surcharge) VALUES
('SCRT001', '大スクリーン', 400),
('SCRT002', '中スクリーン',   0),
('SCRT003', '小スクリーン',   0);

INSERT INTO screens (id, screen_type_id, name) VALUES
('SCR001', 'SCRT001', 'スクリーン1'),
('SCR002', 'SCRT001', 'スクリーン2'),
('SCR003', 'SCRT001', 'スクリーン3'),
('SCR004', 'SCRT002', 'スクリーン4'),
('SCR005', 'SCRT002', 'スクリーン5'),
('SCR006', 'SCRT003', 'スクリーン6'),
('SCR007', 'SCRT003', 'スクリーン7'),
('SCR008', 'SCRT003', 'スクリーン8');

-- 座席コードはフロントの座席表と同じ A1, A2 ... 形式で生成する。
-- 200席: 10行x20列 / 120席: 8行x15列 / 70席: 7行x10列
WITH RECURSIVE
screen_layouts(screen_id, capacity, columns) AS (
    VALUES
        ('SCR001', 200, 20),
        ('SCR002', 200, 20),
        ('SCR003', 200, 20),
        ('SCR004', 120, 15),
        ('SCR005', 120, 15),
        ('SCR006',  70, 10),
        ('SCR007',  70, 10),
        ('SCR008',  70, 10)
),
seat_numbers(screen_id, capacity, columns, n) AS (
    SELECT screen_id, capacity, columns, 1
      FROM screen_layouts
    UNION ALL
    SELECT screen_id, capacity, columns, n + 1
      FROM seat_numbers
     WHERE n < capacity
)
INSERT INTO seats (screen_id, seat_code)
SELECT
    screen_id,
    char(65 + CAST((n - 1) / columns AS INTEGER)) || CAST(((n - 1) % columns) + 1 AS TEXT)
FROM seat_numbers
ORDER BY screen_id, n;

-- ============================================================
-- payment_methods / coupons / ticket_types
-- ============================================================
INSERT INTO payment_methods (id, code, name, display_order) VALUES
('PT001', 'credit',  'クレジットカード', 1),
('PT002', 'qr',      'QR決済',           2),
('PT003', 'konbini', 'コンビニ払い',     3);

INSERT INTO coupons (id, code, rule_code, name, description, discount_amount) VALUES
('C0000000001', 'Q7M4X9KD2P', 'late_show', 'レイトショー割引', '20:00以降の回で1席100円引き', 100),
('C0000000002', 'Z8N3K6TP4A', 'group',     'グループ割引',     '4席以上で1席200円引き',       200),
('C0000000003', 'H6R2V8XM9Q', 'per_seat',  'ホラーコスプレ割引', '1席100円引き',             100),
('C0000000004', 'W4C9L2NP7D', 'per_seat',  'ウェルカムクーポン', '1席300円引き',             300),
('C0000000005', 'B5D8Y3QK6M', 'per_seat',  '誕生日クーポン',     '1席500円引き',             500),
('C0000000006', 'K3W7E5T9LA', 'per_seat',  '平日割引',           '1席150円引き',             150),
('C0000000007', 'M9S2C6V4NX', 'per_seat',  '会員特典',           '1席300円引き',             300),
('C0000000008', 'S2U8M4R7QP', 'per_seat',  '夏季特別割引',       '1席200円引き',             200),
('C0000000009', 'T6W2N9R5KC', 'per_seat',  '冬季特別割引',       '1席200円引き',             200),
('C0000000010', 'H4L9D2V8QA', 'per_seat',  '祝日割引',           '1席150円引き',             150);

-- price / service_day_price は frontend/src/data/pricing.ts と揃える。
-- サービスデー（毎月13日）は中学生以上が対象なので、child は NULL。
INSERT INTO ticket_types (id, code, name, price, service_day_price, required_seat_count, display_order, is_active) VALUES
(2, 'adult',      '一般',               1800, 1300, 1, 2, 1),
(3, 'university', '大学生・専門学生',   1600, 1300, 1, 3, 1),
(4, 'student',    '中学・高校生',       1400, 1300, 1, 4, 1),
(5, 'child',      '小学生・幼児',       1000, NULL, 1, 5, 1);

-- ============================================================
-- people
-- 1-99: 出演者 / 100番台: 監督
-- ============================================================
INSERT INTO people (id, name) VALUES
(  1, '吹越満'),
(  2, 'でんでん'),
(  3, '黒沢あすか'),
(  4, '神楽坂恵'),
(  5, '内野聖陽'),
(  6, '大竹しのぶ'),
(  7, '西村雅彦'),
(  8, '黒木瞳'),
(  9, '菅野莉央'),
( 10, '松たか子'),
( 11, '岡田将生'),
( 12, '木村佳乃'),
( 13, '山田裕貴'),
( 14, '伊藤沙莉'),
( 15, '染谷将太'),
( 16, '間宮祥太朗'),
( 17, '佐藤二朗'),
( 18, '恒松祐里'),
( 19, '阿部サダヲ'),
( 20, '水上恒司'),
( 21, '小栗旬'),
( 22, '尾野真千子'),
( 23, '長澤まさみ'),
( 24, '瀬戸康史'),
(101, '園子温'),
(102, '森田芳光'),
(103, '中田秀夫'),
(104, '石川淳一'),
(105, '永江二朗'),
(106, '中島哲也'),
(107, '永井聡'),
(108, '白石和彌'),
(109, '大友啓史'),
(110, '矢口史靖');

-- ============================================================
-- movies
-- ============================================================
INSERT INTO movies (
    id, director_person_id, main_actor_person_id, title, title_kana, title_en,
    rating, duration_min, poster_url, tagline, synopsis, genre, screening_start_date
) VALUES
('M001', 101,  1, '冷たい熱帯魚', 'つめたいねったいぎょ', '冷たい熱帯魚',
 'R18+', 146, 'https://image.tmdb.org/t/p/w500/8jzXKuuSMNYU0jSakJkdkzQcZbL.jpg',
 NULL,
 '死別した前妻の娘と現在の妻。折り合いの悪い二人に挟まれながら小さな熱帯魚店を営む社本信行。娘の万引き事件をきっかけに、大型熱帯魚店を経営する村田と関わり始め、引き返せない顛末へと引き込まれていく。',
 'ドラマ,スリラー,犯罪,ホラー', '2026-05-01'),

('M002', 102,  5, '黒い家', 'くろいいえ', '黒い家',
 'R15+', 118, 'https://image.tmdb.org/t/p/w500/s6JLXxlWUH2OVWKTw8XqfXPu4Cw.jpg',
 NULL,
 '保険会社の社員・若槻慎二は訪問先の家で首吊り死体を発見する。自殺として処理された事件に疑問を抱いた若槻が独自に調査を始めると、夫婦の保険金をめぐる異常な行動が次第に明らかになっていく。',
 'ホラー,謎', '2026-05-01'),

('M003', 103,  8, '仄暗い水の底から', 'ほのぐらいみずのそこから', '仄暗い水の底から',
 'PG12', 101, 'https://image.tmdb.org/t/p/w500/7JpBzb3Eb2fryzzSd9q64GwcDfe.jpg',
 NULL,
 '離婚調停中の淑美は娘・郁子と新しいマンションに引っ越す。雨漏りや異音が続く中、2年前に行方不明になった少女の霊が郁子に近づいていることを感じ始め、恐慌に陥っていく。',
 'ホラー,謎,スリラー', '2026-05-01'),

('M004', 104, 16, '変な家', 'へんないえ', '変な家',
 'PG12', 110, 'https://image.tmdb.org/t/p/w500/ArUTdQ84QNni5Uz0Mk54qc8wyJ.jpg',
 NULL,
 'オカルト系ユーチューバーの雨宮が不可解な間取り図の謎を解き明かそうとするうちに、その家にまつわる恐ろしい真実に近づいていく。',
 'スリラー,謎', '2026-08-01'),

('M005', 105, 18, 'きさらぎ駅', 'きさらぎえき', 'きさらぎ駅',
 'R15+', 82, 'https://image.tmdb.org/t/p/w500/fkH85I3onRvT2E2Fod4G3mjim4h.jpg',
 NULL,
 '2004年、女性がSNSにリアルタイム実況しながら見知らぬ無人駅「きさらぎ駅」に迷い込み、消息不明になった実話をベースにしたホラー。',
 'ホラー', '2026-08-08'),

('M006', 106, 10, '告白', 'こくはく', '告白',
 'R15+', 107, 'https://image.tmdb.org/t/p/w500/p8vr7jVwflsSqAq91nWcOPZ2RIv.jpg',
 NULL,
 '娘を殺された中学教師の森口悠子が終業式のホームルームで衝撃的な告白をする。そこから始まる連鎖する告白と復讐の物語。',
 'ドラマ,スリラー,謎', '2026-05-01'),

('M007', 107, 13, '爆弾', 'ばくだん', '爆弾',
 'PG12', 136, 'https://image.tmdb.org/t/p/w500/7d4Gb3R1W6OByg46V5TSCNbbpUW.jpg',
 'その男の予言は、なぜ当たるのか。',
 '酔っ払いとして連行された謎の中年男・スズキタゴサクが都内の爆弾を予告。刑事たちの問いかけをのらりくらりとかわしながら謎のクイズを出し始める。彼の正体と爆弾の真相とは。',
 'スリラー,謎,犯罪', '2026-05-01'),

('M008', 108, 19, '死刑にいたる病', 'しけいにいたるやまい', '死刑にいたる病',
 'G', 128, 'https://image.tmdb.org/t/p/w500/oMAnlf97UOyfQrFOGUE4bqPbmLo.jpg',
 NULL,
 '大学生・雅也のもとに稀代の連続殺人鬼・榛村から「最後の事件だけは冤罪だ」という手紙が届く。独自調査を始めた雅也が直面する、想像を超えた残酷な真相。',
 '謎,ドラマ,犯罪', '2026-05-01'),

('M009', 109, 21, 'ミュージアム', 'みゅーじあむ', 'ミュージアム',
 'G', 132, 'https://image.tmdb.org/t/p/w500/oHy3ntbb4PmK7iDouwftaLSabVy.jpg',
 NULL,
 '雨の日だけに起こる猟奇殺人事件を追う刑事・沢村久志。カエルのマスクを被った犯人「カエル男」との息詰まる追跡劇。',
 'ドラマ,スリラー', '2026-05-01'),

('M010', 110, 23, 'ドールハウス', 'どーるはうす', 'ドールハウス',
 'G', 110, 'https://image.tmdb.org/t/p/w500/gBCT1BbU5i0p9yj4M12Vvd2rVM2.jpg',
 NULL,
 '5歳の娘を亡くした夫婦が骨董市で娘に似た人形を迎えたことをきっかけに不可解な出来事が続発する。捨てても戻ってくる人形の秘密に迫るホラー。',
 'ホラー,謎', '2026-08-15');

-- ============================================================
-- movie_people
-- ============================================================
INSERT INTO movie_people (movie_id, person_id, role, display_order) VALUES
('M001', 101, '監督', 1),
('M002', 102, '監督', 1),
('M003', 103, '監督', 1),
('M004', 104, '監督', 1),
('M005', 105, '監督', 1),
('M006', 106, '監督', 1),
('M007', 107, '監督', 1),
('M008', 108, '監督', 1),
('M009', 109, '監督', 1),
('M010', 110, '監督', 1),

('M001',  1, '出演', 1),
('M001',  2, '出演', 2),
('M001',  3, '出演', 3),
('M001',  4, '出演', 4),
('M002',  5, '出演', 1),
('M002',  6, '出演', 2),
('M002',  7, '出演', 3),
('M003',  8, '出演', 1),
('M003',  9, '出演', 2),
('M004', 16, '出演', 1),
('M004', 17, '出演', 2),
('M005', 18, '出演', 1),
('M006', 10, '出演', 1),
('M006', 11, '出演', 2),
('M006', 12, '出演', 3),
('M007', 13, '出演', 1),
('M007', 14, '出演', 2),
('M007', 15, '出演', 3),
('M008', 19, '出演', 1),
('M008', 20, '出演', 2),
('M009', 21, '出演', 1),
('M009', 22, '出演', 2),
('M010', 23, '出演', 1),
('M010', 24, '出演', 2);

-- ============================================================
-- schedules
-- 上映回は「作品・スクリーン・開始時刻・上映曜日」のテンプレートとして持ち、
-- 上映週（frontend の DATES と同じ7日間）の各日へ展開して登録する。
-- テンプレートの内容は frontend/src/page-scripts/data.ts の screenSchedules と
-- 一致させる。playing_days は 0=日曜〜6=土曜、fill_status は下の占有シード用。
-- ============================================================
CREATE TEMP TABLE _schedule_templates(
    movie_id     TEXT NOT NULL,
    screen_id    TEXT NOT NULL,
    start_clock  TEXT NOT NULL,
    end_clock    TEXT NOT NULL,
    playing_days TEXT NOT NULL,
    fill_status  TEXT NOT NULL
);
INSERT INTO _schedule_templates
    (movie_id, screen_id, start_clock, end_clock, playing_days, fill_status) VALUES
('M001', 'SCR001', '11:20', '13:46', '0123456', 'soldout'),    -- 冷たい熱帯魚
('M001', 'SCR001', '17:00', '19:26', '0123456', 'ok'),         -- 冷たい熱帯魚
('M001', 'SCR003', '14:15', '16:41', '0123456', 'few'),        -- 冷たい熱帯魚
('M001', 'SCR003', '19:25', '21:51', '0123456', 'ok'),         -- 冷たい熱帯魚
('M002', 'SCR002', '11:00', '12:58', '012345', 'soldout'),     -- 黒い家
('M002', 'SCR002', '18:45', '20:43', '012345', 'ok'),          -- 黒い家
('M002', 'SCR005', '15:35', '17:33', '012345', 'few'),         -- 黒い家
('M003', 'SCR004', '09:55', '11:36', '23456', 'ok'),           -- 仄暗い水の底から
('M003', 'SCR004', '21:15', '22:56', '23456', 'ok'),           -- 仄暗い水の底から
('M003', 'SCR006', '15:20', '17:01', '23456', 'soldout'),      -- 仄暗い水の底から
('M006', 'SCR002', '09:00', '10:47', '01345', 'soldout'),      -- 告白
('M006', 'SCR002', '14:00', '15:47', '01345', 'few'),          -- 告白
('M006', 'SCR002', '20:55', '22:42', '01345', 'ok'),           -- 告白
('M006', 'SCR007', '11:15', '13:02', '01345', 'ok'),           -- 告白
('M006', 'SCR007', '15:20', '17:07', '01345', 'soldout'),      -- 告白
('M006', 'SCR007', '19:45', '21:32', '01345', 'ok'),           -- 告白
('M007', 'SCR003', '09:15', '11:31', '3456', 'ok'),            -- 爆弾
('M007', 'SCR003', '11:45', '14:01', '3456', 'soldout'),       -- 爆弾
('M007', 'SCR003', '16:55', '19:11', '3456', 'few'),           -- 爆弾
('M007', 'SCR003', '22:05', '00:21', '3456', 'ok'),            -- 爆弾
('M007', 'SCR008', '10:40', '12:56', '3456', 'few'),           -- 爆弾
('M007', 'SCR008', '14:20', '16:36', '3456', 'ok'),            -- 爆弾
('M007', 'SCR008', '18:05', '20:21', '3456', 'soldout'),       -- 爆弾
('M007', 'SCR008', '21:55', '00:11', '3456', 'ok'),            -- 爆弾
('M008', 'SCR001', '09:00', '11:08', '023456', 'ok'),          -- 死刑にいたる病
('M008', 'SCR001', '21:20', '23:28', '023456', 'few'),         -- 死刑にいたる病
('M008', 'SCR004', '14:10', '16:18', '023456', 'ok'),          -- 死刑にいたる病
('M009', 'SCR005', '11:05', '13:17', '12456', 'few'),          -- ミュージアム
('M009', 'SCR005', '19:50', '22:02', '12456', 'ok'),           -- ミュージアム
('M009', 'SCR006', '17:15', '19:27', '12456', 'soldout')       -- ミュージアム
;

CREATE TEMP TABLE _schedule_dates(show_date TEXT PRIMARY KEY);
INSERT INTO _schedule_dates (show_date)
WITH RECURSIVE week(show_date) AS (
    VALUES ('2026-05-12')
    UNION ALL
    SELECT date(show_date, '+1 day') FROM week WHERE show_date < '2026-05-18'
)
SELECT show_date FROM week;

INSERT INTO schedules (movie_id, screen_id, start_at, end_at)
SELECT
    t.movie_id,
    t.screen_id,
    d.show_date || 'T' || t.start_clock || ':00+09:00',
    -- 終了が開始より小さい回は日跨ぎ（例: 22:05 開始 / 00:21 終了）。
    CASE WHEN t.end_clock > t.start_clock
         THEN d.show_date
         ELSE date(d.show_date, '+1 day')
    END || 'T' || t.end_clock || ':00+09:00'
FROM _schedule_dates AS d
JOIN _schedule_templates AS t
  ON instr(t.playing_days, strftime('%w', d.show_date)) > 0
ORDER BY d.show_date, t.screen_id, t.start_clock;

-- ============================================================
-- 予約状況シード (reservations / reservation_details / reservation_seats)
-- 上映スケジュール画面の予約状況表示（◎余裕あり / △残りわずか / 販売終了）を
-- DBの実際の座席占有から再現するためのデータ。
-- 各上映回ごとに占有目標 status を割り当て、座席数を以下のとおり埋める。
--   soldout(販売終了)  … 全席を予約済みにする（残席0）
--   few(残りわずか)    … 定員の約92%を予約済み（残席 約8% ≦ 15%）
--   ok(余裕あり)       … 定員の約40%を予約済み
-- 占有数を維持しつつ、1予約あたり1〜4席に分割する。
-- status の値は frontend のモック表示 (page-scripts/data.ts) と一致させている。
-- ============================================================
-- 占有目標は上映回テンプレートの fill_status（= data.ts の slot.status）を使う。
-- 同じ上映回が7日分あるため、どの日付タブでも同じ表示になる。
CREATE TEMP TABLE _schedule_fill(schedule_id INTEGER PRIMARY KEY, status TEXT NOT NULL);
INSERT INTO _schedule_fill (schedule_id, status)
SELECT sch.id, t.fill_status
  FROM schedules AS sch
  JOIN _schedule_templates AS t
    ON t.movie_id = sch.movie_id
   AND t.screen_id = sch.screen_id
   AND t.start_clock = substr(sch.start_at, 12, 5);

-- 予約済み席数は従来の上映回別目標と同じ。席だけを1〜4席単位の予約に分ける。
-- 10席を 1 / 2 / 3 / 4 席の4組に分け、最後の組は残り席数に合わせる。
CREATE TEMP TABLE _seed_assignments AS
WITH target AS (
    SELECT f.schedule_id, sch.screen_id,
        CASE f.status
            WHEN 'soldout' THEN sc.capacity
            WHEN 'few' THEN sc.capacity - CAST(sc.capacity * 0.08 AS INTEGER)
            ELSE CAST(sc.capacity * 0.4 AS INTEGER)
        END AS reserve_count
    FROM _schedule_fill f
    JOIN schedules sch ON sch.id = f.schedule_id
    JOIN (
        SELECT screen_id, COUNT(*) AS capacity FROM seats
        WHERE is_active = 1 GROUP BY screen_id
    ) sc ON sc.screen_id = sch.screen_id
), ranked AS (
    SELECT t.schedule_id, t.reserve_count, se.id AS seat_id, se.seat_code,
        ROW_NUMBER() OVER (PARTITION BY t.schedule_id ORDER BY random()) AS rn
    FROM target t JOIN seats se ON se.screen_id = t.screen_id AND se.is_active = 1
), chosen AS (
    SELECT schedule_id, seat_id, seat_code
    FROM ranked WHERE rn <= reserve_count
), ordered AS (
    SELECT schedule_id, seat_id, seat_code,
        ROW_NUMBER() OVER (
            PARTITION BY schedule_id
            ORDER BY substr(seat_code, 1, 1), CAST(substr(seat_code, 2) AS INTEGER)
        ) - 1 AS position
    FROM chosen
)
SELECT schedule_id, seat_id, seat_code,
    (position / 10) * 4 + CASE
        WHEN position % 10 = 0 THEN 0
        WHEN position % 10 < 3 THEN 1
        WHEN position % 10 < 6 THEN 2
        ELSE 3
    END AS group_no
FROM ordered;

CREATE TEMP TABLE _seed_groups AS
SELECT schedule_id, group_no, seat_count,
    ROW_NUMBER() OVER (ORDER BY schedule_id, group_no) AS reservation_id
FROM (
    SELECT schedule_id, group_no, COUNT(*) AS seat_count
    FROM _seed_assignments GROUP BY schedule_id, group_no
);

-- 予約IDは上映回と組番号の順に連番で採番する。
INSERT INTO reservations
    (id, schedule_id, member_id, customer_name, customer_name_kana,
     customer_email, customer_tel, status, surcharge_unit_price, created_at, updated_at)
SELECT g.reservation_id,
    g.schedule_id, NULL, 'サンプル予約 ' || printf('%02d', g.group_no + 1),
    'さんぷるよやく', printf('seed+%d-%d@example.com', g.schedule_id, g.group_no + 1),
    '00000000000', 'confirmed', st.surcharge,
    '2026-05-20T10:00:00+09:00', '2026-05-20T10:00:00+09:00'
FROM _seed_groups g
JOIN schedules sch ON sch.id = g.schedule_id
JOIN screens scr ON scr.id = sch.screen_id
JOIN screen_types st ON st.id = scr.screen_type_id;

-- 一般券は13日のサービスデー価格を適用する。1券につき1席。
INSERT INTO reservation_details
    (id, reservation_id, ticket_type_id, quantity, unit_price, subtotal)
SELECT r.id, r.id, 2, g.seat_count,
    CASE WHEN substr(sch.start_at, 9, 2) = '13' THEN 1300 ELSE 1800 END,
    g.seat_count * CASE WHEN substr(sch.start_at, 9, 2) = '13' THEN 1300 ELSE 1800 END
FROM _seed_groups g
JOIN reservations r ON r.id = g.reservation_id
JOIN schedules sch ON sch.id = g.schedule_id;

INSERT INTO reservation_seats (reservation_detail_id, schedule_id, seat_id)
SELECT g.reservation_id, a.schedule_id, a.seat_id
FROM _seed_assignments a
JOIN _seed_groups g ON g.schedule_id = a.schedule_id AND g.group_no = a.group_no;

INSERT INTO reservation_seat_history (reservation_id, seat_code)
SELECT g.reservation_id, a.seat_code
FROM _seed_assignments a
JOIN _seed_groups g ON g.schedule_id = a.schedule_id AND g.group_no = a.group_no;

-- 支払いシード (payments)
-- 売上管理（/admin/sales）の表示確認用。上の予約はすべて確定済みなので、
-- 予約時に支払い済みとなるクレジットカード・QR決済の「paid」として登録する。
-- （コンビニ払いは入金確定処理がなく売上にならないため含めない）
-- 支払日時は上映の1〜7日前に散らし、日本時間の日付をまたぐよう時刻もずらす。保存形式はアプリと同じUTC。
INSERT INTO payments
    (reservation_id, payment_method_id, amount, status, paid_at, payment_due_at, created_at, updated_at)
SELECT
    r.id,
    CASE r.id % 3 WHEN 0 THEN 'PT002' ELSE 'PT001' END,
    rd.subtotal + r.surcharge_unit_price * g.seat_count,
    'paid',
    strftime('%Y-%m-%dT%H:%M:%SZ', sch.start_at, '-' || (r.id % 7 + 1) || ' days', '-' || (r.id % 11) || ' hours'),
    NULL,
    strftime('%Y-%m-%dT%H:%M:%SZ', sch.start_at, '-' || (r.id % 7 + 1) || ' days', '-' || (r.id % 11) || ' hours'),
    strftime('%Y-%m-%dT%H:%M:%SZ', sch.start_at, '-' || (r.id % 7 + 1) || ' days', '-' || (r.id % 11) || ' hours')
FROM _seed_groups AS g
JOIN reservations AS r ON r.id = g.reservation_id
JOIN reservation_details AS rd ON rd.reservation_id = r.id
JOIN schedules AS sch ON sch.id = r.schedule_id;

DROP TABLE _seed_groups;
DROP TABLE _seed_assignments;
DROP TABLE _schedule_fill;
DROP TABLE _schedule_dates;
DROP TABLE _schedule_templates;

-- ============================================================
-- news
-- ============================================================
INSERT INTO news (id, title, body, tag, published_at, is_published) VALUES
('N0001', 'GWスペシャル「ドールハウス」舞台挨拶 — 5月3日(土)開催決定',
 'GWスペシャル企画として、「ドールハウス」の舞台挨拶付き上映を5月3日(土)に開催します。登壇者やチケット販売方法などの詳細は、決まり次第このページでお知らせします。',
 'お知らせ', '2025-04-20', 1),
('N0002', '第3回 HALシネマ ホラー映画祭 2025年6月開催決定',
 '第3回 HALシネマ ホラー映画祭を2025年6月に開催します。新旧の注目作上映に加え、監督トークや深夜上映などの特別企画を予定しています。',
 'イベント', '2025-04-15', 1),
('N0003', '毎月13日は「呪いのサービスデー」— 中学生以上1,300円',
 '毎月13日は「呪いのサービスデー」として、中学生以上の券種を1,300円でご鑑賞いただけます。特別興行や一部イベント上映は対象外となる場合があります。',
 'キャンペーン', '2025-04-10', 1),
('N0004', 'スクリーン7・8リニューアル完了 — 最新ドルビーアトモス導入',
 'スクリーン7・8のリニューアル工事が完了し、最新のドルビーアトモス環境を導入しました。より立体的で緊張感のある音響体験を、ホラー・ミステリー・サスペンス作品でお楽しみください。',
 'お知らせ', '2025-04-01', 1),
('N0005', '4月8日(火)システムメンテナンスのため終日休業',
 '4月8日(火)はシステムメンテナンスのため、全館終日休業いたします。オンラインチケット購入およびお問い合わせフォームも一部時間帯でご利用いただけません。',
 'メンテナンス', '2025-03-28', 1),
('N0006', '「呪縛の家」2025年6月公開決定',
 '「呪縛の家」の公開が2025年6月に決定しました。予告映像や上映スケジュールは、決まり次第お知らせします。',
 '新作情報', '2025-03-15', 1),
('N0007', '「深淵より」2025年7月公開決定',
 '深海を舞台にした新感覚ホラー「深淵より」が2025年7月公開予定です。詳細な上映情報は後日公開します。',
 '新作情報', '2025-03-01', 1),
('N0008', '「カラダ探し」特集上映を開催',
 '「カラダ探し」の特集上映を開催します。監督トークショー付きのスペシャル上映です。',
 'イベント', '2025-02-20', 1),
('N0009', '公式スマートフォンアプリをリリース',
 '公式スマートフォンアプリのリリースにより、オンライン予約機能がより便利になりました。チケット購入や上映情報の確認にご利用ください。',
 'お知らせ', '2025-02-01', 1),
('N0010', 'HAL CINEMA MEMBERSのご案内 — 会員登録のメリットと登録方法',
 'HAL CINEMA MEMBERSは、オンライン予約をよりスムーズに利用するための無料会員サービスです。座席予約の途中で登録すると、入力した氏名・メールアドレス・電話番号を会員情報として保存し、次回以降の購入手続きに利用できます。',
 '会員', '2025-05-01', 1);

-- ============================================================
-- inquiries
-- ============================================================
INSERT INTO inquiries (
    id, name, email, category, message, received_at,
    status, response_body, responded_at, respondent
) VALUES
('Q001', 'はる太郎', 'hal-taro@example.com', '上映情報',
 '上映スケジュールの公開時期について確認したいです。',
 '2026-06-04T00:00:01+09:00', 'resolved',
 '翌月分のスケジュールは毎月20日前後に公開予定です。',
 '2026-06-05T00:00:01+09:00', 'はる太郎2');

COMMIT;
