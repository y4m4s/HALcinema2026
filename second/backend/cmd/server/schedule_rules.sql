-- Applied transactionally on startup; existing showtimes and reservations are retained.
CREATE TABLE IF NOT EXISTS schedule_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    preparation_minutes INTEGER NOT NULL DEFAULT 15 CHECK (preparation_minutes BETWEEN 0 AND 240),
    next_schedule_id INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO schedule_settings (id) VALUES (1);

DROP TRIGGER IF EXISTS trg_schedules_no_overlap_insert;
DROP TRIGGER IF EXISTS trg_schedules_no_overlap_update;
CREATE TRIGGER trg_schedules_no_overlap_insert
BEFORE INSERT ON schedules
WHEN NEW.status <> 'cancelled' AND EXISTS (
    SELECT 1 FROM schedules
    WHERE screen_id = NEW.screen_id AND status <> 'cancelled'
      AND unixepoch(start_at) < unixepoch(NEW.end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1)
      AND unixepoch(end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1) > unixepoch(NEW.start_at)
)
BEGIN
    SELECT RAISE(ABORT, 'schedule overlaps another showtime on the same screen');
END;
CREATE TRIGGER trg_schedules_no_overlap_update
BEFORE UPDATE OF screen_id, start_at, end_at, status ON schedules
WHEN NEW.status <> 'cancelled'
 AND (NEW.screen_id <> OLD.screen_id OR NEW.start_at <> OLD.start_at OR NEW.end_at <> OLD.end_at OR OLD.status = 'cancelled')
 AND EXISTS (
    SELECT 1 FROM schedules
    WHERE id <> NEW.id AND screen_id = NEW.screen_id AND status <> 'cancelled'
      AND unixepoch(start_at) < unixepoch(NEW.end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1)
      AND unixepoch(end_at) + 60 * (SELECT preparation_minutes FROM schedule_settings WHERE id = 1) > unixepoch(NEW.start_at)
)
BEGIN
    SELECT RAISE(ABORT, 'schedule overlaps another showtime on the same screen');
END;
