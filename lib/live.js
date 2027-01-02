'use strict';

// Live state of an event: the main (worship) position the team follows, the projector
// position used in split mode, the live mode (together | split), the team mode (follow |
// free), source and video. Rows live in live_state; an event that never went live has no
// row and reads as version 0 with no position. Positions and layouts: see public/positions.js.

const crypto = require('crypto');
const { EVENT_ROLES, createEventStore, validateItems } = require('./events');
const { rolesOf, permsOf, liveRoleOf } = require('./roles');
const { LEADER_SOURCES } = require('./projector');

// A target language code the operator may pick for the translation projector source
// (SV -> worship). Loose ISO-ish check; the bridge / SV own the real list.
const TRANSLATION_LANG_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i;
const { createAdminSettings } = require('./admin-settings');
const { createScreenStore } = require('./screens');
const { normalize: normalizeClock, normalizeKey, parsePatch: parseClockPatch } = require('./clock');
const {
  NO_POSITION, layoutOf, firstPosition, samePosition, nextPosition, prevPosition, nextItemPosition, movePosition, gotoPosition, clampPosition, renameSections,
} = require('../public/positions.js');

// Items added during live: types, and where they go.
const OPERATOR_ITEM_TYPES = ['song', 'verse', 'announcement'];
const ADD_TARGETS = ['projector', 'setlist'];
// Live control (migration 014), derived from who holds the projector (holderMode below):
//   together  ONE main position: leader and operator both move it; the projector and the
//             team phones follow it (anyone but an operator holds the projector)
//   split     the main position (team phones) and the projector position are independent
//             (an operator holds the projector)
const LIVE_MODES = ['together', 'split'];
// Team phones: follow the main position, or scroll freely (and see where live is).
const TEAM_MODES = ['follow', 'free'];
// Commands that move the projector position on its own: only in split mode.
const PROJECTOR_COMMANDS = ['projector.next', 'projector.prev', 'projector.goto', 'projector.syncToWorship'];
// The projector has a HOLDER (migration 041): the one event-role person who controls what the
// church sees. The live mode follows from the holder's role: an operator holds it -> 'split'
// (the projector follows the console's own position); anyone else (or nobody) -> 'together'
// (the projector follows the main position). At the start the holder is a connected operator
// if there is one, else whoever starts the event.
//   projector.request            anyone with event rights asks for it: a pending request
//                                (60 s, migration 024) the holder - or any owner, who may always
//                                answer - settles with handover.accept / handover.refuse;
//                                applied at once ('taken') when none of them is connected;
//                                handover.cancel withdraws it
//   projector.handover { toUserId }  the holder hands it to a connected event-role person
//   projector.take               the emergency: an operator (the screens right) or an owner
//                                with their own request pending (the holder got stuck, a dead
//                                battery, a frozen screen) takes the projector anyway, at
//                                once, without waiting for an answer; the holder is told
// Every page then tells whoever got it that what they change shows in church.
const HANDOVER_TTL_MS = 60 * 1000;
const HANDOVER_ANSWERS = ['handover.accept', 'handover.refuse'];
// Projector preparation (migration 043): commands an event role may already send while the
// event is planned (not a template); the start keeps what they set.
const PREPARE_COMMANDS = ['clock.set', 'key.set', 'chords.set', 'background.set', 'projector.screens', 'video.prepare', 'video.clear', 'video.volume'];
// Whoever holds the projector controls it, whatever their role: with a holder the projector
// has its own position ('split'); the holder's moves from a live page carry the team along,
// everyone else's moves reach the team phones only. Nobody holding it: one position ('together').
const holderMode = (holder) => (holder ? 'split' : 'together');

// Who may send a command in this live mode. null = allowed, else the error code. No role =
// the server itself (screen reports).
//   owner, leader, operator (EVENT_ROLES)  everything; the projector position only in split;
//                                          event.start / end / withdraw and the translation
//                                          source: owner and operator only;
//                                          handover answers: the holder only (checked there)
//   member                                 nothing
// Starting, ending and withdrawing an event: the operator's (the 'screens' right) and the
// owner's; the leader and the presenter only enter it.
const START_COMMANDS = ['event.start', 'event.end', 'event.withdraw'];
// The projector right ('screens'): without it the projector is used only while it is handed
// over (TEAM-ROLES). No role = the server itself.
const mayProject = (role) => !role || role === 'owner' || role === 'operator';
// What changes the projection itself: during live, the projector right or holding it.
const PROJECTION_COMMANDS = ['clock.set', 'key.set', 'chords.set', 'background.set', 'projector.screens', 'projector.source', 'video.prepare', 'video.play', 'video.pause', 'video.restart', 'video.stop', 'video.clear', 'video.volume'];
function permission(role, type, mode) {
  if (!role) return null;
  if (!EVENT_ROLES.includes(role)) return 'forbidden';
  if (START_COMMANDS.includes(type) && !['owner', 'operator'].includes(role)) return 'forbidden';
  return PROJECTOR_COMMANDS.includes(type) && mode !== 'split' ? 'notSplitMode' : null;
}

// The pending handover of a row, or null (none, or expired: expiry is silent).
function handoverOf(row, now) {
  if (!row || row.handover_by === null || row.handover_at === null) return null;
  if (now - row.handover_at >= HANDOVER_TTL_MS) return null;
  return { requestedBy: row.handover_by, requestedAt: row.handover_at, expiresAt: row.handover_at + HANDOVER_TTL_MS };
}
// Stored override (text) -> 'none' | media id.
const parseOverride = (value) => (value === 'none' ? 'none' : Number(value));
// Stored screen ids (JSON text, migration 040) -> null (every screen) | sorted ids.
function screensOf(row) {
  if (!row || !row.screen_ids) return null;
  try {
    const ids = JSON.parse(row.screen_ids);
    return Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id)) : null;
  } catch (err) {
    return null;
  }
}
const sameScreens = (a, b) => (a === null && b === null) || (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((id, i) => id === b[i]));
const NO_VIDEO = Object.freeze({ mediaId: null, itemId: null, state: 'none', position: 0, volume: 1, seq: 0 });

function numberIn(value, min, max, fallback) {
  return typeof value === 'number' && value >= min && value <= max ? value : fallback;
}

// The video part of a live_state row (without a media id and an item id there is none: its item
// is gone, or a file from the projector PC, which the app no longer plays).
function videoOf(row) {
  if (!row || !row.video_state || row.video_state === 'none' || (row.video_media_id === null && row.video_item_id === null)) return { ...NO_VIDEO, seq: row ? row.video_seq || 0 : 0, volume: row ? row.video_volume ?? 1 : 1 };
  return {
    mediaId: row.video_media_id,
    itemId: row.video_item_id,
    state: row.video_state,
    position: row.video_position_s,
    volume: row.video_volume,
    seq: row.video_seq,
  };
}

