'use strict';

// Live rooms over socket.io. Every socket is authenticated with the wa_sid session cookie;
// a socket joins at most one event room, "admin:<adminId>:event:<eventId>", and receives
// full `live:state` snapshots from the server (the single source of truth).

const { LiveError, createLiveStore } = require('../lib/live');
const { EVENT_ROLES } = require('../lib/events');
const { createEventLog } = require('../lib/event-log');
const { resolveLang, t: translate } = require('../lib/i18n');

const ROLES = ['owner', 'presenter', 'leader', 'operator', 'member'];
const PRESENCE_DEBOUNCE_MS = 1000;
const SESSION_SWEEP_MS = 30 * 1000;

const COMMANDS = ['event.start', 'event.end', 'event.withdraw', 'worship.next', 'worship.prev', 'worship.goto', 'worship.endItem',
  'projector.request', 'projector.handover', 'projector.take', 'team.mode', 'background.set',
  'projector.next', 'projector.prev', 'projector.goto', 'projector.syncToWorship', 'projector.source', 'projector.screens',
  'video.prepare', 'video.play', 'video.pause', 'video.restart', 'video.stop', 'video.clear', 'video.volume',
  'clock.set', 'key.set', 'chords.set', 'handover.accept', 'handover.refuse', 'handover.cancel', 'operator.addItem', 'operator.removeItem', 'operator.shareItem', 'item.mark'];
// Roles that may send commands at all; the store decides the rest (lib/live.js permission).
const COMMAND_ROLES = EVENT_ROLES;

const roomName = (adminId, eventId) => `admin:${adminId}:event:${eventId}`;
// Home pages ("Acum") of an admin: told when an event starts, ends or changes status.
const homeRoom = (adminId) => `admin:${adminId}:home`;
const isId = (value) => Number.isInteger(value) && value > 0;

