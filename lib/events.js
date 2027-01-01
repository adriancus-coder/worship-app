'use strict';

const crypto = require('crypto');

// Events and setlists: validation and storage. Every query is scoped by admin_id.

const { isValidDate, isValidTime } = require('./dates');
const { keyAfter, transposeContent, stripChords } = require('./chords');
const { parseArrangement, defaultArrangement, sectionCodes, sectionLabels, firstLyricLine } = require('./sections');
const { itemArrangement } = require('./section-match');

const ITEM_TYPES = ['song', 'verse', 'video', 'announcement', 'sermon', 'prayer', 'other'];
// Statuses: planned (from creation: the team sees it at once) -> live -> finished. Only
// (is_template is a leftover column, always 0: templates were removed with migration 057).
const STATUSES = ['planned', 'live', 'finished'];
// The roles with full rights over events: create, edit, delete, start,
// end and run them live. The single place that says so (public/page.js mirrors it for the
// pages). The library, media, screens, team and settings keep their own rules.
const EVENT_ROLES = ['owner', 'presenter', 'leader', 'operator'];
// The same three roles edit everything the church runs a service with: the library
// (create, edit, delete, file import / export, the key, backgrounds), media and screens.
// Roles differ only by the page they land on (leader: live, operator: the console).
// Owner-only stays owner-only: settings, team, logo, backup, platform.
const EDITOR_ROLES = EVENT_ROLES;
// The projector screens (pair with a code, rename, revoke, "Deschide ecranul
// proiectorului"): the owner and the operator - the leader leads, the operator runs the
// projector PC. The leader keeps the preview and the source buttons.
const SCREEN_ROLES = ['owner', 'operator'];
// "Cine" on a song the Sunday school adds to a programme (the school right): the team and the
// operator see it under the title; the mark also says which items the school may take out.
const SCHOOL_WHO = 'Școala duminicală';

const LIMITS = {
  nameMax: 120,
  notesMax: 2000,
  itemsMax: 60,
  titleMax: 200,
  bodyMax: 5000,
  referenceMax: 100,
  urlMax: 500,
  durationMax: 600,
  transposeMax: 11,
  arrangementMax: 200,
  teamNoteMax: 500,
  whoMax: 100,
};

function text(value) {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value.trim() : null;
}

// Returns { value: { name, eventDate, startTime, notes } } or { error }.
function validateEventMeta(body, t) {
  const input = body && typeof body === 'object' ? body : {};
  const name = text(input.name);
  if (!name || name.length > LIMITS.nameMax) return { error: t('errors.eventNameInvalid', { max: LIMITS.nameMax }) };
  if (!isValidDate(input.eventDate)) return { error: t('errors.eventDateInvalid') };
  const startTime = text(input.startTime);
  if (startTime === null || (startTime && !isValidTime(startTime))) return { error: t('errors.eventTimeInvalid') };
  const notes = text(input.notes);
  if (notes === null || notes.length > LIMITS.notesMax) return { error: t('errors.eventNotesTooLong', { max: LIMITS.notesMax }) };
  return { value: { name, eventDate: input.eventDate, startTime: startTime || null, notes: notes || null } };
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname);
  } catch (err) {
    return false;
  }
}

const SONG_OPTION_KEYS = ['transpose', 'arrangement', 'referenceUrl', 'chords']; // teamNote: every item ("Notă pentru echipă")

function present(value) {
  return value !== undefined && value !== null && value !== '';
}

// Song options of one item -> { value } or { error }. song: { sections } or null (deleted).
function validateSongOptions(item, n, t, song) {
  let transpose = 0;
  if (present(item.transpose)) {
    const v = Number(item.transpose);
    if (!Number.isInteger(v) || Math.abs(v) > LIMITS.transposeMax) {
      return { error: t('errors.itemTransposeInvalid', { n, max: LIMITS.transposeMax }) };
    }
    transpose = v;
  }
  const arrangementText = text(item.arrangement);
  if (arrangementText === null || arrangementText.length > LIMITS.arrangementMax) {
    return { error: t('errors.itemArrangementTooLong', { n, max: LIMITS.arrangementMax }) };
  }
  let arrangement = null;
  if (arrangementText && song) {
    const parsed = parseArrangement(arrangementText, song.sections);
    if (parsed.unknown.length) return { error: t('errors.itemArrangementUnknown', { n, codes: parsed.unknown.join(', ') }) };
    arrangement = parsed.codes.join(' ') || null;
  } else if (arrangementText) {
    arrangement = arrangementText; // deleted song: nothing to check against, kept as it was
  }
  const referenceUrl = text(item.referenceUrl);
  if (referenceUrl === null || (referenceUrl && (referenceUrl.length > LIMITS.urlMax || !httpsUrl(referenceUrl)))) {
    return { error: t('errors.itemReferenceUrlInvalid', { n, max: LIMITS.urlMax }) };
  }
  // "Cu acorduri" (default) / "Fără acorduri": whether the team sees this song's chords here.
  if (present(item.chords) && typeof item.chords !== 'boolean') return { error: t('errors.itemChordsInvalid', { n }) };
  const chords = item.chords === false ? 0 : 1;
  return { value: { transpose, arrangement, referenceUrl: referenceUrl || null, chords } };
}