// Changes whenever what the team sees of the setlist changes (items, order, songs, keys,
// arrangements, an item's own lyrics): clients reload the event when it does.
function setlistKey(items) {
  const essence = items.map((it) => [it.id, it.type, it.songId, it.mediaId, it.title, it.body, it.reference, it.url,
    it.who || null, it.transpose, it.chords !== false, it.lyricsKey || null, (it.arrangementResolved || []).map((r) => r.sectionId)]);
  return crypto.createHash('sha1').update(JSON.stringify(essence)).digest('hex').slice(0, 12);
}

// --- store ------------------------------------------------------------------------

class LiveError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function createLiveStore(db) {
  const events = createEventStore(db);
  const settings = createAdminSettings(db);
  const screens = createScreenStore(db);
  const selectEvent = db.prepare('SELECT id, status, is_template FROM events WHERE id = ? AND admin_id = ?');
  const selectState = db.prepare('SELECT * FROM live_state WHERE event_id = ? AND admin_id = ?');
  // The screens the projector showed (migration 059): one row per item and step.
  const insertShown = db.prepare('INSERT OR IGNORE INTO live_shown (event_id, admin_id, item_id, step) VALUES (?, ?, ?, ?)');
  const selectShown = db.prepare('SELECT item_id, COUNT(*) AS n FROM live_shown WHERE event_id = ? AND admin_id = ? GROUP BY item_id');
  const deleteShown = db.prepare('DELETE FROM live_shown WHERE event_id = ? AND admin_id = ?');
  // A tick set by hand (migration 064): done 1 / 0 overrides the automatic one; no row = automatic.
  const upsertMark = db.prepare('INSERT INTO live_marks (event_id, admin_id, item_id, done) VALUES (?, ?, ?, ?) ON CONFLICT(event_id, item_id) DO UPDATE SET done = excluded.done');
  const deleteMark = db.prepare('DELETE FROM live_marks WHERE event_id = ? AND admin_id = ? AND item_id = ?');
  const selectMarks = db.prepare('SELECT item_id, done FROM live_marks WHERE event_id = ? AND admin_id = ?');
  const deleteMarks = db.prepare('DELETE FROM live_marks WHERE event_id = ? AND admin_id = ?');
  const SHOWN_DONE = 0.7; // a song counts as sung once this share of its screens was projected

  // { [itemId]: { shown, total, done, marked } } for the items of the layout (the leader's
  // compact list): done is the tick shown (the hand-set mark when there is one, else the
  // 70 % rule); marked is that mark (true / false) or null when the tick is automatic.
  function shownOf(adminId, eventId, layout) {
    const counts = new Map(selectShown.all(eventId, adminId).map((r) => [r.item_id, r.n]));
    const marks = new Map(selectMarks.all(eventId, adminId).map((r) => [r.item_id, r.done === 1]));
    const out = {};
    for (const it of layout) {
      const shown = Math.min(counts.get(it.id) || 0, it.steps);
      const marked = marks.has(it.id) ? marks.get(it.id) : null;
      out[it.id] = { shown, total: it.steps, done: marked === null ? shown / it.steps > SHOWN_DONE : marked, marked };
    }
    return out;
  }
  const selectUserName = db.prepare('SELECT name FROM users WHERE id = ? AND admin_id = ?');
  // An account's live role (lib/roles.js): its page and its ticks' rights.
  const selectUserRow = db.prepare('SELECT role, team_role, duties FROM users WHERE id = ? AND admin_id = ?');
  const selectUserRole = { get: (userId, adminId) => {
    const row = selectUserRow.get(userId, adminId);
    if (!row) return undefined;
    const { teamRole, duties } = rolesOf(row);
    return { role: liveRoleOf(row.role, permsOf(teamRole, duties)) };
  } };
  const upsertState = db.prepare(`INSERT INTO live_state
      (event_id, admin_id, version, worship_item_id, worship_step, projector_follows, lead_mode, team_mode,
        background_override, projector_item_id, projector_step, projector_source, translation_lang, started_at, updated_at, holder_user_id, holder_role,
        video_media_id, video_item_id, video_local_name, video_state, video_position_s, video_volume, video_seq, video_updated_at,
        worship_ended, projector_ended, show_clock, clock_position, clock_scale, show_key, key_position, key_scale, show_chords, await_section, handover_by, handover_at, screen_ids, prepared)
    VALUES (@eventId, @adminId, @version, @itemId, @step, @follows, @mode, @teamMode,
        @backgroundOverride, @projectorItemId, @projectorStep, @source, @translationLang, @startedAt, @now, @holderUserId, @holderRole,
        @videoMediaId, @videoItemId, @videoLocalName, @videoState, @videoPosition, @videoVolume, @videoSeq, @videoUpdatedAt,
        @worshipEnded, @projectorEnded, @showClock, @clockPosition, @clockScale, @showKey, @keyPosition, @keyScale, @showChords, @awaitSection, @handoverBy, @handoverAt, @screenIds, @prepared)
    ON CONFLICT (event_id) DO UPDATE SET version = @version, worship_item_id = @itemId,
      worship_step = @step, worship_ended = @worshipEnded, projector_ended = @projectorEnded,
      show_clock = @showClock, clock_position = @clockPosition, clock_scale = @clockScale,
      show_key = @showKey, key_position = @keyPosition, key_scale = @keyScale, show_chords = @showChords, await_section = @awaitSection,
      handover_by = @handoverBy, handover_at = @handoverAt, screen_ids = @screenIds, prepared = @prepared,
      projector_follows = @follows, lead_mode = @mode, team_mode = @teamMode,
      background_override = @backgroundOverride,
      projector_item_id = @projectorItemId,
      projector_step = @projectorStep, projector_source = @source, translation_lang = @translationLang, started_at = @startedAt, updated_at = @now,
      holder_user_id = @holderUserId, holder_role = @holderRole,
      video_media_id = @videoMediaId, video_item_id = @videoItemId, video_local_name = @videoLocalName,
      video_state = @videoState, video_position_s = @videoPosition, video_volume = @videoVolume,
      video_seq = @videoSeq, video_updated_at = @videoUpdatedAt`);
  const selectBackground = db.prepare(`SELECT id FROM media WHERE id = ? AND admin_id = ? AND kind IN ('image', 'loop')`);
  const selectMedia = db.prepare(`SELECT id FROM media WHERE id = ? AND admin_id = ? AND kind IN ('upload', 'url')`);
  const otherLive = db.prepare("SELECT id FROM events WHERE admin_id = ? AND status = 'live' AND id <> ? LIMIT 1");
  const setStatus = db.prepare('UPDATE events SET status = ?, updated_at = ? WHERE id = ? AND admin_id = ?');
  const liveEvents = db.prepare("SELECT id FROM events WHERE admin_id = ? AND status = 'live'");
  const clearHandoverRows = db.prepare('UPDATE live_state SET handover_by = NULL, handover_at = NULL WHERE handover_by IS NOT NULL');
  const liveEventsWithSong = db.prepare(`SELECT DISTINCT e.id FROM events e
    JOIN setlist_items i ON i.event_id = e.id AND i.admin_id = e.admin_id
    WHERE e.admin_id = ? AND e.status = 'live' AND i.song_id = ?`);