// Created before the HTTP routes (they notify it), attached to socket.io once it exists.
// hooks (filled later by the notifications module): onLiveStarted(adminId, eventId),
// onSetlistChanged(adminId, eventId); both may return a promise, never awaited here.
function createLiveHub({ db, auth, logger, screensHub, hooks = {} }) {
  const fire = (name, ...args) => { try { const out = hooks[name] && hooks[name](...args); if (out && out.catch) out.catch((err) => logger.error(`${name} hook failed`, err)); } catch (err) { logger.error(`${name} hook failed`, err); } };
  const store = createLiveStore(db);
  const log = createEventLog(db, logger); // "Registru": who did what
  // Every person's command goes through here, so the register has it.
  function run(adminId, eventId, cmd, expected, role, context = {}) {
    const before = cmd.type.startsWith('operator.') ? log.programme(adminId, eventId) : null;
    const result = store.command(adminId, eventId, cmd, expected, role, context);
    if (before) log.programmeChanged(adminId, eventId, context.userId, before);
    else log.liveCommand(adminId, eventId, context.userId, cmd, result);
    return result;
  }
  // A restart forgets pending handover requests (the pages that made them reconnect fresh).
  const cleared = store.clearHandovers();
  if (cleared) logger.info(`Cleared ${cleared} pending handover request(s) at startup`);
  const presenceTimers = new Map();
  let io = null;

  function tr(socket, key, vars) {
    return translate(key, vars, socket.data.lang);
  }

  // Distinct users per role in the room (several tabs of one person count once), and the
  // event-role people by name (`people`: for "Predă controlul proiectorului").
  function presence(room) {
    const counts = Object.fromEntries(ROLES.map((role) => [role, 0]));
    const people = [];
    const seen = new Set();
    for (const id of io.sockets.adapter.rooms.get(room) || []) {
      const socket = io.sockets.sockets.get(id);
      if (!socket || seen.has(socket.data.userId)) continue;
      seen.add(socket.data.userId);
      counts[socket.data.role] = (counts[socket.data.role] || 0) + 1;
      if (COMMAND_ROLES.includes(socket.data.role)) people.push({ userId: socket.data.userId, name: socket.data.userName, role: socket.data.role });
    }
    people.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    return { ...counts, people };
  }

  // The event-role people in the room, for the store (who can hold or receive the projector).
  function online(adminId, eventId) {
    return presence(roomName(adminId, eventId)).people.map(({ userId, role }) => ({ userId, role }));
  }

  // role, lang: the receiver's. The event roles also get every item (with the projector-only
  // ones, section labels in their language); team phones never see those.
  function fullSnapshot(adminId, eventId, role, lang) {
    const state = store.snapshot(adminId, eventId);
    if (!state) return null;
    const extra = COMMAND_ROLES.includes(role)
      ? {
        items: store.items(adminId, eventId, 'all', (key, vars) => translate(key, vars, lang)),
        backgrounds: screensHub.backgroundsFor(adminId, eventId, state.backgroundOverride),
      }
      : {};
    return { ...state, ...extra, presence: presence(roomName(adminId, eventId)), serverTime: Date.now() };
  }

  // Presence changes are broadcast at most once a second per room.
  function schedulePresence(adminId, eventId) {
    const room = roomName(adminId, eventId);
    if (presenceTimers.has(room)) return;
    presenceTimers.set(room, setTimeout(() => {
      presenceTimers.delete(room);
      io.to(room).emit('live:presence', { eventId, presence: presence(room), serverTime: Date.now() });
    }, PRESENCE_DEBOUNCE_MS));
  }

  function leaveRoom(socket) {
    const current = socket.data.eventId;
    if (!current) return;
    socket.leave(roomName(socket.data.adminId, current));
    socket.data.eventId = null;
    schedulePresence(socket.data.adminId, current);
  }

  // Re-reads the session on every message: logged-out or deactivated users are dropped.
  function refresh(socket) {
    const session = auth.getSession(socket.request);
    if (!session || session.sessionId !== socket.data.sessionId) {
      socket.disconnect(true);
      return false;
    }
    socket.data.role = session.user.liveRole;
    socket.data.mustChangePassword = session.user.mustChangePassword;
    return true;
  }

  function reply(ack, payload) {
    if (typeof ack === 'function') ack(payload);
  }

  // A valid session that may use live mode (not one with a temporary password to change).
  function ready(socket, ack) {
    if (!refresh(socket)) return false;
    if (!socket.data.mustChangePassword) return true;
    reply(ack, { ok: false, code: 'mustChangePassword', error: tr(socket, 'errors.mustChangePassword') });
    return false;
  }

  function onJoin(socket, payload, ack) {
    if (!ready(socket, ack)) return;
    const eventId = payload && /^\d{1,15}$/.test(String(payload.eventId)) ? Number(payload.eventId) : null;
    if (!eventId) return reply(ack, { ok: false, code: 'badRequest', error: tr(socket, 'errors.badRequest') });
    const { adminId, role } = socket.data;
    if (!store.visibleEvent(adminId, eventId, role)) {
      return reply(ack, { ok: false, code: 'notFound', error: tr(socket, 'errors.eventNotFound') });
    }
    if (socket.data.eventId !== eventId) {
      leaveRoom(socket);
      socket.join(roomName(adminId, eventId));
      socket.data.eventId = eventId;
      schedulePresence(adminId, eventId);
    }
    const state = fullSnapshot(adminId, eventId, role, socket.data.lang);
    socket.emit('live:state', state);
    reply(ack, { ok: true, version: state.version });
  }

  // Every change goes to the event room and, if it changes what the projector shows, to
  // the admin's screens.
  function broadcast(adminId, eventId) {
    const room = roomName(adminId, eventId);
    const team = fullSnapshot(adminId, eventId, 'member');
    if (team) {
      const full = new Map(); // one per language
      for (const id of io.sockets.adapter.rooms.get(room) || []) {
        const socket = io.sockets.sockets.get(id);
        if (!socket) continue;
        if (!COMMAND_ROLES.includes(socket.data.role)) {
          socket.emit('live:state', team);
          continue;
        }
        const { lang } = socket.data;
        if (!full.has(lang)) full.set(lang, fullSnapshot(adminId, eventId, 'owner', lang));
        socket.emit('live:state', full.get(lang));
      }
    }
    screensHub.update(adminId);
    // The bridge (stage 8) may send the current song section to Sanctuary Voice (worship -> SV).
    fire('onLiveChanged', adminId, eventId);
  }

  // A short info for the other event-role pages in the room ("<name> a adăugat <title>");
  // never for team phones (a projector-only item is not theirs to see), nor for the page that
  // made the change (it shows its own confirmation).
  function notice(adminId, eventId, payload, fromSocketId) {
    for (const id of io.sockets.adapter.rooms.get(roomName(adminId, eventId)) || []) {
      const socket = io.sockets.sockets.get(id);
      if (socket && id !== fromSocketId && COMMAND_ROLES.includes(socket.data.role)) socket.emit('live:notice', { eventId, ...payload });
    }
  }

  function notifyHome(adminId, eventId) {
    io.to(homeRoom(adminId)).emit('home:changed', { eventId });
  }

  // { to: name } of a person in the room, for the handover notices.
  function nameOf(adminId, eventId, userId) {
    const found = userId ? presence(roomName(adminId, eventId)).people.find((p) => p.userId === userId) : null;
    return found ? { to: found.name } : {};
  }

  // The handover request and its answers, to every event-role page in the room (the
  // requester sees the answer, the holder the request); team phones are not concerned.
  function handoverNotice(adminId, eventId, payload) {
    for (const id of io.sockets.adapter.rooms.get(roomName(adminId, eventId)) || []) {
      const socket = io.sockets.sockets.get(id);
      if (socket && COMMAND_ROLES.includes(socket.data.role)) socket.emit('live:handover', { eventId, ...payload });
    }
  }

  function fail(socket, ack, code, extra) {
    reply(ack, { ok: false, code, error: tr(socket, `live.errors.${code}`), ...extra });
  }

  // live:command { type, eventId, expectedVersion?, itemId?, step? } -> ack { ok, version }
  // or { ok: false, code, error } (+ state when the expected version was stale).
  function onCommand(socket, payload, ack) {
    if (!ready(socket, ack)) return;
    const cmd = payload && typeof payload === 'object' ? payload : {};
    const { adminId, role, userId } = socket.data;
    if (!COMMANDS.includes(cmd.type) || !isId(cmd.eventId)) return fail(socket, ack, 'badCommand');
    if (!COMMAND_ROLES.includes(role)) return fail(socket, ack, 'forbidden');
    if (!store.visibleEvent(adminId, cmd.eventId, role)) return fail(socket, ack, 'notFound');
    if (socket.data.eventId !== cmd.eventId) return fail(socket, ack, 'notJoined');
    const expected = cmd.expectedVersion;
    if (expected !== undefined && expected !== null && !Number.isInteger(expected)) return fail(socket, ack, 'badCommand');
    if ((cmd.type === 'worship.goto' || cmd.type === 'projector.goto') && (!isId(cmd.itemId) || !Number.isInteger(cmd.step))) {
      return fail(socket, ack, 'badPosition');
    }
    // Pausing keeps the position the screens last reported.
    const command = cmd.type === 'video.pause' ? { ...cmd, position: screensHub.lastVideoPosition(adminId) } : cmd;
    let result;
    try {
      result = run(adminId, cmd.eventId, command, expected, role, { userId, online: online(adminId, cmd.eventId) });
    } catch (err) {
      if (!(err instanceof LiveError)) throw err;
      if (err.code === 'stale') return fail(socket, ack, 'stale', { state: fullSnapshot(adminId, cmd.eventId, role, socket.data.lang) });
      return fail(socket, ack, err.code);
    }
    if (['event.start', 'event.end', 'event.withdraw'].includes(cmd.type)) {
      logger.info(`Event #${cmd.eventId} ${{ 'event.start': 'started', 'event.end': 'ended', 'event.withdraw': 'withdrawn from live' }[cmd.type]} by user #${userId} (admin #${adminId})`);
    }
    if (result.changed) broadcast(adminId, cmd.eventId);
    if (result.notice) notice(adminId, cmd.eventId, { ...result.notice, by: socket.data.userName, byUserId: userId }, socket.id);
    if (result.handoverEvent) {
      const ev = { ...result.handoverEvent, by: socket.data.userName, ...nameOf(adminId, cmd.eventId, result.handoverEvent.toUserId) };
      handoverNotice(adminId, cmd.eventId, ev);
      logger.info(`Handover ${ev.type} by user #${userId} (event #${cmd.eventId}, admin #${adminId})`);
    }
    if (result.changed && ['event.start', 'event.end', 'event.withdraw'].includes(cmd.type)) notifyHome(adminId, cmd.eventId);
    if (result.changed && cmd.type === 'event.start') fire('onLiveStarted', adminId, cmd.eventId);
    // A leader's switch that became a request: the page shows "Cerere trimisă…", not the switch.
    const pending = result.handoverEvent && result.handoverEvent.type === 'requested' ? { handover: 'requested', expiresAt: result.handoverEvent.expiresAt } : {};
    reply(ack, { ok: true, version: result.version, ...pending });
  }

  // Video events from the screens: the end of a video.
  screensHub.setVideoHandler((adminId, cmd) => {
    const eventId = store.liveEventId(adminId);
    if (!eventId) return;
    try {
      if (store.command(adminId, eventId, cmd).changed) broadcast(adminId, eventId);
    } catch (err) {
      if (!(err instanceof LiveError)) logger.error('video event failed', err);
    }
  });

  function onConnection(socket) {
    logger.debug(`socket ${socket.id} connected: user #${socket.data.userId} (admin #${socket.data.adminId})`);
    socket.on('live:join', (payload, ack) => onJoin(socket, payload, ack));
    socket.on('live:command', (payload, ack) => {
      try {
        onCommand(socket, payload, ack);
      } catch (err) {
        logger.error('live:command failed', err);
        fail(socket, ack, 'internal');
      }
    });
    // The leader's projector panel and the operator console: the frame the screens show and
    // how many are connected.
    socket.on('projector:watch', (payload, ack) => {
      if (!ready(socket, ack)) return;
      if (!COMMAND_ROLES.includes(socket.data.role)) return fail(socket, ack, 'forbidden');
      reply(ack, { ok: true, ...screensHub.watch(socket) });
    });
    // The home page: an admin-level room, no event room needed.
    socket.on('home:watch', (payload, ack) => {
      if (!ready(socket, ack)) return;
      socket.join(homeRoom(socket.data.adminId));
      reply(ack, { ok: true });
    });
    socket.on('live:leave', (payload, ack) => {
      if (!refresh(socket)) return;
      leaveRoom(socket);
      reply(ack, { ok: true });
    });
    socket.on('disconnect', () => {
      if (socket.data.eventId) schedulePresence(socket.data.adminId, socket.data.eventId);
    });
  }

  function attach(server) {
    io = server;
    // Handshake: a valid session (active user) or the connection is refused.
    io.use((socket, next) => {
      const session = auth.getSession(socket.request);
      if (!session) return next(new Error('unauthenticated'));
      socket.data = {
        sessionId: session.sessionId,
        userId: session.user.id,
        userName: session.user.name,
        adminId: session.admin.id,
        role: session.user.liveRole,
        lang: resolveLang(socket.request),
        mustChangePassword: session.user.mustChangePassword,
        eventId: null,
      };
      next();
    });
    io.on('connection', onConnection);
    // Catches sessions that expired or users deactivated while connected and idle.
    setInterval(() => {
      for (const socket of io.sockets.sockets.values()) refresh(socket);
    }, SESSION_SWEEP_MS).unref();
  }

  // Logout: close every socket of that session right away.
  function closeSession(sessionId) {
    if (!io) return;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionId === sessionId) socket.disconnect(true);
    }
  }

  // Whether that session has a socket open to the live view now (lib/account/refresh.js
  // never ends such a session in the middle of a service).
  function hasSession(sessionId) {
    if (!io) return false;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionId === sessionId && socket.connected) return true;
    }
    return false;
  }

  // A user was deactivated (or removed): close all their sockets.
  function closeUser(userId) {
    if (!io) return;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.userId === userId) socket.disconnect(true);
    }
  }

  // "▶ Pornește live" from Acasă (routes/events.js): starts the event without a live page
  // open. Another live event: { ok: false, code: 'anotherLive', liveEventId } unless
  // endOther, which ends that one first. Already live: ok (the page just enters).
  function startEvent(adminId, eventId, { role, userId, endOther = false }) {
    const other = store.liveEventId(adminId);
    if (other !== null && other !== eventId) {
      if (!endOther) return { ok: false, code: 'anotherLive', liveEventId: other };
      run(adminId, other, { type: 'event.end' }, undefined, role, { userId });
      logger.info(`Event #${other} ended by user #${userId} (admin #${adminId}) to start #${eventId}`);
      if (io) {
        broadcast(adminId, other);
        notifyHome(adminId, other);
      }
    }
    try {
      const result = run(adminId, eventId, { type: 'event.start' }, undefined, role, { userId, online: io ? online(adminId, eventId) : [] });
      logger.info(`Event #${eventId} started by user #${userId} (admin #${adminId}) from the home page`);
      if (io && result.changed) {
        broadcast(adminId, eventId);
        notifyHome(adminId, eventId);
      }
      if (result.changed) fire('onLiveStarted', adminId, eventId);
      return { ok: true };
    } catch (err) {
      if (!(err instanceof LiveError)) throw err;
      return err.code === 'alreadyLive' ? { ok: true } : { ok: false, code: err.code };
    }
  }

  // An addition from a route (a song proposal accepted): the same 'operator.addItem' command
  // the console sends, broadcast + notice. -> { ok, itemId } or { ok: false, code }
  function addItem(adminId, eventId, { target, position, item }, { role, userId, userName }) {
    try {
      const result = run(adminId, eventId, { type: 'operator.addItem', target, position, item }, undefined, role, { userId });
      if (io && result.changed) broadcast(adminId, eventId);
      if (io && result.notice) notice(adminId, eventId, { ...result.notice, by: userName, byUserId: userId }, null);
      return { ok: true, itemId: result.itemId || null };
    } catch (err) {
      if (!(err instanceof LiveError)) throw err;
      return { ok: false, code: err.code };
    }
  }

  // A notice to every event-role page in the room (a song proposal while live).
  function noticeAll(adminId, eventId, payload) {
    if (io) notice(adminId, eventId, payload, null);
  }

  // "Încheie" from Acasă (routes/events.js): ends the live event without a live page open.
  // "Încheie" (event.end) or "Retrage din live" (event.withdraw) from a page without a live
  // socket (Acasă, the event page).
  function endEvent(adminId, eventId, { role, userId, withdraw = false }) {
    try {
      const result = run(adminId, eventId, { type: withdraw ? 'event.withdraw' : 'event.end' }, undefined, role, { userId });
      logger.info(`Event #${eventId} ${withdraw ? 'withdrawn from live' : 'ended'} by user #${userId} (admin #${adminId}) from a page`);
      if (io && result.changed) {
        broadcast(adminId, eventId);
        notifyHome(adminId, eventId);
      }
      return { ok: true };
    } catch (err) {
      if (!(err instanceof LiveError)) throw err;
      return { ok: false, code: err.code };
    }
  }

  // A church deactivated from the platform page: every socket of its users closes.
  function closeAdmin(adminId) {
    if (!io) return;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.adminId === adminId) socket.disconnect(true);
    }
  }

  // --- changes made through the HTTP API ------------------------------------------

  // Call before a setlist is saved; pass the result to setlistChanged afterwards.
  function setlistBefore(adminId, eventId) {
    return store.layouts(adminId, eventId);
  }

  // The setlist was saved: a live event clamps its position (new version); either way the
  // room gets the new snapshot, whose setlistKey tells clients to reload the setlist.
  // moved (optional): old section ids -> new ones after a song's text was edited.
  function setlistChanged(adminId, eventId, before, moved = null) {
    fire('onSetlistChanged', adminId, eventId);
    if (!io) return;
    store.setlistChanged(adminId, eventId, before, moved);
    broadcast(adminId, eventId);
  }

  // Call before a song is edited or deleted (a deleted song leaves its items without a
  // song id, so they must be found first). No songId: every live event of the admin
  // (a library import that updates many songs).
  function songBefore(adminId, songId) {
    return store.liveEventsWithSongId(adminId, songId).map((eventId) => ({ eventId, layout: store.layouts(adminId, eventId) }));
  }

  function songChanged(adminId, before, moved = null) {
    for (const { eventId, layout } of before) setlistChanged(adminId, eventId, layout, moved);
  }

  // Status or details changed, or the event was deleted: sockets that may no longer see it
  // leave the room (live:gone); the others get the new snapshot.
  function eventChanged(adminId, eventId) {
    if (!io) return;
    const room = roomName(adminId, eventId);
    for (const id of [...(io.sockets.adapter.rooms.get(room) || [])]) {
      const socket = io.sockets.sockets.get(id);
      if (socket && !store.visibleEvent(adminId, eventId, socket.data.role)) {
        socket.leave(room);
        socket.data.eventId = null;
        socket.emit('live:gone', { eventId });
      }
    }
    broadcast(adminId, eventId);
    schedulePresence(adminId, eventId);
    notifyHome(adminId, eventId);
  }

  // A church setting the live pages and the screens show changed (a background choice or
  // readability, a media item deleted, the time format): the live event's room gets a new
  // snapshot and the screens new frames.
  function settingsChanged(adminId) {
    if (!io) return;
    const eventId = store.liveEventId(adminId);
    if (eventId) broadcast(adminId, eventId);
    else screensHub.update(adminId);
  }
  const backgroundsChanged = settingsChanged;

  return { attach, closeSession, hasSession, closeUser, closeAdmin, startEvent, endEvent, addItem, noticeAll, roomName, setlistBefore, setlistChanged, songBefore, songChanged, eventChanged, backgroundsChanged, settingsChanged };
}

module.exports = { createLiveHub, roomName };
