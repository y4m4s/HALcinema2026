PRAGMA foreign_keys = ON;

-- 11・12月のタイムライン用。全スクリーンで午前・午後・夕方の3枠を基本とする。
-- 既存の上映・予約は変更せず、準備時間も含めて空いている枠だけを追加する。
BEGIN IMMEDIATE;
CREATE TEMP TABLE _schedule_candidates AS
WITH RECURSIVE days(day, n) AS (
    VALUES ('2026-11-01', 0)
    UNION ALL SELECT date(day, '+1 day'), n + 1 FROM days WHERE day < '2026-12-31'
), screens_ranked AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY id) - 1 AS n FROM screens
), movies_ranked AS (
    SELECT id, duration_min, ROW_NUMBER() OVER (ORDER BY id) - 1 AS n
    FROM movies WHERE duration_min > 0 AND duration_min +
        (SELECT preparation_minutes FROM schedule_settings WHERE id = 1) <= 240
), slots(clock, n) AS (VALUES ('10:00', 0), ('14:00', 1), ('18:00', 2)),
starts AS (
    SELECT m.id AS movie_id, m.duration_min, scr.id AS screen_id,
        strftime('%Y-%m-%dT%H:%M:%S', d.day || 'T' || slot.clock,
            '+' || (scr.n % 3 * 10) || ' minutes') AS start_local
    FROM days d CROSS JOIN screens_ranked scr CROSS JOIN slots slot
    JOIN movies_ranked m ON m.n = (d.n + scr.n * 3 + slot.n) % (SELECT COUNT(*) FROM movies_ranked)
)
SELECT movie_id, screen_id, start_local || '+09:00' AS start_at,
    strftime('%Y-%m-%dT%H:%M:%S', start_local, '+' || duration_min || ' minutes') || '+09:00' AS end_at
FROM starts;

INSERT INTO schedules (id, movie_id, screen_id, start_at, end_at, status)
WITH available AS (
    SELECT c.* FROM _schedule_candidates c WHERE NOT EXISTS (
        SELECT 1 FROM schedules s WHERE s.screen_id = c.screen_id AND (
            unixepoch(s.start_at) = unixepoch(c.start_at) OR
            (s.status <> 'cancelled'
             AND unixepoch(s.start_at) < unixepoch(c.end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1)
             AND unixepoch(s.end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1) > unixepoch(c.start_at))
        )
    )
), numbering AS (
    SELECT MAX(next_schedule_id, (SELECT COALESCE(MAX(id), 0) FROM schedules)) AS last_id
    FROM schedule_settings WHERE id = 1
)
SELECT last_id + ROW_NUMBER() OVER (ORDER BY c.start_at, c.screen_id),
    c.movie_id, c.screen_id, c.start_at, c.end_at, 'published'
FROM available c CROSS JOIN numbering;

UPDATE schedule_settings SET next_schedule_id = MAX(next_schedule_id, (SELECT COALESCE(MAX(id), 0) FROM schedules)) WHERE id = 1;
DROP TABLE _schedule_candidates;
COMMIT;