  // Who holds the projector: { userId, role, name } or null (nobody yet: anyone takes it).
  function holderOf(adminId, row) {
    if (!row || !row.holder_role) return null;
    const user = row.holder_user_id ? selectUserName.get(row.holder_user_id, adminId) : null;
    return { userId: row.holder_user_id, role: row.holder_role, name: user ? user.name : null };
  }

  // The event row if this role may see it (same rules as GET /api/events/:id), else null.
  function visibleEvent(adminId, eventId, role) {
    const row = selectEvent.get(eventId, adminId);
    if (!row) return null;
    if (!EVENT_ROLES.includes(role) && row.is_template) return null; // the team never sees templates
    return row;
  }

  // scope 'shared': the setlist the team sees (worship); 'all': with projector-only items.
  // t labels the arrangement's sections (a reader's language).
  function items(adminId, eventId, scope = 'shared', t = undefined) {
    const found = events.get(adminId, eventId, { scope, t });
    return found ? found.items : [];
  }

  // Worship moves over the shared setlist, the projector over all items.
  function layouts(adminId, eventId) {
    const all = items(adminId, eventId, 'all');
    return { shared: layoutOf(all.filter((it) => it.scope === 'shared')), all: layoutOf(all) };
  }

  // The corner clock of this event: the row's values, else the church defaults (an event
  // that never went live shows what it would start with).
  function clockOf(adminId, row) {
    return row ? normalizeClock({ show: row.show_clock === 1, position: row.clock_position, scale: row.clock_scale }) : settings.clock(adminId);
  }
  // "Gama pe proiector" of this event (migration 055), the same way; a row from before it
  // (NULL) shows the church defaults.
  function songKeyOf(adminId, row) {
    return row && row.key_position ? normalizeKey({ show: row.show_key === 1, position: row.key_position, scale: row.key_scale }) : settings.songKey(adminId);
  }
  // "Acorduri pe proiector" of this event (migration 056): { show }; NULL = the church default.
  function chordsOf(adminId, row) {
    return { show: row && row.show_chords !== null && row.show_chords !== undefined ? row.show_chords === 1 : settings.chordsShow(adminId) };
  }

  const selectItemType = db.prepare('SELECT type FROM setlist_items WHERE id = ? AND event_id = ? AND admin_id = ?').pluck();

  // Full state snapshot (without presence) or null when the event does not exist.
  function snapshot(adminId, eventId) {
    const event = selectEvent.get(eventId, adminId);
    if (!event) return null;
    const row = selectState.get(eventId, adminId);
    const holder = holderOf(adminId, row);
    const mode = holderMode(holder);
    return {
      version: row ? row.version : 0,
      eventId,
      status: event.status,
      startedAt: row ? row.started_at : null,
      setlistKey: setlistKey(items(adminId, eventId)),
      // Who controls the projector (null: nobody yet), and the mode that follows from it:
      // together | split; teamMode: whether team phones follow the main position.
      holder,
      mode,
      teamMode: row ? row.team_mode : 'follow',
      // The live background override: a media id, 'none' (black) or null (lib/backgrounds.js).
      backgroundOverride: row && row.background_override ? parseOverride(row.background_override) : null,
      // The main position (team phones; the projector too, together).
      // ended: "■ Sfârșit" was pressed on this item (the projector shows the logo / black).
      worship: { itemId: row ? row.worship_item_id : null, step: row ? row.worship_step : 0, ended: Boolean(row && row.worship_ended) },
      // The projector position, used in split mode ('follows' tells the shared frame code
      // which position to show: 'operator' = the projector's own, split).
      projector: {
        follows: mode === 'split' ? 'operator' : 'worship',
        itemId: row ? row.projector_item_id : null,
        step: row ? row.projector_step : 0,
        ended: Boolean(row && row.projector_ended),
        // "Așteaptă strofa": black on a new song until a section is picked (ended, by waiting)
        waiting: Boolean(row && row.projector_ended === 2),
        source: row ? row.projector_source : 'content',
        // The picked translation language (SV -> worship), meaningful only when source is
        // 'translation'; the translated text streams over the bridge, not through the snapshot.
        translationLang: row ? (row.translation_lang || null) : null,
      },
      video: videoOf(row),
      // The corner clock (public/clock.js), with the church timezone and time format every
      // clock (the screens', the live pages') formats in.
      clock: { ...clockOf(adminId, row), timeZone: settings.timezone(adminId), format: settings.timeFormat(adminId) },
      // "Gama pe proiector": the song's key on the first screen of each song (key.set).
      songKey: songKeyOf(adminId, row),
      // "Acorduri pe proiector": the lyrics with their chords on the screen (chords.set).
      chords: chordsOf(adminId, row),
      // The leader's pending request to take the projector (split -> together), or null.
      handover: handoverOf(row, Date.now()),
      // Which screens show the projection: null = every screen, else their ids (migration 040).
      screens: screensOf(row),
      // Projector settings prepared before the start (migration 043): kept by the start.
      prepared: Boolean(row && row.prepared),
      // What the projector has shown of each item (migration 059): the leader's compact list.
      shown: shownOf(adminId, eventId, layouts(adminId, eventId).all), // every item: the projector-only ones get a tick too
    };
  }

