'use strict';

// "Registru" (migration 077): who did what at an event, read by the owner only
// (routes/event-log.js). One row per action: a key of `eventLog.actions` in public/i18n.js and
// its details; the page writes the sentence. Kept short: no line for every verse, only for
// another song; the same action again within REPEAT_MS is one line. Gone with the event, or
// KEEP_DAYS after its day (cleanup). Writing never throws: a service goes on without its register.

const KEEP_DAYS = 30;
const LIST_MAX = 500; // the newest lines the page gets
const TITLES_MAX = 12; // titles named in one line; the rest are counted
const REPEAT_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Live commands that only set how the projector looks: one action, with what was set.
const SETTINGS = {
  'clock.set': 'clock', 'key.set': 'key', 'chords.set': 'chords', 'background.set': 'background', 'projector.screens': 'screens',
  'video.prepare': 'video', 'video.clear': 'video', 'video.volume': 'volume',
};
const PLAIN = {
  'event.start': 'start', 'event.end': 'end', 'event.withdraw': 'withdraw',
  'video.play': 'videoPlay', 'video.pause': 'videoPause', 'video.restart': 'videoRestart', 'video.stop': 'videoStop',
};
const HANDOVER = { requested: 'projectorAsked', accepted: 'projectorGiven', handedOver: 'projectorGiven', refused: 'projectorRefused', taken: 'projectorTaken' };

