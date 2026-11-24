PRAGMA foreign_keys = ON;

-- 2026年11・12月の売上画面確認用。既存データを削除せず、再実行でも重複させない。
-- 通常の初期化時にも適用する。既存DBには dbinit -sales-only で追加できる。
BEGIN IMMEDIATE;

CREATE TEMP TABLE _sales_shows AS
WITH RECURSIVE days(day, n) AS (
    VALUES ('2026-11-01', 0)
    UNION ALL SELECT date(day, '+1 day'), n + 1 FROM days WHERE day < '2026-12-31'
), slots(screen_id, clock, slot) AS (
    VALUES ('SCR001', '14:00', 0), ('SCR004', '20:30', 1)
)
SELECT d.day, d.n, s.screen_id, s.slot,
    m.id AS movie_id,
    d.day || 'T' || s.clock || ':00+09:00' AS start_at,
    strftime('%Y-%m-%dT%H:%M:%S', d.day || 'T' || s.clock, '+' || m.duration_min || ' minutes') || '+09:00' AS end_at,
    'seed-sales-2026:' || d.day || ':' || s.screen_id AS seed_key
FROM days d CROSS JOIN slots s
JOIN movies m ON m.id = printf('M%03d', 1 + (d.n + s.slot) % 4);

INSERT INTO schedules (movie_id, screen_id, start_at, end_at, status, notes)
SELECT c.movie_id, c.screen_id, c.start_at, c.end_at, 'published', c.seed_key
FROM _sales_shows c
WHERE NOT EXISTS (SELECT 1 FROM schedules s WHERE s.notes = c.seed_key)
  AND NOT EXISTS (
      SELECT 1 FROM schedules s WHERE s.screen_id = c.screen_id AND s.status <> 'cancelled'
        AND unixepoch(s.start_at) < unixepoch(c.end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1)
        AND unixepoch(s.end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1) > unixepoch(c.start_at)
  );

-- 各回6〜9組の支払い済み予約。日ごと・スクリーンごとに人数や件数を変える。
-- 最後の2組はコンビニ払いの期限切れと決済失敗で、売上に含めない。
CREATE TEMP TABLE _sales_new AS
WITH groups(g) AS (VALUES (1), (2), (3), (4), (5), (6), (7), (8), (9), (10), (11)),
planned AS (
    SELECT c.*, s.id AS schedule_id, g.g,
        1 + (c.n + g.g) % 4 AS quantity,
        2 + (g.g - 1) % 4 AS ticket_type_id,
        6 + c.n % 4 AS paid_groups,
        printf('seed-sales-2026+%s-%s-%d@example.com', c.day, c.screen_id, g.g) AS email,
        -- 同日朝の購入。上映前で、UTC保存時に前日となるケースも含む。
        strftime('%Y-%m-%dT%H:%M:%SZ', c.day || 'T00:15:00+09:00', '+' || (g.g % 10) || ' hours') AS purchased_at
    FROM _sales_shows c JOIN schedules s ON s.notes = c.seed_key CROSS JOIN groups g
    WHERE g.g <= 8 + c.n % 4
)
SELECT p.*, st.surcharge,
    CASE WHEN substr(p.day, 9, 2) = '13' THEN COALESCE(tt.service_day_price, tt.price) ELSE tt.price END AS unit_price,
    CASE WHEN p.quantity = 4 THEN 'C0000000002'
         WHEN p.slot = 1 THEN 'C0000000001'
         WHEN p.g % 3 = 0 THEN 'C0000000004' ELSE NULL END AS coupon_id,
    p.quantity * CASE WHEN p.quantity = 4 THEN 200 WHEN p.slot = 1 THEN 100 WHEN p.g % 3 = 0 THEN 300 ELSE 0 END AS discount
FROM planned p
JOIN screens scr ON scr.id = p.screen_id
JOIN screen_types st ON st.id = scr.screen_type_id
JOIN ticket_types tt ON tt.id = p.ticket_type_id
WHERE NOT EXISTS (SELECT 1 FROM reservations r WHERE r.customer_email = p.email);

INSERT INTO reservations
    (schedule_id, coupon_id, customer_name, customer_name_kana, customer_email, customer_tel,
     status, surcharge_unit_price, discount_amount, created_at, updated_at)
SELECT schedule_id, coupon_id, '売上確認サンプル ' || g, 'うりあげかくにんさんぷる', email, '00000000000',
    CASE WHEN g <= paid_groups THEN 'confirmed' WHEN g = paid_groups + 1 THEN 'expired' ELSE 'cancelled' END,
    surcharge, discount, purchased_at, purchased_at
FROM _sales_new;

INSERT INTO reservation_details (reservation_id, ticket_type_id, quantity, unit_price, subtotal)
SELECT r.id, n.ticket_type_id, n.quantity, n.unit_price, n.quantity * n.unit_price
FROM _sales_new n JOIN reservations r ON r.customer_email = n.email;

-- 1券=1席。予約ごとに連続した別々の座席を割り当てる。
CREATE TEMP TABLE _sales_seats AS
WITH positions AS (
    SELECT n.*, r.id AS reservation_id, d.id AS detail_id,
        COALESCE(SUM(n.quantity) OVER (PARTITION BY n.schedule_id ORDER BY n.g ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS first_seat
    FROM _sales_new n JOIN reservations r ON r.customer_email = n.email
    JOIN reservation_details d ON d.reservation_id = r.id
), seats_ranked AS (
    SELECT id, screen_id, seat_code, ROW_NUMBER() OVER (PARTITION BY screen_id ORDER BY id) AS position
    FROM seats WHERE is_active = 1
)
SELECT p.reservation_id, p.detail_id, p.schedule_id, se.id AS seat_id, se.seat_code, p.g <= p.paid_groups AS occupied
FROM positions p JOIN seats_ranked se ON se.screen_id = p.screen_id
    AND se.position > p.first_seat AND se.position <= p.first_seat + p.quantity;

INSERT INTO reservation_seats (reservation_detail_id, schedule_id, seat_id, created_at)
SELECT s.detail_id, s.schedule_id, s.seat_id, r.created_at
FROM _sales_seats s JOIN reservations r ON r.id = s.reservation_id WHERE s.occupied;

INSERT INTO reservation_seat_history (reservation_id, seat_code)
SELECT reservation_id, seat_code FROM _sales_seats;

INSERT INTO payments (reservation_id, payment_method_id, amount, status, paid_at, created_at, updated_at)
SELECT r.id,
    CASE WHEN n.g = n.paid_groups + 1 THEN 'PT003' WHEN n.g % 2 = 0 THEN 'PT002' ELSE 'PT001' END,
    n.quantity * (n.unit_price + n.surcharge) - n.discount,
    CASE WHEN n.g <= n.paid_groups THEN 'paid' WHEN n.g = n.paid_groups + 1 THEN 'cancelled' ELSE 'failed' END,
    CASE WHEN n.g <= n.paid_groups THEN n.purchased_at ELSE NULL END,
    n.purchased_at, n.purchased_at
FROM _sales_new n JOIN reservations r ON r.customer_email = n.email;

DROP TABLE _sales_seats;
DROP TABLE _sales_new;
DROP TABLE _sales_shows;
COMMIT;