  // Runs change(context) in a transaction and stores the result with version + 1.
  // context: { event, row, mode, holder, position, projector, video, clock, handover, layout }; change returns
  // { position?, projector? ({ itemId?, step? }), holder? ({ userId, role } or null), teamMode?, status?, start?, source?,
  // video? (the whole next video state), clock? (the whole next clock), handover? (the next
  // pending request: { by, at } or null; left out: kept, but a mode change clears it),
  // screens? (null = every screen, or ids; left out: kept),
  // notice? / handoverEvent? (passed back to the caller) },
  // or { noop: true } to leave everything (version included) as it is,
  // or throws LiveError. expectedVersion (optional) must match the stored version.
  const apply = db.transaction((adminId, eventId, expectedVersion, change, now = Date.now()) => {
    const event = selectEvent.get(eventId, adminId);
    if (!event) throw new LiveError('notFound');
    const row = selectState.get(eventId, adminId);
    const version = row ? row.version : 0;
    if (expectedVersion !== undefined && expectedVersion !== null && expectedVersion !== version) {
      throw new LiveError('stale');
    }
    const position = { itemId: row ? row.worship_item_id : null, step: row ? row.worship_step : 0, ended: Boolean(row && row.worship_ended) };
    const projector = {
      itemId: row ? row.projector_item_id : null,
      step: row ? row.projector_step : 0,
      ended: Boolean(row && row.projector_ended),
      waiting: Boolean(row && row.projector_ended === 2), // "Așteaptă strofa": ended by waiting
    };
    const holder = holderOf(adminId, row);
    const mode = holderMode(holder);
    const video = videoOf(row);
    const clock = clockOf(adminId, row);
    const songKey = songKeyOf(adminId, row);
    const chords = chordsOf(adminId, row);
    const handover = handoverOf(row, now);
    const lay = layouts(adminId, eventId);
    const result = change({ event, row, mode, holder, position, projector, video, clock, songKey, chords, handover, layout: lay.shared, projectorLayout: lay.all });
    if (result.noop) return { version, changed: false, handoverEvent: result.handoverEvent || null }; // e.g. "next" on the last step
    // A new position is not ended unless it says so (every move clears "Sfârșit").
    let next = result.position ? { ended: false, ...result.position } : position;
    const nextHolder = result.holder !== undefined ? result.holder : holder;
    const nextMode = holderMode(nextHolder);
    // The projector leaving the operator (split -> together, someone else holds it now): the
    // one position continues from where the projector was, so the screen does not jump. The new
    // holder's own place goes back with the event (handoverEvent.previous): their page asks
    // "Continui de aici" or "Începe de unde erai" (worship.goto). A projector-only item cannot
    // be the team's position: then the main position stays.
    let handoverEvent = result.handoverEvent || null;
    const leavingSplit = mode === 'split' && nextMode !== 'split' && nextHolder && !result.status && !result.position;
    if (leavingSplit && projector.itemId !== null && lay.shared.some((it) => it.id === projector.itemId)) {
      const previous = { itemId: position.itemId, step: position.step };
      next = { itemId: projector.itemId, step: projector.step, ended: projector.ended };
      if (handoverEvent && !samePosition(previous, next)) handoverEvent = { ...handoverEvent, previous, continued: { itemId: next.itemId, step: next.step } };
    }
    // The projector passing from one holder to another: the projection stays where it was;
    // the new holder's page asks "Continui de aici" or "Încep de unde eram" (worship.goto).
    if (handoverEvent && mode === 'split' && nextMode === 'split' && holder && nextHolder && nextHolder.userId !== holder.userId && !result.status && !result.position) {
      const previous = { itemId: position.itemId, step: position.step };
      const continued = { itemId: projector.itemId, step: projector.step };
      if (projector.itemId !== null && !samePosition(previous, continued)) handoverEvent = { ...handoverEvent, previous, continued };
    }
    // An operator taking the projector: it starts where the main position is.
    const entering = nextMode === 'split' && mode !== 'split' && !result.projector;
    let proj = result.projector || entering
      ? { ...projector, ended: false, waiting: false, ...(result.projector || { itemId: next.itemId, step: next.step, ended: next.ended }) }
      : projector;
    // "Așteaptă strofa", always: the holder's move onto ANOTHER song leaves the projector black
    // (ended, waiting) until a section of it is picked (the next move inside the song, which
    // clears ended as every move does): a tap on a song never sends its first section to the
    // screen by itself. Other item types (a verse, an announcement) show at once. Only with a
    // holder (split): together, the one position is the team's too. (The await_section column
    // of migration 066 is no longer read: this is how the app works, not a setting.)
    if (mode === 'split' && nextMode === 'split' && result.projector && !result.status && !proj.ended
      && proj.itemId !== null && proj.itemId !== projector.itemId && selectItemType.get(proj.itemId, eventId, adminId) === 'song') {
      proj = { ...proj, ended: true, waiting: true };
    }
    const v = result.video || video;
    const c = normalizeClock(result.clock || clock);
    const k = normalizeKey(result.songKey || songKey);
    const ch = result.chords || chords;
    // A pending request is kept unless the change says otherwise; a mode change or the end
    // of the event settles it.
    let h = result.handover !== undefined ? result.handover : (handover ? { by: handover.requestedBy, at: handover.requestedAt } : null);
    if (result.holder !== undefined) h = result.handover !== undefined ? result.handover : null;
    if (result.status && result.status !== 'live') h = null;
    const scr = result.screens !== undefined ? result.screens : screensOf(row);
    upsertState.run({
      eventId, adminId, version: version + 1, itemId: next.itemId, step: next.step,
      follows: nextMode === 'split' ? 'operator' : 'worship', mode: nextMode,
      holderUserId: nextHolder ? nextHolder.userId : null, holderRole: nextHolder ? nextHolder.role : null,
      teamMode: result.teamMode || (row ? row.team_mode : 'follow'),
      backgroundOverride: result.backgroundOverride !== undefined
        ? (result.backgroundOverride === null ? null : String(result.backgroundOverride))
        : (row ? row.background_override : null),
      projectorItemId: proj.itemId, projectorStep: proj.step,
      source: result.source || (row ? row.projector_source : 'content'),
      translationLang: result.translationLang !== undefined ? result.translationLang : (row ? row.translation_lang : null),
      startedAt: result.start ? now : (row ? row.started_at : null), now,
      videoMediaId: v.mediaId, videoItemId: v.itemId, videoLocalName: null, videoState: v.state,
      videoPosition: v.position, videoVolume: v.volume, videoSeq: v.seq,
      videoUpdatedAt: result.video ? now : (row ? row.video_updated_at : null),
      worshipEnded: next.ended ? 1 : 0,
      projectorEnded: proj.ended ? (proj.waiting ? 2 : 1) : 0, // 2: waiting for a section ("Așteaptă strofa")
      showClock: c.show ? 1 : 0, clockPosition: c.position, clockScale: c.scale,
      showKey: k.show ? 1 : 0, keyPosition: k.position, keyScale: k.scale,
      showChords: ch.show ? 1 : 0,
      awaitSection: 1,
      handoverBy: h ? h.by : null, handoverAt: h ? h.at : null,
      screenIds: scr === null ? null : JSON.stringify(scr),
      // a change while planned is preparation; the start uses it and clears the mark
      prepared: result.start ? 0 : (result.prepared !== undefined ? result.prepared : (event.status === 'planned' ? 1 : (row ? row.prepared : 0))),
    });
    if (result.status && result.status !== event.status) setStatus.run(result.status, now, eventId, adminId);
    // The screen the projector shows now counts as shown (content only); a start begins afresh.
    if (result.start) { deleteShown.run(eventId, adminId); deleteMarks.run(eventId, adminId); }
    // together: the projector follows the main position; split: its own (proj).
    const source = result.source || (row ? row.projector_source : 'content');
    const onScreen = nextMode === 'split' ? proj : next;
    if ((result.status || event.status) === 'live' && source === 'content' && onScreen.itemId !== null && onScreen.itemId !== undefined && !onScreen.ended) insertShown.run(eventId, adminId, onScreen.itemId, onScreen.step);
    // Where the team and the projector are now, and whether that is another item (the register,
    // lib/event-log.js).
    const wasOn = mode === 'split' ? projector : position;
    const at = {
      team: next.itemId, teamMoved: next.itemId !== position.itemId,
      projector: onScreen.itemId, projectorMoved: onScreen.itemId !== wasOn.itemId, screenEnded: Boolean(onScreen.ended && !wasOn.ended),
    };
    return { version: version + 1, changed: true, notice: result.notice || null, handoverEvent, itemId: result.itemId || null, at };
  });

