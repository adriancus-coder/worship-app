-- "Registru": who did what at an event (lib/event-log.js), for the owner only. user_name is
-- kept next to the id, so a line still reads after the person's account is gone. detail: JSON.
-- The rows go with the event, or by themselves 30 days after its day.
CREATE TABLE event_log (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_event_log_event ON event_log(admin_id, event_id, id);