// items: [{ id?, type, songId, mediaId (video), title, body, reference, url, durationMin,
//           song items only: transpose, arrangement, teamNote, referenceUrl }]
// id: an existing item of the event keeps its id when saved again (live mode follows
// items by id); anything else becomes a new item.
// findSong(id, itemId) -> { id, title, sections: [{ type }] } of a song of the same admin (the
// item's own text when it has one), or null.
// findMedia(id) -> { id, title } of a media library entry of the same admin, or null.
// findBackground(id) -> truthy for a background (image / loop) of the same admin.
// Every item may carry `background`: null / absent (inherit: the song's, else the church
// default), 'none' (explicitly none) or a background media id (lib/backgrounds.js).
// Returns { value: [clean items] } or { error }.
function validateItems(items, t, findSong, findMedia = () => null, findBackground = () => null) {
  if (!Array.isArray(items)) return { error: t('errors.badRequest') };
  if (items.length > LIMITS.itemsMax) return { error: t('errors.eventItemsTooMany', { max: LIMITS.itemsMax }) };

  const clean = [];
  for (let i = 0; i < items.length; i++) {
    const n = i + 1;
    const item = items[i] && typeof items[i] === 'object' ? items[i] : {};
    if (!ITEM_TYPES.includes(item.type)) return { error: t('errors.itemTypeInvalid', { n }) };

    const title = text(item.title);
    const body = text(item.body);
    const reference = text(item.reference);
    const url = text(item.url);
    const who = text(item.who);
    const teamNote = text(item.teamNote); // "Notă pentru echipă": on any item, for the team's pages, never the projector
    if (title === null || title.length > LIMITS.titleMax) return { error: t('errors.itemTitleTooLong', { n, max: LIMITS.titleMax }) };
    if (teamNote === null || teamNote.length > LIMITS.teamNoteMax) return { error: t('errors.itemTeamNoteTooLong', { n, max: LIMITS.teamNoteMax }) };
    if (who === null || who.length > LIMITS.whoMax) return { error: t('errors.itemWhoTooLong', { n, max: LIMITS.whoMax }) };
    if (body === null || body.length > LIMITS.bodyMax) return { error: t('errors.itemBodyTooLong', { n, max: LIMITS.bodyMax }) };
    if (reference === null || reference.length > LIMITS.referenceMax) {
      return { error: t('errors.itemReferenceTooLong', { n, max: LIMITS.referenceMax }) };
    }
    if (url === null || (url && (url.length > LIMITS.urlMax || !httpsUrl(url)))) {
      return { error: t('errors.itemUrlInvalid', { n, max: LIMITS.urlMax }) };
    }

    let durationMin = null;
    if (item.durationMin !== undefined && item.durationMin !== null && item.durationMin !== '') {
      const d = Number(item.durationMin);
      if (!Number.isInteger(d) || d < 0 || d > LIMITS.durationMax) {
        return { error: t('errors.itemDurationInvalid', { n, max: LIMITS.durationMax }) };
      }
      durationMin = d;
    }

    const out = {
      id: Number.isInteger(item.id) && item.id > 0 ? item.id : null,
      type: item.type, songId: null, mediaId: null, title: null, body: null, reference: null, url: null, who: null, durationMin,
      transpose: 0, arrangement: null, teamNote: teamNote || null, referenceUrl: null, chords: 1, backgroundMediaId: null, backgroundNone: 0,
    };
    const bg = item.background;
    if (bg === 'none') out.backgroundNone = 1;
    else if (bg !== undefined && bg !== null && bg !== '') {
      if (!/^\d{1,15}$/.test(String(bg))) return { error: t('errors.itemBackgroundInvalid', { n }) };
      // A background deleted meanwhile (an editor open for a while) simply inherits again.
      if (findBackground(Number(bg))) out.backgroundMediaId = Number(bg);
    }
    if (item.type !== 'song' && SONG_OPTION_KEYS.some((key) => present(item[key]))) {
      return { error: t('errors.itemSongOnlyField', { n }) };
    }
    if (item.type === 'song') {
      const hasId = present(item.songId);
      let song = null;
      if (hasId) {
        song = /^\d{1,15}$/.test(String(item.songId)) ? findSong(Number(item.songId), out.id) : null;
        if (!song) return { error: t('errors.itemSongInvalid', { n }) };
        out.songId = song.id;
        out.title = song.title;
      } else if (title) {
        out.title = title; // a song that was deleted from the library: kept by its cached title
      } else {
        return { error: t('errors.itemSongInvalid', { n }) };
      }
      const options = validateSongOptions(item, n, t, song);
      if (options.error) return options;
      Object.assign(out, options.value);
      out.who = who || null; // "Cine cântă" at this event (the Sunday school's mark is kept the same way)
    } else if (item.type === 'verse') {
      if (!reference && !body) return { error: t('errors.itemEmpty', { n }) };
      Object.assign(out, { reference: reference || null, body: body || null });
    } else if (item.type === 'video') {
      // A video from the media library, or (older items) a raw https link.
      if (present(item.mediaId)) {
        const found = /^\d{1,15}$/.test(String(item.mediaId)) ? findMedia(Number(item.mediaId)) : null;
        if (!found) return { error: t('errors.itemMediaInvalid', { n }) };
        Object.assign(out, { title: title || found.title, mediaId: found.id, url: null });
      } else {
        if (!url) return { error: t('errors.itemUrlInvalid', { n, max: LIMITS.urlMax }) };
        Object.assign(out, { title: title || null, url });
      }
    } else {
      if (!title && !body && !who) return { error: t('errors.itemEmpty', { n }) };
      Object.assign(out, { title: title || null, body: body || null, who: who || null }); // who: "Cine" (the person)
    }
    clean.push(out);
  }
  return { value: clean };
}