  // Live commands. role: the sender's role (checked against the live mode, in the same
  // transaction); none for the server's own events. context (optional): { userId, online
  // ([{ userId, role }] of the event-role people in the room: a request waits only for a
  // connected holder; the start gives the projector to a connected operator), now }. Returns { version, changed, notice, handoverEvent } (notice: { type: 'itemAdded',
  // title, target } for an addition; handoverEvent: { type: 'requested' | 'accepted' |
  // 'refused' | 'cancelled', ... } for the room); throws LiveError.
  function command(adminId, eventId, cmd, expectedVersion, role, context = {}) {
    const now = context.now || Date.now();
    return apply(adminId, eventId, expectedVersion, ({ event, row, mode, holder, position, projector, video, clock, songKey, chords, handover, layout: lay, projectorLayout }) => {
      const refused = permission(role, cmd.type, mode);
      if (refused) throw new LiveError(refused);
      // The one who holds the projector; a holder without a user (set without a session,
      // e.g. by the server itself) is nobody in particular, so everyone counts as them.
      const isHolder = Boolean(holder && ((holder.userId === null && (!Number.isInteger(context.userId) || mayProject(role))) || (Number.isInteger(context.userId) && holder.userId === context.userId)));
      if (event.status === 'live' && PROJECTION_COMMANDS.includes(cmd.type) && !isHolder && Number.isInteger(context.userId) && !mayProject(role)) throw new LiveError('notHolder');
      // Live, or (for the preparation commands) planned and not a template.
      const ready = () => event.status === 'live' || (PREPARE_COMMANDS.includes(cmd.type) && event.status === 'planned' && !event.is_template);
      if (cmd.type.startsWith('handover.')) {
        if (event.status !== 'live') throw new LiveError('notLive');
        return handoverCommand(adminId, cmd, handover, holder, role, context);
      }
      if (cmd.type === 'projector.request' || cmd.type === 'projector.handover' || cmd.type === 'projector.take') {
        if (event.status !== 'live') throw new LiveError('notLive');
        if (cmd.type === 'projector.take') return takeProjector(holder, handover, role, context);
        return cmd.type === 'projector.request' ? requestProjector(holder, handover, role, context, now) : handProjector(cmd, holder, role, context);
      }
      // The tick on a Program item by hand (event roles, live or planned): { itemId, done }
      // with done true / false, or null for the automatic tick again (the 70 % rule).
      if (cmd.type === 'item.mark') {
        if (event.status === 'finished' || event.is_template) throw new LiveError('notLive');
        if (!Number.isInteger(cmd.itemId) || !projectorLayout.some((it) => it.id === cmd.itemId)) throw new LiveError('badPosition'); // a projector-only item too
        if (cmd.done !== null && typeof cmd.done !== 'boolean') throw new LiveError('badCommand');
        if (cmd.done === null) deleteMark.run(eventId, adminId, cmd.itemId);
        else upsertMark.run(eventId, adminId, cmd.itemId, cmd.done ? 1 : 0);
        return {};
      }
      // The corner clock (event roles): { show?, position?, scale? }; the scale is clamped.
      if (cmd.type === 'clock.set') {
        if (!ready()) throw new LiveError('notLive');
        const patch = parseClockPatch(cmd);
        if (!patch) throw new LiveError('badCommand');
        const next = { ...clock, ...patch };
        return next.show === clock.show && next.position === clock.position && next.scale === clock.scale ? { noop: true } : { clock: next };
      }
      // "Gama pe proiector" (event roles): { show?, position?, scale? }, as the clock.
      if (cmd.type === 'key.set') {
        if (!ready()) throw new LiveError('notLive');
        const patch = parseClockPatch(cmd);
        if (!patch) throw new LiveError('badCommand');
        const next = { ...songKey, ...patch };
        return next.show === songKey.show && next.position === songKey.position && next.scale === songKey.scale ? { noop: true } : { songKey: next };
      }
      // "Acorduri pe proiector" (event roles): { show }.
      if (cmd.type === 'chords.set') {
        if (!ready()) throw new LiveError('notLive');
        if (typeof cmd.show !== 'boolean') throw new LiveError('badCommand');
        return cmd.show === chords.show ? { noop: true } : { chords: { show: cmd.show } };
      }
      if (PROJECTOR_COMMANDS.includes(cmd.type)) {
        if (event.status !== 'live') throw new LiveError('notLive');
        if (!isHolder) throw new LiveError('notHolder'); // the projector's own position: the holder's alone
        return projectorCommand(cmd, position, projector, projectorLayout);
      }
      // "Pe ce ecrane" (event roles, any mode): { screenIds: null } = every screen of the
      // church, or the ids of the screens that show the projection (the others idle).
      if (cmd.type === 'projector.screens') {
        if (!ready()) throw new LiveError('notLive');
        const next = screenTargets(adminId, cmd.screenIds);
        return sameScreens(next, screensOf(row)) ? { noop: true } : { screens: next };
      }
      if (cmd.type === 'operator.addItem') {
        if (event.status !== 'live') throw new LiveError('notLive');
        return addItem(adminId, eventId, cmd, mode, position, projector);
      }
      if (cmd.type === 'operator.removeItem') {
        if (event.status !== 'live') throw new LiveError('notLive');
        return removeItem(adminId, eventId, cmd, position, projector);
      }
      // "Pune în setlist" on a projector-only item (event roles): into the team's Program,
      // right after the team's current item (the phones reload; a notice as for an addition).
      if (cmd.type === 'operator.shareItem') {
        if (event.status !== 'live') throw new LiveError('notLive');
        const item = Number.isInteger(cmd.itemId) ? events.get(adminId, eventId, { scope: 'all' }).items.find((it) => it.id === cmd.itemId) : null;
        if (!item || item.scope !== 'projector') throw new LiveError('badItem');
        const after = position.itemId !== null && lay.some((it) => it.id === position.itemId) ? position.itemId : null;
        events.shareItem(adminId, eventId, cmd.itemId, after === null ? events.lastShared(adminId, eventId) : after);
        const title = (item.song && item.song.title) || item.title || item.reference || '';
        return { notice: { type: 'itemAdded', title, target: 'setlist' }, itemId: cmd.itemId };
      }
      // The live background override (event roles): a background of this admin, 'none'
      // (black behind the text) or null ("Implicit": back to what the setlist says).
      if (cmd.type === 'background.set') {
        if (!ready()) throw new LiveError('notLive');
        const value = cmd.background;
        if (value !== null && value !== 'none' && !(Number.isInteger(value) && selectBackground.get(value, adminId))) {
          throw new LiveError('backgroundNotFound');
        }
        const current = row && row.background_override ? parseOverride(row.background_override) : null;
        return current === value ? { noop: true } : { backgroundOverride: value };
      }
      // team.mode stays accepted (older pages); since the phones choose how they follow on
      // their own (public/follow.js), nothing reads teamMode any more
      if (cmd.type === 'team.mode') {
        if (!ready()) throw new LiveError('notLive');
        if (!TEAM_MODES.includes(cmd.mode)) throw new LiveError('badCommand');
        return cmd.mode === (row ? row.team_mode : 'follow') ? { noop: true } : { teamMode: cmd.mode };
      }
      if (cmd.type.startsWith('video.')) {
        if (!ready()) throw new LiveError('notLive');
        return videoCommand(adminId, eventId, cmd, video, (row && row.projector_source) || 'content');
      }
      if (cmd.type === 'worship.endItem') {
        if (event.status !== 'live') throw new LiveError('notLive');
        return endItem(cmd, mode, position, projector, isHolder);
      }
      if (event.is_template) throw new LiveError('notFound');
      switch (cmd.type) {
        case 'event.start':
          if (event.status === 'live') throw new LiveError('alreadyLive');
          if (event.status === 'finished') throw new LiveError('finished');
          // One live event per admin: the projector shows only one.
          if (otherLive.get(adminId, eventId)) throw new LiveError('anotherLive');
          // The clock starts from the church defaults (Settings), whatever an earlier run set -
          // unless the projector was prepared before the start (migration 043): then the clock,
          // the background override, "Pe ce ecrane", the prepared video and the team mode stay.
          // The projector goes to a connected operator, else to whoever starts.
          if (row && row.prepared) {
            return {
              status: 'live', start: true, position: firstPosition(lay), source: 'content', translationLang: null,
              projector: { ...firstPosition(lay) }, holder: startHolder(role, context), handover: null,
            };
          }
          return {
            status: 'live', start: true, position: firstPosition(lay), source: 'content', translationLang: null, teamMode: 'follow', backgroundOverride: null,
            // the projector's own position starts where the team does (an operator holding it
            // at the start moves it from there; otherwise it follows the main position anyway)
            projector: { ...firstPosition(lay) }, video: { ...NO_VIDEO, seq: video.seq }, clock: settings.clock(adminId), songKey: settings.songKey(adminId), chords: { show: settings.chordsShow(adminId) }, screens: null,
            holder: startHolder(role, context), handover: null,
          };
        case 'event.end':
          if (event.status !== 'live') throw new LiveError('notLive');
          return { status: 'finished' };
        // "Retrage din live": back to planned without ending it (started too early, or the
        // wrong event). The screens go back to idle; the clock, background, screens and video
        // stay as preparation (kept by the next start, which begins at the first item).
        case 'event.withdraw':
          if (event.status !== 'live') throw new LiveError('notLive');
          return { status: 'planned', holder: null, handover: null, source: 'content', prepared: 1 };
        case 'worship.next':
        case 'worship.prev':
        case 'worship.goto': {
          if (event.status !== 'live') throw new LiveError('notLive');
          if (mode === 'split' && isHolder) {
            // The holder moves what the church sees: from the projector's position; the team
            // comes along (a projector-only item: the projector alone, the team stays).
            // waiting for a section ("Așteaptă strofa"): "next" shows the song where it waits;
            // any other move counts from its place as if not ended
            const from = projector.waiting ? { itemId: projector.itemId, step: projector.step, ended: false } : projector;
            const onScreen = projector.waiting && cmd.type === 'worship.next'
              ? { itemId: projector.itemId, step: projector.step }
              : movePosition(projectorLayout, from, cmd.type.slice('worship.'.length), cmd.itemId, cmd.step);
            if (!onScreen) throw new LiveError('badPosition');
            const shared = lay.some((it) => it.id === onScreen.itemId);
            const teamThere = !shared || samePosition(onScreen, position);
            if (samePosition(onScreen, projector) && teamThere && (!projector.ended || (cmd.type === 'worship.next' && !projector.waiting))) return { noop: true };
            // a move never touches the source: a black / logo set by hand stays until "Cântare"
            return { projector: onScreen, ...(shared ? { position: onScreen } : {}) };
          }
          // Everyone else (or nobody holding): the team's position; with a holder the projector stays.
          const target = movePosition(lay, position, cmd.type.slice('worship.'.length), cmd.itemId, cmd.step);
          if (!target) throw new LiveError('badPosition');
          if (samePosition(target, position) && !position.ended) return { noop: true };
          if (samePosition(target, position) && cmd.type === 'worship.next') return { noop: true }; // ended on the last item
          // After "Sfârșit" a move shows the content again (ended clears); the source set by
          // hand (black / logo) is never touched by a move.
          return { position: target };
        }
        case 'projector.source': {
          if (event.status !== 'live') throw new LiveError('notLive');
          if (holder && !isHolder) throw new LiveError('notHolder'); // what the church sees: the holder's
          const currentSource = (row && row.projector_source) || 'content';
          // The translation source (SV -> worship) carries the target language; the operator
          // (or the owner) picks it explicitly: the bridge is theirs (routes/bridge.js). The
          // translated text streams over the bridge; the projector shows nothing translated
          // until it arrives (graceful when the bridge drops).
          if (cmd.source === 'translation') {
            if (!['owner', 'operator'].includes(role)) throw new LiveError('forbidden');
            const lang = typeof cmd.lang === 'string' ? cmd.lang.trim().toLowerCase() : '';
            if (!TRANSLATION_LANG_RE.test(lang)) throw new LiveError('badCommand');
            return currentSource === 'translation' && (row && row.translation_lang) === lang
              ? { noop: true } : { source: 'translation', translationLang: lang };
          }
          if (!LEADER_SOURCES.includes(cmd.source)) throw new LiveError('badCommand');
          return cmd.source === currentSource ? { noop: true } : { source: cmd.source };
        }
        default:
          throw new LiveError('badCommand');
      }
    }, now);
  }

