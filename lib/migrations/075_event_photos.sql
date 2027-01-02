-- "Trimite poza": a photo of the song list (usually on paper) sent to the operator from the
-- event page, with a short note. The file is under DATA_DIR/uploads/admin-<id>/events/
-- (lib/event-photos.js). done_at: an event role settled it (the songs are in, or not needed).
CREATE TABLE event_photos (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  sent_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file TEXT NOT NULL,
  note TEXT,
  created_at INTEGER NOT NULL,
  done_at INTEGER,
  done_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_event_photos_event ON event_photos(admin_id, event_id);