function toEvent(row) {
  return {
    id: row.id,
    name: row.name,
    eventDate: row.event_date,
    startTime: row.start_time,
    status: row.status,
    notes: row.notes,
    itemCount: row.item_count || 0,
    totalDurationMin: row.total_duration || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Song options as the API returns them. song: { song_key, presentation, sections } or null.
// Stored codes that no longer resolve (the song was edited) are skipped and reported in
// arrangementWarnings; if none resolve, the default arrangement is used.
function songOptions(row, song, t) {
  const transpose = row.transpose || 0;
  const base = { transpose, referenceUrl: row.reference_url, chords: row.chords !== 0 };
  if (!song) {
    return { ...base, displayKey: null, arrangement: row.arrangement, arrangementIsDefault: !row.arrangement, arrangementResolved: [], arrangementWarnings: [] };
  }
  const defaults = defaultArrangement({ presentation: song.presentation, sections: song.sections });
  let codes = defaults;
  let isDefault = !row.arrangement;
  let warnings = [];
  if (row.arrangement) {
    const parsed = parseArrangement(row.arrangement, song.sections);
    warnings = parsed.unknown;
    if (parsed.codes.length) codes = parsed.codes;
    else isDefault = true;
  }
  const canonical = sectionCodes(song.sections);
  const labels = sectionLabels(song.sections, t);
  return {
    ...base,
    displayKey: keyAfter(song.song_key, transpose),
    arrangement: isDefault ? defaults.join(' ') : row.arrangement,
    arrangementIsDefault: isDefault,
    // Each step: its code, label and section, and the section's first lyric line (chords
    // stripped, so transpose / notation never change it) for the live step buttons.
    arrangementResolved: codes.map((code) => {
      const index = canonical.indexOf(code);
      return { code, label: labels[index], sectionId: song.sections[index].id, firstLine: firstLyricLine(song.sections[index].content) };
    }),
    arrangementWarnings: warnings,
  };
}

function toItem(row, song, t) {
  const songDeleted = row.type === 'song' && row.song_id === null;
  const options = row.type === 'song' ? songOptions(row, song, t) : null;
  return {
    id: row.id,
    position: row.position,
    type: row.type,
    songId: row.song_id,
    title: row.type === 'song' && row.song_title ? row.song_title : row.title,
    body: row.body,
    reference: row.reference,
    url: row.url,
    who: row.who || null, // "Cine": the person of a sermon / prayer / other item
    teamNote: row.team_note || null, // "Notă pentru echipă", on any item
    mediaId: row.media_id,
    media: row.media_id !== null && row.media_title !== null ? { id: row.media_id, title: row.media_title, kind: row.media_kind } : null,
    durationMin: row.duration_min,
    song: row.type === 'song' && row.song_id !== null
      ? { id: row.song_id, title: row.song_title, key: row.song_key, sectionCount: row.section_count, audioMediaId: row.song_audio_media_id || null, audioUrl: row.song_audio_url || null }
      : null,
    songDeleted,
    // 'shared' (the setlist everyone sees) or 'projector' (an operator addition for the
    // projector only).
    scope: row.scope,
    // The item's own background: null (inherit), 'none' or a media id (lib/backgrounds.js).
    background: row.background_none ? 'none' : row.background_media_id || null,
    // Lyrics edited for this event only (sections_json): the flag, and a short key of the
    // text for the live setlist key (a changed text reloads the pages).
    lyricsEdited: row.type === 'song' && Boolean(row.sections_json),
    lyricsKey: row.sections_json ? crypto.createHash('sha1').update(row.sections_json).digest('hex').slice(0, 10) : null,
    ...options,
  };
}

const EVENT_COLUMNS = `e.id, e.name, e.event_date, e.start_time, e.status, e.is_template, e.notes,
  e.created_at, e.updated_at,
  (SELECT COUNT(*) FROM setlist_items i WHERE i.event_id = e.id AND i.admin_id = e.admin_id AND i.scope = 'shared') AS item_count,
  (SELECT COALESCE(SUM(i.duration_min), 0) FROM setlist_items i
    WHERE i.event_id = e.id AND i.admin_id = e.admin_id AND i.scope = 'shared') AS total_duration`;

function createEventStore(db) {
  const selectEvent = db.prepare(`SELECT ${EVENT_COLUMNS} FROM events e WHERE e.id = ? AND e.admin_id = ?`);
  // scope 'shared': the setlist everyone sees; 'all': with the operator's projector-only items.
  const itemsQuery = (onlyShared) => db.prepare(`SELECT i.id, i.position, i.type, i.song_id, i.title, i.body, i.reference, i.url,
      i.duration_min, i.transpose, i.arrangement, i.team_note, i.reference_url, i.media_id, i.chords,
      i.scope, i.background_media_id, i.background_none, i.sections_json, i.who,
      m.title AS media_title, m.kind AS media_kind,
      s.title AS song_title, s.song_key, s.presentation, s.audio_media_id AS song_audio_media_id, s.audio_url AS song_audio_url,
      (SELECT COUNT(*) FROM song_sections ss WHERE ss.song_id = s.id AND ss.admin_id = s.admin_id) AS section_count
    FROM setlist_items i
    LEFT JOIN songs s ON s.id = i.song_id AND s.admin_id = i.admin_id
    LEFT JOIN media m ON m.id = i.media_id AND m.admin_id = i.admin_id
    WHERE i.event_id = ? AND i.admin_id = ?${onlyShared ? " AND i.scope = 'shared'" : ''}
    ORDER BY CASE WHEN i.scope = 'projector' THEN 1 ELSE 0 END, i.position, i.id`); /* projector-only items last: the leader's order stays whole */
  const selectItems = { shared: itemsQuery(true), all: itemsQuery(false) };
  const insertEvent = db.prepare(`INSERT INTO events
    (admin_id, name, event_date, start_time, status, is_template, notes, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?)`);
  const updateEvent = db.prepare(`UPDATE events SET name = ?, event_date = ?, start_time = ?, notes = ?, updated_at = ?
    WHERE id = ? AND admin_id = ?`);
  const touchEvent = db.prepare('UPDATE events SET updated_at = ? WHERE id = ? AND admin_id = ?');
  const setStatusStmt = db.prepare('UPDATE events SET status = ?, updated_at = ? WHERE id = ? AND admin_id = ?');
  const deleteEvent = db.prepare('DELETE FROM events WHERE id = ? AND admin_id = ?');
  const deleteSharedItems = db.prepare("DELETE FROM setlist_items WHERE event_id = ? AND admin_id = ? AND scope = 'shared'");
  const selectOrder = db.prepare('SELECT id, scope FROM setlist_items WHERE event_id = ? AND admin_id = ? ORDER BY position, id');
  const setPosition = db.prepare('UPDATE setlist_items SET position = ? WHERE id = ? AND event_id = ? AND admin_id = ?');
  const insertOperatorItem = db.prepare(`INSERT INTO setlist_items
    (event_id, admin_id, position, type, song_id, title, body, reference, url, duration_min,
      transpose, arrangement, team_note, reference_url, media_id, scope)
    VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?)`);
  const deleteItem = db.prepare('DELETE FROM setlist_items WHERE id = ? AND event_id = ? AND admin_id = ?');
  const updateItem = db.prepare(`UPDATE setlist_items SET position = ?, type = ?, song_id = ?, title = ?, body = ?,
      reference = ?, url = ?, duration_min = ?, transpose = ?, arrangement = ?, team_note = ?, reference_url = ?,
      media_id = ?, background_media_id = ?, background_none = ?, who = ?
    WHERE id = ? AND event_id = ? AND admin_id = ?`);
  const insertItem = db.prepare(`INSERT INTO setlist_items
    (event_id, admin_id, position, type, song_id, title, body, reference, url, duration_min,
      transpose, arrangement, team_note, reference_url, media_id, background_media_id, background_none, who)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const setItemChords = db.prepare('UPDATE setlist_items SET chords = ? WHERE id = ? AND event_id = ? AND admin_id = ?');
  const selectSongSections = db.prepare(`SELECT id, position, type, label, content, note
    FROM song_sections WHERE song_id = ? AND admin_id = ? ORDER BY position`);
  const selectSongFull = db.prepare(`SELECT id, title, author, song_key, presentation
    FROM songs WHERE id = ? AND admin_id = ?`);
  const copyItems = db.prepare(`INSERT INTO setlist_items
    (event_id, admin_id, position, type, song_id, title, body, reference, url, duration_min,
      transpose, arrangement, team_note, reference_url, media_id, background_media_id, background_none, sections_json, who, chords)
    SELECT ?, admin_id, position, type, song_id, title, body, reference, url, duration_min,
      transpose, arrangement, team_note, reference_url, media_id, background_media_id, background_none, sections_json, who, chords
    FROM setlist_items WHERE event_id = ? AND admin_id = ? AND scope = 'shared' ORDER BY position`);
  const selectSongRef = db.prepare('SELECT id, title, collection FROM songs WHERE id = ? AND admin_id = ?');
  const selectItemLyrics = db.prepare("SELECT id, song_id, arrangement, sections_json FROM setlist_items WHERE id = ? AND event_id = ? AND admin_id = ? AND type = 'song'");
  const setItemLyricsStmt = db.prepare('UPDATE setlist_items SET sections_json = ?, arrangement = ? WHERE id = ? AND event_id = ? AND admin_id = ?');
  const selectMediaRef = db.prepare(`SELECT id, title FROM media WHERE id = ? AND admin_id = ? AND kind IN ('upload', 'url')`);
  const historyRows = db.prepare(`SELECT DISTINCT e.id AS event_id, e.name, e.event_date, e.status
    FROM setlist_items i JOIN events e ON e.id = i.event_id AND e.admin_id = i.admin_id
    WHERE i.admin_id = ? AND i.song_id = ? AND i.scope = 'shared' AND e.is_template = 0
    ORDER BY e.event_date DESC, e.id DESC LIMIT 20`);
  const lastSungRows = db.prepare(`SELECT i.song_id, MAX(e.event_date) AS last_date
    FROM setlist_items i JOIN events e ON e.id = i.event_id AND e.admin_id = i.admin_id
    WHERE i.admin_id = ? AND i.song_id IS NOT NULL AND i.scope = 'shared' AND e.is_template = 0
      AND (e.status IN ('live', 'finished') OR (e.status = 'planned' AND e.event_date < @today)) AND e.event_date <= @today
    GROUP BY i.song_id`);

  // when (status and date, never the date alone):
  //   'upcoming'   planned or live, and (date >= today OR live): a live event forgotten
  //                yesterday stays here, first; ascending by date / time
  //   'past'       finished (even today), or planned with its date passed; descending
  // teamOnly: the team (sees every event; kept for the callers).
  function list(adminId, { when, today }) {
    const where = ['e.admin_id = ?', 'e.is_template = 0'];
    const params = [adminId];
    let order = 'CASE WHEN e.status = \'live\' THEN 0 ELSE 1 END, e.event_date ASC, COALESCE(e.start_time, \'\') ASC, e.id ASC';
    where.push(when === 'past'
      ? "(e.status = 'finished' OR (e.status = 'planned' AND e.event_date < ?))"
      : "(e.status = 'live' OR (e.status = 'planned' AND e.event_date >= ?))");
    params.push(today);
    if (when === 'past') order = 'e.event_date DESC, COALESCE(e.start_time, \'\') DESC, e.id DESC';
    return db.prepare(`SELECT ${EVENT_COLUMNS} FROM events e WHERE ${where.join(' AND ')} ORDER BY ${order}`)
      .all(...params).map(toEvent);
  }

  // null when missing (teamOnly: a leftover template row stays hidden).
  // t labels the arrangement's sections (the request's language). scope 'shared' (default):
  // the setlist everyone sees; 'all' adds the operator's projector-only items.
  // withProjector: the projector-only items (the console's "Doar pe proiector") beside the
  // shared Program, as `projectorItems` (the event page shows them apart, for the event roles).
  function get(adminId, id, { teamOnly = false, t = (key) => key, scope = 'shared', withProjector = false } = {}) {
    const row = selectEvent.get(id, adminId);
    if (!row) return null;
    if (teamOnly && row.is_template) return null;
    const sectionsBySong = new Map();
    const build = (item) => {
      let song = null;
      if (item.type === 'song' && item.song_id !== null) {
        if (!sectionsBySong.has(item.song_id)) sectionsBySong.set(item.song_id, selectSongSections.all(item.song_id, adminId));
        song = { song_key: item.song_key, presentation: item.presentation, sections: sectionsOfItem(item, sectionsBySong.get(item.song_id)) };
      }
      return toItem(item, song, t);
    };
    const rows = selectItems[scope === 'all' || withProjector ? 'all' : 'shared'].all(id, adminId);
    const items = (scope === 'all' ? rows : rows.filter((r) => r.scope === 'shared')).map(build);
    const out = { event: toEvent(row), items };
    if (withProjector && scope !== 'all') out.projectorItems = rows.filter((r) => r.scope === 'projector').map(build);
    return out;
  }

  // { id, title } of a media library entry of this admin, or null (used to validate items).
  const selectBackgroundRef = db.prepare(`SELECT id FROM media WHERE id = ? AND admin_id = ? AND kind IN ('image', 'loop')`);
  function findBackground(adminId, mediaId) {
    return selectBackgroundRef.get(mediaId, adminId) || null;
  }

  function findMedia(adminId, mediaId) {
    return selectMediaRef.get(mediaId, adminId) || null;
  }

  // { id, title, sections } of a song of this admin, or null (used to validate items).
  // itemId (optional): an item of this song with its own text is checked against that text.
  const selectOwnLyrics = db.prepare('SELECT id, sections_json FROM setlist_items WHERE id = ? AND song_id = ? AND admin_id = ?');
  function findSong(adminId, songId, itemId = null) {
    const song = selectSongRef.get(songId, adminId);
    if (!song) return null;
    const sections = selectSongSections.all(songId, adminId);
    const item = itemId ? selectOwnLyrics.get(itemId, songId, adminId) : null;
    return { ...song, sections: item ? sectionsOfItem(item, sections) : sections };
  }

  // A song item ready to render: sections transposed, arrangement resolved. null when the
  // item is not a song item of this event or its song was deleted.
  function itemSong(adminId, eventId, itemId, t, { scope = 'shared' } = {}) {
    const found = get(adminId, eventId, { t, scope });
    const item = found && found.items.find((i) => i.id === itemId);
    if (!item || item.type !== 'song' || !item.songId) return null;
    const song = selectSongFull.get(item.songId, adminId);
    if (!song) return null;
    const raw = sectionsOfItem({ id: item.id, sections_json: ownLyrics(adminId, eventId, item.id) }, selectSongSections.all(item.songId, adminId));
    const codes = sectionCodes(raw);
    // "Fără acorduri" on this item: the team gets the lyrics only (every phone page reads here).
    const sections = raw.map((s, i) => {
      const content = transposeContent(s.content, item.transpose, item.displayKey);
      return { ...s, code: codes[i], content: item.chords === false ? stripChords(content) : content };
    });
    return {
      item,
      song: {
        id: song.id,
        title: song.title,
        author: song.author,
        originalKey: song.song_key,
        key: item.displayKey,
        transpose: item.transpose,
        chords: item.chords !== false,
        sections,
        arrangement: item.arrangementResolved,
        lyricsEdited: item.lyricsEdited,
      },
    };
  }

  // The sections an item renders: its own (sections_json, with ids of their own: -(item id
  // * 100 + position), unique and stable while the text stays) or the library song's.
  function sectionsOfItem(row, librarySections) {
    if (!row.sections_json) return librarySections;
    let own;
    try { own = JSON.parse(row.sections_json); } catch (err) { return librarySections; }
    if (!Array.isArray(own) || !own.length) return librarySections;
    return own.map((s, position) => ({ id: -(row.id * 100 + position + 1), position, type: s.type, label: s.label || null, content: s.content, note: s.note || null }));
  }

  const ownLyrics = (adminId, eventId, itemId) => { const r = selectItemLyrics.get(itemId, eventId, adminId); return r ? r.sections_json : null; };

  // The lyrics of a song item as they are edited (the song's original key): its own when it
  // has them, else the library's, with the song's title / author / key. null: not a song item.
  function itemLyrics(adminId, eventId, itemId) {
    const row = selectItemLyrics.get(itemId, eventId, adminId);
    const song = row && row.song_id !== null ? selectSongFull.get(row.song_id, adminId) : null;
    if (!song) return null;
    const sections = sectionsOfItem(row, selectSongSections.all(row.song_id, adminId)).map((s) => ({ type: s.type, label: s.label, content: s.content, note: s.note }));
    return { songId: song.id, title: song.title, author: song.author, songKey: song.song_key, sections, lyricsEdited: Boolean(row.sections_json) };
  }

  // The sections a song item shows now, with their ids (for lib/section-match.js movedIds).
  function itemSections(adminId, eventId, itemId) {
    const row = selectItemLyrics.get(itemId, eventId, adminId);
    return row && row.song_id !== null ? sectionsOfItem(row, selectSongSections.all(row.song_id, adminId)) : [];
  }

  // Sets (validated sections) or clears (null) a song item's own lyrics; the order it is sung
  // in follows the sections (a stanza split in two is sung whole). -> false when not a song item.
  function setItemLyrics(adminId, eventId, itemId, sections) {
    const row = selectItemLyrics.get(itemId, eventId, adminId);
    if (!row || row.song_id === null) return false;
    const song = selectSongFull.get(row.song_id, adminId);
    const library = selectSongSections.all(row.song_id, adminId);
    const json = sections ? JSON.stringify(sections) : null;
    const order = itemArrangement({ arrangement: row.arrangement, presentation: song && song.presentation },
      sectionsOfItem(row, library), sectionsOfItem({ id: row.id, sections_json: json }, library), { toDefault: !sections });
    setItemLyricsStmt.run(json, order, itemId, eventId, adminId);
    touchEvent.run(Date.now(), eventId, adminId);
    return true;
  }

  // Writes positions 0..n-1 in the order of ids.
  function renumber(adminId, eventId, ids) {
    ids.forEach((id, position) => setPosition.run(position, id, eventId, adminId));
  }

  // The shared items in a new order (every shared id once, nothing else): the projector-only
  // items keep their place after the shared item they followed. false when ids do not match.
  function reorderItems(adminId, eventId, ids) {
    const order = selectOrder.all(eventId, adminId);
    const shared = order.filter((r) => r.scope === 'shared').map((r) => r.id);
    if (!Array.isArray(ids) || ids.length !== shared.length || new Set(ids).size !== ids.length || ids.some((id) => !shared.includes(id))) return false;
    const groups = new Map();
    let previous = null;
    for (const row of order) {
      if (row.scope === 'shared') previous = row.id;
      else groups.set(previous, [...(groups.get(previous) || []), row.id]);
    }
    renumber(adminId, eventId, [...(groups.get(null) || []), ...ids.flatMap((id) => [id, ...(groups.get(id) || [])])]);
    return true;
  }

  // The shared setlist as the editor saves it. Items that name an existing shared item of
  // this event (once) are updated in place and keep their id; the others are inserted;
  // shared items no longer listed are deleted. The operator's projector-only items are left
  // untouched and keep their place after the shared item they followed.
  function writeItems(adminId, eventId, items) {
    const order = selectOrder.all(eventId, adminId);
    const existing = new Set(order.filter((r) => r.scope === 'shared').map((r) => r.id));
    // projector-only item -> the shared item before it (null: at the start)
    const after = new Map();
    let previous = null;
    for (const row of order) {
      if (row.scope === 'shared') previous = row.id;
      else after.set(row.id, previous);
    }
    const kept = new Set();
    const keepId = items.map((it) => {
      if (!it.id || !existing.has(it.id) || kept.has(it.id)) return null;
      kept.add(it.id);
      return it.id;
    });
    for (const id of existing) if (!kept.has(id)) deleteItem.run(id, eventId, adminId);
    const sharedIds = items.map((it, position) => {
      const values = [position, it.type, it.songId, it.title, it.body, it.reference, it.url, it.durationMin,
        it.transpose || 0, it.arrangement, it.teamNote, it.referenceUrl, it.mediaId || null,
        it.backgroundMediaId || null, it.backgroundNone ? 1 : 0, it.who || null];
      const id = keepId[position]
        ? (updateItem.run(...values, keepId[position], eventId, adminId), keepId[position])
        : Number(insertItem.run(eventId, adminId, ...values).lastInsertRowid);
      setItemChords.run(it.chords === 0 ? 0 : 1, id, eventId, adminId);
      return id;
    });
    if (after.size === 0) return;
    // An anchor that was deleted: the nearest shared item before it that still exists.
    const oldShared = order.filter((r) => r.scope === 'shared').map((r) => r.id);
    const survive = (id) => {
      for (let i = oldShared.indexOf(id); i >= 0; i--) if (kept.has(oldShared[i])) return oldShared[i];
      return null;
    };
    const groups = new Map();
    for (const [id, anchor] of after) {
      const key = anchor === null ? null : survive(anchor);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(id);
    }
    renumber(adminId, eventId, [...(groups.get(null) || []), ...sharedIds.flatMap((id) => [id, ...(groups.get(id) || [])])]);
  }

  // Song items appended at the end of the shared setlist (the random ideas of a new event):
  // [{ id, title }] of the library. Returns the number added.
  function appendSongs(adminId, eventId, songs) {
    let position = selectMaxPosition.get(eventId, adminId);
    for (const song of songs) {
      position += 1;
      insertItem.run(eventId, adminId, position, 'song', song.id, song.title, '', '', '', null, 0, null, null, null, null, null, 0, null);
    }
    if (songs.length) touchEvent.run(Date.now(), eventId, adminId);
    return songs.length;
  }

  // The Sunday school's song in the programme (the 'school' right, routes/events.js): a song
  // item at the end, marked "Școala duminicală" in `who` (the operator and the team see it
  // under the title). Returns the item id. removeSchoolSong takes such an item out again
  // (only one carrying the mark): true when something went.
  const selectMaxPosition = db.prepare('SELECT COALESCE(MAX(position), -1) FROM setlist_items WHERE event_id = ? AND admin_id = ?').pluck();
  const selectSchoolItem = db.prepare("SELECT id FROM setlist_items WHERE id = ? AND event_id = ? AND admin_id = ? AND type = 'song' AND who = ? AND scope = 'shared'").pluck();
  function appendSchoolSong(adminId, eventId, song) {
    const position = selectMaxPosition.get(eventId, adminId) + 1;
    const id = Number(insertItem.run(eventId, adminId, position, 'song', song.id, song.title, '', '', '', null, 0, null, null, null, null, null, 0, SCHOOL_WHO).lastInsertRowid);
    touchEvent.run(Date.now(), eventId, adminId);
    return id;
  }
  function removeSchoolSong(adminId, eventId, itemId) {
    if (!selectSchoolItem.get(itemId, eventId, adminId, SCHOOL_WHO)) return false;
    deleteItem.run(itemId, eventId, adminId);
    touchEvent.run(Date.now(), eventId, adminId);
    return true;
  }

  // --- operator additions (live, stage 6) ----------------------------------------------

  // An item added during live (song / verse / announcement, validated) right after afterId
  // (or at the end). scope 'projector': for the projector only; 'shared': in the setlist
  // everyone sees. Returns its id.
  function addOperatorItem(adminId, eventId, it, afterId, scope) {
    const id = Number(insertOperatorItem.run(eventId, adminId, it.type, it.songId, it.title, it.body, it.reference, it.url,
      it.durationMin, scope).lastInsertRowid);
    moveAfter(adminId, eventId, id, afterId);
    return id;
  }

  // A projector-only item taken out again (the console's ✕). true when one went.
  function removeOperatorItem(adminId, eventId, itemId) {
    const row = selectOrder.all(eventId, adminId).find((r) => r.id === itemId);
    if (!row || row.scope !== 'projector') return false;
    deleteItem.run(itemId, eventId, adminId);
    touchEvent.run(Date.now(), eventId, adminId);
    return true;
  }

  // Any item taken out from the console (the ✕ on every row): the scope of the one that
  // went ('shared' | 'projector'), or null.
  function removeAnyItem(adminId, eventId, itemId) {
    const row = selectOrder.all(eventId, adminId).find((r) => r.id === itemId);
    if (!row) return null;
    deleteItem.run(itemId, eventId, adminId);
    touchEvent.run(Date.now(), eventId, adminId);
    return row.scope;
  }

  // A song item's live options (the arrange sheet on the console, any scope: a projector-only
  // song too): { transpose, arrangement } already validated (validateSongOptions). -> boolean
  const setOptionsStmt = db.prepare('UPDATE setlist_items SET transpose = ?, arrangement = ? WHERE id = ? AND event_id = ? AND admin_id = ? AND type = \'song\'');
  function setItemOptions(adminId, eventId, itemId, { transpose, arrangement }) {
    const changed = setOptionsStmt.run(transpose, arrangement, itemId, eventId, adminId).changes > 0;
    if (changed) touchEvent.run(Date.now(), eventId, adminId);
    return changed;
  }

  // Moves an item right after afterId (null: to the end).
  function moveAfter(adminId, eventId, itemId, afterId) {
    const ids = selectOrder.all(eventId, adminId).map((r) => r.id).filter((id) => id !== itemId);
    const at = afterId === null ? -1 : ids.indexOf(afterId);
    if (at < 0) ids.push(itemId);
    else ids.splice(at + 1, 0, itemId);
    renumber(adminId, eventId, ids);
  }

  // A projector-only item put into the team's Program too (the console's "Pune în setlist"):
  // scope shared, right after afterId (null: at the end of the Program). -> boolean
  const setScopeShared = db.prepare("UPDATE setlist_items SET scope = 'shared' WHERE id = ? AND event_id = ? AND admin_id = ? AND scope = 'projector'");
  function shareItem(adminId, eventId, itemId, afterId) {
    if (!setScopeShared.run(itemId, eventId, adminId).changes) return false;
    moveAfter(adminId, eventId, itemId, afterId === undefined ? lastShared(adminId, eventId) : afterId);
    touchEvent.run(Date.now(), eventId, adminId);
    return true;
  }

  // The last shared item of the event, or null.
  function lastShared(adminId, eventId) {
    const shared = selectOrder.all(eventId, adminId).filter((r) => r.scope === 'shared');
    return shared.length ? shared[shared.length - 1].id : null;
  }

  // source: optional event id (same admin) whose items are copied in order.
  const create = db.transaction((adminId, userId, meta, { sourceId = null } = {}) => {
    const now = Date.now();
    const id = Number(insertEvent.run(adminId, meta.name, meta.eventDate, meta.startTime, 0,
      meta.notes, userId, now, now).lastInsertRowid);
    if (sourceId !== null) copyItems.run(id, sourceId, adminId);
    return id;
  });

  function updateMeta(adminId, id, meta) {
    return updateEvent.run(meta.name, meta.eventDate, meta.startTime, meta.notes, Date.now(), id, adminId).changes > 0;
  }

  const replaceItems = db.transaction((adminId, id, items) => {
    if (!selectEvent.get(id, adminId)) return false;
    writeItems(adminId, id, items);
    touchEvent.run(Date.now(), id, adminId);
    return true;
  });

  function setStatus(adminId, id, status) {
    return setStatusStmt.run(status, Date.now(), id, adminId).changes > 0;
  }

  // The event's shared items replaced by another event's (the editor's "Program de la:
  // Copie a evenimentului"); the copies get new ids. -> boolean
  const applyFrom = db.transaction((adminId, id, sourceId) => {
    if (!selectEvent.get(id, adminId)) return false;
    deleteSharedItems.run(id, adminId);
    copyItems.run(id, sourceId, adminId);
    touchEvent.run(Date.now(), id, adminId);
    return true;
  });

  // "Program de la: Gol": every shared item goes. -> boolean
  const clearItems = db.transaction((adminId, id) => {
    if (!selectEvent.get(id, adminId)) return false;
    deleteSharedItems.run(id, adminId);
    touchEvent.run(Date.now(), id, adminId);
    return true;
  });

  function remove(adminId, id) {
    return deleteEvent.run(id, adminId).changes > 0;
  }

  // The events a song is in, newest first.
  function songHistory(adminId, songId) {
    return historyRows.all(adminId, songId).map((r) => ({ eventId: r.event_id, name: r.name, eventDate: r.event_date, status: r.status }));
  }

  // Map songId -> the last date it was sung ("Cântată ultima dată"): a live or finished
  // event, or a planned one whose date has passed (nobody pressed "Pornește").
  function lastSungMap(adminId, today) {
    return new Map(lastSungRows.all(adminId, { today }).map((r) => [r.song_id, r.last_date]));
  }

  return {
    list, get, findSong, findMedia, findBackground, itemSong, itemLyrics, itemSections, setItemLyrics, create, updateMeta, replaceItems, setStatus, remove, songHistory, lastSungMap,
    applyFrom, clearItems,
    addOperatorItem, removeOperatorItem, removeAnyItem, setItemOptions, shareItem, moveAfter, lastShared, appendSongs, appendSchoolSong, removeSchoolSong, reorderItems,
  };
}

module.exports = { validateSongOptions, ITEM_TYPES, STATUSES, EVENT_ROLES, EDITOR_ROLES, SCREEN_ROLES, LIMITS, SCHOOL_WHO, validateEventMeta, validateItems, createEventStore };