  // The screens a projector.screens command names: null (every screen) or the sorted, distinct
  // ids of existing screens of this admin; an unknown one -> screenNotFound.
  function screenTargets(adminId, ids) {
    if (ids === null || ids === undefined) return null;
    if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id) && id > 0)) throw new LiveError('badCommand');
    const distinct = [...new Set(ids)].sort((a, b) => a - b);
    if (distinct.some((id) => !screens.get(adminId, id))) throw new LiveError('screenNotFound');
    return distinct;
  }

  // The event-role people in the room, as the hub passes them: [{ userId, role }].
  const onlineOf = (context) => (Array.isArray(context.online) ? context.online.filter((p) => p && Number.isInteger(p.userId) && EVENT_ROLES.includes(p.role)) : []);
  const isOnline = (context, userId) => userId !== null && onlineOf(context).some((p) => p.userId === userId);
  const me = (role, context) => ({ userId: Number.isInteger(context.userId) ? context.userId : null, role });

  // At the start: a connected operator, else the one who starts.
  function startHolder(role, context) {
    const operator = onlineOf(context).find((p) => p.role === 'operator');
    return operator ? { userId: operator.userId, role: 'operator' } : me(role, context);
  }

  // Who may answer a request: the holder, and every owner (except the one who asked).
  const canAnswer = (holder, requestedBy, who) => Boolean(who.userId !== null && ((holder && holder.userId === who.userId) || (who.role === 'owner' && who.userId !== requestedBy)));
  const answererOnline = (context, holder, requestedBy) => onlineOf(context).some((p) => canAnswer(holder, requestedBy, p));

  // "Cere controlul proiectorului": mine already -> nothing; the holder or an owner connected
  // -> a pending request (asking again repeats it); else -> taken, by someone with the
  // projector right only.
  function requestProjector(holder, handover, role, context, now) {
    const who = me(role, context);
    if (holder && holder.userId !== null && holder.userId === who.userId) return { noop: true };
    if (answererOnline(context, holder, who.userId)) {
      if (handover) return { noop: true, handoverEvent: { type: 'requested', byUserId: handover.requestedBy, toUserId: holder.userId, expiresAt: handover.expiresAt, again: true } };
      return { handover: { by: who.userId, at: now }, handoverEvent: { type: 'requested', byUserId: who.userId, toUserId: holder ? holder.userId : null, expiresAt: now + HANDOVER_TTL_MS } };
    }
    if (!mayProject(role) && who.userId !== null) throw new LiveError('nobodyToAnswer'); // it must be given, never just taken
    return { holder: who, handover: null, handoverEvent: { type: 'taken', byUserId: who.userId, byRole: role, from: holder ? holder.userId : null } };
  }

  // "Predă controlul proiectorului": the holder gives it to a connected event-role person.
  // "Preia de urgență": only an operator or an owner, only on their own pending request;
  // at once (no waiting for an answer: the one who asks decides it is an emergency).
  function takeProjector(holder, handover, role, context) {
    const who = me(role, context);
    if (!['operator', 'owner'].includes(role)) throw new LiveError('forbidden');
    if (holder && holder.userId !== null && holder.userId === who.userId) return { noop: true };
    if (!handover || handover.requestedBy !== who.userId) throw new LiveError('noHandover');
    return { holder: who, handover: null, handoverEvent: { type: 'taken', emergency: true, byUserId: who.userId, byRole: role, from: holder ? holder.userId : null } };
  }

  function handProjector(cmd, holder, role, context) {
    const who = me(role, context);
    if (!holder || holder.userId === null || holder.userId !== who.userId) throw new LiveError('notHolder');
    const target = onlineOf(context).find((p) => p.userId === cmd.toUserId);
    if (!Number.isInteger(cmd.toUserId)) throw new LiveError('badCommand');
    if (!target) throw new LiveError('notOnline');
    if (target.userId === who.userId) return { noop: true };
    return { holder: { userId: target.userId, role: target.role }, handover: null, handoverEvent: { type: 'handedOver', byUserId: who.userId, toUserId: target.userId, toRole: target.role } };
  }

  // The pending request (see HANDOVER_TTL_MS). accept (the holder or an owner): the requester
  // gets the projector; refuse (the same): nothing changes; cancel (any event role, the
  // requester foremost): withdrawn. Each answers the pending request, else noHandover.
  function handoverCommand(adminId, cmd, handover, holder, role, context) {
    if (!['handover.accept', 'handover.refuse', 'handover.cancel'].includes(cmd.type)) throw new LiveError('badCommand');
    if (!handover) throw new LiveError('noHandover');
    const byUserId = context.userId || null;
    if (HANDOVER_ANSWERS.includes(cmd.type) && !canAnswer(holder, handover.requestedBy, { userId: byUserId, role })) throw new LiveError('notHolder');
    if (cmd.type === 'handover.accept') {
      // The requester's role: from the room, else the account's; a deleted account -> dropped.
      const account = selectUserRole.get(handover.requestedBy, adminId);
      const requester = onlineOf(context).find((p) => p.userId === handover.requestedBy) || (account && EVENT_ROLES.includes(account.role) ? { userId: handover.requestedBy, role: account.role } : null);
      if (!requester) return { handover: null, handoverEvent: { type: 'cancelled', byUserId, requestedBy: handover.requestedBy } };
      return { holder: { userId: requester.userId, role: requester.role }, handover: null, handoverEvent: { type: 'accepted', byUserId, toUserId: requester.userId, toRole: requester.role } };
    }
    return { handover: null, handoverEvent: { type: cmd.type === 'handover.refuse' ? 'refused' : 'cancelled', byUserId, requestedBy: handover.requestedBy } };
  }

  // "■ Sfârșit" (event roles): the current item is ended - the position stays on it (the team
  // still sees where the service is) and the projector shows the logo, or black without one,
  // until the next move (public/frames.js). The main position, or with target 'projector'
  // (split mode only) the projector's. Never moves by itself; the last item is no special case.
  function endItem(cmd, mode, worship, projector, isHolder = false) {
    const onProjector = cmd.target === 'projector';
    if (cmd.target !== undefined && cmd.target !== 'projector') throw new LiveError('badCommand');
    if (onProjector && mode !== 'split') throw new LiveError('notSplitMode');
    if (onProjector && !isHolder) throw new LiveError('notHolder');
    if (!onProjector && mode === 'split' && isHolder) {
      // the holder from a live page: what the church sees ends (and the team's item with it
      // when it is the same)
      if (projector.itemId === null) throw new LiveError('badPosition');
      if (projector.ended) return { noop: true };
      const out = { projector: { itemId: projector.itemId, step: projector.step, ended: true } };
      if (worship.itemId === projector.itemId) out.position = { itemId: worship.itemId, step: worship.step, ended: true };
      return out;
    }
    const pos = onProjector ? projector : worship;
    if (pos.itemId === null) throw new LiveError('badPosition');
    if (pos.ended) return { noop: true };
    return onProjector
      ? { projector: { itemId: pos.itemId, step: pos.step, ended: true } }
      : { position: { itemId: pos.itemId, step: pos.step, ended: true } };
  }


  // The projector position in split mode. Main-position commands never move it; together,
  // the projector shows the main position.
  function projectorCommand(cmd, worship, projector, lay) {
    const pos = { itemId: projector.itemId, step: projector.step, ended: projector.ended && !projector.waiting };
    let target;
    if (cmd.type === 'projector.syncToWorship') target = { itemId: worship.itemId, step: worship.step };
    else if (projector.waiting && cmd.type === 'projector.next') target = { itemId: pos.itemId, step: pos.step }; // shows the song where it waits
    else if (['projector.next', 'projector.prev', 'projector.goto'].includes(cmd.type)) target = movePosition(lay, pos, cmd.type.slice('projector.'.length), cmd.itemId, cmd.step);
    else throw new LiveError('badCommand');
    if (!target) throw new LiveError('badPosition');
    if (samePosition(target, pos) && !projector.waiting && (!pos.ended || cmd.type === 'projector.next')) return { noop: true };
    return { projector: { itemId: target.itemId, step: target.step } }; // the source stays as set by hand
  }

  // An addition during live, where the sender chooses: target 'projector' -> a projector-only
  // item right after what the projector shows; 'setlist' -> a shared item right after the
  // main position (team phones reload the setlist). No approval. Positions stay where they
  // are (items are followed by id).
  function addItem(adminId, eventId, cmd, mode, worship, projector) {
    const it = cmd.item && typeof cmd.item === 'object' ? cmd.item : {};
    if (!ADD_TARGETS.includes(cmd.target)) throw new LiveError('badCommand');
    if (!OPERATOR_ITEM_TYPES.includes(it.type)) throw new LiveError('badItem');
    const { error, value } = validateItems([{
      type: it.type, songId: it.songId, reference: it.reference, title: it.title, body: it.body,
    }], (key) => key, (songId) => events.findSong(adminId, songId));
    if (error) throw new LiveError('badItem');
    const item = value[0];
    // position 'end' (a proposal added "la sfârșit"): after the last shared item; default:
    // right after the main position.
    const atEnd = cmd.position === 'end';
    let itemId;
    if (cmd.target === 'setlist') {
      itemId = events.addOperatorItem(adminId, eventId, item, atEnd ? null : worship.itemId, 'shared');
    } else {
      itemId = events.addOperatorItem(adminId, eventId, item, null, 'projector'); // at the end: after the team's Program
    }
    const song = item.type === 'song' ? events.findSong(adminId, item.songId) : null;
    const title = (song && song.title) || item.title || item.reference || '';
    return { notice: { type: 'itemAdded', title, target: cmd.target }, itemId };
  }

  // A projector-only item added by mistake goes again (event roles): { itemId }. Only such
  // items (the team's setlist is the editor's). The projector on it: back to the team's place.
  // Any item (the ✕ on every console row): a projector-only one or a shared one (the team's
  // Program loses it, the phones reload). The positions follow as a setlist change: the team
  // and the projector on the gone item land on its neighbour.
  function removeItem(adminId, eventId, cmd, worship, projector) {
    const item = Number.isInteger(cmd.itemId) ? events.get(adminId, eventId, { scope: 'all' }).items.find((it) => it.id === cmd.itemId) : null;
    const before = layouts(adminId, eventId);
    const scope = item ? events.removeAnyItem(adminId, eventId, cmd.itemId) : null;
    if (!scope) throw new LiveError('badItem');
    const title = (item.song && item.song.title) || item.title || item.reference || '';
    const after = layouts(adminId, eventId);
    const out = { notice: { type: 'itemRemoved', title, target: scope === 'projector' ? 'projector' : 'setlist' } };
    if (worship.itemId === cmd.itemId) out.position = clampPosition(before.shared, after.shared, worship);
    if (projector.itemId === cmd.itemId) {
      const proj = clampPosition(before.all, after.all, projector);
      out.projector = { itemId: proj.itemId, step: proj.step };
    }
    return out;
  }

  // Video commands. Preparing only loads a video: the projector keeps showing what it
  // showed. Playing switches the projector to the video; stopping, or the end of the video,
  // switches it to black (never back to lyrics on its own).
  function videoCommand(adminId, eventId, cmd, video, source) {
    const loaded = video.state !== 'none';
    switch (cmd.type) {
      case 'video.prepare': {
        let target;
        if (Number.isInteger(cmd.mediaId)) {
          if (!selectMedia.get(cmd.mediaId, adminId)) throw new LiveError('videoNotFound');
          target = { mediaId: cmd.mediaId, itemId: null };
        } else if (Number.isInteger(cmd.itemId)) {
          const item = items(adminId, eventId, 'all').find((it) => it.id === cmd.itemId);
          if (!item || item.type !== 'video' || (!item.mediaId && !item.url)) throw new LiveError('videoNotFound');
          target = item.mediaId ? { mediaId: item.mediaId, itemId: null } : { mediaId: null, itemId: item.id };
        } else {
          throw new LiveError('badCommand');
        }
        return { video: { ...video, ...target, state: 'prepared', position: 0, seq: video.seq + 1 } };
      }
      case 'video.play':
        if (!loaded) throw new LiveError('videoNotPrepared');
        if (video.state === 'playing' && source === 'video') return { noop: true };
        return {
          source: 'video',
          video: { ...video, state: 'playing', ...(video.state === 'ended' ? { position: 0, seq: video.seq + 1 } : {}) },
        };
      case 'video.pause':
        if (video.state !== 'playing') return { noop: true };
        return { video: { ...video, state: 'paused', position: numberIn(cmd.position, 0, 86400, video.position) } };
      case 'video.restart':
        if (!loaded) throw new LiveError('videoNotPrepared');
        return { video: { ...video, state: video.state === 'ended' ? 'prepared' : video.state, position: 0, seq: video.seq + 1 } };
      case 'video.stop':
        if (!loaded) return { noop: true };
        return { source: source === 'video' ? 'black' : source, video: { ...video, state: 'prepared', position: 0, seq: video.seq + 1 } };
      case 'video.volume':
        if (typeof cmd.volume !== 'number' || !(cmd.volume >= 0 && cmd.volume <= 1)) throw new LiveError('badCommand');
        return { video: { ...video, volume: Math.round(cmd.volume * 100) / 100 } };
      // "Scoate video-ul": nothing is prepared any more.
      case 'video.clear':
        if (!loaded) return { noop: true };
        return { source: source === 'video' ? 'black' : source, video: { ...NO_VIDEO, volume: video.volume, seq: video.seq + 1 } };
      // From the screens (not a user command): the video ended.
      case 'video.ended':
        if (video.state !== 'playing') return { noop: true };
        return { source: source === 'video' ? 'black' : source, video: { ...video, state: 'ended', position: 0 } };
      default:
        throw new LiveError('badCommand');
    }
  }

  // The setlist of a live event changed (earlier = its layouts() before the change): clamp
  // both positions, each on its own (worship over the shared items, the projector over all).
  // moved: old section ids -> new ones, when a song's text was edited (lib/section-match.js).
  // Returns { version, changed }, or null when the event is not live.
  function setlistChanged(adminId, eventId, earlier, moved = null) {
    const before = moved ? { shared: renameSections(earlier.shared, moved), all: renameSections(earlier.all, moved) } : earlier;
    const event = selectEvent.get(eventId, adminId);
    if (!event || event.status !== 'live') return null;
    return apply(adminId, eventId, null, ({ position, projector, layout: lay, projectorLayout }) => {
      const proj = projector.itemId === null ? projector : clampPosition(before.all, projectorLayout, projector);
      const pos = clampPosition(before.shared, lay, position);
      // "Sfârșit" stays while the same item is there (the projector never changes on its own).
      return {
        position: { ...pos, ended: position.ended && pos.itemId === position.itemId },
        projector: { itemId: proj.itemId, step: proj.step, ended: projector.ended && proj.itemId === projector.itemId, waiting: projector.waiting && proj.itemId === projector.itemId },
      };
    });
  }

  // A restart forgets every pending handover request (the pages that asked are gone too).
  function clearHandovers() {
    return clearHandoverRows.run().changes;
  }

  // The admin's live event id (at most one), or null.
  function liveEventId(adminId) {
    const id = liveEvents.pluck().get(adminId);
    return id === undefined ? null : id;
  }

  // Live events of this admin whose setlist contains the song (or all of them).
  function liveEventsWithSongId(adminId, songId) {
    return songId === undefined ? liveEvents.pluck().all(adminId) : liveEventsWithSong.pluck().all(adminId, songId);
  }

  return { visibleEvent, layouts, items, snapshot, command, setlistChanged, liveEventId, liveEventsWithSongId, clearHandovers };
}

module.exports = {
  PROJECTOR_COMMANDS,
  HANDOVER_TTL_MS,
  PREPARE_COMMANDS,
  LIVE_MODES,
  holderMode,
  TEAM_MODES,
  permission,
  LiveError,
  layoutOf,
  firstPosition,
  nextPosition,
  prevPosition,
  nextItemPosition,
  gotoPosition,
  clampPosition,
  samePosition,
  setlistKey,
  createLiveStore };
