'use strict';

// "Trimite poza" (migration 075): a photo of the song list, sent to the operator from the event
// page. Anyone in the team may send one (not a guest); the event roles see every photo of the
// event and settle it ("Gata"), the others only their own. Stored like the photos of the
// Ghiduri: WebP of at most 1600 px under DATA_DIR/uploads/admin-<id>/events/. A photo goes with
// its event, and by itself KEEP_DAYS after the event's day (cleanup).

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_NOTE = 200;
const MAX_OPEN_PER_PERSON = 5; // not settled yet, per event
const KEEP_DAYS = 30;
const FILE_RE = /^e-[0-9a-f]{16}\.webp$/;
const DAY_MS = 24 * 60 * 60 * 1000;

function createEventPhotoStore(db, dataDir) {
  const COLUMNS = `SELECT p.*, u.name AS sender_name FROM event_photos p JOIN users u ON u.id = p.sent_by
    WHERE p.admin_id = ? AND p.event_id = ?`;
  const selectAll = db.prepare(`${COLUMNS} ORDER BY p.created_at, p.id`);
  const selectOne = db.prepare(`${COLUMNS} AND p.id = ?`);
  const openOf = db.prepare('SELECT COUNT(*) FROM event_photos WHERE admin_id = ? AND event_id = ? AND sent_by = ? AND done_at IS NULL').pluck();
  const insert = db.prepare('INSERT INTO event_photos (admin_id, event_id, sent_by, file, note, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const settleStmt = db.prepare('UPDATE event_photos SET done_at = ?, done_by = ? WHERE id = ? AND admin_id = ? AND event_id = ?');
  const removeStmt = db.prepare('DELETE FROM event_photos WHERE id = ? AND admin_id = ?');
  const oldOnes = db.prepare('SELECT p.id, p.admin_id, p.file FROM event_photos p JOIN events e ON e.id = p.event_id WHERE e.event_date < ?');

  const dirOf = (adminId) => path.join(dataDir, 'uploads', `admin-${adminId}`, 'events');
  const removeFile = (adminId, file) => { if (FILE_RE.test(file)) fs.rm(path.join(dirOf(adminId), file), { force: true }, () => {}); };
  const toPhoto = (r) => ({
    id: r.id, eventId: r.event_id, sentBy: r.sent_by, senderName: r.sender_name, note: r.note || null,
    image: `/api/events/${r.event_id}/photos/${r.id}/image`, createdAt: r.created_at, done: r.done_at !== null,
  });

  // Every photo of the event, or only one person's (forUser).
  const list = (adminId, eventId, { forUser = null } = {}) => selectAll.all(adminId, eventId)
    .filter((r) => forUser === null || r.sent_by === forUser).map(toPhoto);

  function get(adminId, eventId, id) {
    const row = selectOne.get(adminId, eventId, id);
    return row ? toPhoto(row) : null;
  }

  // The file of a photo on the disk, or null.
  function fileOf(adminId, eventId, id) {
    const row = selectOne.get(adminId, eventId, id);
    return row && FILE_RE.test(row.file) ? path.join(dirOf(adminId), row.file) : null;
  }

  const full = (adminId, eventId, userId) => openOf.get(adminId, eventId, userId) >= MAX_OPEN_PER_PERSON;

  // webp: the bytes, already resized (lib/guides.js toWebp).
  function add(adminId, eventId, userId, webp, note) {
    const dir = dirOf(adminId);
    fs.mkdirSync(dir, { recursive: true });
    const file = `e-${crypto.randomBytes(8).toString('hex')}.webp`;
    fs.writeFileSync(path.join(dir, file), webp);
    const clean = typeof note === 'string' ? note.trim().slice(0, MAX_NOTE) : '';
    const id = Number(insert.run(adminId, eventId, userId, file, clean || null, Date.now()).lastInsertRowid);
    return get(adminId, eventId, id);
  }

  // done: true settles the photo, false opens it again ("Anulează").
  function settle(adminId, eventId, id, userId, done) {
    settleStmt.run(done ? Date.now() : null, done ? userId : null, id, adminId, eventId);
    return get(adminId, eventId, id);
  }

  // The event is about to be deleted (its rows go with it): the files too. -> how many
  function removeFiles(adminId, eventId) {
    const rows = selectAll.all(adminId, eventId);
    for (const r of rows) removeFile(adminId, r.file);
    return rows.length;
  }

  // The photos of events more than KEEP_DAYS ago. -> how many went
  function cleanup(now = Date.now()) {
    const rows = oldOnes.all(new Date(now - KEEP_DAYS * DAY_MS).toISOString().slice(0, 10));
    for (const r of rows) {
      removeStmt.run(r.id, r.admin_id);
      removeFile(r.admin_id, r.file);
    }
    return rows.length;
  }

  return { list, get, fileOf, full, add, settle, removeFiles, cleanup };
}

module.exports = { MAX_NOTE, MAX_OPEN_PER_PERSON, KEEP_DAYS, createEventPhotoStore };
