'use strict';

// The bridge hub (worship-app side of the stage-8 bridge to Sanctuary Voice). Ties the client
// transport (lib/bridge/client.js) to persistence (lib/bridge/store.js) and, from B2-B4, to
// the live path. Everything here is server-side: phones and projector screens never talk to SV.
//
// Lifecycle: connect() exchanges a code and opens the /bridge socket; the socket reconnects
// with backoff on its own; disconnect() closes it and revokes the token at SV. resume() reopens
// stored sockets after a restart. If the bridge drops, worship-app carries on unchanged.
// Church pairing (docs/BRIDGE.md): pair() stores the pairing token once (the owner); svEvents()
// lists SV's events; connectPaired() takes the per-event bridge token without a code and joins
// the same lifecycle as connect(); unpair() forgets it (and tells SV).
// Automatic connection (the bridge_auto setting, off by default): autoConnect() connects a live
// event by itself through the pairing, in the background, and turns dir_out on; a manual
// disconnect stops it for that event (docs/BRIDGE.md "Automatic connection").
// The translation screen's language (docs/BRIDGE.md "screen.language"): SV translates the
// songs only into the languages someone follows, so it is told which language a screen here
// shows (or null), on every change and again on every bridge.ready.

const { createBridgeStore } = require('./store');
const { createBridgeClient, BridgeError, fingerprint } = require('./client');
const { createBridgePrograms } = require('./programs');
const { createBridgeSections } = require('./sections');
const { createLiveStore } = require('../live');
const { createEventStore } = require('../events');
const { createAdminSettings } = require('../admin-settings');
const { createScreenStore } = require('../screens');
const { t: translate } = require('../i18n');