function createEventLog(db, logger = null) {
  const insert = db.prepare(`INSERT INTO event_log (admin_id, event_id, user_id, user_name, action, detail, created_at)
    SELECT ?, e.id, u.id, u.name, ?, ?, ? FROM events e JOIN users u ON u.id = ? WHERE e.id = ? AND e.admin_id = ?`);
  const selectLast = db.prepare('SELECT user_id, action, detail, created_at FROM event_log WHERE admin_id = ? AND event_id = ? ORDER BY id DESC LIMIT 1');
  const selectAll = db.prepare('SELECT id, user_name, action, detail, created_at FROM event_log WHERE admin_id = ? AND event_id = ? ORDER BY id DESC LIMIT ?');
  const selectStart = db.prepare("SELECT user_name, created_at FROM event_log WHERE admin_id = ? AND event_id = ? AND action = 'start' ORDER BY id DESC LIMIT 1");
  const selectUser = db.prepare('SELECT name FROM users WHERE id = ?').pluck();
  const selectItems = db.prepare(`SELECT i.id, i.type, i.scope, COALESCE(s.title, i.title, '') AS title, i.reference,
      json_array(i.song_id, COALESCE(i.title, ''), COALESCE(i.body, ''), COALESCE(i.reference, ''), COALESCE(i.url, ''), i.duration_min, COALESCE(i.transpose, 0),
        i.arrangement, COALESCE(i.team_note, ''), COALESCE(i.reference_url, ''), i.media_id, i.background_media_id, i.background_none, COALESCE(i.who, ''), i.chords) AS content
    FROM setlist_items i LEFT JOIN songs s ON s.id = i.song_id AND s.admin_id = i.admin_id
    WHERE i.event_id = ? AND i.admin_id = ? ORDER BY i.position, i.id`);
  const removeOld = db.prepare('DELETE FROM event_log WHERE event_id IN (SELECT id FROM events WHERE event_date < ?)');

  const safely = (fn, fallback) => {
    try {
      return fn();
    } catch (err) {
      if (logger) logger.error('event log failed', err);
      return fallback;
    }
  };

  function write(adminId, eventId, userId, action, detail = null, now = Date.now()) {
    if (!Number.isInteger(userId)) return; // the server itself
    const text = detail ? JSON.stringify(detail) : null;
    const last = selectLast.get(adminId, eventId);
    if (last && last.user_id === userId && last.action === action && last.detail === text && now - last.created_at < REPEAT_MS) return;
    insert.run(adminId, action, text, now, userId, eventId, adminId);
  }
  const add = (...args) => safely(() => write(...args));

  // --- the programme ----------------------------------------------------------------------

  // An item as the register names it: its title, or { type } for one without.
  const nameOf = (item) => item.title || item.reference || { type: item.type };
  const titles = (items) => ({ items: items.slice(0, TITLES_MAX).map(nameOf), ...(items.length > TITLES_MAX ? { more: items.length - TITLES_MAX } : {}) });

  // Call before the programme changes; pass the result to programmeChanged afterwards.
  const programme = (adminId, eventId) => safely(() => selectItems.all(eventId, adminId), null);

  function compare(adminId, eventId, userId, before) {
    const after = selectItems.all(eventId, adminId);
    const old = new Map(before.map((it) => [it.id, it]));
    const now = new Map(after.map((it) => [it.id, it]));
    const say = (action, items) => { if (items.length) write(adminId, eventId, userId, action, titles(items)); };
    const added = after.filter((it) => !old.has(it.id));
    const kept = after.filter((it) => old.has(it.id));
    say('itemsAdded', added.filter((it) => it.scope !== 'projector'));
    say('itemsAddedProjector', added.filter((it) => it.scope === 'projector'));
    say('itemsRemoved', before.filter((it) => !now.has(it.id)));
    const shared = kept.filter((it) => it.scope !== old.get(it.id).scope);
    say('itemsShared', shared);
    say('itemsEdited', kept.filter((it) => it.content !== old.get(it.id).content));
    const order = (items) => items.filter((it) => old.has(it.id) && now.has(it.id) && !shared.some((s) => s.id === it.id)).map((it) => it.id).join();
    if (order(before) !== order(after)) write(adminId, eventId, userId, 'itemsMoved');
  }
  const programmeChanged = (adminId, eventId, userId, before) => { if (before) safely(() => compare(adminId, eventId, userId, before)); };

  // One item by its id: the lyrics edited, a tick, a move.
  const addItem = (adminId, eventId, userId, action, itemId) => safely(() => {
    const item = selectItems.all(eventId, adminId).find((it) => it.id === itemId);
    if (item) write(adminId, eventId, userId, action, titles([item]));
  });

  // --- the live commands --------------------------------------------------------------------

  // A command that went through (socket/live.js); result: what lib/live.js command returned.
  const liveCommand = (...args) => safely(() => record(...args));
  function record(adminId, eventId, userId, cmd, result) {
    const ev = result.handoverEvent;
    if (ev) {
      if (!HANDOVER[ev.type] || ev.again) return;
      const to = ev.type === 'accepted' || ev.type === 'handedOver' ? selectUser.get(ev.toUserId) : null;
      write(adminId, eventId, userId, ev.emergency ? 'projectorEmergency' : HANDOVER[ev.type], to ? { name: to } : null);
      return;
    }
    if (!result.changed) return;
    if (PLAIN[cmd.type]) write(adminId, eventId, userId, PLAIN[cmd.type]);
    else if (SETTINGS[cmd.type]) write(adminId, eventId, userId, 'projectorSettings', { what: SETTINGS[cmd.type] });
    else if (cmd.type === 'projector.source') write(adminId, eventId, userId, 'projectorSource', { source: cmd.source });
    else if (cmd.type === 'item.mark') { if (cmd.done !== null) addItem(adminId, eventId, userId, cmd.done ? 'itemTicked' : 'itemUnticked', cmd.itemId); }
    else if (cmd.type === 'worship.endItem') { if (result.at) addItem(adminId, eventId, userId, 'itemEnded', result.at.screenEnded ? result.at.projector : result.at.team); }
    else if (result.at && /^(worship|projector)\.(next|prev|goto|syncToWorship)$/.test(cmd.type)) {
      if (result.at.projectorMoved) addItem(adminId, eventId, userId, 'projectorAt', result.at.projector);
      else if (result.at.teamMoved) addItem(adminId, eventId, userId, 'teamAt', result.at.team);
    }
  }

  // --- reading and forgetting ---------------------------------------------------------------

  const list = (adminId, eventId) => selectAll.all(adminId, eventId, LIST_MAX)
    .map((r) => ({ id: r.id, name: r.user_name, action: r.action, detail: r.detail ? JSON.parse(r.detail) : null, at: r.created_at }));

  // The last start: { name, at } or null.
  function started(adminId, eventId) {
    const row = selectStart.get(adminId, eventId);
    return row ? { name: row.user_name, at: row.created_at } : null;
  }

  // The lines of events more than KEEP_DAYS ago. -> how many went
  const cleanup = (now = Date.now()) => removeOld.run(new Date(now - KEEP_DAYS * DAY_MS).toISOString().slice(0, 10)).changes;

  return { add, addItem, programme, programmeChanged, liveCommand, list, started, cleanup };
}

module.exports = { KEEP_DAYS, createEventLog };