function createBridge({ db, config, logger = console, fetchImpl, ioClient, screensHub = null } = {}) {
  const store = createBridgeStore(db);
  const client = createBridgeClient({ fetchImpl, ioClient, logger });
  const sections = createBridgeSections(db);
  const liveStore = createLiveStore(db);
  const events = createEventStore(db);
  const settings = createAdminSettings(db);
  const screens = createScreenStore(db);
  const selectAdminName = db.prepare('SELECT name FROM admins WHERE id = ?');
  // The screens fixed on the translation re-render when the bridge comes, goes or changes, and
  // the live pages learn the languages ("Ecrane de traducere").
  const screensChanged = (adminId) => { if (screensHub) { screensHub.update(adminId); if (screensHub.listChanged) screensHub.listChanged(adminId); } };
  // eventId -> the hash of the last song section sent to SV (null: song.clear was last). Throttles
  // song.current to one message per position change.
  const lastSent = new Map();
  // eventId -> { socket, connected, adminId, svEventId, targetLanguages }
  const live = new Map();
  // eventId -> { <lang>: { entryId, lines, partial, at } }: the latest translated text from SV
  // for the projector's translation source (SV -> worship). Not persisted (a fast stream).
  const translations = new Map();
  // Automatic connection (bridge_auto): the events connected by autoConnect (the panel says so),
  // the events a person disconnected by hand (no automatic reconnect until the next event), the
  // attempts in flight, and the last outcome per event (so each outcome is logged once).
  const autoConnected = new Set();
  const manualOff = new Set();
  const autoBusy = new Set();
  const autoOutcome = new Map();
  // screen.language: eventId -> the value sent on the current socket connection (forgotten
  // when the socket drops, so the next bridge.ready sends it again), and eventId -> the value
  // last logged (one log line per change, not per reconnect).
  const screenLangSent = new Map();
  const screenLangLogged = new Map();

  function stateOf(eventId) {
    return live.get(eventId) || { socket: null, connected: false, svEventId: null, targetLanguages: [] };
  }

  function closeSocket(eventId) {
    const current = live.get(eventId);
    if (current && current.socket) {
      try { current.socket.removeAllListeners(); current.socket.disconnect(); } catch (err) { /* already gone */ }
    }
    live.delete(eventId);
    translations.delete(eventId);
    lastSent.delete(eventId);
    screenLangSent.delete(eventId);
  }

  // Section labels ("Strofa 1", "Refren") localized for the source language (SV shows them to
  // its participants). i18n has ro / en; any other source language falls back to Romanian.
  function labelTranslator(lang) {
    const labelLang = lang === 'en' ? 'en' : 'ro';
    return (key, vars) => translate(key, vars, labelLang);
  }

  // worship -> SV is allowed when the dir_out switch is on (available to every event role).
  function maySend(row) {
    return Boolean(row && row.dir_out === 1);
  }

  // The open SV socket for an event, or null.
  function socketOf(eventId) {
    const entry = live.get(eventId);
    return entry && entry.socket ? entry.socket : null;
  }

  // Tell SV the main position left songs (verse-only item, end, black, no song). Sent once, and
  // only when a song was actually being sent (a hash is stored); never on the initial state.
  function emitClear(eventId, socket) {
    if (!lastSent.get(eventId)) return;
    socket.emit('song.clear');
    lastSent.set(eventId, null);
  }

  // The main (worship) position changed: send song.current for a song section, song.clear when
  // it leaves songs. Gated by dir_out; throttled to one message per position change. When the
  // next main position is a section of the same song, nextLabel / nextHash name it (same
  // hashing), so SV can have it ready; otherwise the two fields are left out.
  function onLiveChanged(adminId, eventId) {
    const socket = socketOf(eventId);
    if (!socket) return;
    emitScreenLanguage(adminId, eventId); // the projector may have moved to or off the translation
    const row = store.getByEvent(eventId);
    if (!row) return;
    if (!maySend(row)) { emitClear(eventId, socket); return; }
    let snapshot;
    try { snapshot = liveStore.snapshot(adminId, eventId); } catch (err) { return; }
    const lang = settings.bridgeSourceLang(adminId);
    const section = sections.currentSection(adminId, eventId, snapshot, labelTranslator(lang));
    if (!section) { emitClear(eventId, socket); return; }
    if (lastSent.get(eventId) === section.hash) return; // same section: nothing new for SV
    socket.emit('song.current', {
      title: section.title, label: section.label, text: section.text, hash: section.hash, lang,
      ...(section.next ? { nextLabel: section.next.label, nextHash: section.next.hash } : {}),
    });
    lastSent.set(eventId, section.hash);
  }

  // Pre-translation (worship -> SV): all shared song sections of the setlist, so SV can translate
  // ahead of time (instant display, lower cost). Same hashing as song.current, so the hashes line
  // up. Gated by dir_out. Sent on connect, on setlist change and when dir_out turns on.
  function emitSetlistSections(adminId, eventId) {
    const socket = socketOf(eventId);
    if (!socket) return;
    const row = store.getByEvent(eventId);
    if (!maySend(row)) return;
    const list = sections.setlistSections(adminId, eventId, labelTranslator(settings.bridgeSourceLang(adminId)));
    socket.emit('setlist.sections', list);
  }

  // The setlist of a live event changed: the main position may now be a different section (re-send
  // song.current / song.clear), and the whole setlist is re-sent for pre-translation.
  function onSetlistChanged(adminId, eventId) {
    onLiveChanged(adminId, eventId);
    emitSetlistSections(adminId, eventId);
  }

  // A translation.partial / .final from SV: keep the latest text per language, then ask the
  // screens to re-render (only when dir_in is on for this event). partial: in-progress text.
  function receiveTranslation(eventId, payload, partial) {
    const src = payload && typeof payload.translations === 'object' && payload.translations ? payload.translations : {};
    const entryId = partial ? (payload && payload.entryId) : (payload && payload.id);
    const map = translations.get(eventId) || {};
    for (const [lang, text] of Object.entries(src)) {
      if (typeof text !== 'string') continue;
      map[String(lang).toLowerCase()] = { entryId: entryId != null ? String(entryId) : null, lines: text.split('\n'), partial, at: Date.now() };
    }
    translations.set(eventId, map);
    const row = store.getByEvent(eventId);
    if (screensHub && row && row.dir_in === 1) screensHub.update(row.admin_id);
  }

  // The live translated text for the projector's translation source and the screens fixed on
  // the translation, or null. Gated by dir_in and scoped to the connection's admin.
  // (adminId, eventId, lang) -> { lines, partial, at, entryId }.
  function translationFor(adminId, eventId, lang) {
    const row = store.getByEvent(eventId);
    if (!row || row.admin_id !== adminId || row.dir_in !== 1) return null;
    const map = translations.get(eventId);
    const entry = map && lang ? map[String(lang).toLowerCase()] : null;
    return entry ? { lines: entry.lines, partial: entry.partial, at: entry.at, entryId: entry.entryId } : null;
  }

  // The language a screen of this church shows as translation for this event's bridge, or
  // null when none does. A screen fixed on the translation ("Ce arată acest ecran", migration
  // 069) that is connected now comes first; when several are, in different languages, the first
  // one in the screens list (by name) - SV takes one language. Else the main projector on the
  // translation source ("Traducere · <limbă>", migration 038). Nothing shows a translation while
  // dir_in keeps SV's text out.
  function screenLanguage(adminId, eventId) {
    const row = store.getByEvent(eventId);
    if (!row || row.admin_id !== adminId || row.dir_in !== 1) return null;
    const online = screensHub && typeof screensHub.onlineIds === 'function' ? screensHub.onlineIds(adminId) : null;
    const fixed = screens.translationScreens(adminId).find((s) => s.fixedLang && (!online || online.has(s.id)));
    if (fixed) return String(fixed.fixedLang).toLowerCase();
    let snapshot = null;
    try { snapshot = liveStore.snapshot(adminId, eventId); } catch (err) { snapshot = null; }
    const projector = snapshot && snapshot.status === 'live' ? snapshot.projector : null;
    if (projector && projector.source === 'translation' && projector.translationLang) return String(projector.translationLang).toLowerCase();
    return null;
  }

  // Tell SV the translation screen's language when it is not yet sent on this connection, or
  // changed since. Only on a connected socket (a message emitted while disconnected would be
  // buffered and sent stale). Logged once per change.
  function emitScreenLanguage(adminId, eventId) {
    const entry = live.get(eventId);
    if (!entry || !entry.socket || !entry.connected) return;
    const lang = screenLanguage(adminId, eventId);
    if (screenLangSent.has(eventId) && screenLangSent.get(eventId) === lang) return;
    entry.socket.emit('screen.language', { lang });
    screenLangSent.set(eventId, lang);
    if (screenLangLogged.get(eventId) !== lang) {
      screenLangLogged.set(eventId, lang);
      logger.info(`bridge: translation screen language for event #${eventId} (admin #${adminId}): ${lang || 'none'}`);
    }
  }

  // The church's screens changed (one connected or left, "Ce arată acest ecran" changed, the
  // projector source or dir_in changed): every open bridge of the church re-checks the language.
  function onScreensChanged(adminId) {
    for (const [eventId, entry] of live) {
      if (entry.adminId === adminId) emitScreenLanguage(adminId, eventId);
    }
  }

  // Open (or reopen) the SV socket for a stored connection row.
  function openSocket(row) {
    closeSocket(row.event_id);
    const entry = { socket: null, connected: false, adminId: row.admin_id, svEventId: row.sv_event_id, targetLanguages: [] };
    live.set(row.event_id, entry);
    const socket = client.connectSocket(row.sv_base_url, row.bridge_token, {
      onReady: (payload) => {
        entry.connected = true;
        entry.svEventId = (payload && payload.svEventId) || row.sv_event_id;
        entry.targetLanguages = Array.isArray(payload && payload.targetLanguages) ? payload.targetLanguages : entry.targetLanguages;
        store.markStatus(row.event_id, 'connected');
        screenLangSent.delete(row.event_id); // a new connection: SV hears the value again
        logger.info(`bridge: ready for event #${row.event_id} <-> SV ${entry.svEventId} (${row.token_fingerprint})`);
        // Pre-translate the whole setlist ahead, and send the current section (worship -> SV).
        emitSetlistSections(row.admin_id, row.event_id);
        onLiveChanged(row.admin_id, row.event_id);
        screensChanged(row.admin_id); // the languages are known now
        // After every (re)connection, on either side: SV learns the translation screen's language
        // (already sent by onLiveChanged above when the socket is open; this covers the rest).
        emitScreenLanguage(row.admin_id, row.event_id);
      },
      onPartial: (payload) => receiveTranslation(row.event_id, payload, true),
      onFinal: (payload) => receiveTranslation(row.event_id, payload, false),
      onConnect: () => { entry.connected = true; },
      onDisconnect: (reason) => {
        entry.connected = false;
        screenLangSent.delete(row.event_id);
        store.markStatus(row.event_id, 'disconnected');
        logger.info(`bridge: socket disconnected for event #${row.event_id} (${reason})`);
      },
      onError: (err) => {
        entry.connected = false;
        store.markStatus(row.event_id, 'error');
        logger.warn(`bridge: connect error for event #${row.event_id}: ${err && err.message}`);
      },
    });
    entry.socket = socket;
    return entry;
  }

  // A grant (an exchange or a paired connect): store it and open the socket.
  function connectWith(adminId, eventId, grant) {
    const row = store.save(adminId, eventId, {
      svBaseUrl: grant.baseUrl,
      svEventId: grant.svEventId,
      bridgeToken: grant.bridgeToken,
      targetLanguages: grant.targetLanguages,
      expiresAt: grant.expiresAt,
    });
    openSocket(row);
    logger.info(`bridge: connected event #${eventId} (admin #${adminId}) to SV ${grant.svEventId}`);
    screensChanged(adminId);
    return status(adminId, eventId);
  }

  // Exchange a connection code and connect the bridge for this event. Throws BridgeError on a
  // bad code / transport error (the route maps the code to a message).
  async function connect(adminId, eventId, { svBaseUrl, code }) {
    return connectWith(adminId, eventId, await client.exchange(svBaseUrl || undefined, code));
  }

  // --- church pairing ---------------------------------------------------------------------

  // The tokenless pairing state for the UI, or null (not paired).
  function pairingStatus(adminId) {
    return store.pairingPublic(store.pairing(adminId));
  }

  // The owner pairs the church once with a pairing code from SV's admin.
  async function pair(adminId, userId, { svBaseUrl, code }) {
    const admin = selectAdminName.get(adminId);
    const result = await client.pair(svBaseUrl || undefined, code, admin ? admin.name : '');
    store.savePairing(adminId, userId, { svBaseUrl: result.baseUrl, pairingToken: result.pairingToken, svOrgId: result.svOrgId, svOrgName: result.svOrgName });
    logger.info(`bridge: church #${adminId} paired with SV organisation ${result.svOrgId} "${result.svOrgName}" (${fingerprint(result.pairingToken)})`);
    return pairingStatus(adminId);
  }

  // Forget the pairing and tell SV (best effort). Event bridges already open keep working.
  async function unpair(adminId) {
    const row = store.pairing(adminId);
    if (!row) return null;
    store.removePairing(adminId);
    try {
      await client.unpair(row.sv_base_url, row.pairing_token);
    } catch (err) {
      logger.warn(`bridge: unpair at SV failed for church #${adminId}: ${err && err.code}`);
    }
    logger.info(`bridge: church #${adminId} unpaired from SV (${row.token_fingerprint})`);
    return null;
  }

  function requirePairing(adminId) {
    const row = store.pairing(adminId);
    if (!row || row.status !== 'paired') throw new BridgeError('not_paired');
    return row;
  }

  // SV said the pairing is gone: remembered until the owner pairs again.
  function pairingLost(adminId, err) {
    if (err instanceof BridgeError && err.code === 'unpaired') store.markPairing(adminId, 'unpaired_remote');
    throw err;
  }

  // The coming programs on SV's participant page (docs/BRIDGE.md "The next program").
  const programs = createBridgePrograms({ store, client, events, settings, logger, pairingLost });

  // SV's events that may take a bridge, for the one-tap connection.
  async function svEvents(adminId) {
    const row = requirePairing(adminId);
    try {
      const list = await client.listEvents(row.sv_base_url, row.pairing_token);
      store.markPairing(adminId, 'paired');
      return list;
    } catch (err) {
      return pairingLost(adminId, err);
    }
  }

  // Connect this event to one of SV's events through the pairing (no code).
  async function connectPaired(adminId, eventId, { svEventId }) {
    const row = requirePairing(adminId);
    if (typeof svEventId !== 'string' || !svEventId.trim()) throw new BridgeError('unknown_event');
    const found = events.get(adminId, eventId);
    try {
      const grant = await client.connectPaired(row.sv_base_url, row.pairing_token, svEventId.trim(), found ? found.event.name : '');
      return connectWith(adminId, eventId, grant);
    } catch (err) {
      return pairingLost(adminId, err);
    }
  }

  // WORSHIP-TRANSLATE-PANEL: SV's answer for this person on the operator screen. Throws
  // BridgeError not_paired / unpaired (pairing marked lost) / unreachable / timeout / panel_failed.
  async function operatorPanel(adminId, { sub, churchKey, origin }) {
    const row = requirePairing(adminId);
    try {
      const answer = await client.operatorPanel(row.sv_base_url, row.pairing_token, { sub, churchKey, origin });
      // The panel may live on SV's team host (TEAM_ORIGIN): its own origin is the one the page talks to.
      return answer.allowed ? { ...answer, svOrigin: new URL(answer.url).origin } : answer;
    } catch (err) {
      return pairingLost(adminId, err);
    }
  }

  // The two direction switches (dir_in, dir_out). Both are available to every event role.
  function setSwitches(adminId, eventId, { dirIn, dirOut }) {
    const row = store.get(adminId, eventId);
    if (!row) throw new BridgeError('not_connected');
    store.switches(adminId, eventId, { dirIn, dirOut });
    // dir_in gates the translated text on the projector: re-render so it shows / hides at once.
    screensChanged(adminId);
    emitScreenLanguage(adminId, eventId); // no text in: no screen shows a translation
    // dir_out just changed: pre-translate the setlist and start sending the current section (both
    // no-op when dir_out is now off, beyond the song.clear onLiveChanged sends).
    emitSetlistSections(adminId, eventId);
    onLiveChanged(adminId, eventId);
    return status(adminId, eventId);
  }

  // --- automatic connection (bridge_auto) ---------------------------------------------------

  // SV's event to connect to by itself: the live one, else the only one; none, or several
  // without a live one, is nothing to connect to. -> { svEventId } or { skip: 'none' | 'several' }.
  function pickSvEvent(list) {
    const live = list.filter((ev) => ev && ev.status === 'live');
    if (live.length === 1) return { svEventId: live[0].svEventId };
    if (live.length === 0 && list.length === 1) return { svEventId: list[0].svEventId };
    return { skip: list.length ? 'several' : 'none' };
  }

  // Log an automatic-connection outcome once per event (the same outcome again stays quiet).
  function noteAuto(eventId, outcome, line) {
    if (autoOutcome.get(eventId) === outcome) return;
    autoOutcome.set(eventId, outcome);
    logger.info(line);
  }

  // An event went live, or its live position changed (the live hooks): with the bridge_auto
  // setting on, a valid pairing and no connection yet, connect it to SV's live event by itself
  // and turn dir_out on (dir_in stays as it is). Never in the live path: the work runs in the
  // background with the client's own timeouts; a failure or an offline SV changes nothing for
  // the live engine and is tried again at the next live change (one attempt at a time, never a
  // loop). An event a person disconnected by hand is left alone until the next event.
  function autoConnect(adminId, eventId) {
    if (!settings.bridgeAuto(adminId)) return false;
    if (manualOff.has(eventId) || autoBusy.has(eventId) || store.get(adminId, eventId)) return false;
    const pairing = store.pairing(adminId);
    if (!pairing || pairing.status !== 'paired') return false;
    let snapshot;
    try { snapshot = liveStore.snapshot(adminId, eventId); } catch (err) { return false; }
    if (!snapshot || snapshot.status !== 'live') return false;
    autoBusy.add(eventId);
    setImmediate(async () => {
      try {
        const list = await svEvents(adminId);
        const pick = pickSvEvent(list);
        if (pick.skip) {
          noteAuto(eventId, pick.skip, `bridge: no automatic connection for event #${eventId} (admin #${adminId}): ${pick.skip === 'none' ? 'no SV event' : `${list.length} SV events, none live`}`);
          return;
        }
        if (store.get(adminId, eventId) || manualOff.has(eventId)) return; // connected by hand meanwhile
        await connectPaired(adminId, eventId, { svEventId: pick.svEventId });
        const row = store.get(adminId, eventId);
        if (!row) return;
        autoConnected.add(eventId);
        autoOutcome.delete(eventId);
        // dir_in too when a screen of the church is fixed on the translation (it needs the text)
        setSwitches(adminId, eventId, { dirIn: row.dir_in === 1 || screens.translationScreens(adminId).length > 0, dirOut: true });
        logger.info(`bridge: event #${eventId} (admin #${adminId}) connected to SV ${pick.svEventId} automatically, songs to translation on`);
      } catch (err) {
        const code = err && err.code ? err.code : (err && err.message) || 'error';
        noteAuto(eventId, `error:${code}`, `bridge: automatic connection failed for event #${eventId} (admin #${adminId}): ${code}; tried again at the next live change`);
      } finally {
        autoBusy.delete(eventId);
      }
    });
    return true;
  }

  // Disconnect the bridge for this event: close the socket, revoke the token at SV (best
  // effort) and forget the connection. Done by a person: no automatic reconnect for this event.
  async function disconnect(adminId, eventId) {
    const row = store.get(adminId, eventId);
    closeSocket(eventId);
    screenLangLogged.delete(eventId);
    manualOff.add(eventId);
    autoConnected.delete(eventId);
    autoOutcome.delete(eventId);
    if (!row) return { ok: true };
    store.remove(adminId, eventId);
    screensChanged(adminId);
    try {
      await client.revoke(row.sv_base_url, row.bridge_token);
    } catch (err) {
      logger.warn(`bridge: revoke failed for event #${eventId}: ${err && err.code}`);
    }
    logger.info(`bridge: disconnected event #${eventId} (admin #${adminId})`);
    return { ok: true };
  }

  // The public status of the bridge for this event (tokenless), plus the live socket state and
  // the church pairing (so the panel knows whether a one-tap connection is possible).
  function status(adminId, eventId) {
    const row = store.get(adminId, eventId);
    const pairing = pairingStatus(adminId);
    if (!row) return { connected: false, connection: null, pairing };
    const pub = store.toPublic(row);
    const s = stateOf(eventId);
    return {
      connected: true,
      connection: { ...pub, live: s.connected, targetLanguages: s.targetLanguages.length ? s.targetLanguages : pub.targetLanguages, auto: autoConnected.has(eventId) },
      pairing,
    };
  }

  // The church's bridge for the screens fixed on the translation (socket/screens.js): the live
  // event's connection, else the church's most recent one; its target languages (the socket's
  // bridge.ready list when known, else the stored one) and whether dir_in lets text in.
  function translationInfo(adminId) {
    const eventId = liveStore.liveEventId(adminId);
    const rows = store.all().filter((r) => r.admin_id === adminId);
    const row = (eventId && rows.find((r) => r.event_id === eventId)) || rows.sort((a, b) => b.updated_at - a.updated_at)[0] || null;
    if (!row) return { connected: false, live: false, eventId: null, dirIn: false, languages: [] };
    const s = stateOf(row.event_id);
    const pub = store.toPublic(row);
    return { connected: true, live: s.connected, eventId: row.event_id, dirIn: row.dir_in === 1, languages: s.targetLanguages.length ? s.targetLanguages : pub.targetLanguages };
  }

  // Ask SV whether the token is still active (liveness); updates the stored status.
  async function refresh(adminId, eventId) {
    const row = store.get(adminId, eventId);
    if (!row) return status(adminId, eventId);
    try {
      const remote = await client.status(row.sv_base_url, row.bridge_token);
      store.markStatus(eventId, remote.connected ? 'connected' : 'disconnected', remote.lastSeenAt || Date.now());
    } catch (err) {
      store.markStatus(eventId, 'error');
    }
    return status(adminId, eventId);
  }

  // Reopen stored sockets after a restart (skip clearly expired tokens).
  function resume() {
    const now = Date.now();
    let opened = 0;
    for (const row of store.all()) {
      if (row.expires_at && row.expires_at <= now) continue;
      try { openSocket(row); opened += 1; } catch (err) { logger.warn(`bridge: resume failed for event #${row.event_id}: ${err && err.message}`); }
    }
    if (opened) logger.info(`bridge: resumed ${opened} connection(s)`);
    return opened;
  }

  // Close every socket (a church deactivated, or a clean shutdown). Does not revoke.
  function closeAll() {
    for (const eventId of [...live.keys()]) closeSocket(eventId);
  }

  return { programs, connect, disconnect, setSwitches, status, refresh, resume, closeAll, translationFor, translationInfo, onLiveChanged, onSetlistChanged, onScreensChanged, screenLanguage, store, pair, unpair, pairingStatus, svEvents, connectPaired, autoConnect, operatorPanel };
}

module.exports = { createBridge };
