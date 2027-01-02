'use strict';

// Live mode against a real server (fresh temp DATA_DIR, random port) with socket.io-client:
// handshake auth, room visibility, ordered versions for every client, roles, stale
// versions, setlist clamping, reconnects and a clean server restart. No external network.

// The chords the app keeps but hides (public/chords.js SHOWN) are tested with them shown.
process.env.SHOW_CHORDS = '1';

const assert = require('assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const Database = require('better-sqlite3');
const { hashPassword } = require('../lib/auth');

const ROOT = path.resolve(__dirname, '..');
const PASSWORD = 'parola-lunga-1';
const STARTED = Date.now();

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-live-'));
let port;
let server = null;
const sockets = [];

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port: p } = probe.address();
      probe.close(() => resolve(p));
    }).on('error', reject);
  });
}

async function startServer() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    // DISK_MIN_FREE_PCT: the test machine's disk may be fuller than 15 %; the guard itself is
    // covered in test-lib (lib/storage.js with a fake disk).
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), SETUP_TOKEN: 'live-test', NODE_ENV: 'test', LOG_LEVEL: 'error', DISK_MIN_FREE_PCT: '1' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base()}/api/health`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not start');
}

// SIGTERM: the server stops cleanly (lib/shutdown.js). -> { code, ms }
function stopServer() {
  return new Promise((resolve) => {
    if (!server || server.exitCode !== null) return resolve({ code: server ? server.exitCode : null, ms: 0 });
    const started = Date.now();
    server.once('exit', (code) => resolve({ code, ms: Date.now() - started }));
    server.kill('SIGTERM');
  });
}

// An upload that has sent its first chunk and keeps the rest back: { sent, response }.
function slowUpload(cookie) {
  const http = require('http');
  let sent;
  const started = new Promise((r) => { sent = r; });
  const response = new Promise((resolve, reject) => {
    const req = http.request(`${base()}/api/media/upload?as=video&title=Lent`, {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'video/mp4', 'Content-Length': String(1024 * 1024) },
    }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text || '{}') }));
    });
    req.on('error', reject);
    req.write(Buffer.alloc(64 * 1024), () => sent());
  });
  return { sent: started, response };
}

const base = () => `http://127.0.0.1:${port}`;

async function api(method, url, cookie, body, headers = {}) {
  const res = await fetch(base() + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

async function login(email, password = PASSWORD) {
  const res = await api('POST', '/api/auth/login', null, { email, password });
  assert.strictEqual(res.status, 200, `login ${email}`);
  return /wa_sid=[0-9a-f]+/.exec(res.headers.get('set-cookie'))[0];
}

function connect(cookie, options = {}) {
  const socket = io(base(), { transports: ['websocket'], extraHeaders: cookie ? { Cookie: cookie } : {}, reconnection: false, ...options });
  sockets.push(socket);
  return socket;
}

// Resolves with the first `event` (optionally matching `test`), or rejects after ms.
function next(socket, event, test = () => true, ms = 3000) {
  const origin = new Error().stack.split('\n')[3];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout waiting for ${event} ${origin}`));
    }, ms);
    function handler(payload) {
      if (!test(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

const emit = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));

async function joined(cookie, eventId) {
  const socket = connect(cookie);
  await next(socket, 'connect');
  const state = next(socket, 'live:state');
  const ack = await emit(socket, 'live:join', { eventId });
  assert.strictEqual(ack.ok, true, `join ${eventId}: ${JSON.stringify(ack)}`);
  return { socket, state: await state };
}

const results = [];
async function step(name, fn) {
  await fn();
  results.push(name);
}

async function main() {
  port = await freePort();
  await startServer();

  // Accounts: owner (admin 1), leader and member (admin 1), owner of admin 2.
  assert.strictEqual((await api('POST', '/api/setup', null, {
    setupToken: 'live-test', adminName: 'Biserica', ownerName: 'Ana', ownerEmail: 'ana@x.ro', ownerPassword: PASSWORD,
  })).status, 200);
  const db = new Database(path.join(dataDir, 'worship.db'));
  const hash = await hashPassword(PASSWORD);
  const addUser = db.prepare('INSERT INTO users (admin_id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, 0)');
  addUser.run(1, 'lider@x.ro', 'Lider', hash, 'leader');
  addUser.run(1, 'membru@x.ro', 'Membru', hash, 'member');
  addUser.run(1, 'operator@x.ro', 'Operator', hash, 'operator');
  addUser.run(1, 'prezentator@x.ro', 'Prezentator', hash, 'presenter');
  db.prepare("INSERT INTO admins (id, name, created_at) VALUES (2, 'Alta', 0)").run();
  addUser.run(2, 'alt@x.ro', 'Alt', hash, 'owner');
  db.close();
  const owner = await login('ana@x.ro');
  const leader = await login('lider@x.ro');
  const member = await login('membru@x.ro');
  const operator = await login('operator@x.ro');
  const presenter = await login('prezentator@x.ro');
  const other = await login('alt@x.ro');
  // Dates relative to the church's today (today = day(0)): every event the steps make stays
  // upcoming whatever the real date is.
  const today = (await api('GET', '/api/home', owner)).body.today;
  const day = (n) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  // Event: a song V1 C V2 C B C (6 steps), a verse, a song with 2 sections (2 steps).
  const song = async (title, sections) => (await api('POST', '/api/songs', owner, { title, sections })).body.song;
  const s1 = await song('Sfânt', ['verse', 'chorus', 'verse', 'bridge'].map((type) => ({ type, content: `[G]${type}` })));
  const s2 = await song('Mare ești', ['verse', 'chorus'].map((type) => ({ type, content: `[D]${type}` })));
  const ev = (await api('POST', '/api/events', owner, { name: 'Duminică', eventDate: day(0) })).body.event;
  const saved = await api('PUT', `/api/events/${ev.id}/items`, owner, { items: [
    { type: 'song', songId: s1.id, arrangement: 'V1 C V2 C B C' },
    { type: 'verse', reference: 'Psalmul 23' },
    { type: 'song', songId: s2.id },
  ] });
  const [i1, i2, i3] = saved.body.items.map((it) => it.id);

  await step('handshake without a session cookie is refused', async () => {
    const anon = connect(null);
    assert.strictEqual((await next(anon, 'connect_error')).message, 'unauthenticated');
  });

  await step('join visibility: a new event is visible to the member at once, other admin 404', async () => {
    const m = connect(member);
    await next(m, 'connect');
    const seenByMember = await emit(m, 'live:join', { eventId: ev.id });
    assert.strictEqual(seenByMember.ok, true, 'no publishing: the team sees it as soon as it exists');
    const o2 = connect(other);
    await next(o2, 'connect');
    assert.strictEqual((await emit(o2, 'live:join', { eventId: ev.id })).code, 'notFound');
    const first = await joined(owner, ev.id);
    assert.strictEqual(first.state.status, 'planned');
    assert.strictEqual(first.state.version, 0);
    first.socket.close(); // an owner left in the room would answer the leader's requests below
  });

  await step('operator: full event rights (create, edit, delete); member none', async () => {
    const created = await api('POST', '/api/events', operator, { name: 'Repetiție', eventDate: day(2) });
    assert.strictEqual(created.status, 201, JSON.stringify(created.body));
    const id = created.body.event.id;
    assert.strictEqual((await api('GET', `/api/events/${id}`, operator)).status, 200);
    assert.strictEqual((await api('GET', `/api/events/${id}`, member)).status, 200, 'the member sees it at once');
    assert.strictEqual((await api('PUT', `/api/events/${id}`, operator, { name: 'Repetiție mare', eventDate: day(2) })).status, 200);
    assert.strictEqual((await api('PUT', `/api/events/${id}/items`, operator, { items: [{ type: 'verse', reference: 'Ps 1' }] })).status, 200);
    for (const action of ['publish', 'unpublish']) assert.strictEqual((await api('POST', `/api/events/${id}/${action}`, operator)).status, 404, `no ${action}`);
    assert.ok((await api('GET', '/api/events?when=upcoming', member)).body.events.some((e) => e.id === id), 'the member lists it');
    assert.strictEqual((await api('POST', `/api/events/${id}/save-as-template`, operator, { name: 'X' })).status, 404, 'templates are gone');
    for (const [method, url, body] of [
      ['POST', '/api/events', { name: 'X', eventDate: day(2) }],
      ['PUT', `/api/events/${id}`, { name: 'X', eventDate: day(2) }],
      ['PUT', `/api/events/${id}/items`, { items: [] }],
      ['DELETE', `/api/events/${id}`],
    ]) {
      assert.strictEqual((await api(method, url, member, body)).status, 403, `member ${method} ${url}`);
    }
    assert.strictEqual((await api('GET', '/api/events?when=templates', member)).status, 200, 'an unknown when: the upcoming list');
    assert.strictEqual((await api('GET', `/api/events/${ev.id}`, member)).status, 200, 'member: every event');
    // the operator has every leader right: the library (create, edit, delete, import /
    // export, the key), media and screens; members none; team and settings stay the owner's
    const opSong = await api('POST', '/api/songs', operator, { title: 'A operatorului', sections: [{ type: 'verse', content: 'x' }] });
    assert.strictEqual(opSong.status, 201, JSON.stringify(opSong.body));
    assert.strictEqual((await api('PUT', `/api/songs/${opSong.body.song.id}`, operator, { title: 'A operatorului 2', sections: [{ type: 'verse', content: 'y' }] })).status, 200);
    assert.strictEqual((await api('PUT', `/api/songs/${opSong.body.song.id}/background`, operator, { background: null })).status, 200);
    assert.strictEqual((await api('DELETE', `/api/songs/${opSong.body.song.id}`, operator)).status, 200);
    assert.strictEqual((await api('POST', '/api/songs', member, { title: 'X', sections: [{ type: 'verse', content: 'x' }] })).status, 403);
    for (const method of ['PUT', 'DELETE']) assert.strictEqual((await api(method, '/api/songs/1', member, { title: 'X' })).status, 403);
    // the original key alone (the arrange sheet): the editor roles, a known key or ''
    assert.strictEqual((await api('PUT', '/api/songs/1', member, { song_key: 'A' })).status, 403);
    const sectionsBefore = JSON.stringify((await api('GET', '/api/songs/1', leader)).body.song.sections);
    const keyed = await api('PUT', '/api/songs/1', leader, { song_key: 'A' });
    assert.deepStrictEqual([keyed.status, keyed.body.song.song_key], [200, 'A']);
    assert.strictEqual(JSON.stringify(keyed.body.song.sections), sectionsBefore, 'sections and content hashes untouched');
    assert.strictEqual((await api('PUT', '/api/songs/1', leader, { song_key: 'H' })).status, 400);
    const back = await api('PUT', '/api/songs/1', owner, { song_key: '' });
    assert.deepStrictEqual([back.status, back.body.song.song_key], [200, null]);
    // the library's "Fără ton" filter: only the songs without a key (song 1 has none now)
    const noKey = (await api('GET', '/api/songs?noKey=1', member)).body.songs;
    assert.ok(noKey.some((s) => s.id === 1) && noKey.every((s) => !s.song_key), 'noKey=1 lists only keyless songs');
    assert.strictEqual((await api('PUT', '/api/songs/1', leader, { song_key: 'G' })).status, 200);
    assert.ok(!(await api('GET', '/api/songs?noKey=1', member)).body.songs.some((s) => s.id === 1), 'a song with a key leaves the filter');
    assert.ok((await api('GET', '/api/songs', member)).body.songs.some((s) => s.id === 1), 'without the filter: every song');
    // the whole-library tools (import, export) are the owner's: an empty file is refused as such
    assert.strictEqual((await api('POST', '/api/songs/import', owner, { songs: [] })).status, 400, 'the owner may import (an empty file is refused as such)');
    assert.strictEqual((await api('GET', '/api/songs/export', owner)).status, 200);
    for (const who of [operator, member]) {
      for (const [method, url, body] of [['POST', '/api/songs/import', { songs: [] }], ['GET', '/api/songs/export']]) {
        assert.strictEqual((await api(method, url, who, body)).status, 403, `${who === member ? 'member' : 'operator'} ${url}`);
      }
    }
    // ... but resursecrestine.ro is open to the event roles (a too-short query stops before
    // any network access, past the role check); members stay out
    for (const path of ['search', 'preview', 'import']) {
      const body = path === 'search' ? { query: 'a' } : { url: 'https://example.com/x' };
      assert.strictEqual((await api('POST', `/api/resurse/${path}`, operator, body)).status, 400, `operator ${path}`);
      assert.strictEqual((await api('POST', `/api/resurse/${path}`, member, body)).status, 403, `member ${path}`);
    }
    const opMedia = await api('POST', '/api/media/url', operator, { title: 'Al operatorului', url: 'https://youtu.be/dQw4w9WgXcQ' });
    assert.strictEqual(opMedia.status, 201, JSON.stringify(opMedia.body));
    assert.strictEqual((await api('PUT', `/api/media/${opMedia.body.media.id}`, operator, { title: 'Redenumit' })).status, 200);
    assert.strictEqual((await api('DELETE', `/api/media/${opMedia.body.media.id}`, operator)).status, 200);
    assert.strictEqual((await api('POST', '/api/media/url', member, { title: 'X', url: 'https://youtu.be/dQw4w9WgXcQ' })).status, 403);
    assert.strictEqual((await api('GET', '/api/media', member)).status, 403);
    await pairScreen(operator, 'Al operatorului'); // the operator pairs a screen (claim 201, collected)
    const opScreen = (await api('GET', '/api/screens', operator)).body.screens.find((x) => x.name === 'Al operatorului');
    assert.strictEqual((await api('PUT', `/api/screens/${opScreen.id}`, operator, { name: 'Redenumit' })).status, 200);
    assert.strictEqual((await api('DELETE', `/api/screens/${opScreen.id}`, operator)).status, 200);
    assert.strictEqual((await api('GET', '/api/screens', member)).status, 403);
    // the projector screens are the owner's and the operator's: the leader keeps the preview
    // and the sources, not pairing, renaming, revoking or "Deschide ecranul proiectorului"
    for (const [method, url, body] of [['GET', '/api/screens'], ['POST', '/api/screens/auto-claim', { name: 'X' }], ['POST', '/api/screens/claim', { code: '000000', name: 'X' }]]) {
      assert.strictEqual((await api(method, url, leader, body)).status, 403, `leader ${url}`);
    }
    assert.strictEqual((await fetch(`${base()}/screens`, { headers: { Cookie: leader }, redirect: 'manual' })).status, 302, 'leader: /screens redirects');
    // the presenter: exactly the leader's rights (events, library, media, live; no screens)
    const prSong = await api('POST', '/api/songs', presenter, { title: 'A prezentatorului', sections: [{ type: 'verse', content: 'x' }] });
    assert.strictEqual(prSong.status, 201, 'presenter: the library');
    assert.strictEqual((await api('DELETE', `/api/songs/${prSong.body.song.id}`, presenter)).status, 200);
    const prEvent = await api('POST', '/api/events', presenter, { name: 'A prezentatorului', eventDate: day(7) });
    assert.strictEqual(prEvent.status, 201, 'presenter: events');
    assert.strictEqual((await api('GET', '/api/media', presenter)).status, 200, 'presenter: media');
    assert.strictEqual((await api('DELETE', `/api/events/${prEvent.body.event.id}`, presenter)).status, 200);
    for (const [method, url, body] of [['GET', '/api/screens'], ['POST', '/api/screens/auto-claim', { name: 'X' }], ['GET', '/api/team'], ['GET', '/api/settings']]) {
      assert.strictEqual((await api(method, url, presenter, body)).status, 403, `presenter ${url}`);
    }
    assert.strictEqual((await fetch(`${base()}/screens`, { headers: { Cookie: presenter }, redirect: 'manual' })).status, 302, 'presenter: /screens redirects');
    for (const [url, status] of [['/rehearse', 302], ['/live', 200], ['/operator', 302], ['/edit', 200]]) { // the console is the operator's; the old rehearsal link redirects
      assert.strictEqual((await fetch(`${base()}/events/${ev.id}${url}`, { headers: { Cookie: presenter }, redirect: 'manual' })).status, status, `presenter ${url}`);
    }
    // the team: an operator without the projector tick is created and changed; the page name is not a role
    const prez = await api('POST', '/api/team', owner, { name: 'Prez', email: 'prez2@x.ro', role: 'operator', duties: ['songs', 'live'] });
    assert.strictEqual(prez.status, 201, JSON.stringify(prez.body));
    assert.strictEqual((await api('PATCH', `/api/team/${prez.body.user.id}`, owner, { name: 'Prez', role: 'leader' })).status, 200);
    assert.strictEqual((await api('PATCH', `/api/team/${prez.body.user.id}`, owner, { name: 'Prez', role: 'presenter' })).status, 400);
    assert.strictEqual((await api('PATCH', `/api/team/${prez.body.user.id}`, owner, { name: 'Prez', role: 'operator', duties: ['songs', 'live'] })).status, 200);
    assert.strictEqual((await api('GET', '/api/team', owner)).body.users.filter((u) => u.role === 'operator' && !u.duties.includes('projector')).length, 2, 'listed with the role and its ticks');
    assert.strictEqual((await api('POST', '/api/screens/auto-claim', operator, { name: 'Fereastra operatorului' })).status, 201);
    assert.strictEqual((await api('GET', '/api/team', operator)).status, 403);
    const opSettings = await api('GET', '/api/settings', operator);
    assert.strictEqual(opSettings.status, 200, 'the projector right reads the projector defaults');
    assert.strictEqual(opSettings.body.scope, 'projector');
    assert.strictEqual(opSettings.body.email, undefined, 'the church settings stay the owner\'s');
    assert.strictEqual((await api('PUT', '/api/settings/theme-default', operator, { theme: 'light' })).status, 403);
    assert.strictEqual((await api('DELETE', `/api/events/${id}`, operator)).status, 200);
    // pages: the operator opens the editor and the live page
    for (const page of [`/events/${ev.id}/edit`, `/events/${ev.id}/live`, `/events/${ev.id}/operator`]) {
      const res = await fetch(base() + page, { headers: { Cookie: operator }, redirect: 'manual' });
      assert.strictEqual(res.status, 200, page);
      const m = await fetch(base() + page, { headers: { Cookie: member }, redirect: 'manual' });
      assert.strictEqual(m.status, 302, `member ${page}`);
    }
    // live: the operator joins the planned event
    const o = connect(operator);
    await next(o, 'connect');
    assert.strictEqual((await emit(o, 'live:join', { eventId: ev.id })).ok, true);
    o.close();
  });

  const lead = await joined(leader, ev.id);
  const mem = await joined(member, ev.id);
  const ownerSocket = (await joined(owner, ev.id)).socket;
  const seen = { leader: [], member: [] };
  lead.socket.on('live:state', (s) => seen.leader.push(`${s.version}:${s.worship.itemId}.${s.worship.step}`));
  mem.socket.on('live:state', (s) => seen.member.push(`${s.version}:${s.worship.itemId}.${s.worship.step}`));
  let version = mem.state.version;
  const send = async (socket, cmd) => {
    const reply = await emit(socket, 'live:command', { eventId: ev.id, ...cmd });
    if (reply.ok) version = reply.version;
    return reply;
  };
  // Gives the projector to socket's user: a request, accepted from holderSocket when the holder
  // is connected (an operator holding it = split; anyone else = together).
  const takeProjector = async (socket, holderSocket) => {
    const reply = await send(socket, { type: 'projector.request' });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    if (reply.handover === 'requested') {
      const accepted = await send(holderSocket, { type: 'handover.accept' });
      assert.strictEqual(accepted.ok, true, JSON.stringify(accepted));
    }
  };
  // The server broadcasts before it acknowledges, so a state may already have arrived.
  const memberStates = [];
  const record = (socket) => socket.on('live:state', (s) => memberStates.push(s));
  record(mem.socket);
  const memberAt = (v) => {
    const found = memberStates.find((s) => s.version === v);
    return found ? Promise.resolve(found) : next(mem.socket, 'live:state', (s) => s.version === v);
  };

  await step('start -> live at the first item, step 0', async () => {
    const reply = await send(ownerSocket, { type: 'event.start', expectedVersion: version }); // starting is the owner's / operator's; the leader's commands follow
    assert.strictEqual(reply.ok, true);
    const s = await memberAt(reply.version);
    assert.deepStrictEqual([s.status, s.worship.itemId, s.worship.step, s.projector.follows, s.projector.source],
      ['live', i1, 0, 'operator', 'content'], 'the starter (the owner) holds the projector: its own position');
    assert.ok(s.startedAt);
    // the owner started, so the owner holds the projector; the leader takes it (as the
    // steps below assume: the leader holds it, so their moves are what the church sees)
    await takeProjector(lead.socket, ownerSocket);
    assert.strictEqual((await memberAt(version)).holder.role, 'leader');
  });

  await step('next x6 -> verse, next -> second song, prev back, goto, next at the end stays', async () => {
    for (let i = 0; i < 6; i++) await send(lead.socket, { type: 'worship.next', expectedVersion: version });
    let s = await memberAt(version);
    assert.deepStrictEqual([s.worship.itemId, s.worship.step], [i2, 0]);
    await send(lead.socket, { type: 'worship.next', expectedVersion: version });
    s = await memberAt(version);
    assert.deepStrictEqual([s.worship.itemId, s.worship.step], [i3, 0]);
    await send(lead.socket, { type: 'worship.prev', expectedVersion: version });
    s = await memberAt(version);
    assert.deepStrictEqual([s.worship.itemId, s.worship.step], [i2, 0]);
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 4 });
    s = await memberAt(version);
    assert.deepStrictEqual([s.worship.itemId, s.worship.step], [i1, 4]);
    assert.strictEqual((await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 6 })).code, 'badPosition');
    assert.strictEqual((await send(lead.socket, { type: 'worship.goto', itemId: 999, step: 0 })).code, 'badPosition');
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 });
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 }); // "Așteaptă strofa": the section picked
    s = await memberAt(version);
    // what the projector has shown so far (migration 059): i1 fully (its 6 steps), i2 and i3 partly
    // (i3's first section never: it waited black there, "Așteaptă strofa")
    assert.deepStrictEqual([s.shown[i1].total, s.shown[i1].shown, s.shown[i1].done], [6, 6, true], 'the first song: every screen shown, done');
    assert.deepStrictEqual([s.shown[i2].shown, s.shown[i3].shown], [1, 1]);
    assert.strictEqual(s.shown[i3].done, s.shown[i3].total && 1 / s.shown[i3].total > 0.7, 'done follows the 70 % rule');
    // a tick by hand (migration 064, item.mark): over the rule, and back to it with null
    await send(lead.socket, { type: 'item.mark', itemId: i2, done: true });
    s = await memberAt(version);
    assert.deepStrictEqual([s.shown[i2].done, s.shown[i2].marked, s.shown[i1].marked], [true, true, null], 'marked by hand: done, marked; the others automatic');
    await send(lead.socket, { type: 'item.mark', itemId: i1, done: false });
    s = await memberAt(version);
    assert.deepStrictEqual([s.shown[i1].done, s.shown[i1].marked], [false, false], 'a sung song unticked by hand');
    await send(lead.socket, { type: 'item.mark', itemId: i1, done: null });
    s = await memberAt(version);
    assert.deepStrictEqual([s.shown[i1].done, s.shown[i1].marked], [true, null], 'null: the automatic tick again');
    assert.strictEqual((await send(lead.socket, { type: 'item.mark', itemId: 999, done: true })).code, 'badPosition');
    assert.strictEqual((await send(lead.socket, { type: 'item.mark', itemId: i2, done: 'yes' })).code, 'badCommand');
    const atEnd = version;
    const reply = await send(lead.socket, { type: 'worship.next' });
    assert.deepStrictEqual([reply.ok, reply.version], [true, atEnd], 'next at the end changes nothing');
  });

  await step('both clients received the same versions, in order', async () => {
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(seen.leader, seen.member);
    const versions = seen.member.map((x) => Number(x.split(':')[0]));
    assert.deepStrictEqual(versions, [...versions].sort((a, b) => a - b));
    assert.strictEqual(new Set(versions).size, versions.length);
  });

  await step('member command refused, nothing applied', async () => {
    const before = version;
    for (const type of ['worship.next', 'event.end', 'event.start']) {
      const reply = await emit(mem.socket, 'live:command', { type, eventId: ev.id });
      assert.deepStrictEqual([reply.ok, reply.code], [false, 'forbidden']);
    }
    assert.strictEqual((await api('GET', `/api/events/${ev.id}`, owner)).body.event.status, 'live');
    const reply = await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0, expectedVersion: before });
    assert.strictEqual(reply.ok, true, 'version unchanged by the refused commands');
    await memberAt(version);
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 }); // "Așteaptă strofa": the section picked
    await memberAt(version);
  });

  await step('stale expectedVersion -> error "stale" + current snapshot, nothing applied', async () => {
    const reply = await emit(lead.socket, 'live:command', { type: 'worship.next', eventId: ev.id, expectedVersion: version - 1 });
    assert.deepStrictEqual([reply.ok, reply.code], [false, 'stale']);
    assert.deepStrictEqual([reply.state.version, reply.state.worship.itemId, reply.state.worship.step], [version, i1, 0]);
    assert.ok(reply.error);
  });

  // --- projector screens ----------------------------------------------------------
  async function pairScreen(cookie, name) {
    const pairing = (await api('POST', '/api/screen/pairings')).body;
    assert.strictEqual((await api('POST', '/api/screens/claim', cookie, { code: pairing.code, name })).status, 201);
    return (await api('GET', `/api/screen/pairings/${pairing.pairingId}`)).body;
  }
  // auth: a token (string, code pairing) or { key } (a static link).
  function connectScreen(auth) {
    const socket = io(`${base()}/screens`, { transports: ['websocket'], auth: typeof auth === 'string' ? { token: auth } : auth, reconnection: false });
    sockets.push(socket);
    socket.frames = [];
    socket.on('projector:frame', (frame) => socket.frames.push(frame));
    return socket;
  }
  const frameWhere = (socket, test) => {
    const found = socket.frames.find(test);
    return found ? Promise.resolve(found) : next(socket, 'projector:frame', test);
  };
  let screen;
  let otherScreen;

  await step('screens: bad token refused; a paired screen gets the current frame (lyrics, no chords)', async () => {
    const bad = io(`${base()}/screens`, { transports: ['websocket'], auth: { token: 'f'.repeat(64) }, reconnection: false });
    sockets.push(bad);
    assert.strictEqual((await next(bad, 'connect_error')).message, 'unauthorized');
    const paired = await pairScreen(owner, 'Proiector sală');
    screen = connectScreen(paired.token);
    const frame = await frameWhere(screen, () => true);
    assert.deepStrictEqual([frame.kind, frame.eventId, frame.lines], ['lyrics', ev.id, ['verse']]);
    // Another admin's screen: idle, and it never gets this admin's frames.
    const otherPaired = await pairScreen(other, 'Alt proiector');
    otherScreen = connectScreen(otherPaired.token);
    assert.strictEqual((await frameWhere(otherScreen, () => true)).kind, 'idle');
  });

  await step('"Pe ce ecrane" (migration 040): the chosen screens get the live frame, the others the idle screen; the watchers keep the live frame; null = all; an unknown id is refused; the state carries it', async () => {
    const hall = (await api('POST', '/api/screens', owner, { name: 'Ecran hol' })).body.screen;
    const leadStates = []; // the server broadcasts before it acknowledges
    lead.socket.on('live:state', (s) => leadStates.push(s));
    const leadAt = (v) => { const found = leadStates.find((s) => s.version === v); return found ? Promise.resolve(found) : next(lead.socket, 'live:state', (s) => s.version === v); };
    const hallSocket = connectScreen({ key: hall.linkKey });
    assert.strictEqual((await frameWhere(hallSocket, () => true)).kind, 'lyrics', 'every screen shows the event at the start');
    const main = (await api('GET', '/api/screens', owner)).body.screens.find((s) => s.name === 'Proiector sală');
    assert.strictEqual(mem.state.screens, null, 'the snapshot: null = every screen');
    const watchers = connect(leader);
    await next(watchers, 'connect');
    const watched = await emit(watchers, 'projector:watch', {});
    assert.deepStrictEqual(watched.screenList.map((s) => [s.name, s.online]).filter((x) => /sală|hol/.test(x[0])), [['Ecran hol', true], ['Proiector sală', true]], 'the watchers get the list with the online state');
    // only the main screen
    const watcherFrame = next(watchers, 'projector:frame');
    const refused = await send(mem.socket, { type: 'projector.screens', screenIds: [main.id] });
    assert.deepStrictEqual([refused.ok, refused.code], [false, 'forbidden'], 'members choose nothing');
    assert.deepStrictEqual((await send(lead.socket, { type: 'projector.screens', screenIds: [main.id, main.id] })).ok, true);
    const idle = await frameWhere(hallSocket, (f) => f.kind === 'idle');
    assert.deepStrictEqual([idle.eventId, idle.version], [null, version], 'the hall screen: the idle screen, with the live version');
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'lyrics', 'the main screen keeps the event');
    assert.strictEqual((await watcherFrame).kind, 'lyrics', 'the pages keep previewing the live frame');
    assert.deepStrictEqual((await leadAt(version)).screens, [main.id], 'the state names the chosen screens, distinct');
    assert.deepStrictEqual((await send(lead.socket, { type: 'projector.screens', screenIds: [main.id] })).version, version, 'the same choice again: noop');
    // a move while the hall is out: it stays idle
    await send(lead.socket, { type: 'worship.next' });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'lyrics');
    assert.strictEqual(hallSocket.frames.every((f) => f.kind === 'lyrics' || f.kind === 'idle') && hallSocket.frames.at(-1).kind === 'idle', true);
    // a late joiner gets the idle screen too
    const late = connectScreen({ key: hall.linkKey });
    assert.strictEqual((await frameWhere(late, () => true)).kind, 'idle');
    // bad ids
    assert.strictEqual((await send(lead.socket, { type: 'projector.screens', screenIds: [main.id, 999999] })).code, 'screenNotFound');
    assert.strictEqual((await send(lead.socket, { type: 'projector.screens', screenIds: 'all' })).code, 'badCommand');
    assert.strictEqual((await send(lead.socket, { type: 'projector.screens', screenIds: [0] })).code, 'badCommand');
    // nobody: every screen idle; null: every screen back
    assert.strictEqual((await send(ownerSocket, { type: 'projector.screens', screenIds: [] })).ok, true);
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'idle', 'no screen chosen: the main one idles too');
    assert.strictEqual((await send(lead.socket, { type: 'projector.screens', screenIds: null })).ok, true);
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'lyrics');
    assert.strictEqual((await frameWhere(hallSocket, (f) => f.version === version)).kind, 'lyrics');
    assert.strictEqual((await leadAt(version)).screens, null);
    watchers.close();
    hallSocket.close();
    late.close();
    assert.strictEqual((await api('DELETE', `/api/screens/${hall.id}`, owner)).status, 200);
  });

  await step('static link (migration 039): a screen made with a name has /screen/<key>; the key opens the page, the socket and the API; the console button reuses one screen per name; revoking kills the link', async () => {
    const made = await api('POST', '/api/screens', operator, { name: 'Ecran balcon' });
    assert.strictEqual(made.status, 201, JSON.stringify(made.body));
    const { id, linkKey, link } = made.body.screen;
    assert.ok(/^[a-z0-9]{12}$/.test(linkKey) && link === `/screen/${linkKey}`, 'a 12-character key and its relative link');
    assert.strictEqual((await api('POST', '/api/screens', leader, { name: 'X' })).status, 403, 'SCREEN_ROLES only');
    assert.strictEqual((await api('POST', '/api/screens', owner, { name: '' })).status, 400);
    const page = await fetch(`${base()}/screen/${linkKey}`);
    assert.ok(page.status === 200 && /screen\.js/.test(await page.text()), 'the link serves the projector page');
    assert.strictEqual((await fetch(`${base()}/screen/${linkKey}x`)).status, 404, 'a malformed key is no page');
    // every screen has a link, the code-paired ones too
    const list = (await api('GET', '/api/screens', owner)).body.screens;
    assert.ok(list.length >= 2 && list.every((s) => /^[a-z0-9]{12}$/.test(s.linkKey) && s.link === `/screen/${s.linkKey}`), 'every listed screen carries its link');
    assert.strictEqual(new Set(list.map((s) => s.linkKey)).size, list.length, 'keys are unique');
    // the key is the screen's credential
    const linked = connectScreen({ key: linkKey });
    assert.strictEqual((await frameWhere(linked, () => true)).kind, 'lyrics', 'the current frame at once');
    assert.strictEqual((await api('GET', '/api/screens', owner)).body.screens.find((s) => s.id === id).online, true);
    const me = await fetch(`${base()}/api/screen/me`, { headers: { 'x-screen-key': linkKey } });
    assert.deepStrictEqual([me.status, (await me.json()).screen.id], [200, id]);
    assert.strictEqual((await fetch(`${base()}/api/screen/me`, { headers: { 'x-screen-key': 'zzzzzzzzzzzz' } })).status, 401);
    const bad = io(`${base()}/screens`, { transports: ['websocket'], auth: { key: 'zzzzzzzzzzzz' }, reconnection: false });
    sockets.push(bad);
    assert.strictEqual((await next(bad, 'connect_error')).message, 'unauthorized');
    // "Deschide ecranul proiectorului": the same screen every time, renamed or not, chosen on /screens
    const before = (await api('GET', '/api/screens', owner)).body;
    const first = await api('POST', '/api/screens/auto-claim', operator, { name: 'Fereastra de proiecție' });
    const second = await api('POST', '/api/screens/auto-claim', owner, { name: 'Projection window' });
    assert.deepStrictEqual([first.status, second.status, first.body.screen.id === second.body.screen.id, first.body.url], [201, 201, true, `/screen/${first.body.screen.linkKey}`]);
    assert.strictEqual(first.body.screen.id, before.windowScreenId, 'the list says which one it opens');
    assert.strictEqual((await api('PUT', '/api/screens/window', operator, { screenId: id })).body.windowScreenId, id);
    assert.strictEqual((await api('PUT', '/api/screens/window', leader, { screenId: id })).status, 403);
    assert.strictEqual((await api('PUT', '/api/screens/window', owner, { screenId: 999999 })).status, 404);
    assert.strictEqual((await api('PUT', `/api/screens/${id}`, owner, { name: 'Balcon nou' })).status, 200);
    assert.strictEqual((await api('POST', '/api/screens/auto-claim', owner, { name: 'Fereastra de proiecție' })).body.screen.id, id, 'the chosen one, after a rename too');
    assert.strictEqual((await api('GET', '/api/screens', owner)).body.screens.length, before.screens.length, 'no screen created');
    // installable as its own app: the page's manifest opens this screen
    assert.ok((await (await fetch(`${base()}/screen/${linkKey}`)).text()).includes(`href="/screen/${linkKey}/manifest.webmanifest"`));
    const manifest = await (await fetch(`${base()}/screen/${linkKey}/manifest.webmanifest`)).json();
    assert.deepStrictEqual([manifest.id, manifest.start_url, manifest.name], [link, link, 'Balcon nou']);
    assert.strictEqual((await fetch(`${base()}/screen/zzzzzzzzzzzz/manifest.webmanifest`)).status, 404);
    // revoked: the socket drops, the key opens nothing any more
    const closed = next(linked, 'disconnect');
    assert.strictEqual((await api('DELETE', `/api/screens/${id}`, owner)).status, 200);
    assert.ok(![id, null].includes((await api('GET', '/api/screens', owner)).body.windowScreenId), 'revoked: the button falls back to another screen');
    assert.strictEqual(await closed, 'io server disconnect');
    const gone = io(`${base()}/screens`, { transports: ['websocket'], auth: { key: linkKey }, reconnection: false });
    sockets.push(gone);
    assert.strictEqual((await next(gone, 'connect_error')).message, 'unauthorized');
    assert.strictEqual((await fetch(`${base()}/api/screen/me`, { headers: { 'x-screen-key': linkKey } })).status, 401);
  });

  await step('safe margin: 5 % on every frame; the church value (owner only) reaches every screen; a screen\'s own value wins', async () => {
    assert.strictEqual(screen.frames.at(-1).safeMargin, 5, 'the default on the frame');
    assert.strictEqual((await api('GET', '/api/settings', owner)).body.safeMargin, 5);
    assert.strictEqual((await api('PUT', '/api/settings/safe-margin', leader, { percent: 8 })).status, 403, 'owner only');
    assert.strictEqual((await api('PUT', '/api/settings/safe-margin', owner, { percent: 13 })).status, 400);
    assert.strictEqual((await api('PUT', '/api/settings/safe-margin', owner, { percent: 8 })).status, 200);
    let frame = await frameWhere(screen, (f) => f.safeMargin === 8);
    assert.strictEqual(frame.kind, 'lyrics', 'the current frame again, with the new margin');
    assert.strictEqual((await api('GET', '/api/screens', owner)).body.safeMargin, 8, 'the list carries the church value');
    assert.strictEqual(otherScreen.frames.every((f) => f.safeMargin === 5), true, 'another admin\'s screens are untouched');
    // this screen's own value
    const mine = (await api('GET', '/api/screens', owner)).body.screens.find((s) => s.name === 'Proiector sală');
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/margin`, owner, { percent: 20 })).status, 400);
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/margin`, leader, { percent: 2 })).status, 403, 'SCREEN_ROLES only');
    const own = await api('PUT', `/api/screens/${mine.id}/margin`, operator, { percent: 2 });
    assert.deepStrictEqual([own.status, own.body.screen.safeMargin], [200, 2]);
    frame = await frameWhere(screen, (f) => f.safeMargin === 2);
    assert.strictEqual(frame.kind, 'lyrics');
    assert.strictEqual((await api('PUT', '/api/settings/safe-margin', owner, { percent: 6 })).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.strictEqual(screen.frames.at(-1).safeMargin, 2, 'the church change does not override the screen\'s own value');
    // back to the church default
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/margin`, owner, { percent: null })).body.screen.safeMargin, null);
    frame = await frameWhere(screen, (f) => f.safeMargin === 6);
    assert.strictEqual((await api('PUT', '/api/settings/safe-margin', owner, { percent: 5 })).status, 200);
    await frameWhere(screen, (f) => f.safeMargin === 5);
  });

  await step('test pattern: one screen gets the pattern frame (its margin, RO labels), listed as such; off or the next live frame brings the content back', async () => {
    const mine = (await api('GET', '/api/screens', owner)).body.screens.find((s) => s.name === 'Proiector sală');
    assert.strictEqual((await api('POST', `/api/screens/${mine.id}/test-pattern`, leader, { on: true })).status, 403, 'SCREEN_ROLES only');
    const on = await api('POST', `/api/screens/${mine.id}/test-pattern`, operator, { on: true });
    assert.deepStrictEqual([on.status, on.body.screen.testPattern], [200, true]);
    let frame = await frameWhere(screen, (f) => f.kind === 'pattern');
    assert.deepStrictEqual([frame.safeMargin, frame.eventId, frame.labels.resolution, frame.labels.name], [5, null, 'Rezoluție', 'Proiector sală']);
    assert.strictEqual(otherScreen.frames.some((f) => f.kind === 'pattern'), false, 'only that screen');
    assert.strictEqual((await api('GET', '/api/screens', owner)).body.screens.find((s) => s.id === mine.id).testPattern, true);
    // the margin applied while the pattern shows: the pattern again, with the new value
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/margin`, operator, { percent: 6 })).status, 200);
    frame = await frameWhere(screen, (f) => f.kind === 'pattern' && f.safeMargin === 6);
    assert.strictEqual((await api('POST', `/api/screens/${mine.id}/test-pattern`, operator, { on: false })).body.screen.testPattern, false);
    frame = await frameWhere(screen, (f) => f.kind === 'lyrics' && f.safeMargin === 6);
    // on again, then a live move replaces it
    await api('POST', `/api/screens/${mine.id}/test-pattern`, operator, { on: true });
    await frameWhere(screen, (f) => f.kind === 'pattern' && f.safeMargin === 6);
    await send(lead.socket, { type: 'worship.next' });
    frame = await frameWhere(screen, (f) => f.kind === 'lyrics' && f.version === version);
    assert.strictEqual((await api('GET', '/api/screens', owner)).body.screens.find((s) => s.id === mine.id).testPattern, false, 'the live frame ended the pattern');
    await send(lead.socket, { type: 'worship.prev' });
    await frameWhere(screen, (f) => f.version === version);
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/margin`, operator, { percent: null })).status, 200);
    await frameWhere(screen, (f) => f.safeMargin === 5);
  });

  await step('"Ce arată acest ecran" (migration 069): the display API (screen roles; the language is required with the translation); a screen fixed on the translation with no bridge shows the idle screen while the main projector shows the song; back to following the projector', async () => {
    const mine = (await api('GET', '/api/screens', owner)).body.screens.find((s) => s.name === 'Proiector sală');
    assert.deepStrictEqual([mine.fixedSource, mine.fixedLang, mine.textSize], ['', null, 'm'], 'the default: follows the projector');
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/display`, leader, { source: 'translation', lang: 'en' })).status, 403, 'screen roles only');
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/display`, operator, { source: 'translation' })).status, 400, 'the language is required');
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/display`, operator, { source: 'lyrics' })).status, 400, 'an unknown source');
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/display`, operator, { source: '', textSize: 'xl' })).status, 400, 'an unknown size');
    const set = await api('PUT', `/api/screens/${mine.id}/display`, operator, { source: 'translation', lang: 'EN', textSize: 'l' });
    assert.deepStrictEqual([set.status, set.body.screen.fixedSource, set.body.screen.fixedLang, set.body.screen.textSize, set.body.translation.connected], [200, 'translation', 'en', 'l', false], 'saved (the language lower-cased); no bridge');
    const listed = (await api('GET', '/api/screens', owner)).body;
    assert.deepStrictEqual([listed.screens.find((s) => s.id === mine.id).fixedLang, listed.translation.languages], ['en', []], 'listed with the languages the bridge offers (none)');
    // no bridge: the idle screen, while the event is live on a song (the other screen keeps the song)
    let frame = await frameWhere(screen, (f) => f.kind === 'idle' && f.version === version);
    assert.strictEqual(frame.eventId, null);
    assert.strictEqual((await api('GET', `/api/events/${ev.id}`, owner)).body.event.status, 'live');
    await send(lead.socket, { type: 'worship.next' });
    await send(lead.socket, { type: 'worship.prev' });
    assert.strictEqual(screen.frames.filter((f) => f.version >= version - 1).every((f) => f.kind === 'idle'), true, 'the live moves never bring the song onto the fixed screen');
    assert.strictEqual((await api('PUT', `/api/screens/${mine.id}/display`, operator, { source: '' })).body.screen.fixedSource, '', 'back to the projector');
    frame = await frameWhere(screen, (f) => f.kind === 'lyrics' && f.version === version);
    assert.strictEqual(frame.eventId, ev.id);
  });

  await step('worship moves and projector.source change the screen frame; member refused', async () => {
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 });
    let frame = await frameWhere(screen, (f) => f.kind === 'verse');
    assert.deepStrictEqual([frame.reference, frame.version], ['Psalmul 23', version]);
    await send(lead.socket, { type: 'projector.source', source: 'black' });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'black');
    assert.strictEqual((await send(ownerSocket, { type: 'projector.source', source: 'logo' })).code, 'notHolder', 'what the church sees is the holder\'s, the owner\'s too only when holding it');
    await send(lead.socket, { type: 'projector.source', source: 'logo' });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.logoUrl], ['logo', null]);
    assert.strictEqual((await send(lead.socket, { type: 'projector.source', source: 'video' })).code, 'badCommand');
    const refused = await emit(mem.socket, 'live:command', { type: 'projector.source', eventId: ev.id, source: 'black' });
    assert.deepStrictEqual([refused.ok, refused.code], [false, 'forbidden']);
    await send(lead.socket, { type: 'projector.source', source: 'content' });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'verse');
    const snap = await memberAt(version);
    assert.strictEqual(snap.projector.source, 'content');
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 }); // "Așteaptă strofa": the section picked
    await memberAt(version);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(otherScreen.frames.every((f) => f.kind === 'idle'), 'other admin screen saw only idle');
  });

  await step('video: prepare keeps the projector, play switches to video, ended -> black; member refused', async () => {
    const upload = await fetch(`${base()}/api/media/upload?title=Clip`, {
      method: 'POST',
      headers: { Cookie: owner, 'Content-Type': 'video/mp4' },
      body: Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(4000)]),
    });
    assert.strictEqual(upload.status, 201);
    const mediaId = (await upload.json()).media.id;
    const before = screen.frames[screen.frames.length - 1];
    await send(lead.socket, { type: 'video.prepare', mediaId });
    let frame = await frameWhere(screen, (f) => f.version === version);
    assert.strictEqual(frame.kind, before.kind, 'prepare does not change what the projector shows');
    assert.deepStrictEqual([frame.video.state, frame.video.media.type, frame.video.media.title], ['prepared', 'upload', 'Clip']);
    assert.ok(/^\/api\/media\/\d+\/file\?exp=\d+&sig=[0-9a-f]{64}$/.test(frame.video.media.src), 'signed file URL');
    const refused = await emit(mem.socket, 'live:command', { type: 'video.play', eventId: ev.id });
    assert.deepStrictEqual([refused.ok, refused.code], [false, 'forbidden']);
    await send(lead.socket, { type: 'video.play' });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.video.state], ['video', 'playing']);
    assert.strictEqual(frame.clock.show, false, 'no clock over a playing video');
    // The screen reports progress; the leader's projector watchers get it.
    const watchers = connect(leader);
    await next(watchers, 'connect');
    assert.strictEqual((await emit(watchers, 'projector:watch', {})).ok, true);
    const relayed = next(watchers, 'projector:video-status');
    screen.emit('screen:video-status', { state: 'playing', position: 12.5, duration: 60 });
    const status = await relayed;
    assert.deepStrictEqual([status.state, status.position, status.duration], ['playing', 12.5, 60]);
    await send(lead.socket, { type: 'video.pause' });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.video.state, frame.video.position], ['video', 'paused', 12.5]);
    await send(lead.socket, { type: 'video.volume', volume: 0.4 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).video.volume, 0.4);
    const seq = frame.video.seq;
    await send(lead.socket, { type: 'video.restart' });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.video.position, frame.video.seq > seq], [0, true]);
    await send(lead.socket, { type: 'video.play' });
    await frameWhere(screen, (f) => f.version === version);
    screen.emit('screen:video-status', { state: 'ended', position: 60, duration: 60 });
    frame = await frameWhere(screen, (f) => f.video && f.video.state === 'ended');
    assert.strictEqual(frame.kind, 'black', 'the end of a video goes to black, never back to lyrics');
    assert.strictEqual(frame.clock.show, true, 'the clock is back once the video ended');
    const snap = await memberAt(frame.version);
    assert.deepStrictEqual([snap.projector.source, snap.video.state], ['black', 'ended']);
    version = snap.version;
    await send(lead.socket, { type: 'video.play' });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'video');
    await send(lead.socket, { type: 'video.stop' });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.video.state], ['black', 'prepared']);
    // "Scoate video-ul": nothing prepared any more; a file from the projector PC is refused.
    await send(lead.socket, { type: 'video.clear' });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.ok(!frame.video, 'cleared: no video on the frame');
    assert.strictEqual((await send(lead.socket, { type: 'video.play' })).code, 'videoNotPrepared');
    assert.strictEqual((await send(lead.socket, { type: 'video.prepare', local: true })).code, 'badCommand');
    await send(lead.socket, { type: 'projector.source', source: 'content' });
    await frameWhere(screen, (f) => f.version === version);
    watchers.close();
  });

  await step('corner clock: defaults on every frame, clock.set versioned and broadcast, hidden while a video plays or a song section shows; member refused', async () => {
    let frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.clock.show], ['lyrics', false], 'no clock over a song section');
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 }); // the verse: the clock is back
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual(frame.clock, { show: true, position: 'bottom-right', scale: 1.8, timeZone: 'Europe/Oslo', format: '24' }, 'the defaults, with the church timezone and time format');
    assert.strictEqual((await frameWhere(otherScreen, () => true)).clock.show, true, 'the idle screen has the clock too');
    const refused = await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'projector.source', source: 'content' });
    assert.strictEqual(refused.code, 'forbidden');
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'clock.set', show: false })).code, 'forbidden');
    assert.strictEqual((await send(lead.socket, { type: 'clock.set' })).code, 'badCommand');
    const reply = await send(lead.socket, { type: 'clock.set', show: false, expectedVersion: version });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    let snap = await memberAt(version);
    assert.strictEqual(snap.clock.show, false, 'broadcast in the snapshots');
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).clock.show, false, 'and on the frame');
    await send(ownerSocket, { type: 'clock.set', position: 'top-left', scale: 1.0 });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.clock.position, frame.clock.scale, frame.clock.show], ['top-left', 1, false]);
    await send(lead.socket, { type: 'clock.set', show: true, scale: 9 });
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.clock.show, frame.clock.scale], [true, 1.8], 'clamped');
    // the church defaults (owner only): the idle screen follows them, a new start takes them
    assert.strictEqual((await api('PUT', '/api/settings/clock', leader, { position: 'top-right' })).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/clock', owner, { position: 'centre' })).status, 400);
    const set = await api('PUT', '/api/settings/clock', other, { position: 'top-right', scale: 1.1 });
    assert.deepStrictEqual([set.status, set.body.clock], [200, { show: true, position: 'top-right', scale: 1.1 }]);
    const idle = await frameWhere(otherScreen, (f) => f.clock && f.clock.position === 'top-right');
    assert.deepStrictEqual([idle.kind, idle.clock.scale], ['idle', 1.1], 'the idle screen shows the new defaults at once');
    assert.strictEqual((await api('GET', '/api/settings', other)).body.clock.scale, 1.1);
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.clock.position, snap.clock.scale], ['top-left', 1.8], 'the running event of admin 1 keeps its own');
    await send(lead.socket, { type: 'clock.set', position: 'bottom-right' });
    await frameWhere(screen, (f) => f.version === version);
    // the time format (owner only): the live room gets a new snapshot, the screens a new frame
    assert.strictEqual((await api('PUT', '/api/settings/time-format', leader, { format: '12' })).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/time-format', owner, { format: '10' })).status, 400);
    const fresh = next(mem.socket, 'live:state', (s) => s.clock.format === '12');
    assert.deepStrictEqual((await api('PUT', '/api/settings/time-format', owner, { format: '12' })).body, { timeFormat: '12' });
    assert.strictEqual((await fresh).version, version, 'the same version: a setting, not a command');
    assert.strictEqual((await frameWhere(screen, (f) => f.clock && f.clock.format === '12')).version, version, 'the screens got the frame');
    assert.strictEqual((await api('GET', '/api/settings', owner)).body.timeFormat, '12');
    const back = next(mem.socket, 'live:state', (s) => s.clock.format === '24');
    await api('PUT', '/api/settings/time-format', owner, { format: '24' });
    await back;
  });

  await step('"Gama pe proiector": church defaults (owner), key.set live (event roles, prepared too); the key on the first screen of a song only, with its corner and size, in the church notation', async () => {
    assert.strictEqual((await api('PUT', `/api/songs/${s1.id}`, leader, { song_key: 'G' })).status, 200);
    assert.strictEqual((await api('PUT', '/api/settings/song-key', member, { show: true })).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/song-key', owner, { show: 'yes' })).status, 400);
    assert.deepStrictEqual((await api('GET', '/api/settings', owner)).body.songKey, { show: false, position: 'top-left', scale: 1 }, 'off by default, top left, 100 %');
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 }); // "Așteaptă strofa": the section picked
    let frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.key], ['lyrics', undefined], 'no key while off');
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'key.set', show: true })).code, 'forbidden');
    assert.strictEqual((await send(lead.socket, { type: 'key.set' })).code, 'badCommand');
    const reply = await send(lead.socket, { type: 'key.set', show: true, expectedVersion: version });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    assert.deepStrictEqual((await memberAt(version)).songKey, { show: true, position: 'top-left', scale: 1 }, 'broadcast in the snapshots');
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.key, frame.clock.show], ['lyrics', { text: 'G', position: 'top-left', scale: 1 }, false], 'the key on the frame; still no clock over the lyrics');
    await send(ownerSocket, { type: 'key.set', position: 'top-right', scale: 1.45 });
    assert.deepStrictEqual((await frameWhere(screen, (f) => f.version === version)).key, { text: 'G', position: 'top-right', scale: 1.5 }, 'corner and size (the scale on the 0.1 grid)');
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 1 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).key, undefined, 'the second screen of the song: no key');
    await api('PUT', '/api/settings/chord-notation', owner, { notation: 'solfege' });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).key.text, 'Sol', 'in the church notation');
    await api('PUT', '/api/settings/chord-notation', owner, { notation: 'letters' });
    await send(lead.socket, { type: 'key.set', show: false });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).key, undefined, 'off again');
    // the church defaults: what the next event starts with
    assert.deepStrictEqual((await api('PUT', '/api/settings/song-key', owner, { show: true, position: 'bottom-left', scale: 0.8 })).body.songKey, { show: true, position: 'bottom-left', scale: 0.8 });
    const evK = (await api('POST', '/api/events', owner, { name: 'Gama', eventDate: day(1) })).body.event;
    assert.deepStrictEqual((await joined(leader, evK.id)).state.songKey, { show: true, position: 'bottom-left', scale: 0.8 }, 'an event not started yet shows what it would start with');
    await api('PUT', '/api/settings/song-key', owner, { show: false, position: 'top-left', scale: 1 });
    assert.strictEqual((await api('PUT', `/api/songs/${s1.id}`, leader, { song_key: '' })).status, 200);
  });

  await step('"Acorduri pe proiector" (chords.set): off by default, the church default for a new event, the frame carries the chorded lines only while on, in the church notation; member refused', async () => {
    assert.strictEqual((await api('GET', '/api/settings', owner)).body.chordsShow, false, 'off by default');
    assert.strictEqual((await api('PUT', '/api/settings/chords', member, { show: true })).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/chords', owner, { show: 'da' })).status, 400);
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 }); // a real move: a fresh frame
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 }); // "Așteaptă strofa": the section picked
    let frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.chorded, frame.lines], ['lyrics', undefined, ['verse']], 'the words alone while off');
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'chords.set', show: true })).code, 'forbidden');
    assert.strictEqual((await send(lead.socket, { type: 'chords.set', show: 'yes' })).code, 'badCommand');
    const reply = await send(lead.socket, { type: 'chords.set', show: true, expectedVersion: version });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    assert.deepStrictEqual((await memberAt(version)).chords, { show: true }, 'broadcast in the snapshots');
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.chorded, frame.lines], [['[G]verse'], ['verse']], 'the chorded lines next to the plain ones');
    await api('PUT', '/api/settings/chord-notation', owner, { notation: 'solfege' });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 1 });
    assert.deepStrictEqual((await frameWhere(screen, (f) => f.version === version)).chorded, ['[Sol]chorus'], 'in the church notation');
    await api('PUT', '/api/settings/chord-notation', owner, { notation: 'letters' });
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).chorded, undefined, 'a verse item: nothing chorded');
    assert.strictEqual((await send(lead.socket, { type: 'chords.set', show: true })).ok, true, 'the same again: ok (noop)');
    await send(lead.socket, { type: 'chords.set', show: false });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).chorded, undefined, 'off again');
    assert.deepStrictEqual((await api('PUT', '/api/settings/chords', owner, { show: true })).body, { chordsShow: true });
    const evC = (await api('POST', '/api/events', owner, { name: 'Acorduri', eventDate: day(2) })).body.event;
    assert.deepStrictEqual((await joined(leader, evC.id)).state.chords, { show: true }, 'an event not started yet shows what it would start with');
    await api('PUT', '/api/settings/chords', owner, { show: false });
  });

  await step('"Așteaptă strofa", always: the holder landing on another song leaves the projector black until a section is picked; verses show at once; a move inside the song shows; no setting any more', async () => {
    assert.strictEqual((await api('GET', '/api/settings', owner)).body.awaitSection, undefined, 'no setting');
    assert.strictEqual((await api('PUT', '/api/settings/await-section', owner, { on: false })).status, 404, 'no settings route');
    assert.strictEqual((await send(lead.socket, { type: 'projector.awaitSection', on: false })).code, 'badCommand', 'no live command');
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 }); // the section picked
    let snap = await memberAt(version);
    assert.strictEqual(snap.awaitSection, undefined, 'not in the snapshots');
    // onto another song: the team is there, the projector on it but black (ended)
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 0 });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.itemId, snap.projector.itemId, snap.projector.step, snap.projector.ended, snap.projector.waiting], [i3, i3, 0, true, true], 'the projector waits on the new song');
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'black');
    // the section picked (the same place): shown
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 0 });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.projector.itemId, snap.projector.step, snap.projector.ended], [i3, 0, false]);
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'lyrics', 'the section picked: on screen');
    // a verse item: at once
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 });
    snap = await memberAt(version);
    assert.strictEqual(snap.projector.ended, false, 'a verse shows at once');
    // "next" from the verse into the song: black again; "next" inside it: shown at step 1
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.projector.itemId, snap.projector.ended], [i3, true], 'next into a song: waits');
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.projector.itemId, snap.projector.step, snap.projector.ended, snap.projector.waiting], [i3, 0, false, false], 'next while waiting: the song shows where it waits');
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.projector.itemId, snap.projector.step], [i3, 1], 'next again: the next section');
  });

  await step('a holder: the holder\'s moves show on the projector and carry the team; the others\' moves reach the team only; versions in order', async () => {
    const op = await joined(operator, ev.id);
    const opStates = [];
    op.socket.on('live:state', (st) => opStates.push(st));
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 }); // "Așteaptă strofa": the section picked
    await memberAt(version);
    const start = version;
    // the leader holds the projector: next moves both; the operator's next moves the team only
    await send(lead.socket, { type: 'worship.next' });
    await emit(op.socket, 'live:command', { eventId: ev.id, type: 'worship.next' });
    await send(lead.socket, { type: 'worship.next' });
    const last = await emit(op.socket, 'live:command', { eventId: ev.id, type: 'worship.next' });
    assert.strictEqual(last.ok, true, JSON.stringify(last));
    version = last.version;
    assert.strictEqual(version, start + 4, 'each move applied once, in order');
    const snap = await memberAt(version);
    assert.deepStrictEqual([snap.mode, snap.holder.role, snap.worship.itemId, snap.worship.step, snap.projector.itemId, snap.projector.step], ['split', 'leader', i1, 3, i1, 2], 'the team is one ahead: the operator\'s moves did not reach the projector');
    const frame = await frameWhere(screen, (f) => f.version >= start + 3); // the team-only move sends no frame
    assert.strictEqual(frame.kind, 'lyrics', 'the projector shows the holder\'s position');
    const seen = memberStates.filter((st) => st.version > start && st.version <= version).map((st) => st.version);
    assert.deepStrictEqual(seen, [start + 1, start + 2, start + 3, start + 4], 'the member saw each version once, in order');
    // a stale move from one page does not apply
    const stale = await emit(op.socket, 'live:command', { eventId: ev.id, type: 'worship.next', expectedVersion: start });
    assert.deepStrictEqual([stale.ok, stale.code], [false, 'stale']);
    // the projector's own position: the holder's alone
    assert.strictEqual((await emit(op.socket, 'live:command', { eventId: ev.id, type: 'projector.next' })).code, 'notHolder');
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await memberAt(version);
    op.socket.close();
  });

  await step('lyrics edited during the service: for this event only (the screen and the phones change at once, the library not) or for the library; back to the library text', async () => {
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await frameWhere(screen, (f) => f.version === version || (f.kind === 'lyrics' && f.lines[0] === 'verse'));
    assert.strictEqual((await api('GET', `/api/events/${ev.id}/items/${i1}/lyrics`, member)).status, 403, 'editors only');
    const lyrics = await api('GET', `/api/events/${ev.id}/items/${i1}/lyrics`, operator);
    assert.deepStrictEqual([lyrics.status, lyrics.body.title, lyrics.body.lyricsEdited, lyrics.body.sections.map((x) => x.content)], [200, 'Sfânt', false, ['[G]verse', '[G]chorus', '[G]verse', '[G]bridge']], 'the library text, original key');
    assert.strictEqual((await api('PUT', `/api/events/${ev.id}/items/${i1}/lyrics`, operator, { sections: [{ type: 'verse', content: '' }] })).status, 400);
    assert.strictEqual((await api('PUT', `/api/events/${ev.id}/items/${i2}/lyrics`, operator, { sections: [{ type: 'verse', content: 'x' }] })).status, 404, 'not a song item');
    const edited = lyrics.body.sections.map((x, i) => (i === 0 ? { ...x, content: '[G]verse edited' } : x));
    const put = await api('PUT', `/api/events/${ev.id}/items/${i1}/lyrics`, operator, { sections: edited });
    assert.deepStrictEqual([put.status, put.body.lyricsEdited], [200, true]);
    const frame = await frameWhere(screen, (f) => f.kind === 'lyrics' && f.lines[0] === 'verse edited');
    assert.ok(frame.version > version, 'a new version: every page reloads');
    version = frame.version;
    const ready = (await api('GET', `/api/events/${ev.id}/items/${i1}/song`, member)).body;
    assert.deepStrictEqual([ready.song.lyricsEdited, ready.song.sections[0].content, ready.song.arrangement.length], [true, '[G]verse edited', 6], 'the phones get the edited text, the arrangement stays');
    assert.strictEqual((await api('GET', `/api/songs/${s1.id}`, owner)).body.song.sections[0].content, '[G]verse', 'the library is untouched');
    assert.strictEqual((await api('GET', `/api/events/${ev.id}`, member)).body.items[0].lyricsEdited, true);
    // the library: the existing song update refreshes the live event too; the item's own text
    // would hide it, so the page clears it (DELETE)
    const libSections = lyrics.body.sections.map((x, i) => (i === 0 ? { ...x, content: '[G]verse lib' } : x));
    assert.strictEqual((await api('PUT', `/api/songs/${s1.id}`, owner, { title: 'Sfânt', song_key: 'G', sections: libSections })).status, 200);
    const back = await api('DELETE', `/api/events/${ev.id}/items/${i1}/lyrics`, operator);
    assert.deepStrictEqual([back.status, back.body.lyricsEdited], [200, false]);
    const libFrame = await frameWhere(screen, (f) => f.kind === 'lyrics' && f.lines[0] === 'verse lib');
    assert.ok(libFrame.version > version);
    version = libFrame.version;
    // the original text again (the later steps expect it)
    await api('PUT', `/api/songs/${s1.id}`, owner, { title: 'Sfânt', song_key: 'G', sections: lyrics.body.sections });
    const orig = await frameWhere(screen, (f) => f.kind === 'lyrics' && f.lines[0] === 'verse' && f.version > version);
    version = orig.version;
    await memberAt(version);
  });

  await step('split: team and projector positions apart; back to together shows the main position', async () => {
    const op = await joined(operator, ev.id);
    const opCode = async (cmd) => (await emit(op.socket, 'live:command', { eventId: ev.id, ...cmd })).code || 'ok';
    const opSend = async (cmd) => {
      const reply = await emit(op.socket, 'live:command', { eventId: ev.id, ...cmd });
      assert.strictEqual(reply.ok, true, JSON.stringify(reply));
      version = reply.version;
    };
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await frameWhere(screen, (f) => f.version === version || (f.kind === 'lyrics' && f.lines[0] === 'verse'));
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'projector.request' })).code, 'forbidden');
    // the operator takes the projector (the leader, who holds it, accepts): split, the projector starts at the main position
    await takeProjector(op.socket, lead.socket);
    let snap = await memberAt(version);
    assert.deepStrictEqual([snap.mode, snap.projector.follows, snap.projector.itemId, snap.projector.step], ['split', 'operator', i1, 0]);
    await opSend({ type: 'projector.goto', itemId: i2, step: 0 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'verse');
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.itemId, snap.worship.step], [i1, 0], 'team phones stay on the main position');
    // the leader moves the team; the projector does not move
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.itemId, snap.worship.step, snap.projector.itemId], [i1, 1, i2]);
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(screen.frames[screen.frames.length - 1].kind, 'verse', 'screen unchanged by the team move');
    // "Sari acolo" both ways: projector -> team, team -> projector
    await opSend({ type: 'projector.syncToWorship' });
    await opSend({ type: 'projector.syncToWorship' }); // "Așteaptă strofa": the second shows it
    let frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.lines], ['lyrics', ['chorus']]);
    await opSend({ type: 'projector.goto', itemId: i3, step: 1 });
    await opSend({ type: 'projector.goto', itemId: i3, step: 1 }); // "Așteaptă strofa": the section picked
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.itemId, snap.worship.step], [i3, 1]);
    // the projector's own commands and its sources are the holder's (the operator here)
    assert.strictEqual((await send(lead.socket, { type: 'projector.goto', itemId: i2, step: 0 })).code, 'notHolder');
    assert.strictEqual((await send(lead.socket, { type: 'projector.source', source: 'black' })).code, 'notHolder');
    await opSend({ type: 'projector.goto', itemId: i2, step: 0 });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'verse');
    await opSend({ type: 'projector.source', source: 'black' });
    assert.strictEqual((await frameWhere(screen, (f) => f.version === version)).kind, 'black');
    await opSend({ type: 'projector.source', source: 'content' });
    await frameWhere(screen, (f) => f.version === version);
    // a change of hands: the leader asks (the operator holds it and is in the room), the
    // operator accepts; the projection stays where it was (the screen does not jump: still
    // the verse), the team stays where it was, the leader is told both places
    const asked = await send(lead.socket, { type: 'projector.request' });
    assert.strictEqual(asked.handover, 'requested', 'the leader\'s request waits for the operator');
    const accepted = new Promise((resolve) => lead.socket.once('live:handover', resolve));
    await opSend({ type: 'handover.accept' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.mode, snap.holder.role, snap.worship.itemId, snap.worship.step, snap.projector.itemId, snap.projector.step], ['split', 'leader', i3, 1, i2, 0], 'the leader holds it; nothing moved');
    const told = await accepted;
    assert.deepStrictEqual([told.type, told.previous, told.continued], ['accepted', { itemId: i3, step: 1 }, { itemId: i2, step: 0 }]);
    assert.strictEqual(screen.frames[screen.frames.length - 1].kind, 'verse', 'the screen stays on the verse');
    // "Încep de unde eram": the leader, now the holder, takes the projector to their place
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 });
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 }); // "Așteaptă strofa": the section picked
    frame = await frameWhere(screen, (f) => f.version === version);
    assert.deepStrictEqual([frame.kind, frame.lines], ['lyrics', ['chorus']]);
    assert.strictEqual(await opCode({ type: 'projector.next' }), 'notHolder');
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await memberAt(version);
    op.socket.close();
  });

  await step('projector holder: requests go to whoever holds it (operator or owner alike): refuse / accept / cancel; the holder hands it over; the holder away -> taken at once; every page is told', async () => {
    const op = await joined(operator, ev.id);
    const events = { leader: [], operator: [], member: [], owner: [] };
    lead.socket.on('live:handover', (h) => events.leader.push(h));
    op.socket.on('live:handover', (h) => events.operator.push(h));
    mem.socket.on('live:handover', (h) => events.member.push(h));
    ownerSocket.on('live:handover', (h) => events.owner.push(h));
    const opSend = async (cmd) => { const reply = await emit(op.socket, 'live:command', { eventId: ev.id, ...cmd }); if (reply.ok) version = reply.version; return reply; };
    const settle = () => new Promise((r) => setTimeout(r, 120));
    const holderOf = (snap) => [snap.holder.role, snap.holder.name];
    let snap = await memberAt(version);
    assert.deepStrictEqual(holderOf(snap), ['leader', 'Lider'], 'the leader holds the projector (took it back in the earlier step)');
    const ids = Object.fromEntries(snap.presence.people.map((p) => [p.role, p.userId]));
    // the operator asks: a request to the leader, not a switch
    let reply = await opSend({ type: 'projector.request' });
    assert.deepStrictEqual([reply.ok, reply.handover, typeof reply.expiresAt], [true, 'requested', 'number'], JSON.stringify(reply));
    assert.ok(reply.expiresAt - Date.now() > 55000 && reply.expiresAt - Date.now() <= 60000, '60 s');
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.mode, Boolean(snap.handover), snap.handover.expiresAt], [['leader', 'Lider'], 'split', true, reply.expiresAt], 'still the leader\'s, the request in the snapshot');
    await settle();
    assert.deepStrictEqual(events.leader.at(-1) && [events.leader.at(-1).type, events.leader.at(-1).by, events.leader.at(-1).toUserId], ['requested', 'Operator', ids.leader], 'the holder is told who asks');
    assert.deepStrictEqual(events.member, [], 'team phones are not concerned');
    // refuse: nothing changes, the operator is told
    reply = await send(lead.socket, { type: 'handover.refuse' });
    assert.strictEqual(reply.ok, true);
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.handover], [['leader', 'Lider'], null]);
    await settle();
    assert.deepStrictEqual([events.operator.at(-1).type, events.operator.at(-1).by], ['refused', 'Lider']);
    assert.strictEqual((await send(lead.socket, { type: 'handover.accept' })).code, 'noHandover');
    // accept: the operator holds it -> split, the projector starts at the main position
    await opSend({ type: 'projector.request' });
    reply = await send(lead.socket, { type: 'handover.accept' });
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.mode, snap.projector.follows, snap.handover, snap.projector.itemId, snap.projector.step], [['operator', 'Operator'], 'split', 'operator', null, snap.worship.itemId, snap.worship.step]);
    await settle();
    assert.deepStrictEqual([events.operator.at(-1).type, events.operator.at(-1).by, events.operator.at(-1).to, events.owner.at(-1).type], ['accepted', 'Lider', 'Operator', 'accepted'], 'the receiver and the others hear of it');
    // the owner asks the operator: the same flow (the owner is not special); only the holder answers
    reply = await send(ownerSocket, { type: 'projector.request' });
    assert.strictEqual(reply.handover, 'requested', 'the owner asks the holder too');
    assert.strictEqual((await send(ownerSocket, { type: 'handover.accept' })).code, 'notHolder', 'and cannot answer their own request');
    assert.strictEqual((await send(lead.socket, { type: 'handover.refuse' })).code, 'notHolder', 'a leader is neither the holder nor an owner');
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'handover.refuse' })).code, 'forbidden');
    await settle();
    assert.deepStrictEqual([events.operator.at(-1).type, events.operator.at(-1).by], ['requested', 'Ana']);
    reply = await send(ownerSocket, { type: 'handover.cancel' });
    assert.strictEqual(reply.ok, true);
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.handover], [['operator', 'Operator'], null]);
    await settle();
    assert.strictEqual(events.operator.at(-1).type, 'cancelled');
    // "Predă controlul proiectorului": the holder gives it to a connected event-role person
    assert.strictEqual((await send(lead.socket, { type: 'projector.handover', toUserId: ids.owner })).code, 'notHolder');
    assert.strictEqual((await opSend({ type: 'projector.handover', toUserId: 999999 })).code, 'notOnline');
    const memberId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.role === 'member').id;
    assert.strictEqual((await opSend({ type: 'projector.handover', toUserId: memberId })).code, 'notOnline', 'never to a member');
    reply = await opSend({ type: 'projector.handover', toUserId: ids.owner });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.mode, snap.projector.follows], [['owner', 'Ana'], 'split', 'operator']);
    await settle();
    assert.deepStrictEqual([events.owner.at(-1).type, events.owner.at(-1).by, events.owner.at(-1).to, events.leader.at(-1).type, events.leader.at(-1).to], ['handedOver', 'Operator', 'Ana', 'handedOver', 'Ana'], 'the receiver and the others are told');
    // an owner may answer for the holder: the operator holds it, the leader asks, the owner accepts
    await takeProjector(op.socket, ownerSocket);
    reply = await send(lead.socket, { type: 'projector.request' });
    assert.strictEqual(reply.handover, 'requested');
    await settle();
    assert.deepStrictEqual([events.owner.at(-1).type, events.owner.at(-1).by], ['requested', 'Lider'], 'the owner is told too');
    reply = await send(ownerSocket, { type: 'handover.accept' });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.mode], [['leader', 'Lider'], 'split'], 'the owner answered for the operator');
    await settle();
    assert.deepStrictEqual([events.leader.at(-1).type, events.leader.at(-1).by], ['accepted', 'Ana']);
    // the holder and every owner away: the operator's request applies at once ("taken"), everyone is told
    await takeProjector(op.socket, lead.socket);
    await takeProjector(ownerSocket, op.socket);
    await emit(ownerSocket, 'live:leave', {});
    // (TEAM-ROLES: the leader has no projector right, so with nobody to answer it stays where it is)
    assert.strictEqual((await send(lead.socket, { type: 'projector.request' })).code, 'nobodyToAnswer');
    reply = await opSend({ type: 'projector.request' });
    assert.deepStrictEqual([reply.ok, reply.handover], [true, undefined], 'taken at once');
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.mode], [['operator', 'Operator'], 'split']);
    await settle();
    assert.deepStrictEqual([events.leader.at(-1).type, events.leader.at(-1).byUserId, events.operator.at(-1).type, events.operator.at(-1).by], ['taken', ids.operator, 'taken', 'Operator']);
    assert.strictEqual((await send(lead.socket, { type: 'projector.source', source: 'black' })).code, 'notHolder', 'the projection only while it is theirs');
    await takeProjector(lead.socket, op.socket);
    assert.strictEqual((await emit(ownerSocket, 'live:join', { eventId: ev.id })).ok, true);
    // the emergency: the leader holds it and is in the room; the operator asks and, without
    // waiting for an answer, takes it at once; the leader cannot (not an operator); without a
    // request of one's own there is nothing to take; the holder is told it was an emergency
    assert.strictEqual((await opSend({ type: 'projector.take' })).code, 'noHandover', 'no request of one\'s own: nothing to take');
    reply = await opSend({ type: 'projector.request' });
    assert.strictEqual(reply.handover, 'requested');
    assert.strictEqual((await send(lead.socket, { type: 'projector.take' })).code, 'forbidden', 'a leader: never (operators and owners only)');
    reply = await opSend({ type: 'projector.take' });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    snap = await memberAt(version);
    assert.deepStrictEqual([holderOf(snap), snap.mode, snap.handover], [['operator', 'Operator'], 'split', null], 'taken in the emergency');
    await settle();
    assert.deepStrictEqual([events.leader.at(-1).type, events.leader.at(-1).emergency, events.leader.at(-1).by, events.operator.at(-1).type, events.operator.at(-1).emergency], ['taken', true, 'Operator', 'taken', true], 'both told: an emergency take');
    assert.strictEqual((await opSend({ type: 'projector.take' })).code, undefined, 'the holder: noop');
    await takeProjector(lead.socket, op.socket); // back to the leader, as the next step expects
    for (const s of [lead.socket, op.socket, mem.socket, ownerSocket]) s.off('live:handover');
    op.socket.close();
  });

  await step('team mode: follow / free from any event role, broadcast to the team', async () => {
    const op = await joined(operator, ev.id);
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'team.mode', mode: 'free' })).code, 'forbidden');
    let reply = await emit(op.socket, 'live:command', { eventId: ev.id, type: 'team.mode', mode: 'free' });
    assert.strictEqual(reply.ok, true);
    version = reply.version;
    assert.strictEqual((await memberAt(version)).teamMode, 'free');
    reply = await send(lead.socket, { type: 'team.mode', mode: 'follow' });
    assert.strictEqual((await memberAt(version)).teamMode, 'follow');
    op.socket.close();
  });

  await step('"■ Sfârșit": the item ends in place; next / prev / goto after it; split; last item', async () => {
    const op = await joined(operator, ev.id);
    const opSend = async (cmd) => {
      const reply = await emit(op.socket, 'live:command', { eventId: ev.id, ...cmd });
      assert.strictEqual(reply.ok, true, JSON.stringify(reply));
      version = reply.version;
      return reply;
    };
    const at = (snap) => [snap.worship.itemId, snap.worship.step, snap.worship.ended, snap.projector.source];
    const frame = async () => (await frameWhere(screen, (f) => f.version === version)).kind;
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'worship.endItem' })).code, 'forbidden');
    // mid-song: the position stays, the screen goes black (always black, logo or not)
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 2 });
    let reply = await send(lead.socket, { type: 'worship.endItem', expectedVersion: version });
    let snap = await memberAt(reply.version);
    assert.deepStrictEqual(at(snap), [i1, 2, true, 'content'], 'stays on the item, flagged');
    assert.strictEqual(await frame(), 'black');
    const ended = version;
    reply = await send(lead.socket, { type: 'worship.endItem' });
    assert.deepStrictEqual([reply.ok, reply.version], [true, ended], 'again: nothing changes');
    // next after the end: the next item's first step, content back
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual(at(snap), [i2, 0, false, 'content']);
    assert.strictEqual(await frame(), 'verse');
    // the operator (not the holder) moves the team only: the screen stays
    await opSend({ type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.itemId, snap.projector.itemId, snap.projector.step], [i3, i2, 0], 'the team moved on, the projector stayed');
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 });
    // prev after the end: back into the ended song, at its last step
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 2 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 2 }); // "Așteaptă strofa": the section picked
    await send(lead.socket, { type: 'worship.endItem' });
    await send(lead.socket, { type: 'worship.prev' });
    snap = await memberAt(version);
    assert.deepStrictEqual(at(snap), [i1, 5, false, 'content'], 'the last step of the ended song');
    assert.strictEqual(await frame(), 'lyrics');
    // a black screen set by hand stays black through the end and the moves after it: only
    // "Cântare" (projector.source content) brings the song back
    await send(lead.socket, { type: 'projector.source', source: 'black' });
    await send(lead.socket, { type: 'worship.endItem' });
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual(at(snap), [i2, 0, false, 'black'], 'the move cleared "Sfârșit" but left the black screen');
    assert.strictEqual(screen.frames[screen.frames.length - 1].kind, 'black'); // black stays black: no new frame to wait for
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 1 });
    await memberAt(version);
    assert.strictEqual(screen.frames[screen.frames.length - 1].kind, 'black', 'a section picked: still black');
    await send(lead.socket, { type: 'projector.source', source: 'content' });
    snap = await memberAt(version);
    assert.deepStrictEqual(at(snap), [i1, 1, false, 'content'], '"Cântare" by hand: the song is back');
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 });
    // goto clears the flag, even to the same place
    await send(lead.socket, { type: 'worship.endItem' });
    await send(lead.socket, { type: 'worship.goto', itemId: i2, step: 0 });
    assert.strictEqual((await memberAt(version)).worship.ended, false);
    // the last item: no special case - the position stays, the screen clears; next keeps it
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 });
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 }); // "Așteaptă strofa": the section picked
    await send(lead.socket, { type: 'worship.endItem' });
    snap = await memberAt(version);
    assert.deepStrictEqual(at(snap), [i3, 1, true, 'content']);
    assert.strictEqual(await frame(), 'black');
    const last = version;
    reply = await send(lead.socket, { type: 'worship.next' });
    assert.deepStrictEqual([reply.ok, reply.version], [true, last], 'next on the ended last item: nothing');
    assert.strictEqual((await send(lead.socket, { type: 'worship.endItem', target: 'projector' })).ok, true, 'the holder may end the projector\'s item (already ended: nothing)');
    assert.strictEqual((await send(lead.socket, { type: 'worship.endItem', target: 'team' })).code, 'badCommand');
    // split: the console ends only the projector's item, the leader only the team's
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 1 });
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 1 }); // "Așteaptă strofa": the section picked
    await takeProjector(op.socket, lead.socket); // the operator takes the projector: split
    await opSend({ type: 'worship.endItem', target: 'projector' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.projector.itemId, snap.projector.step, snap.projector.ended, snap.worship.ended], [i1, 1, true, false], 'projector only');
    assert.strictEqual(await frame(), 'black');
    await send(lead.socket, { type: 'worship.endItem' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.ended, snap.projector.ended], [true, true], 'team only (the projector already was)');
    await opSend({ type: 'projector.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.projector.itemId, snap.projector.step, snap.projector.ended, snap.worship.ended], [i2, 0, false, true], 'the projector moves on, the team stays ended');
    assert.strictEqual(await frame(), 'verse');
    await opSend({ type: 'projector.source', source: 'logo' });
    await send(lead.socket, { type: 'worship.next' });
    snap = await memberAt(version);
    assert.deepStrictEqual([snap.worship.itemId, snap.worship.ended, snap.projector.source], [i2, false, 'logo'], 'split: the team move leaves the projector source alone');
    await opSend({ type: 'projector.source', source: 'content' });
    await takeProjector(lead.socket, op.socket); // the leader takes it back: together
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 0 });
    await memberAt(version);
    op.socket.close();
  });

  await step('additions: "Doar pe proiector" never reaches the team; "În setlist" at once; a notice, no approval', async () => {
    const op = await joined(operator, ev.id);
    const opStates = [];
    op.socket.on('live:state', (st) => opStates.push(st));
    const notices = { leader: [], member: [] };
    lead.socket.on('live:notice', (n) => notices.leader.push(n));
    mem.socket.on('live:notice', (n) => notices.member.push(n));
    const memberKey = (await memberAt(version)).setlistKey;
    const add = (socket, target, item) => emit(socket, 'live:command', { eventId: ev.id, type: 'operator.addItem', target, item });
    let reply = await add(op.socket, 'projector', { type: 'song', songId: s2.id });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    version = reply.version;
    let snap = await memberAt(version);
    assert.strictEqual(snap.setlistKey, memberKey, 'team phones do not reload');
    assert.deepStrictEqual([snap.items, snap.requests], [undefined, undefined], 'team snapshots carry no operator items');
    const opSnap = opStates.find((st) => st.version === version) || await next(op.socket, 'live:state', (st) => st.version === version);
    assert.strictEqual(opSnap.requests, undefined, 'no requests any more');
    const added = opSnap.items.find((it) => it.scope === 'projector');
    assert.deepStrictEqual([opSnap.items.map((it) => it.id).indexOf(added.id), added.title], [opSnap.items.length - 1, 'Mare ești'], 'at the end of the list: after the team\'s Program');
    const memberEvent = (await api('GET', `/api/events/${ev.id}`, member)).body;
    assert.ok(!memberEvent.items.some((it) => it.id === added.id));
    assert.strictEqual((await api('GET', `/api/events/${ev.id}/items/${added.id}/song`, member)).status, 404);
    assert.strictEqual((await api('GET', `/api/events/${ev.id}/items/${added.id}/song`, leader)).status, 200, 'the leader can preview it');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(notices.leader.map((n) => [n.type, n.by, n.title, n.target]), [['itemAdded', 'Operator', 'Mare ești', 'projector']]);
    assert.deepStrictEqual(notices.member, [], 'team phones get no notice');
    // În setlist: shared right after the main item, members reload at once
    reply = await add(op.socket, 'setlist', { type: 'verse', reference: 'Ioan 3:16', body: 'Fiindcă' });
    assert.strictEqual(reply.ok, true);
    version = reply.version;
    snap = await memberAt(version);
    assert.notStrictEqual(snap.setlistKey, memberKey, 'team phones reload the setlist');
    const after = (await api('GET', `/api/events/${ev.id}`, member)).body.items.map((it) => it.reference || it.title);
    assert.deepStrictEqual(after.slice(0, 2), ['Sfânt', 'Ioan 3:16'], 'after the current main item');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(notices.leader[1] && [notices.leader[1].title, notices.leader[1].target], ['Ioan 3:16', 'setlist']);
    // ✕ on any row (operator.removeItem, event roles only): a shared item leaves the team's
    // Program too (the phones reload, a notice with target 'setlist'); then the projector-only one
    const sharedId = (await api('GET', `/api/events/${ev.id}`, member)).body.items[1].id;
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'operator.removeItem', itemId: sharedId })).code, 'forbidden');
    reply = await emit(op.socket, 'live:command', { eventId: ev.id, type: 'operator.removeItem', itemId: sharedId });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    version = reply.version;
    snap = await memberAt(version);
    assert.ok(!(await api('GET', `/api/events/${ev.id}`, member)).body.items.some((it) => it.id === sharedId), 'the shared item is gone for the team');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(notices.leader.at(-1) && [notices.leader.at(-1).type, notices.leader.at(-1).title, notices.leader.at(-1).target], ['itemRemoved', 'Ioan 3:16', 'setlist'], 'the others are told it left the Program');
    // "Pune în setlist" (operator.shareItem): the projector-only song joins the team's Program
    // right after the team's current item; the phones reload; a notice as for an addition
    assert.strictEqual((await emit(mem.socket, 'live:command', { eventId: ev.id, type: 'operator.shareItem', itemId: added.id })).code, 'forbidden');
    assert.strictEqual((await emit(op.socket, 'live:command', { eventId: ev.id, type: 'operator.shareItem', itemId: sharedId })).code, 'badItem', 'a gone / shared item: nothing to put');
    reply = await emit(op.socket, 'live:command', { eventId: ev.id, type: 'operator.shareItem', itemId: added.id });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    version = reply.version;
    snap = await memberAt(version);
    const teamItems = (await api('GET', `/api/events/${ev.id}`, member)).body.items;
    const at = teamItems.findIndex((it) => it.id === added.id);
    assert.ok(at >= 0 && teamItems[at - 1] && teamItems[at - 1].id === snap.worship.itemId, 'in the team\'s Program, right after the team\'s item');
    assert.strictEqual((await emit(op.socket, 'live:command', { eventId: ev.id, type: 'operator.shareItem', itemId: added.id })).code, 'badItem', 'already shared: nothing more');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(notices.leader.at(-1) && [notices.leader.at(-1).type, notices.leader.at(-1).title, notices.leader.at(-1).target], ['itemAdded', 'Mare ești', 'setlist'], 'the others are told');
    reply = await emit(op.socket, 'live:command', { eventId: ev.id, type: 'operator.removeItem', itemId: added.id });
    assert.strictEqual(reply.ok, true, JSON.stringify(reply));
    version = reply.version;
    assert.strictEqual((await api('GET', `/api/events/${ev.id}/items/${added.id}/song`, leader)).status, 404, 'gone');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(notices.leader.at(-1) && [notices.leader.at(-1).type, notices.leader.at(-1).title], ['itemRemoved', 'Mare ești'], 'the others are told');
    // the approval commands are gone; members add nothing
    assert.strictEqual((await send(lead.socket, { type: 'request.accept', itemId: added.id, position: 'end' })).code, 'badCommand');
    assert.strictEqual((await add(mem.socket, 'setlist', { type: 'verse', reference: 'x' })).code, 'forbidden');
    assert.strictEqual((await add(op.socket, undefined, { type: 'verse', reference: 'x' })).code, 'badCommand');
    lead.socket.off('live:notice');
    mem.socket.off('live:notice');
    op.socket.close();
  });

  await step('backgrounds in the media library: images (resized, thumbnails) and loops; limits; access', async () => {
    const sharp = require('sharp');
    const upload = async (cookie, as, body, type, title = 'Fundal') => {
      const res = await fetch(`${base()}/api/media/upload?as=${as}&title=${encodeURIComponent(title)}`, {
        method: 'POST', headers: { Cookie: cookie, 'Content-Type': type }, body,
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    const jpeg = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#ffd27a' } }).jpeg({ quality: 90 }).toBuffer();
    const img = await upload(owner, 'background', jpeg, 'image/jpeg', 'Răsărit');
    assert.strictEqual(img.status, 201, JSON.stringify(img.body));
    assert.deepStrictEqual([img.body.media.kind, img.body.media.category, img.body.media.width, img.body.media.height, img.body.media.thumb],
      ['image', 'background', 2400, 1600, true]);
    const id = img.body.media.id;
    const file = async (cookie, query = '') => fetch(`${base()}/api/media/${id}/file${query}`, { headers: cookie ? { Cookie: cookie } : {} });
    const size = async (res) => sharp(Buffer.from(await res.arrayBuffer())).metadata();
    let meta = await size(await file(owner, '?v=display'));
    assert.deepStrictEqual([meta.format, meta.width, meta.height], ['webp', 1620, 1080], 'projector version fits 1920x1080');
    meta = await size(await file(owner, '?v=thumb'));
    assert.deepStrictEqual([meta.format, meta.width, meta.height], ['webp', 320, 180]);
    meta = await size(await file(owner));
    assert.deepStrictEqual([meta.format, meta.width], ['jpeg', 2400], 'the original is kept');
    // PNG and WebP too; a small image is never enlarged
    const png = await sharp({ create: { width: 800, height: 600, channels: 4, background: '#224466ff' } }).png().toBuffer();
    const p = await upload(owner, 'background', png, 'image/png');
    assert.strictEqual(p.status, 201);
    meta = await size(await fetch(`${base()}/api/media/${p.body.media.id}/file?v=display`, { headers: { Cookie: owner } }));
    assert.deepStrictEqual([meta.width, meta.height], [800, 600]);
    const webp = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000' } }).webp().toBuffer();
    assert.strictEqual((await upload(owner, 'background', webp, 'image/webp')).status, 201);
    // a fake image (JPEG magic, not an image) -> 400; too big -> 413; an image as a video -> 400
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
    const bad = await upload(owner, 'background', fake, 'image/jpeg');
    assert.deepStrictEqual([bad.status, typeof bad.body.error], [400, 'string']);
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(9 * 1024 * 1024)]);
    assert.strictEqual((await upload(owner, 'background', huge, 'image/jpeg')).status, 413, 'images max 8 MB');
    assert.strictEqual((await upload(owner, 'video', jpeg, 'image/jpeg')).status, 400, 'a video upload stays video only');
    // a loop: an MP4 as a background; over 50 MB -> 413 (declared size)
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(4000)]);
    const loop = await upload(owner, 'background', mp4, 'video/mp4', 'Nori');
    assert.deepStrictEqual([loop.status, loop.body.media.kind, loop.body.media.category], [201, 'loop', 'background']);
    const big = await fetch(`${base()}/api/media/upload?as=background&title=x`, {
      method: 'POST', headers: { Cookie: owner, 'Content-Type': 'video/mp4', 'Content-Length': String(51 * 1024 * 1024) }, body: mp4,
    }).catch(() => ({ status: 413 }));
    assert.strictEqual(big.status, 413);
    // the quota counts images with their versions
    const list = (await api('GET', '/api/media', owner)).body;
    assert.ok(list.usedBytes >= jpeg.length + 4000, 'usage includes backgrounds');
    assert.deepStrictEqual([list.maxImageBytes, list.maxLoopBytes], [8 * 1024 * 1024, 50 * 1024 * 1024]);
    // a background is not a video: video.prepare refuses it
    const op = await joined(owner, ev.id);
    assert.strictEqual((await emit(op.socket, 'live:command', { eventId: ev.id, type: 'video.prepare', mediaId: loop.body.media.id })).code, 'videoNotFound');
    // ... but it can be the live background override (event roles; members never)
    const bgSet = async (socket, background) => (await emit(socket, 'live:command', { eventId: ev.id, type: 'background.set', background })).code || 'ok';
    assert.strictEqual(await bgSet(op.socket, loop.body.media.id), 'ok');
    assert.strictEqual(await bgSet(op.socket, 'none'), 'ok');
    assert.strictEqual(await bgSet(op.socket, 999999), 'backgroundNotFound');
    assert.strictEqual(await bgSet(op.socket, 'x'), 'backgroundNotFound');
    const bgMember = await joined(member, ev.id);
    assert.strictEqual(await bgSet(bgMember.socket, null), 'forbidden');
    bgMember.socket.close();
    assert.strictEqual(await bgSet(op.socket, null), 'ok');
    op.socket.close();
    // access: another admin 404, no session 404, a member of the admin may load it, a signed URL
    assert.strictEqual((await file(other, '?v=display')).status, 404);
    assert.strictEqual((await file(null, '?v=display')).status, 404);
    assert.strictEqual((await file(member, '?v=display')).status, 200);
    assert.strictEqual((await api('GET', '/api/media', member)).status, 403);
    const { createMediaSigner } = require('../lib/media');
    const signed = createMediaSigner(dataDir).url(1, id, Date.now(), 'display');
    const viaSig = await fetch(base() + signed);
    assert.deepStrictEqual([viaSig.status, viaSig.headers.get('content-type')], [200, 'image/webp']);
    // delete removes every file of the image
    assert.strictEqual((await api('DELETE', `/api/media/${p.body.media.id}`, owner)).status, 200);
    assert.strictEqual((await fetch(`${base()}/api/media/${p.body.media.id}/file?v=thumb`, { headers: { Cookie: owner } })).status, 404);
  });

  await step('shared frames: a page holding the event data computes the same frame as the server', async () => {
    // The browser build of public/frames.js (no require), as the live page loads it.
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    for (const file of ['chords.js', 'clock.js', 'frames.js']) {
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', file), 'utf8'), sandbox, { filename: file });
    }
    const { projectorFrame } = sandbox.window.FRAMES;
    // Admin 2 (its own live event and screen): every item kind, a transposed song, a logo.
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000'
      + '1f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d69b3a0000000049454e44ae426082', 'hex');
    assert.strictEqual((await fetch(`${base()}/api/settings/logo`, { method: 'PUT', headers: { Cookie: other, 'Content-Type': 'image/png' }, body: png })).status, 200);
    const add = async (title, sections) => (await api('POST', '/api/songs', other, { title, songKey: 'G', sections })).body.song;
    const a = await add('Cânt', [{ type: 'verse', content: '[G]Cânt [D/F#]azi\n[Em]pentru [C]Tine\n' }, { type: 'chorus', content: '\n[C]Sfânt [G]ești' }]);
    const gone = await add('Șters', [{ type: 'verse', content: '[A]x' }]);
    const e2 = (await api('POST', '/api/events', other, { name: 'Seara', eventDate: day(1) })).body.event;
    const put = await api('PUT', `/api/events/${e2.id}/items`, other, { items: [
      { type: 'song', songId: a.id, arrangement: 'V1 C V1', transpose: 2 },
      { type: 'verse', reference: 'Ioan 3:16', body: 'Fiindcă atât de mult\na iubit' },
      { type: 'announcement', title: 'Tabără', body: 'Înscrieri\nduminică' },
      { type: 'sermon', title: 'Predica' },
      { type: 'other', body: '\nRugăciune\npentru țară' },
      { type: 'video', title: 'Clip', url: 'https://youtu.be/dQw4w9WgXcQ' },
      { type: 'song', songId: gone.id },
    ] });
    assert.strictEqual(put.status, 200, JSON.stringify(put.body));
    assert.strictEqual((await api('DELETE', `/api/songs/${gone.id}`, other)).status, 200);
    const o = await joined(other, e2.id);
    const states = [];
    o.socket.on('live:state', (st) => states.push(st));
    const stateAt = (v) => states.find((st) => st.version === v) || next(o.socket, 'live:state', (st) => st.version === v);
    const cmd = async (c) => {
      const reply = await emit(o.socket, 'live:command', { eventId: e2.id, ...c });
      assert.strictEqual(reply.ok, true, JSON.stringify(reply));
      return reply.version;
    };
    // What the browser has: the event and each song item ready to render, over HTTP.
    const loaded = (await api('GET', `/api/events/${e2.id}`, other)).body;
    const songs = new Map();
    for (const it of loaded.items.filter((x) => x.type === 'song' && x.songId)) {
      songs.set(it.id, (await api('GET', `/api/events/${e2.id}/items/${it.id}/song`, other)).body.song);
    }
    const kinds = new Set();
    let logoUrl = null;
    async function compare(v) {
      const snap = await stateAt(v);
      const watched = await emit(o.socket, 'projector:watch', {});
      logoUrl = watched.logoUrl;
      const server = watched.frame;
      const local = projectorFrame(snap, { items: loaded.items }, songs, { logoUrl, videoMedia: server.video ? server.video.media : null });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(local)), server, `frame at ${JSON.stringify(snap.worship)} / ${snap.projector.source}`);
      kinds.add(server.kind);
      return server;
    }
    assert.strictEqual((await compare(await cmd({ type: 'event.start' }))).kind, 'lyrics');
    const layout = loaded.items.map((it) => (it.arrangementResolved && it.songId ? it.arrangementResolved.length : 1));
    for (const [i, it] of loaded.items.entries()) {
      for (let st = 0; st < layout[i]; st++) {
        const frame = await compare(await cmd({ type: 'worship.goto', itemId: it.id, step: st })); // the first: a no-op
        if (i === 0 && st === 0) assert.deepStrictEqual(frame.lines, ['Cânt azi', 'pentru Tine'], 'no chords');
      }
    }
    await cmd({ type: 'worship.goto', itemId: loaded.items[1].id, step: 0 });
    for (const source of ['black', 'logo', 'content']) await compare(await cmd({ type: 'projector.source', source }));
    assert.ok(/^\/api\/logo\//.test(logoUrl), 'the watch reply carries the logo URL');
    await compare(await cmd({ type: 'video.prepare', itemId: loaded.items[5].id }));
    await compare(await cmd({ type: 'video.play' }));
    await compare(await cmd({ type: 'video.pause' }));
    await compare(await cmd({ type: 'video.stop' }));
    assert.deepStrictEqual([...kinds].sort(), ['announcement', 'black', 'logo', 'lyrics', 'title', 'verse', 'video']);
    await cmd({ type: 'event.end' });
  });

  await step('a second event cannot start while one is live', async () => {
    const ev2 = (await api('POST', '/api/events', owner, { name: 'Seara', eventDate: day(0) })).body.event;
    const { socket } = await joined(operator, ev2.id);
    assert.strictEqual((await emit(socket, 'live:command', { type: 'event.start', eventId: ev2.id })).code, 'anotherLive');
    socket.emit('live:leave', {});
    // starting is the operator's (the screens right) and the owner's: the leader is refused
    const { socket: leaderSocket } = await joined(leader, ev2.id);
    assert.strictEqual((await emit(leaderSocket, 'live:command', { type: 'event.start', eventId: ev2.id })).code, 'forbidden', 'the leader may not start');
    leaderSocket.emit('live:leave', {});
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/start`, leader, {})).status, 403, 'the leader may not start (route)');
    assert.strictEqual((await api('POST', `/api/events/${ev.id}/end`, leader, {})).status, 403, 'nor end');
    // "▶ Pornește live" from Acasă: 409 names the live event; the live one itself just enters
    const refused = await api('POST', `/api/events/${ev2.id}/start`, operator, {});
    assert.deepStrictEqual([refused.status, refused.body.code, refused.body.live && refused.body.live.id], [409, 'anotherLive', ev.id]);
    assert.strictEqual((await api('POST', `/api/events/${ev.id}/start`, operator, {})).status, 200, 'already live: enter');
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/start`, member, {})).status, 403);
  });

  await step('setlist saved without the current song -> position moves to the next item', async () => {
    await send(lead.socket, { type: 'worship.goto', itemId: i1, step: 3 });
    await memberAt(version);
    const moved = next(mem.socket, 'live:state', (s) => s.worship.itemId === i2);
    const res = await api('PUT', `/api/events/${ev.id}/items`, leader, { items: [
      { id: i2, type: 'verse', reference: 'Psalmul 23' },
      { id: i3, type: 'song', songId: s2.id },
    ] });
    assert.deepStrictEqual(res.body.items.map((it) => it.id), [i2, i3], 'saved items keep their ids');
    const s = await moved;
    assert.strictEqual(s.worship.step, 0);
    version = s.version;
  });

  await step('a song edited during live clamps the step (arrangement shortened)', async () => {
    await send(lead.socket, { type: 'worship.goto', itemId: i3, step: 1 });
    await memberAt(version);
    const moved = next(mem.socket, 'live:state', (s) => s.version > version);
    await api('PUT', `/api/songs/${s2.id}`, owner, { title: 'Mare ești', sections: [{ type: 'verse', content: '[D]doar strofa' }] });
    const s = await moved;
    assert.deepStrictEqual([s.worship.itemId, s.worship.step], [i3, 0]);
    version = s.version;
  });

  await step('reconnect gets the current state', async () => {
    mem.socket.disconnect();
    const again = await joined(member, ev.id);
    record(again.socket);
    assert.deepStrictEqual([again.state.version, again.state.worship.itemId, again.state.worship.step], [version, i3, 0]);
    mem.socket = again.socket;
  });

  await step('server restart: clients reconnect to the persisted position, holder (mode) and team mode', async () => {
    const op = await joined(operator, ev.id);
    await takeProjector(op.socket, lead.socket); // the operator holds it: split
    op.socket.close();
    let r = await send(lead.socket, { type: 'team.mode', mode: 'free' });
    assert.strictEqual(r.ok, true);
    r = await send(lead.socket, { type: 'worship.endItem' }); // "Sfârșit" survives the restart
    assert.strictEqual(r.ok, true);
    await memberAt(version);
    const auto = connect(member, { reconnection: true, reconnectionDelay: 100, reconnectionDelayMax: 300 });
    await next(auto, 'connect');
    auto.on('connect', () => auto.emit('live:join', { eventId: ev.id }));
    auto.emit('live:join', { eventId: ev.id });
    await next(auto, 'live:state');
    // a clean stop: live pages are told first, an upload in progress gets a 503
    const told = next(auto, 'live:restart', () => true, 5000);
    const upload = slowUpload(owner);
    await upload.sent;
    const stopped = await stopServer();
    await told;
    assert.strictEqual(stopped.code, 0, 'exit 0');
    assert.ok(stopped.ms < 10000, `shutdown took ${stopped.ms} ms`);
    const answered = await upload.response;
    assert.deepStrictEqual([answered.status, answered.body.code], [503, 'restarting']);
    assert.ok(answered.body.error);
    // the database is consistent: checkpointed (no WAL left), intact, the live state saved
    const file = path.join(dataDir, 'worship.db');
    const wal = `${file}-wal`;
    assert.ok(!fs.existsSync(wal) || fs.statSync(wal).size === 0, 'WAL checkpointed');
    const check = new Database(file, { readonly: true });
    assert.strictEqual(check.pragma('integrity_check', { simple: true }), 'ok');
    assert.strictEqual(check.prepare('SELECT version FROM live_state WHERE event_id = ?').pluck().get(ev.id), version);
    check.close();
    assert.deepStrictEqual(fs.readdirSync(path.join(dataDir, 'uploads', 'admin-1', 'media')).filter((f) => f.startsWith('.upload-')), [], 'no temp upload left');
    const restored = next(auto, 'live:state', () => true, 8000);
    await startServer();
    const s = await restored;
    assert.deepStrictEqual([s.version, s.status, s.worship.itemId, s.worship.step, s.worship.ended, s.mode, s.teamMode], [version, 'live', i3, 0, true, 'split', 'free']);
  });

  await step('logout closes that session\'s sockets', async () => {
    const cookie = await login('membru@x.ro');
    const { socket } = await joined(cookie, ev.id);
    const closed = next(socket, 'disconnect');
    await api('POST', '/api/auth/logout', cookie);
    assert.strictEqual(await closed, 'io server disconnect');
  });

  await step('revoking a screen disconnects it at once', async () => {
    const list = (await api('GET', '/api/screens', owner)).body.screens;
    assert.deepStrictEqual(list.filter((x) => /^Proiector/.test(x.name)).map((x) => [x.name, x.online]), [['Proiector sală', false]], 'the restart dropped the socket');
    const again = connectScreen((await pairScreen(owner, 'Proiector 2')).token);
    await frameWhere(again, () => true);
    const online = (await api('GET', '/api/screens', owner)).body.screens.find((x) => x.name === 'Proiector 2');
    assert.strictEqual(online.online, true);
    const closed = next(again, 'disconnect');
    assert.strictEqual((await api('DELETE', `/api/screens/${online.id}`, operator)).status, 200);
    assert.strictEqual(await closed, 'io server disconnect');
    screen = connectScreen((await pairScreen(owner, 'Proiector 3')).token);
    await frameWhere(screen, () => true);
  });

  await step('team: the owner creates and manages accounts; others cannot', async () => {
    const created = await api('POST', '/api/team', owner, { name: 'Ion', email: 'Ion@X.ro', role: 'operator' });
    assert.strictEqual(created.status, 201, JSON.stringify(created.body));
    const temp = created.body.temporaryPassword;
    assert.ok(/^[a-km-zA-HJ-NP-Z2-9]{12}$/.test(temp), temp);
    assert.deepStrictEqual([created.body.user.email, created.body.user.role, created.body.user.mustChangePassword], ['ion@x.ro', 'operator', true]);
    const ionId = created.body.user.id;
    assert.strictEqual((await api('POST', '/api/team', owner, { name: 'Dublura', email: 'ion@x.ro', role: 'member' })).status, 409);
    assert.strictEqual((await api('POST', '/api/team', owner, { name: 'Alt', email: 'alt@x.ro', role: 'member' })).status, 409, 'another admin\'s email');
    assert.strictEqual((await api('POST', '/api/team', owner, { name: 'X', email: 'x@x.ro', role: 'owner' })).status, 400);
    for (const cookie of [leader, member]) {
      assert.strictEqual((await api('GET', '/api/team', cookie)).status, 403);
      assert.strictEqual((await api('POST', '/api/team', cookie, { name: 'Y', email: 'y@x.ro', role: 'member' })).status, 403);
    }
    const list = (await api('GET', '/api/team', owner)).body.users;
    assert.ok(list.some((u) => u.id === ionId) && list.every((u) => !('password_hash' in u) && !('passwordHash' in u)));
    assert.ok(!list.some((u) => u.email === 'alt@x.ro'), 'only this admin');
    const ownerId = list.find((u) => u.role === 'owner').id;
    // owner row and other admins' users
    assert.strictEqual((await api('PATCH', `/api/team/${ownerId}`, owner, { role: 'member' })).status, 403);
    assert.strictEqual((await api('POST', `/api/team/${ownerId}/deactivate`, owner)).status, 403);
    const otherId = (await api('GET', '/api/team', other)).body.users[0].id;
    for (const path of [`/api/team/${otherId}/deactivate`, `/api/team/${otherId}/reset-password`]) {
      assert.strictEqual((await api('POST', path, owner)).status, 404);
    }
    assert.strictEqual((await api('PATCH', `/api/team/${otherId}`, owner, { name: 'Z' })).status, 404);
    // login with the temporary password; last login recorded; rename and role change
    const ion = (await api('POST', '/api/auth/login', null, { email: 'ion@x.ro', password: temp }));
    assert.strictEqual(ion.status, 200);
    const ionCookie = /wa_sid=[0-9a-f]+/.exec(ion.headers.get('set-cookie'))[0];
    assert.ok((await api('GET', '/api/team', owner)).body.users.find((u) => u.id === ionId).lastLoginAt > 0);
    let patched = await api('PATCH', `/api/team/${ionId}`, owner, { name: 'Ion Pop', role: 'member' });
    assert.deepStrictEqual([patched.body.user.name, patched.body.user.role], ['Ion Pop', 'member']);
    assert.strictEqual((await api('PATCH', `/api/team/${ionId}`, owner, { role: 'boss' })).status, 400);
    // deactivate: the socket closes, the session is gone, login refused; reactivate: login again
    const ionSocket = connect(ionCookie);
    await next(ionSocket, 'connect');
    const closed = next(ionSocket, 'disconnect');
    assert.strictEqual((await api('POST', `/api/team/${ionId}/deactivate`, owner)).body.user.active, false);
    assert.strictEqual(await closed, 'io server disconnect');
    assert.strictEqual((await api('GET', '/api/auth/me', ionCookie)).status, 401);
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'ion@x.ro', password: temp })).status, 401);
    assert.strictEqual((await api('POST', `/api/team/${ionId}/reactivate`, owner)).body.user.active, true);
    const again = await api('POST', '/api/auth/login', null, { email: 'ion@x.ro', password: temp });
    assert.strictEqual(again.status, 200);
    const againCookie = /wa_sid=[0-9a-f]+/.exec(again.headers.get('set-cookie'))[0];
    // reset: old sessions gone, the old password refused, the new one works
    const reset = await api('POST', `/api/team/${ionId}/reset-password`, owner);
    assert.ok(reset.body.temporaryPassword && reset.body.temporaryPassword !== temp);
    assert.strictEqual((await api('GET', '/api/auth/me', againCookie)).status, 401);
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'ion@x.ro', password: temp })).status, 401);
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'ion@x.ro', password: reset.body.temporaryPassword })).status, 200);
  });

  await step('team: the owner changes a person\'s email (unique, valid; the new one signs in) and deletes a deactivated account for good (active -> 409; its rows go, the church\'s stay)', async () => {
    const created = await api('POST', '/api/team', owner, { name: 'Vasile', email: 'vasile@x.ro', role: 'member' });
    const id = created.body.user.id;
    assert.strictEqual((await api('PATCH', `/api/team/${id}`, owner, { email: 'nu-e-email' })).status, 400);
    assert.strictEqual((await api('PATCH', `/api/team/${id}`, owner, { email: 'lider@x.ro' })).status, 409, 'taken in this church');
    assert.strictEqual((await api('PATCH', `/api/team/${id}`, owner, { email: 'alt@x.ro' })).status, 409, 'taken in another church');
    assert.strictEqual((await api('PATCH', `/api/team/${id}`, leader, { email: 'v@x.ro' })).status, 403);
    const changed = await api('PATCH', `/api/team/${id}`, owner, { email: 'Vasile.Nou@X.ro' });
    assert.strictEqual(changed.body.user.email, 'vasile.nou@x.ro', 'lowercased');
    const signIn = await api('POST', '/api/auth/login', null, { email: 'vasile.nou@x.ro', password: created.body.temporaryPassword });
    assert.strictEqual(signIn.status, 200, 'the new address signs in');
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'vasile@x.ro', password: created.body.temporaryPassword })).status, 401, 'the old one not');
    // delete: only deactivated
    const positions = (await api('GET', '/api/positions', owner)).body.positions;
    await api('PUT', `/api/team/${id}/positions`, owner, { positionIds: [positions[0].id] });
    assert.strictEqual((await api('DELETE', `/api/team/${id}`, owner)).status, 409, 'still active');
    assert.strictEqual((await api('POST', `/api/team/${id}/deactivate`, owner)).status, 200);
    assert.strictEqual((await api('DELETE', `/api/team/${id}`, leader)).status, 403);
    assert.strictEqual((await api('DELETE', `/api/team/${id}`, other)).status, 404, 'another church');
    const ownerId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.role === 'owner').id;
    assert.strictEqual((await api('DELETE', `/api/team/${ownerId}`, owner)).status, 403, 'never the owner');
    assert.strictEqual((await api('DELETE', `/api/team/${id}`, owner)).status, 200);
    assert.ok(!(await api('GET', '/api/team', owner)).body.users.some((u) => u.id === id), 'gone from the list');
    assert.strictEqual((await api('DELETE', `/api/team/${id}`, owner)).status, 404);
    assert.strictEqual((await api('POST', '/api/team', owner, { name: 'Vasile', email: 'vasile.nou@x.ro', role: 'member' })).status, 201, 'the address is free again');
  });

  await step('theme: own choice on every device, church default otherwise, cookie and first paint', async () => {
    const pref = async (cookie) => /data-theme-pref="(\w+)" data-theme="(\w+)"/.exec(await (await fetch(`${base()}/library`, { headers: { Cookie: cookie } })).text()).slice(1).join('/');
    const cookieOf = (res) => (/wa_theme=(\w+)/.exec(res.headers.get('set-cookie') || '') || [])[1];
    // church default (dark) for a user without a choice
    let me = await api('GET', '/api/auth/me', member);
    assert.deepStrictEqual([me.body.user.theme, me.body.user.themeOwn], ['dark', null]);
    assert.strictEqual(cookieOf(me), 'dark', 'the cookie follows the effective theme');
    assert.strictEqual(await pref(member), 'dark/dark');
    // the owner changes the default: the member follows it
    assert.strictEqual((await api('PUT', '/api/settings/theme-default', member, { theme: 'light' })).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/theme-default', owner, { theme: 'purple' })).status, 400);
    assert.strictEqual((await api('PUT', '/api/settings/theme-default', owner, { theme: 'light' })).body.themeDefault, 'light');
    assert.strictEqual((await api('GET', '/api/settings', owner)).body.themeDefault, 'light');
    assert.strictEqual((await api('GET', '/api/auth/me', member)).body.user.theme, 'light');
    assert.strictEqual(await pref(member), 'light/light');
    // own choice: wins over the default, on another device (another session) too
    const bad = await api('PUT', '/api/me/theme', member, { theme: 'pink' });
    assert.deepStrictEqual([bad.status, typeof bad.body.error], [400, 'string']);
    const set = await api('PUT', '/api/me/theme', member, { theme: 'auto' });
    assert.deepStrictEqual([set.status, set.body.theme, cookieOf(set)], [200, 'auto', 'auto']);
    assert.strictEqual(await pref(member), 'auto/dark', 'auto: the browser resolves it (public/theme.js)');
    const other = await login('membru@x.ro');
    assert.strictEqual(await pref(other), 'auto/dark');
    await api('PUT', '/api/me/theme', other, { theme: 'dark' });
    assert.strictEqual((await api('GET', '/api/auth/me', member)).body.user.theme, 'dark', 'the first device sees it');
    // login sets the cookie: signed-out pages of this device follow it
    const res = await api('POST', '/api/auth/login', null, { email: 'membru@x.ro', password: PASSWORD });
    assert.strictEqual(cookieOf(res), 'dark');
    const loginPage = async (cookie) => /data-theme-pref="(\w+)"/.exec(await (await fetch(`${base()}/login`, { headers: cookie ? { Cookie: cookie } : {} })).text())[1];
    assert.strictEqual(await loginPage('wa_theme=light'), 'light');
    assert.strictEqual(await loginPage(null), 'auto', 'no cookie: the device decides');
    // null returns to the church default; the manifest follows the theme
    assert.strictEqual((await api('PUT', '/api/me/theme', member, { theme: null })).body.theme, 'light');
    const manifest = await (await fetch(`${base()}/manifest.webmanifest`, { headers: { Cookie: member } })).json();
    assert.deepStrictEqual([manifest.theme_color, manifest.background_color], ['#f7f7fc', '#f7f7fc']);
    const html = await (await fetch(`${base()}/library`, { headers: { Cookie: member } })).text();
    assert.ok(html.includes('<meta name="theme-color" content="#f7f7fc">') && html.includes('content="default"') && /<script src="\/theme\.js\?v=/.test(html));
    await api('PUT', '/api/settings/theme-default', owner, { theme: 'dark' });
  });

  await step('shade: own choice, church default otherwise, first paint, cookie, manifest', async () => {
    const shade = async (cookie, page = 'library') => /data-palette="(\w+)"/.exec(await (await fetch(`${base()}/${page}`, { headers: { Cookie: cookie } })).text())[1];
    assert.strictEqual(await shade(member), 'navy');
    assert.strictEqual((await api('PUT', '/api/settings/palette-default', member, { palette: 'warm' })).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/palette-default', owner, { palette: 'pink' })).status, 400);
    assert.strictEqual((await api('PUT', '/api/settings/palette-default', owner, { palette: 'warm' })).body.paletteDefault, 'warm');
    assert.strictEqual((await api('GET', '/api/settings', owner)).body.paletteDefault, 'warm');
    assert.strictEqual(await shade(member), 'warm', 'no own choice: the church default');
    assert.strictEqual((await api('PUT', '/api/me/palette', member, { palette: 'pink' })).status, 400);
    const own = await api('PUT', '/api/me/palette', member, { palette: 'navy' });
    assert.deepStrictEqual([own.body.palette, /wa_palette=(\w+)/.exec(own.headers.get('set-cookie'))[1], await shade(member)], ['navy', 'navy', 'navy']);
    assert.strictEqual(await shade(owner), 'warm', 'the others keep theirs');
    assert.strictEqual((await api('PUT', '/api/me/palette', member, { palette: null })).body.palette, 'warm');
    const me = (await api('GET', '/api/auth/me', member)).body.user;
    assert.deepStrictEqual([me.palette, me.paletteOwn], ['warm', null]);
    assert.strictEqual((await (await fetch(`${base()}/manifest.webmanifest`, { headers: { Cookie: member } })).json()).theme_color, '#23201c');
    assert.strictEqual(await shade('wa_palette=warm', 'login'), 'warm', 'signed-out pages follow the device');
    assert.strictEqual(await shade(member, 'screen'), 'navy', 'never on the projector');
    await api('PUT', '/api/settings/palette-default', owner, { palette: 'navy' });
  });

  await step('first login: a temporary password must be changed before anything else', async () => {
    const created = await api('POST', '/api/team', owner, { name: 'Maria', email: 'maria@x.ro', role: 'member' });
    const temp = created.body.temporaryPassword;
    const loginAs = async (password) => {
      const res = await api('POST', '/api/auth/login', null, { email: 'maria@x.ro', password });
      assert.strictEqual(res.status, 200);
      return /wa_sid=[0-9a-f]+/.exec(res.headers.get('set-cookie'))[0];
    };
    const first = await loginAs(temp);
    const second = await loginAs(temp); // another device
    const me = await api('GET', '/api/auth/me', first);
    assert.deepStrictEqual([me.status, me.body.user.mustChangePassword], [200, true]);
    for (const [method, url] of [['GET', '/api/events'], ['GET', '/api/songs'], ['GET', '/api/home'], ['PUT', '/api/me/locale']]) {
      const res = await api(method, url, first, method === 'PUT' ? { locale: 'en' } : undefined);
      assert.deepStrictEqual([res.status, res.body.code], [403, 'mustChangePassword'], url);
    }
    for (const path of ['/app', '/events', `/events/${ev.id}/follow`]) {
      const page = await fetch(base() + path, { headers: { Cookie: first }, redirect: 'manual' });
      assert.deepStrictEqual([page.status, page.headers.get('location')], [302, '/change-password'], path);
    }
    assert.strictEqual((await fetch(base() + '/change-password', { headers: { Cookie: first }, redirect: 'manual' })).status, 200);
    const socket = connect(first);
    await next(socket, 'connect');
    assert.strictEqual((await emit(socket, 'live:join', { eventId: ev.id })).code, 'mustChangePassword');
    assert.strictEqual((await emit(socket, 'home:watch', {})).code, 'mustChangePassword');
    // wrong current, too short, same as the temporary one
    assert.strictEqual((await api('POST', '/api/me/password', first, { current: 'nope', password: 'parola-noua-1' })).body.code, 'wrongPassword');
    assert.strictEqual((await api('POST', '/api/me/password', first, { current: temp, password: 'scurta' })).body.code, 'tooShort');
    assert.strictEqual((await api('POST', '/api/me/password', first, { current: temp, password: temp })).body.code, 'samePassword');
    assert.strictEqual((await api('POST', '/api/me/password', first, { current: temp, password: 'parola-mariei-1' })).status, 200);
    // now normal access for a member; the other device is signed out; the temporary password is gone
    assert.strictEqual((await api('GET', '/api/events', first)).status, 200);
    assert.strictEqual((await api('GET', '/api/team', first)).status, 403, 'member: no team page');
    assert.strictEqual((await api('GET', '/api/auth/me', second)).status, 401);
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'maria@x.ro', password: temp })).status, 401);
    const afterSocket = connect(first);
    await next(afterSocket, 'connect');
    assert.strictEqual((await emit(afterSocket, 'live:join', { eventId: ev.id })).ok, true);
    // a later voluntary change needs the current password
    assert.strictEqual((await api('POST', '/api/me/password', first, { current: 'parola-mariei-1', password: 'parola-mariei-2' })).status, 200);
  });

  await step('backup: the owner downloads a .zip of their church only; others 403', async () => {
    for (const cookie of [leader, member, operator]) assert.strictEqual((await api('GET', '/api/backup', cookie)).status, 403);
    assert.strictEqual((await fetch(`${base()}/api/backup`)).status, 401);
    const res = await fetch(`${base()}/api/backup`, { headers: { Cookie: owner } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('content-type'), 'application/zip');
    assert.match(res.headers.get('content-disposition'), /attachment; filename="worship-backup-\d{4}-\d{2}-\d{2}\.zip"/);
    const zip = Buffer.from(await res.arrayBuffer());
    assert.strictEqual(zip.length, Number(res.headers.get('content-length')));
    // stored entries: walk the local headers
    const entries = new Map();
    for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
      const size = zip.readUInt32LE(at + 18);
      const nameLen = zip.readUInt16LE(at + 26);
      const name = zip.toString('utf8', at + 30, at + 30 + nameLen);
      entries.set(name, zip.subarray(at + 30 + nameLen, at + 30 + nameLen + size));
      at += 30 + nameLen + size;
    }
    const meta = JSON.parse(entries.get('meta.json'));
    assert.strictEqual(meta.adminId, 1);
    assert.ok(/^\d{3}_/.test(meta.schemaVersion), meta.schemaVersion);
    const uploads = [...entries.keys()].filter((n) => n.startsWith('uploads/'));
    assert.ok(uploads.length > 0 && uploads.every((n) => n.startsWith('uploads/admin-1/') && !n.split('/').pop().startsWith('.')), uploads.join(','));
    assert.strictEqual(meta.counts.files, uploads.length);
    const copyFile = path.join(dataDir, 'backup-check.db');
    fs.writeFileSync(copyFile, entries.get('worship.db'));
    const copy = new Database(copyFile, { readonly: true });
    try {
      assert.deepStrictEqual(copy.prepare('SELECT id FROM admins').pluck().all(), [1], 'only this church');
      assert.strictEqual(copy.prepare('SELECT COUNT(*) FROM users WHERE admin_id <> 1').pluck().get(), 0, 'no other admin users / password hashes');
      assert.strictEqual(copy.prepare('SELECT COUNT(*) FROM sessions').pluck().get(), 0, 'no sessions');
      assert.strictEqual(copy.prepare('SELECT COUNT(*) FROM songs').pluck().get(), meta.counts.songs);
      assert.strictEqual(copy.prepare('SELECT COUNT(*) FROM events').pluck().get(), meta.counts.events);
      assert.strictEqual(copy.pragma('integrity_check', { simple: true }), 'ok');
      assert.ok(!zip.includes(Buffer.from('alt@x.ro')), 'the other admin never appears, not even in free pages');
    } finally {
      copy.close();
      fs.rmSync(copyFile, { force: true });
    }
    // Removed before the response finishes; polled anyway, so a slow disk never fails this.
    const leftovers = () => fs.readdirSync(dataDir).filter((n) => n.startsWith('.backup-'));
    for (let i = 0; i < 40 && leftovers().length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(leftovers(), [], 'temp files removed');
    // A client that goes away mid-download: the temp copy still goes.
    const ctrl = new AbortController();
    const partial = fetch(`${base()}/api/backup`, { headers: { Cookie: owner }, signal: ctrl.signal });
    const started = await partial;
    const reader = started.body.getReader();
    await reader.read();
    ctrl.abort();
    await reader.read().catch(() => {});
    for (let i = 0; i < 40 && leftovers().length; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepStrictEqual(leftovers(), [], 'temp files removed after an abort');
    const info = (await api('GET', '/api/settings', owner)).body.backup;
    assert.strictEqual(info.lastBytes, zip.length);
    assert.ok(Date.now() - info.lastAt < 60000);
  });

  await step('end -> finished for the whole room; commands then refused', async () => {
    const l = await joined(owner, ev.id); // ending / restarting: the owner's (or the operator's)
    const m = await joined(member, ev.id);
    const ended = next(m.socket, 'live:state', (s) => s.status === 'finished');
    assert.strictEqual((await emit(l.socket, 'live:command', { type: 'event.end', eventId: ev.id })).ok, true);
    await ended;
    assert.strictEqual((await frameWhere(screen, (f) => f.kind === 'idle')).eventId, null, 'screens go idle');
    assert.strictEqual((await emit(l.socket, 'live:command', { type: 'worship.next', eventId: ev.id })).code, 'notLive');
    assert.strictEqual((await emit(l.socket, 'live:command', { type: 'event.start', eventId: ev.id })).code, 'finished');
  });

  await step('quick create: one tap, the usual service day and time, random songs', async () => {
    const other2 = await login('alt@x.ro'); // admin 2
    assert.strictEqual((await api('PUT', '/api/settings/service', other2, { weekday: 7, time: '10:00' })).status, 400);
    assert.strictEqual((await api('PUT', '/api/settings/service', other2, { weekday: 3, time: '25:00' })).status, 400);
    assert.deepStrictEqual((await api('PUT', '/api/settings/service', other2, { weekday: 3, time: '18:30' })).body.service, { weekday: 3, time: '18:30' });
    assert.deepStrictEqual((await api('GET', '/api/settings', other2)).body.service, { weekday: 3, time: '18:30' });
    const q = await api('POST', '/api/events/quick', other2);
    assert.strictEqual(q.status, 201, JSON.stringify(q.body));
    assert.deepStrictEqual([q.body.event.name, q.body.event.startTime, q.body.event.status, q.body.items.every((i) => i.type === 'song'), 'templateId' in q.body], ['Serviciu de miercuri', '18:30', 'planned', true, false]);
    assert.strictEqual(new Date(`${q.body.event.eventDate}T12:00:00Z`).getUTCDay(), 3, 'on the usual day');
    assert.ok(q.body.event.eventDate >= q.body.today);
    const en = await api('POST', '/api/events/quick', other2, undefined, { 'Accept-Language': 'en' });
    assert.strictEqual(en.body.event.name, 'Wednesday service');
    // a second one: the same defaults (nothing remembered)
    const q2 = (await api('POST', '/api/events/quick', other2)).body;
    await api('PUT', `/api/events/${q2.event.id}/items`, other2, { items: [{ type: 'verse', reference: 'Ps 91' }] });
    assert.deepStrictEqual([q2.event.name, q2.event.startTime], ['Serviciu de miercuri', '18:30']);
    const plain = (await api('POST', '/api/events', other2, { name: 'Gol', eventDate: q2.event.eventDate })).body.event;
    assert.strictEqual((await api('POST', `/api/events/${plain.id}/apply-template`, other2, { templateId: q2.event.id })).status, 404, 'templates are gone');
    // "Program de la: Copie a evenimentului" (new ids) and "Gol"
    const copied = await api('POST', `/api/events/${plain.id}/apply-copy`, other2, { fromEventId: q2.event.id });
    assert.deepStrictEqual([copied.status, copied.body.items.map((i) => i.reference)], [200, ['Ps 91']]);
    const q2Items = (await api('GET', `/api/events/${q2.event.id}`, other2)).body.items;
    assert.notStrictEqual(copied.body.items[0].id, q2Items[0].id, 'copies get new ids');
    assert.strictEqual((await api('POST', `/api/events/${plain.id}/apply-copy`, other2, { fromEventId: plain.id })).status, 400, 'not itself');
    assert.strictEqual((await api('POST', `/api/events/${plain.id}/apply-copy`, owner, { fromEventId: q2.event.id })).status, 404, 'another admin\'s event');
    const cleared = await api('POST', `/api/events/${plain.id}/clear`, other2);
    assert.deepStrictEqual([cleared.status, cleared.body.items.length], [200, 0]);
    assert.strictEqual((await api('GET', `/api/events/${q2.event.id}`, other2)).body.items.length, 1, 'the source keeps its items');
    // "▶ Pornește live" from Acasă, in one call; another live event is ended only on request
    const home = connect(other2);
    await next(home, 'connect');
    await emit(home, 'home:watch', {});
    const changed = next(home, 'home:changed');
    let started = await api('POST', `/api/events/${q2.event.id}/start`, other2, {});
    assert.deepStrictEqual([started.status, started.body.event.status], [200, 'live']);
    await changed;
    const blocked = await api('POST', `/api/events/${plain.id}/start`, other2, {});
    assert.deepStrictEqual([blocked.status, blocked.body.code, blocked.body.live.name], [409, 'anotherLive', 'Serviciu de miercuri']);
    started = await api('POST', `/api/events/${plain.id}/start`, other2, { endOther: true });
    assert.deepStrictEqual([started.status, started.body.event.status], [200, 'live']);
    assert.strictEqual((await api('GET', `/api/events/${q2.event.id}`, other2)).body.event.status, 'finished', 'the other one was ended');
    const ended = await api('GET', `/api/events/${plain.id}`, other2);
    assert.strictEqual(ended.body.event.status, 'live');
    home.close();
    assert.strictEqual((await api('POST', '/api/events/quick', member)).status, 403);
    assert.strictEqual((await api('PUT', '/api/settings/service', leader, { weekday: 0, time: '10:00' })).status, 403);
  });

  await step('email disabled (no key on this server): the status says so, the test email answers 503 emailDisabled', async () => {
    const set = (await api('GET', '/api/settings', owner)).body;
    assert.deepStrictEqual(set.email, { enabled: false, from: null });
    const r = await api('POST', '/api/settings/email/test', owner);
    assert.deepStrictEqual([r.status, r.body.code], [503, 'emailDisabled']);
    assert.strictEqual((await api('POST', '/api/settings/email/test', leader)).status, 403, 'owner only');
  });

  await step('email links while email is disabled: the login flag is off, invite / reset-link / forgot answer 503 emailDisabled, a garbage token is 404', async () => {
    assert.strictEqual((await api('GET', '/api/auth/features')).body.emailEnabled, false);
    const users = (await api('GET', '/api/team', owner)).body;
    assert.strictEqual(users.emailEnabled, false);
    const someone = (await api('POST', '/api/team', owner, { name: 'Neinvitat', email: 'neinvitat@x.ro', role: 'member' })).body.user;
    for (const path of ['invite', 'reset-link']) {
      const r = await api('POST', `/api/team/${someone.id}/${path}`, owner);
      assert.deepStrictEqual([r.status, r.body.code], [503, 'emailDisabled'], path);
      assert.strictEqual((await api('POST', `/api/team/${someone.id}/${path}`, leader)).status, 403, 'owner only');
    }
    const forgot = await api('POST', '/api/auth/forgot', null, { email: 'ana@x.ro' });
    assert.deepStrictEqual([forgot.status, forgot.body.code], [503, 'emailDisabled']);
    const zeros = '0'.repeat(64);
    for (const [kind, token] of [['invite', 'abc'], ['invite', zeros], ['reset', zeros]]) {
      const r = await api('GET', `/api/${kind}/${token}`);
      assert.deepStrictEqual([r.status, r.body.code], [404, 'tokenInvalid'], `${kind} ${token}`);
      assert.strictEqual((await api('POST', `/api/${kind}/${token}`, null, { name: 'X', password: 'parola-lunga-9' })).status, 404);
    }
    const page = await fetch(`${base()}/invite/${zeros}`);
    assert.ok(page.ok && /invite\.js/.test(await page.text()), 'the public page is served without a session');
  });

  await step('positions: seeded, everyone reads, owner and leader manage, members not; the profile and Echipa set a person\'s positions', async () => {
    const first = await api('GET', '/api/positions', member);
    assert.deepStrictEqual([first.status, first.body.positions.map((p) => p.name), first.body.canManage], [200, ['Voce', 'Chitară', 'Pian/Clape', 'Bas', 'Tobe', 'Operator', 'Prezentator'], false]);
    assert.strictEqual((await api('GET', '/api/positions', leader)).body.canManage, true);
    assert.strictEqual((await api('POST', '/api/positions', member, { name: 'X' })).status, 403);
    assert.strictEqual((await api('POST', '/api/positions', operator, { name: 'X' })).status, 403, 'the operator only views');
    assert.strictEqual((await api('POST', '/api/positions', presenter, { name: 'X' })).status, 403);
    const added = await api('POST', '/api/positions', leader, { name: 'Vioară' });
    assert.deepStrictEqual([added.status, added.body.position.name, added.body.positions.length], [201, 'Vioară', 8]);
    assert.strictEqual((await api('POST', '/api/positions', leader, { name: '' })).status, 400);
    const ids = added.body.positions.map((p) => p.id);
    assert.strictEqual((await api('PUT', '/api/positions/order', owner, { ids: [...ids].reverse() })).body.positions[0].name, 'Vioară');
    assert.strictEqual((await api('PUT', '/api/positions/order', owner, { ids: ids.slice(1) })).status, 400);
    const off = await api('PUT', `/api/positions/${added.body.position.id}`, owner, { active: false, name: 'Vioara' });
    assert.deepStrictEqual([off.body.position.active, off.body.position.name], [false, 'Vioara']);
    assert.strictEqual((await api('PUT', `/api/positions/${added.body.position.id}`, other, { name: 'Y' })).status, 404, 'another admin');
    // the profile
    const voce = ids[0]; // Voce (the list order was reversed above; ids keep the original order)
    const prof = await api('PUT', '/api/me/profile', member, { name: 'Membru M.', phone: '+40 700 000 000', positionIds: [voce, added.body.position.id] });
    assert.deepStrictEqual([prof.status, prof.body.profile.name, prof.body.profile.phone, prof.body.profile.positionIds], [200, 'Membru M.', '+40 700 000 000', [voce]], 'the inactive position is dropped');
    assert.strictEqual((await api('PUT', '/api/me/profile', member, { name: 'M', phone: 'abc', positionIds: [] })).status, 400);
    const got = await api('GET', '/api/me/profile', member);
    assert.deepStrictEqual([got.body.profile.positionIds, got.body.positions.some((p) => p.name === 'Vioara')], [[voce], false], 'active positions only in the profile picker');
    // Echipa: the owner sets someone's positions; the list carries them
    const team = (await api('GET', '/api/team', owner)).body;
    const m = team.users.find((u) => u.email === 'membru@x.ro');
    assert.deepStrictEqual([m.positionIds, team.positions.length], [[voce], 8]);
    const set = await api('PUT', `/api/team/${m.id}/positions`, owner, { positionIds: [ids[ids.length - 2]] });
    assert.deepStrictEqual([set.status, set.body.user.positionIds], [200, [ids[ids.length - 2]]]);
    assert.strictEqual((await api('PUT', `/api/team/${m.id}/positions`, leader, { positionIds: [] })).status, 403, 'Echipa is the owner\'s');
    await api('PUT', '/api/me/profile', member, { name: 'Membru', phone: '', positionIds: [voce] });
  });

  await step('"Ce e nou": the releases in the person\'s language, signed in only', async () => {
    assert.strictEqual((await api('GET', '/api/whats-new', null)).status, 401);
    const { RELEASES } = require('../lib/whats-new');
    const news = await api('GET', '/api/whats-new', member);
    // `latest` is the newest release of all; the first one shown is the newest with something for a
    // member (none at all once the last release is older than the days kept)
    const first = news.body.releases[0];
    assert.deepStrictEqual([news.status, typeof news.body.latest, !first || (RELEASES.some((r) => r.id === first.id && r.date === first.date) && Array.isArray(first.items))], [200, 'string', true]);
    assert.ok(news.body.releases.every((r) => r.items.length > 0), 'only releases with something for this person');
    assert.ok(news.body.releases.every((r, i, all) => i === 0 || all[i - 1].date >= r.date), 'newest first');
  });

  await step('attendance: "Trimite invitația" asks the whole team once; Vin / Poate / Nu pot, changeable; the leader is told; "Vin" starts confirmed on a position', async () => {
    const ev3 = (await api('POST', '/api/events', owner, { name: 'Invitație', eventDate: day(35) })).body.event;
    assert.strictEqual((await api('POST', `/api/events/${ev3.id}/attendance/send`, member)).status, 403, 'members do not invite');
    let got = await api('GET', `/api/events/${ev3.id}/assignments`, member);
    assert.deepStrictEqual([got.body.attendance.invitedCount, got.body.attendance.me], [0, null], 'not invited yet');
    const sent = await api('POST', `/api/events/${ev3.id}/attendance/send`, leader);
    const people = (await api('GET', '/api/team', owner)).body.users.filter((u) => u.active).length;
    assert.deepStrictEqual([sent.status, sent.body.invited.sent, sent.body.attendance.invitedCount], [200, people, people], 'everyone active');
    assert.strictEqual((await api('POST', `/api/events/${ev3.id}/attendance/send`, leader)).body.invited.sent, 0, 'once');
    const invitedRow = (await api('GET', '/api/notifications', member)).body.notifications.find((n) => n.kind === 'invited' && n.eventId === ev3.id);
    assert.ok(invitedRow && /Invitație: Invitație/.test(invitedRow.title), 'the member got the invitation');
    assert.strictEqual((await api('POST', `/api/events/${ev3.id}/attendance/respond`, member, { status: 'pending' })).status, 400);
    got = await api('POST', `/api/events/${ev3.id}/attendance/respond`, member, { status: 'maybe', note: 'Poate întârzii' });
    assert.deepStrictEqual([got.status, got.body.attendance.me.status, got.body.attendance.summary.maybe], [200, 'maybe', 1]);
    got = await api('POST', `/api/events/${ev3.id}/attendance/respond`, member, { status: 'accepted' });
    assert.strictEqual(got.body.attendance.me.status, 'accepted', 'changeable');
    await new Promise((r) => setTimeout(r, 100));
    const told = (await api('GET', '/api/notifications', leader)).body.notifications.filter((n) => n.kind === 'attendance' && n.eventId === ev3.id);
    assert.ok(told.length >= 2 && told.some((n) => /Membru: Vin/.test(n.title)), 'the leader hears each answer', JSON.stringify(told.map((n) => n.title)));
    assert.strictEqual((await api('POST', `/api/events/${ev3.id}/attendance/send`, leader, { reminder: true })).body.invited.sent, people - 1, 'a reminder: the ones without an answer');
    const others = (await api('GET', `/api/events/${ev3.id}/assignments`, operator)).body.attendance.rows.find((r) => r.status === 'accepted');
    assert.strictEqual(others.note, null, 'notes stay with the editors');
    // on a position: confirmed at once
    const voce = (await api('GET', '/api/positions', owner)).body.positions.find((p) => p.name === 'Voce').id;
    const memberId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.email === 'membru@x.ro').id;
    const put = await api('PUT', `/api/events/${ev3.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voce }] });
    assert.strictEqual(put.body.assignments[0].status, 'accepted');
    assert.strictEqual((await api('GET', '/api/home', member)).body.attendance === null || typeof (await api('GET', '/api/home', member)).body.attendance === 'object', true);
    await api('DELETE', `/api/events/${ev3.id}`, owner);
  });

  await step('assignments: owner / leader assign, others read, the assigned person answers; a copy carries the team; templates keep the "usual team"', async () => {
    const posList = (await api('GET', '/api/positions', owner)).body.positions;
    const voce = posList.find((p) => p.name === 'Voce').id;
    const chitara = posList.find((p) => p.name === 'Chitară').id;
    const me = (email) => (async () => (await api('GET', '/api/auth/me', await login(email))).body.user.id);
    const memberId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.email === 'membru@x.ro').id;
    const operatorId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.email === 'operator@x.ro').id;
    void me;
    const ev2 = (await api('POST', '/api/events', owner, { name: 'Programare', eventDate: day(28) })).body.event;
    for (const cookie of [operator, presenter, member]) {
      assert.strictEqual((await api('PUT', `/api/events/${ev2.id}/assignments`, cookie, { assignments: [] })).status, 403, 'assign: owner and leader only');
    }
    const put = await api('PUT', `/api/events/${ev2.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voce }, { userId: operatorId, positionId: chitara }] });
    assert.deepStrictEqual([put.status, put.body.assignments.length, put.body.summary, put.body.canAssign, Array.isArray(put.body.people)], [200, 2, { accepted: 0, pending: 0, unsent: 2, declined: 0, total: 2 }, true, true]);
    assert.strictEqual((await api('PUT', `/api/events/${ev2.id}/assignments`, leader, { assignments: [{ userId: 999, positionId: voce }] })).status, 400);
    // reading: everyone of the admin; a member sees no notes of others and no picker
    const asOp = await api('GET', `/api/events/${ev2.id}/assignments`, operator);
    assert.deepStrictEqual([asOp.status, asOp.body.canAssign, asOp.body.people], [200, false, undefined], 'the operator views only');
    const asMember = await api('GET', `/api/events/${ev2.id}/assignments`, member);
    assert.deepStrictEqual([asMember.body.me.length, asMember.body.me[0].positionName, asMember.body.me[0].status], [1, 'Voce', 'pending']);
    assert.strictEqual((await api('GET', `/api/events/${ev2.id}/assignments`, other)).status, 404, 'another admin');
    // answers: the assigned person only
    const mine = asMember.body.me[0];
    const theirs = asOp.body.me[0];
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/assignments/${theirs.id}/respond`, member, { status: 'accepted' })).status, 404, 'not my row');
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/assignments/${mine.id}/respond`, member, { status: 'maybe' })).status, 400);
    const declined = await api('POST', `/api/events/${ev2.id}/assignments/${mine.id}/respond`, member, { status: 'declined', note: 'Sunt plecat din oraș' });
    assert.deepStrictEqual([declined.status, declined.body.me[0].status, declined.body.me[0].note, declined.body.summary.declined], [200, 'declined', 'Sunt plecat din oraș', 1]);
    assert.strictEqual((await api('GET', `/api/events/${ev2.id}/assignments`, leader)).body.assignments.find((r) => r.id === mine.id).note, 'Sunt plecat din oraș', 'the leader reads the note');
    assert.strictEqual((await api('GET', `/api/events/${ev2.id}/assignments`, operator)).body.assignments.find((r) => r.id === mine.id).note, 'Sunt plecat din oraș', 'every event role reads the notes');
    const accepted = await api('POST', `/api/events/${ev2.id}/assignments/${theirs.id}/respond`, operator, { status: 'accepted', note: 'Vin mai târziu' });
    assert.strictEqual(accepted.body.summary.accepted, 1);
    assert.strictEqual((await api('GET', `/api/events/${ev2.id}/assignments`, member)).body.assignments.find((r) => r.id === theirs.id).note, null, 'a member sees no note of others');
    // the home card: my assignment on the next event
    const homeM = (await api('GET', '/api/home', member)).body;
    assert.ok(homeM.assignments.length === 0 || homeM.assignments[0].positionName, 'assignments are for the top event only');
    // "Trimite programarea": every pending, unsent row -> its person (a notification row; no push
    // or email on this server), then marked; a second send reaches nobody until a new row
    await api('PUT', `/api/events/${ev2.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voce }, { userId: operatorId, positionId: chitara }, { userId: memberId, positionId: chitara }] });
    const unreadBefore = (await api('GET', '/api/notifications/unread', member)).body.unread;
    const sent = await api('POST', `/api/events/${ev2.id}/assignments/send`, leader);
    assert.deepStrictEqual([sent.status, sent.body.sent, sent.body.assignments.filter((r) => r.notifiedAt).length], [200, { sent: 1, withoutPush: 1, emailed: 0 }, 1], 'only the new pending row counts; no push, no email here');
    assert.strictEqual((await api('GET', '/api/notifications/unread', member)).body.unread, unreadBefore + 1);
    const assignedRow = (await api('GET', '/api/notifications', member)).body.notifications.find((n) => n.kind === 'assigned' && n.eventId === ev2.id);
    assert.ok(assignedRow && /Ești programat: Chitară/.test(assignedRow.title) && /Programare/.test(assignedRow.body) && assignedRow.url === `/events/${ev2.id}?tab=team`, 'the "assigned" notification names the position and the event (its link opens the team tab)');
    assert.deepStrictEqual((await api('POST', `/api/events/${ev2.id}/assignments/send`, leader)).body.sent, { sent: 0, withoutPush: 0, emailed: 0 }, 're-sending reaches nobody new');
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/assignments/send`, operator)).status, 403);
    // one person ("Trimite" / "Retrimite" under the name): that pending row, sent before or not
    const one = (await api('GET', `/api/events/${ev2.id}/assignments`, leader)).body.assignments.find((r) => r.userId === memberId && r.positionId === chitara && r.status === 'pending');
    const again = await api('POST', `/api/events/${ev2.id}/assignments/send`, leader, { ids: [one.id] });
    assert.deepStrictEqual([again.status, again.body.sent.sent], [200, 1], 'a reminder to this one person');
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/assignments/send`, leader, { ids: ['x'] })).status, 400);
    assert.strictEqual((await api('POST', `/api/events/${ev2.id}/assignments/send`, leader, { ids: [999999] })).status, 409, 'not a pending row of this event');
    // a copy of the event carries the team as pending
    const copy = (await api('POST', '/api/events', owner, { name: 'Copie', eventDate: day(35), fromEventId: ev2.id })).body.event;
    const copied = (await api('GET', `/api/events/${copy.id}/assignments`, owner)).body.assignments;
    assert.deepStrictEqual([copied.length, copied.every((r) => r.status === 'pending' && !r.notifiedAt && !r.note)], [3, true]);
    assert.strictEqual((await api('POST', '/api/events', owner, { name: 'Din șablon', eventDate: day(42), fromTemplateId: ev2.id })).status, 201, 'fromTemplateId is ignored now');
    await api('DELETE', `/api/events/${copy.id}`, owner);
  });

  await step('unavailability: own ranges; owner / leader read everyone\'s, others not; the picker greys the person out on the event day', async () => {
    const added = await api('POST', '/api/me/unavailability', member, { dateFrom: day(28), dateTo: day(30), note: 'Plecat' });
    assert.deepStrictEqual([added.status, added.body.ranges.length, added.body.range.note], [201, 1, 'Plecat']);
    assert.strictEqual((await api('POST', '/api/me/unavailability', member, { dateFrom: day(32), dateTo: day(31) })).status, 400);
    assert.strictEqual((await api('GET', '/api/me/unavailability', member)).body.ranges.length, 1);
    assert.strictEqual((await api('GET', '/api/unavailability', member)).status, 403, 'members never see others\' ranges');
    assert.strictEqual((await api('GET', '/api/unavailability', operator)).status, 403);
    assert.strictEqual((await api('GET', '/api/unavailability', presenter)).status, 403);
    const all = await api('GET', '/api/unavailability', leader);
    const memberId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.email === 'membru@x.ro').id;
    assert.deepStrictEqual([all.status, all.body.byUser[String(memberId)].length], [200, 1]);
    assert.strictEqual((await api('GET', '/api/team', owner)).body.users.find((u) => u.id === memberId).unavailability.length, 1, 'Echipa carries the ranges');
    // the picker on an event in the period
    const evU = (await api('POST', '/api/events', owner, { name: 'În concediu', eventDate: day(29) })).body.event;
    const picker = (await api('GET', `/api/events/${evU.id}/assignments`, leader)).body.people.find((p) => p.id === memberId);
    assert.deepStrictEqual(picker.unavailable, { dateFrom: day(28), dateTo: day(30), note: 'Plecat' });
    const evFree = (await api('POST', '/api/events', owner, { name: 'Liber', eventDate: day(31) })).body.event;
    assert.strictEqual((await api('GET', `/api/events/${evFree.id}/assignments`, leader)).body.people.find((p) => p.id === memberId).unavailable, null);
    assert.strictEqual((await api('DELETE', `/api/me/unavailability/${added.body.range.id}`, leader)).status, 404, 'not theirs');
    assert.deepStrictEqual((await api('DELETE', `/api/me/unavailability/${added.body.range.id}`, member)).body.ranges, []);
    // a new range tells the schedulers (owner, leader; never the person), naming the events
    // the person is scheduled for in it; the same dates again: no second range, no second notice
    const voce = (await api('GET', '/api/positions', owner)).body.positions[0].id;
    await api('PUT', `/api/events/${evU.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voce }] });
    const notices = async (cookie) => (await api('GET', '/api/notifications', cookie)).body.notifications.filter((n) => n.kind === 'unavailable');
    const [o0, l0, m0] = [(await notices(owner)).length, (await notices(leader)).length, (await notices(member)).length];
    const again = await api('POST', '/api/me/unavailability', member, { dateFrom: day(28), dateTo: day(30) });
    assert.strictEqual(again.status, 201);
    await new Promise((r) => setTimeout(r, 100));
    const ownerNotice = (await notices(owner))[0];
    assert.deepStrictEqual([(await notices(owner)).length, (await notices(leader)).length, (await notices(member)).length], [o0 + 1, l0 + 1, m0], 'owner and leader told, not the person');
    const ro = (d) => d.split('-').reverse().join('.'); // "2026-11-01" -> "01.11.2026" (the notice's RO dates)
    assert.ok(ownerNotice.title === `Membru e indisponibil: ${ro(day(28))} – ${ro(day(30))}` && ownerNotice.body.includes(`În concediu (${ro(day(29))})`) && /^Programat la: /.test(ownerNotice.body) && /\/events\/\d+\/edit$/.test(ownerNotice.url), JSON.stringify(ownerNotice));
    const dup = await api('POST', '/api/me/unavailability', member, { dateFrom: day(28), dateTo: day(30) });
    assert.deepStrictEqual([dup.status, dup.body.ranges.length, dup.body.range.id], [201, 1, again.body.range.id], 'the same dates: the existing range');
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual((await notices(owner)).length, o0 + 1, 'no second notice');
    // the person's card (everyone): the reason of the unavailability, the coming events; an
    // assignment's note only for those who see notes; email / phone only for the owner
    const card = (await api('GET', `/api/team/directory/${memberId}`, operator)).body;
    assert.ok(card.user.unavailability.some((r) => r.dateFrom === day(28)), 'the ranges');
    assert.ok(card.upcoming.some((a) => a.eventId === evU.id && a.positionName), 'the coming events with the position');
    assert.ok(!('email' in card.user) && !('phone' in card.user), 'no email / phone for the team');
    const asOwner = (await api('GET', `/api/team/directory/${memberId}`, owner)).body;
    assert.strictEqual(asOwner.user.email, 'membru@x.ro', 'the owner sees the email');
    assert.strictEqual((await api('GET', '/api/team/directory/999999', member)).status, 404);
    assert.strictEqual((await api('GET', `/api/team/directory/${memberId}`, other)).status, 404, 'another church');
    await api('DELETE', `/api/me/unavailability/${again.body.range.id}`, member);
    await api('DELETE', `/api/events/${evU.id}`, owner);
    await api('DELETE', `/api/events/${evFree.id}`, owner);
  });

  await step('push disabled (no VAPID keys on this server): config says so, subscribing answers 503 pushDisabled, the list is empty', async () => {
    assert.deepStrictEqual((await api('GET', '/api/push/config', member)).body, { enabled: false, publicKey: null });
    const r = await api('POST', '/api/push/subscriptions', member, { subscription: { endpoint: 'https://push.test/x', keys: { p256dh: 'x', auth: 'y' } } });
    assert.deepStrictEqual([r.status, r.body.code], [503, 'pushDisabled']);
    assert.deepStrictEqual((await api('POST', '/api/push/test', member)).status, 503);
    assert.deepStrictEqual((await api('DELETE', '/api/push/subscriptions', member, { endpoint: 'https://push.test/x' })).body, { removed: false, subscriptions: [] });
    assert.strictEqual((await api('GET', '/api/push/config')).status, 401, 'signed in only');
  });

  await step('notifications: declined -> owner + leader; a setlist change -> the assigned members once per 10 min; live start -> live_started; unread / read / prefs; the reminder tick once', async () => {
    const posList = (await api('GET', '/api/positions', owner)).body.positions;
    const memberId = (await api('GET', '/api/team', owner)).body.users.find((u) => u.email === 'membru@x.ro').id;
    const voceId = posList.find((p) => p.name === 'Voce').id;
    const evN = (await api('POST', '/api/events', owner, { name: 'Notificări', eventDate: day(63), startTime: '10:00' })).body.event;
    await api('PUT', `/api/events/${evN.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voceId }] });
    const before = (await api('GET', '/api/notifications', member)).body;
    // taken off before being told: no "unassigned" notice (they never knew); told: one
    const unassigned = async () => (await api('GET', '/api/notifications', member)).body.notifications.filter((n) => n.kind === 'unassigned').length;
    const u0 = await unassigned();
    await api('PUT', `/api/events/${evN.id}/assignments`, leader, { assignments: [] });
    await new Promise((r) => setTimeout(r, 50));
    assert.strictEqual(await unassigned(), u0, 'not told yet: no notice');
    await api('PUT', `/api/events/${evN.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voceId }] });
    await api('POST', `/api/events/${evN.id}/assignments/send`, leader);
    await api('PUT', `/api/events/${evN.id}/assignments`, leader, { assignments: [] });
    await new Promise((r) => setTimeout(r, 50));
    const gone = (await api('GET', '/api/notifications', member)).body.notifications.find((n) => n.kind === 'unassigned');
    assert.ok(await unassigned() === u0 + 1 && /Nu mai ești programat: Voce/.test(gone.title), 'told, then taken off: one notice');
    await api('PUT', `/api/events/${evN.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voceId }] });
    const mine = (await api('GET', `/api/events/${evN.id}/assignments`, member)).body.me[0];
    // "Vin": the owner and the leader hear it too, never the operator
    await api('POST', `/api/events/${evN.id}/assignments/${mine.id}/respond`, member, { status: 'accepted' });
    await new Promise((r) => setTimeout(r, 50));
    assert.ok((await api('GET', '/api/notifications', leader)).body.notifications.some((n) => n.kind === 'accepted' && /Membru vine: Voce/.test(n.title) && n.url === `/events/${evN.id}/edit`), 'the leader hears who confirmed');
    assert.ok((await api('GET', '/api/notifications', owner)).body.notifications.some((n) => n.kind === 'accepted'), 'the owner too');
    assert.ok(!(await api('GET', '/api/notifications', operator)).body.notifications.some((n) => n.kind === 'accepted'), 'not the operator');
    await api('POST', `/api/events/${evN.id}/assignments/${mine.id}/respond`, member, { status: 'declined', note: 'Plecat' });
    const forLeader = (await api('GET', '/api/notifications', leader)).body;
    const forOwner = (await api('GET', '/api/notifications', owner)).body;
    assert.ok(forLeader.notifications.some((n) => n.kind === 'declined' && /Membru nu poate: Voce/.test(n.title) && /Plecat/.test(n.body)), 'the leader hears who declined, with the note');
    assert.ok(forOwner.notifications.some((n) => n.kind === 'declined'), 'the owner too');
    assert.ok(!(await api('GET', '/api/notifications', operator)).body.notifications.some((n) => n.kind === 'declined'), 'not the operator');
    // back to pending, then the Program changes: one notification, throttled
    await api('POST', `/api/events/${evN.id}/assignments/${mine.id}/respond`, member, { status: 'accepted' });
    await api('PUT', `/api/events/${evN.id}/items`, owner, { items: [{ type: 'verse', reference: 'Ps 1' }] });
    await api('PUT', `/api/events/${evN.id}/items`, owner, { items: [{ type: 'verse', reference: 'Ps 2' }] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    let list = (await api('GET', '/api/notifications', member)).body;
    assert.strictEqual(list.notifications.filter((n) => n.kind === 'setlist_changed' && n.eventId === evN.id).length, 1, 'two saves, one notification (10-minute throttle)');
    assert.ok(list.unread >= before.unread + 1);
    assert.deepStrictEqual((await api('GET', '/api/notifications/unread', member)).body, { unread: list.unread });
    // live start (from the home route): live_started to the assigned member
    assert.strictEqual((await api('POST', `/api/events/${evN.id}/start`, owner, {})).status, 200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    list = (await api('GET', '/api/notifications', member)).body;
    assert.ok(list.notifications.some((n) => n.kind === 'live_started' && n.eventId === evN.id && n.url === `/events/${evN.id}/follow`), 'live_started with the follow link');
    await api('POST', `/api/events/${evN.id}/end`, owner, {});
    // read
    const one = list.notifications[0].id;
    assert.deepStrictEqual((await api('POST', '/api/notifications/read', member, { ids: [one] })).body.changed, 1);
    assert.strictEqual((await api('POST', '/api/notifications/read', member, { all: true })).body.unread, 0);
    assert.strictEqual((await api('POST', '/api/notifications/read', member, {})).status, 400);
    // prefs: off means no row
    assert.strictEqual((await api('PUT', '/api/notifications/prefs', member, { setlist_changed: false })).body.prefs.setlist_changed, false);
    await api('PUT', `/api/events/${evN.id}/items`, owner, { items: [{ type: 'verse', reference: 'Ps 3' }] });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual((await api('GET', '/api/notifications/unread', member)).body.unread, 0, 'switched off: nothing new');
    await api('PUT', '/api/notifications/prefs', member, { setlist_changed: true });
    // the reminder tick (test hook): tomorrow's event at 18:00 church time, once
    const tz = (await api('GET', '/api/settings', owner)).body;
    void tz;
    const evT = (await api('POST', '/api/events', owner, { name: 'Mâine', eventDate: day(64), startTime: '10:00' })).body.event;
    await api('PUT', `/api/events/${evT.id}/assignments`, leader, { assignments: [{ userId: memberId, positionId: voceId }] });
    assert.strictEqual((await api('POST', '/api/notifications/tick', owner, { now: `${day(63)}T12:00:00Z` })).body.sent, 0, 'before 18:00 (Europe/Oslo): nothing');
    assert.strictEqual((await api('POST', '/api/notifications/tick', owner, { now: `${day(63)}T17:30:00Z` })).body.sent, 1, '18:30 church time: one reminder');
    assert.strictEqual((await api('POST', '/api/notifications/tick', owner, { now: `${day(63)}T17:31:00Z` })).body.sent, 0, 'the next minute: nothing (idempotent, as after a restart)');
    assert.ok((await api('GET', '/api/notifications', member)).body.notifications.some((n) => n.kind === 'reminder' && n.eventId === evT.id));
    for (const id of [evN.id, evT.id]) await api('DELETE', `/api/events/${id}`, owner);
  });

  await step('song proposals: members propose (limits), event roles decide; add -> the item appears (end / projector-only while live); notifications; finished -> 409', async () => {
    const evP = (await api('POST', '/api/events', owner, { name: 'Propuneri', eventDate: day(70), startTime: '10:00' })).body.event;
    await api('PUT', `/api/events/${evP.id}/items`, owner, { items: [{ type: 'song', songId: s1.id }] });
    const songs = [];
    for (let i = 0; i < 7; i++) songs.push((await api('POST', '/api/songs', owner, { title: `Propusă ${i}`, sections: [{ type: 'verse', content: 'x' }] })).body.song.id);
    const p1 = await api('POST', `/api/events/${evP.id}/proposals`, member, { songId: songs[0], note: 'Merge la final' });
    assert.deepStrictEqual([p1.status, p1.body.proposal.status, p1.body.proposal.note, p1.body.proposal.proposerName, p1.body.openCount, p1.body.canDecide], [201, 'open', 'Merge la final', undefined, 1, false]);
    assert.deepStrictEqual((await api('POST', `/api/events/${evP.id}/proposals`, operator, { songId: songs[0] })).status, 409, 'the same song again: one open proposal');
    for (let i = 1; i < 5; i++) assert.strictEqual((await api('POST', `/api/events/${evP.id}/proposals`, member, { songId: songs[i] })).status, 201);
    const sixth = await api('POST', `/api/events/${evP.id}/proposals`, member, { songId: songs[5] });
    assert.deepStrictEqual([sixth.status, sixth.body.code], [429, 'proposalLimit'], 'the sixth open proposal of a member');
    assert.strictEqual((await api('POST', `/api/events/${evP.id}/proposals`, member, { songId: 99999 })).status, 400);
    // reading: members their own, without names; event roles everything with names
    const asMember = (await api('GET', `/api/events/${evP.id}/proposals`, member)).body;
    assert.deepStrictEqual([asMember.proposals.length, asMember.proposals[0].proposerName, asMember.canDecide], [5, undefined, false]);
    const asLeader = (await api('GET', `/api/events/${evP.id}/proposals`, leader)).body;
    assert.deepStrictEqual([asLeader.proposals.length, asLeader.proposals.some((p) => p.proposerName === 'Membru'), asLeader.canDecide, asLeader.openCount], [5, true, true, 5]);
    assert.ok((await api('GET', '/api/notifications', leader)).body.notifications.some((n) => n.kind === 'proposal' && /Membru propune: Propusă 0/.test(n.title)), 'the event roles are notified');
    assert.ok((await api('GET', '/api/notifications', operator)).body.notifications.some((n) => n.kind === 'proposal'));
    // deciding: event roles only; add at the end of a planned event
    assert.strictEqual((await api('POST', `/api/events/${evP.id}/proposals/${p1.body.proposal.id}/add`, member, { target: 'setlist' })).status, 403, 'a member cannot decide');
    assert.strictEqual((await api('POST', `/api/events/${evP.id}/proposals/${p1.body.proposal.id}/add`, leader, { target: 'projector' })).status, 400, 'projector only while live');
    const added = await api('POST', `/api/events/${evP.id}/proposals/${p1.body.proposal.id}/add`, leader, { target: 'setlist', position: 'end' });
    assert.deepStrictEqual([added.status, added.body.proposal.status, added.body.proposal.addedTarget, added.body.openCount], [200, 'added', 'setlist', 4]);
    const items = (await api('GET', `/api/events/${evP.id}`, member)).body.items;
    assert.deepStrictEqual([items.length, items[1].songId, items[1].id === added.body.proposal.addedItemId], [2, songs[0], true], 'the song is the last item, visible to the team');
    assert.strictEqual((await api('POST', `/api/events/${evP.id}/proposals/${p1.body.proposal.id}/decline`, leader, {})).status, 409, 'decided once');
    assert.ok((await api('GET', '/api/notifications', member)).body.notifications.some((n) => n.kind === 'proposal_decided' && /Propusă 0/.test(n.title) && /adăugată în program/.test(n.body)), 'the proposer hears it was added');
    // decline with a note: the proposer sees it
    const p2 = asLeader.proposals.find((p) => p.songId === songs[1]);
    const declined = await api('POST', `/api/events/${evP.id}/proposals/${p2.id}/decline`, operator, { note: 'Duminica viitoare' });
    assert.deepStrictEqual([declined.status, declined.body.proposal.status, declined.body.proposal.decisionNote], [200, 'declined', 'Duminica viitoare']);
    assert.strictEqual((await api('GET', `/api/events/${evP.id}/proposals`, member)).body.proposals.find((p) => p.id === p2.id).decisionNote, 'Duminica viitoare');
    assert.ok((await api('GET', '/api/notifications', member)).body.notifications.some((n) => n.kind === 'proposal_decided' && /Nu a fost adăugată\. · Duminica viitoare/.test(n.body)));
    // live: the toast notice reaches the event roles' pages; "Doar pe proiector" -> a projector-only item the team never sees
    assert.strictEqual((await api('POST', `/api/events/${evP.id}/start`, owner, {})).status, 200);
    const leadP = await joined(leader, evP.id);
    const memberP = await joined(member, evP.id);
    const noticeP = next(leadP.socket, 'live:notice', (n) => n.type === 'proposal');
    let memberNotice = false;
    memberP.socket.on('live:notice', () => { memberNotice = true; });
    const p3 = await api('POST', `/api/events/${evP.id}/proposals`, member, { songId: songs[6], note: 'Acum' });
    const toast = await noticeP;
    assert.deepStrictEqual([toast.proposal.id, toast.proposal.songTitle, toast.by, toast.eventId], [p3.body.proposal.id, 'Propusă 6', 'Membru', evP.id], 'the toast payload');
    const projected = await api('POST', `/api/events/${evP.id}/proposals/${p3.body.proposal.id}/add`, leader, { target: 'projector', position: 'afterCurrent' });
    assert.deepStrictEqual([projected.status, projected.body.proposal.addedTarget], [200, 'projector']);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(!(await api('GET', `/api/events/${evP.id}`, member)).body.items.some((it) => it.songId === songs[6]), 'members never see the projector-only item');
    assert.ok((await api('GET', `/api/events/${evP.id}`, leader)).body.items.length >= 2);
    assert.strictEqual(memberNotice, false, 'team phones get no proposal toast');
    leadP.socket.close();
    memberP.socket.close();
    // finished: no more proposals
    await api('POST', `/api/events/${evP.id}/end`, owner, {});
    const closed = await api('POST', `/api/events/${evP.id}/proposals`, member, { songId: songs[5] });
    assert.deepStrictEqual([closed.status, closed.body.code], [409, 'eventFinished']);
    await api('DELETE', `/api/events/${evP.id}`, owner);
    for (const id of songs) await api('DELETE', `/api/songs/${id}`, owner);
  });

  await step('event photos: a member sends one to the operator (notified), sees only their own; an event role sees and settles it; limits; gone with the event', async () => {
    const ev = (await api('POST', '/api/events', owner, { name: 'Cu poză', eventDate: '2030-01-06', startTime: '10:00' })).body.event;
    const png = await require('sharp')({ create: { width: 40, height: 60, channels: 3, background: '#ffee55' } }).png().toBuffer();
    const image = `data:image/png;base64,${png.toString('base64')}`;
    const url = `/api/events/${ev.id}/photos`;
    const sent = await api('POST', url, member, { image, note: ' Lista pentru Cina ' });
    assert.deepStrictEqual([sent.status, sent.body.photo.note, sent.body.photo.done, sent.body.canSettle], [201, 'Lista pentru Cina', false, false]);
    const { id } = sent.body.photo;
    const note = (await api('GET', '/api/notifications', operator)).body.notifications.find((n) => n.kind === 'event_photo');
    assert.ok(note && note.url === `/events/${ev.id}?photo=${id}` && /Membru a trimis poza/.test(note.title), 'the operator is notified, with the link to the photo');
    assert.ok(!(await api('GET', '/api/notifications', leader)).body.notifications.some((n) => n.kind === 'event_photo'), 'only who runs the projector is notified');
    const own = await api('POST', url, leader, { image });
    assert.deepStrictEqual([(await api('GET', url, member)).body.photos.length, (await api('GET', url, operator)).body.photos.length], [1, 2], 'a member sees their own, an event role all');
    assert.strictEqual((await api('GET', `${url}/${own.body.photo.id}/image`, member)).status, 404, 'not somebody else\'s picture');
    assert.strictEqual((await api('GET', `${url}/${id}/image`, operator)).status, 200);
    assert.strictEqual((await api('PUT', `${url}/${id}`, member, { done: true })).status, 403);
    assert.strictEqual((await api('PUT', `${url}/${id}`, operator, { done: true })).body.photos.find((p) => p.id === id).done, true);
    assert.strictEqual((await api('PUT', `${url}/${id}`, operator, { done: false })).body.photos.find((p) => p.id === id).done, false, 'undone');
    assert.strictEqual((await api('POST', url, member, { image: 'data:image/png;base64,AAAA' })).status, 400, 'not a picture');
    for (let i = 0; i < 4; i++) assert.strictEqual((await api('POST', url, member, { image })).status, 201);
    assert.strictEqual((await api('POST', url, member, { image })).body.code, 'photoLimit', 'the sixth open photo of a person');
    const folder = path.join(dataDir, 'uploads', 'admin-1', 'events');
    assert.strictEqual(fs.readdirSync(folder).length, 6);
    await api('DELETE', `/api/events/${ev.id}`, owner);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(fs.readdirSync(folder).length, 0, 'the files go with the event');
  });

  await step('event log: who started it and who did what, for the owner only; a verse is no line, another song is; repeats are one; gone with the event', async () => {
    const song = (await api('POST', '/api/songs', owner, { title: 'Din registru', sections: [{ type: 'verse', content: 'Unu' }, { type: 'chorus', content: 'Doi' }] })).body.song.id;
    const evL = (await api('POST', '/api/events', owner, { name: 'Cu registru', eventDate: day(3), startTime: '10:00' })).body.event;
    const url = `/api/events/${evL.id}/log`;
    const log = async () => (await api('GET', url, owner)).body;
    const lines = async () => (await log()).entries.reverse().map((e) => [e.name, e.action, ...(e.detail ? [e.detail] : [])]);
    const ownerName = (await api('GET', '/api/auth/me', owner)).body.user.name;
    for (const other of [leader, operator, member]) assert.strictEqual((await api('GET', url, other)).status, 403, 'the owner only');
    const put = (items) => api('PUT', `/api/events/${evL.id}/items`, leader, { items });
    await put([{ type: 'song', songId: song }, { type: 'prayer', body: 'Pentru bolnavi' }, { type: 'verse', reference: 'Psalmul 23' }]);
    const items = (await api('GET', `/api/events/${evL.id}`, leader)).body.items;
    const same = (it) => ({ id: it.id, type: it.type, songId: it.songId, title: it.title, body: it.body, reference: it.reference, transpose: it.transpose });
    await put(items.map(same)); // nothing changed: no line
    await put([same(items[2]), { ...same(items[0]), transpose: 2 }]);
    await api('PUT', `/api/events/${evL.id}`, leader, { name: 'Cu registru', eventDate: day(3), startTime: '11:00' });
    const leaderName = (await api('GET', '/api/auth/me', leader)).body.user.name;
    assert.deepStrictEqual(await lines(), [
      [ownerName, 'created'],
      [leaderName, 'itemsAdded', { items: ['Din registru', { type: 'prayer' }, 'Psalmul 23'] }],
      [leaderName, 'itemsRemoved', { items: [{ type: 'prayer' }] }],
      [leaderName, 'itemsEdited', { items: ['Din registru'] }],
      [leaderName, 'itemsMoved'],
      [leaderName, 'details', { fields: ['startTime'] }],
    ]);
    assert.strictEqual((await log()).started, null, 'not started yet');
    const from = (await lines()).length;
    const op = await joined(operator, evL.id);
    const say = async (cmd) => { const r = await emit(op.socket, 'live:command', { eventId: evL.id, ...cmd }); assert.ok(r.ok, JSON.stringify([cmd, r])); };
    await say({ type: 'event.start' });
    await say({ type: 'projector.goto', itemId: items[0].id, step: 0 });
    await say({ type: 'projector.next' }); // its first section: no line
    await say({ type: 'projector.next' });
    await say({ type: 'projector.source', source: 'black' });
    await say({ type: 'clock.set', show: true, scale: 1.2 });
    await say({ type: 'clock.set', scale: 1.4 });
    await say({ type: 'operator.addItem', target: 'projector', item: { type: 'announcement', title: 'Agapă' } });
    await say({ type: 'event.end' });
    op.socket.close();
    const operatorName = (await api('GET', '/api/auth/me', operator)).body.user.name;
    const after = (await lines()).slice(from);
    assert.ok(after.every((l) => l[0] === operatorName));
    assert.deepStrictEqual(after.map((l) => l.slice(1)), [
      ['start'], ['projectorAt', { items: ['Din registru'] }], ['projectorSource', { source: 'black' }], ['projectorSettings', { what: 'clock' }],
      ['itemsAddedProjector', { items: ['Agapă'] }], ['end'],
    ]);
    assert.strictEqual((await log()).started.name, operatorName);
    await api('DELETE', `/api/events/${evL.id}`, owner);
    assert.strictEqual((await api('GET', url, owner)).status, 404, 'gone with the event');
    await api('DELETE', `/api/songs/${song}`, owner);
  });

  await step('view as: an owner sees the app as member / operator / leader (every guard follows), back restores all; a leader cannot', async () => {
    const viewAs = (cookie, role) => api('PUT', '/api/me/view-as', cookie, { role });
    const page = (url, cookie) => fetch(base() + url, { headers: { Cookie: cookie }, redirect: 'manual' }).then((r) => r.status);
    assert.strictEqual((await viewAs(leader, 'member')).status, 403, 'only an owner');
    assert.strictEqual((await viewAs(owner, 'owner')).status, 400, 'not a view-as role');
    assert.strictEqual((await viewAs(owner, 'presenter')).status, 400, 'a page, not a role');
    assert.strictEqual((await viewAs(owner, 'custom:1')).status, 400, 'custom roles are gone');
    assert.strictEqual((await viewAs(owner, 'member')).status, 200);
    let me = (await api('GET', '/api/auth/me', owner)).body;
    assert.deepStrictEqual([me.user.role, me.user.realRole, me.user.viewAs, me.platformOwner], ['member', 'owner', 'member', false], 'the effective role is member');
    assert.strictEqual((await api('POST', '/api/events', owner, { name: 'X', eventDate: day(6) })).status, 403, 'member: no event writes');
    assert.strictEqual((await api('GET', '/api/team', owner)).status, 403, 'member: no team');
    assert.strictEqual((await api('GET', '/api/platform/admins', owner)).status, 403, 'platform routes refuse while viewing as');
    assert.strictEqual(await page(`/events/${ev.id}/edit`, owner), 302, 'member: the editor page redirects');
    assert.strictEqual(await page('/settings', owner), 302);
    const asMember = await joined(owner, ev.id);
    assert.strictEqual((await emit(asMember.socket, 'live:command', { eventId: ev.id, type: 'worship.next' })).code, 'forbidden', 'sockets follow the effective role');
    assert.strictEqual(asMember.state.items, undefined, 'a member snapshot: no operator items');
    asMember.socket.close();
    // operator: the console and the projector; leader: no projector
    assert.strictEqual((await viewAs(owner, 'operator')).status, 200);
    assert.strictEqual(await page(`/events/${ev.id}/operator`, owner), 200, 'operator: the console opens');
    assert.strictEqual((await api('POST', '/api/screens/auto-claim', owner, { name: 'Ca operator' })).status, 201, 'operator: opens the projector');
    assert.strictEqual((await api('GET', '/api/platform/admins', owner)).status, 403);
    assert.strictEqual((await viewAs(owner, 'leader')).status, 200);
    assert.strictEqual((await api('POST', '/api/screens/auto-claim', owner, { name: 'Ca lider' })).status, 403, 'leader: no projector');
    assert.strictEqual(await page('/screens', owner), 302);
    assert.strictEqual(await page(`/events/${ev.id}/live`, owner), 200);
    // back: everything restored
    assert.strictEqual((await viewAs(owner, null)).status, 200);
    me = (await api('GET', '/api/auth/me', owner)).body;
    assert.deepStrictEqual([me.user.role, me.user.viewAs, me.platformOwner], ['owner', null, true]);
    assert.strictEqual((await api('GET', '/api/team', owner)).status, 200);
    assert.strictEqual((await api('GET', '/api/platform/admins', owner)).status, 200);
    // a password change clears it
    await viewAs(owner, 'member');
    assert.strictEqual((await api('POST', '/api/me/password', owner, { current: PASSWORD, password: `${PASSWORD}-x` })).status, 200);
    assert.strictEqual((await api('GET', '/api/auth/me', owner)).body.user.viewAs, null, 'cleared by the password change');
    assert.strictEqual((await api('POST', '/api/me/password', owner, { current: `${PASSWORD}-x`, password: PASSWORD })).status, 200);
  });

  await step('guides: everyone reads, the guides right writes (leader yes, operator no); steps / problems / order; a photo resized to WebP, served to the church only', async () => {
    assert.strictEqual((await api('POST', '/api/guides', operator, { title: 'X' })).status, 403, 'the operator has no guides right');
    assert.strictEqual((await api('POST', '/api/guides', leader, { title: '' })).status, 400);
    const sunet = (await api('GET', '/api/positions', owner)).body.positions[0].id;
    const made = await api('POST', '/api/guides', leader, { title: 'Pornirea sunetului', emoji: '🎚️', positionIds: [sunet] });
    assert.strictEqual(made.status, 201);
    const gid = made.body.guide.id;
    const s1 = (await api('POST', `/api/guides/${gid}/items`, leader, { kind: 'step', title: 'Pornește prelungitorul' })).body.item;
    const s2 = (await api('POST', `/api/guides/${gid}/items`, leader, { kind: 'step', title: 'Pornește mixerul' })).body.item;
    await api('POST', `/api/guides/${gid}/items`, leader, { kind: 'problem', title: 'Nu se aude', body: 'Bateria.' });
    assert.strictEqual((await api('PUT', `/api/guides/${gid}/order`, leader, { kind: 'step', ids: [s2.id, s1.id] })).status, 200);
    const read = (await api('GET', `/api/guides/${gid}`, member)).body;
    assert.deepStrictEqual([read.canEdit, read.items.map((i) => i.title)], [false, ['Pornește mixerul', 'Pornește prelungitorul', 'Nu se aude']], 'a member reads, in the new order');
    assert.strictEqual((await api('PUT', `/api/guides/${gid}/items/${s1.id}`, member, { title: 'y' })).status, 403);
    assert.strictEqual((await api('GET', `/api/guides/${gid}`, other)).status, 404, 'another church');
    // a photo: the raw body
    const sharp = require('sharp');
    const png = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#336699' } }).png().toBuffer();
    const put = await fetch(`${base()}/api/guides/${gid}/items/${s1.id}/image`, { method: 'PUT', headers: { Cookie: leader, 'Content-Type': 'image/png' }, body: png });
    const putBody = await put.json();
    assert.strictEqual(put.status, 200, JSON.stringify(putBody));
    const img = putBody.item.image;
    const got = await fetch(base() + img, { headers: { Cookie: member } });
    assert.deepStrictEqual([got.status, got.headers.get('content-type')], [200, 'image/webp']);
    assert.strictEqual((await fetch(base() + img, { headers: { Cookie: other } })).status, 404, 'not to another church');
    const bad = await fetch(`${base()}/api/guides/${gid}/items/${s1.id}/image`, { method: 'PUT', headers: { Cookie: leader, 'Content-Type': 'image/png' }, body: Buffer.from('nope') });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual((await api('DELETE', `/api/guides/${gid}`, leader)).status, 200);
    assert.strictEqual((await fetch(base() + img, { headers: { Cookie: member } })).status, 404, 'the photo goes with the guide');
  });

  await step('TEAM-ROLES-03 a role with its ticks: every guard (API, pages, sockets) follows them at once; the page an event opens on is the person\'s own; why someone is away is not for everyone', async () => {
    const page = (url, cookie) => fetch(base() + url, { headers: { Cookie: cookie }, redirect: 'manual' }).then((r) => r.status);
    const users = async () => (await api('GET', '/api/team', owner)).body.users;
    const memberId = (await users()).find((u) => u.email === 'membru@x.ro').id;
    const meOf = async () => (await api('GET', '/api/auth/me', member)).body.user;
    const give = (body) => api('PATCH', `/api/team/${memberId}`, owner, body);
    assert.strictEqual((await api('GET', '/api/roles', owner)).status, 404, 'no role editor any more');
    assert.strictEqual((await give({ role: 'owner' })).status, 400, 'Owner comes from the church account');
    assert.strictEqual((await give({ role: 'operator', duties: ['root'] })).status, 400);
    // live without the projector
    assert.deepStrictEqual((await give({ role: 'operator', duties: ['live', 'songs'] })).body.user.duties, ['songs', 'live']);
    let me = await meOf();
    assert.deepStrictEqual([me.teamRole, me.duties, me.role, me.perms, me.liveRole], ['operator', ['songs', 'live'], 'presenter', ['library', 'events', 'media', 'live'], 'presenter']);
    const evR = (await api('POST', '/api/events', member, { name: 'Roluri', eventDate: day(7) })).body.event;
    assert.ok(evR && evR.id, 'events: yes');
    assert.strictEqual(await page(`/events/${evR.id}/live`, member), 200);
    assert.strictEqual((await api('GET', '/api/screens', member)).status, 403, 'screens: no');
    assert.strictEqual((await api('GET', '/api/team', member)).status, 403, 'the team stays the owner\'s');
    const room = await joined(member, evR.id);
    assert.strictEqual((await emit(room.socket, 'live:command', { eventId: evR.id, type: 'event.start' })).code, 'forbidden', 'the start is the projector\'s');
    assert.strictEqual((await emit(room.socket, 'live:command', { eventId: evR.id, type: 'item.mark', itemId: 1, done: true })).code, 'badPosition', 'live commands reach the store');
    // their own page: big lyrics yes, the console only with the projector
    assert.strictEqual((await api('PUT', '/api/me/live-page', member, { page: 'operator' })).status, 403);
    assert.strictEqual((await api('PUT', '/api/me/live-page', member, { page: 'member' })).status, 400);
    assert.strictEqual((await api('PUT', '/api/me/live-page', member, { page: 'leader' })).status, 200);
    assert.strictEqual((await api('PUT', '/api/me/live-page', owner, { page: 'leader' })).status, 403, 'the owner opens the live page');
    await give({ role: 'leader', duties: ['team', 'projector'] });
    me = await meOf();
    assert.deepStrictEqual([me.teamRole, me.duties, me.role, me.liveRole], ['leader', ['live', 'projector', 'team'], 'leader', 'operator'], 'the projector brings live; the chosen page stays');
    assert.strictEqual((await api('GET', '/api/screens', member)).status, 200, 'screens: yes, at once');
    assert.strictEqual((await api('POST', '/api/songs', member, { title: 'X', sections: [{ type: 'verse', content: 'a' }] })).status, 403, 'songs: no');
    assert.strictEqual((await api('GET', '/api/unavailability', member)).status, 200, 'the team tick schedules');
    room.socket.close();
    // only the Sunday school's songs
    await give({ role: 'operator', duties: ['school'] });
    const school = await api('POST', '/api/songs', member, { title: 'Școala', sections: [{ type: 'verse', content: 'x' }] });
    assert.strictEqual(school.body.song.collection, 'school');
    await api('DELETE', `/api/songs/${school.body.song.id}`, member);
    // why someone is away: themselves, the owner, the team tick
    const away = await api('POST', '/api/me/unavailability', presenter, { dateFrom: day(20), note: 'Motiv privat' });
    assert.strictEqual(away.status, 201, JSON.stringify(away.body));
    const reason = async (cookie) => {
      const listed = (await api('GET', '/api/team/directory', cookie)).body.users.find((u) => u.unavailability.some((x) => x.dateFrom === day(20)));
      const card = (await api('GET', `/api/team/directory/${listed.id}`, cookie)).body.user.unavailability.find((x) => x.dateFrom === day(20));
      return [listed.unavailability.find((x) => x.dateFrom === day(20)).note, card.note];
    };
    assert.deepStrictEqual(await reason(member), [null, null], 'not for everyone');
    for (const cookie of [presenter, owner, leader]) assert.deepStrictEqual(await reason(cookie), ['Motiv privat', 'Motiv privat']);
    await api('DELETE', `/api/me/unavailability/${away.body.range ? away.body.range.id : away.body.id}`, presenter);
    // back to a member: nothing ticked
    assert.deepStrictEqual((await give({ role: 'member', duties: ['live'] })).body.user.duties, []);
    me = await meOf();
    assert.deepStrictEqual([me.teamRole, me.role, me.perms], ['member', 'member', []]);
    await api('DELETE', `/api/events/${evR.id}`, owner);
  });

  await step('platform: its owner creates and manages churches; everyone else 403', async () => {
    const other2 = await login('alt@x.ro'); // admin 2's owner: an ordinary church
    for (const cookie of [other2, leader, member]) assert.strictEqual((await api('GET', '/api/platform/admins', cookie)).status, 403);
    assert.strictEqual((await api('POST', '/api/platform/admins', other2, { name: 'X', ownerName: 'X', ownerEmail: 'x@x.ro' })).status, 403);
    let list = (await api('GET', '/api/platform/admins', owner)).body.admins;
    assert.deepStrictEqual(list.map((a) => [a.id, a.platform, a.active]), [[1, true, true], [2, false, true]]);
    assert.ok(list[0].songs >= 2 && list[0].events >= 1 && list[0].users >= 4 && list[0].lastActivityAt > 0, JSON.stringify(list[0]));
    // create: validation, then a church with its owner and a temporary password (once)
    assert.strictEqual((await api('POST', '/api/platform/admins', owner, { name: '', ownerName: 'Ion', ownerEmail: 'ion.nou@x.ro' })).status, 400);
    assert.strictEqual((await api('POST', '/api/platform/admins', owner, { name: 'Nouă', ownerName: 'Ion', ownerEmail: 'ALT@x.ro' })).status, 409, 'emails are global');
    const created = await api('POST', '/api/platform/admins', owner, { name: 'Biserica Nouă', ownerName: 'Ion Nou', ownerEmail: 'Ion.Nou@x.ro' });
    assert.strictEqual(created.status, 201, JSON.stringify(created.body));
    const temp = created.body.temporaryPassword;
    const newId = created.body.admin.id;
    assert.deepStrictEqual([created.body.admin.name, created.body.admin.ownerEmail, created.body.admin.users, created.body.admin.songs], ['Biserica Nouă', 'ion.nou@x.ro', 1, 0]);
    let fresh = await login('ion.nou@x.ro', temp);
    assert.strictEqual((await api('GET', '/api/songs', fresh)).body.code, 'mustChangePassword');
    assert.strictEqual((await api('POST', '/api/me/password', fresh, { current: temp, password: 'parola-noua-9' })).status, 200);
    fresh = await login('ion.nou@x.ro', 'parola-noua-9');
    assert.deepStrictEqual((await api('GET', '/api/songs', fresh)).body.songs, [], 'an empty library');
    assert.strictEqual((await api('GET', '/api/events', fresh)).body.events.length, 0, 'no other church\'s events');
    const set = (await api('GET', '/api/settings', fresh)).body;
    assert.deepStrictEqual([set.chordNotationDefault, set.themeDefault, set.logo], ['letters', 'dark', null], 'default settings');
    await api('POST', '/api/songs', fresh, { title: 'Doar a lor', sections: [{ type: 'verse', content: 'x' }] });
    assert.ok(!(await api('GET', '/api/songs', owner)).body.songs.some((x) => x.title === 'Doar a lor'), 'the platform owner does not see their songs');
    // quota override
    let r = await api('PATCH', `/api/platform/admins/${newId}`, owner, { mediaMaxMb: 5 });
    assert.deepStrictEqual([r.status, r.body.admin.mediaMaxBytes, r.body.admin.mediaMaxOverride], [200, 5 * 1024 * 1024, true]);
    assert.strictEqual((await api('GET', '/api/media', fresh)).body.maxAdminBytes, 5 * 1024 * 1024);
    assert.strictEqual((await api('PATCH', `/api/platform/admins/${newId}`, owner, { mediaMaxMb: 0 })).status, 400);
    r = await api('PATCH', `/api/platform/admins/${newId}`, owner, { mediaMaxMb: null });
    assert.strictEqual(r.body.admin.mediaMaxOverride, false);
    // deactivate admin 2: its users get 401 and cannot log in, its screen is dropped and waits
    assert.strictEqual((await api('POST', '/api/platform/admins/1/deactivate', owner)).status, 403, 'not the platform church');
    assert.strictEqual((await api('POST', '/api/platform/admins/999/deactivate', owner)).status, 404);
    const otherScreenToken = (await pairScreen(other2, 'Proiector 2')).token;
    const s2 = connectScreen(otherScreenToken);
    await frameWhere(s2, () => true);
    const liveSocket = connect(other2);
    await next(liveSocket, 'connect');
    const suspended = next(s2, 'screen:suspended');
    const dropped = next(liveSocket, 'disconnect');
    r = await api('POST', '/api/platform/admins/2/deactivate', owner);
    assert.deepStrictEqual([r.status, r.body.admin.active], [200, false]);
    await suspended;
    await dropped;
    assert.strictEqual((await api('GET', '/api/auth/me', other2)).status, 401);
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'alt@x.ro', password: PASSWORD })).status, 401);
    assert.strictEqual((await api('GET', '/api/screen/me', null, undefined, { 'X-Screen-Token': otherScreenToken })).status, 423, 'the screen keeps its token');
    const again = connectScreen(otherScreenToken);
    assert.strictEqual((await next(again, 'connect_error')).message, 'suspended');
    // reactivate: back
    r = await api('POST', '/api/platform/admins/2/reactivate', owner);
    assert.deepStrictEqual([r.status, r.body.admin.active], [200, true]);
    const back = await login('alt@x.ro');
    assert.strictEqual((await api('GET', '/api/auth/me', back)).status, 200);
    await frameWhere(connectScreen(otherScreenToken), () => true);
    // a new temporary password for a church's owner
    r = await api('POST', `/api/platform/admins/${newId}/reset-owner-password`, owner);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await api('GET', '/api/auth/me', fresh)).status, 401, 'their sessions end');
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'ion.nou@x.ro', password: 'parola-noua-9' })).status, 401);
    assert.strictEqual((await api('GET', '/api/songs', await login('ion.nou@x.ro', r.body.temporaryPassword))).body.code, 'mustChangePassword');
    // at most 10 new churches an hour
    const codes = [];
    for (let i = 0; i < 10; i++) codes.push((await api('POST', '/api/platform/admins', owner, { name: `B${i}`, ownerName: 'O', ownerEmail: `o${i}@b.ro` })).status);
    assert.deepStrictEqual(codes, [201, 201, 201, 201, 201, 201, 201, 201, 201, 429]);
    list = (await api('GET', '/api/platform/admins', owner)).body.admins;
    assert.strictEqual(list.length, 12);
  });

  await step('platform: deleting a church - only deactivated, the exact name, pending -> cancel, the sweep purges (final zip), others 403', async () => {
    const list = (await api('GET', '/api/platform/admins', owner)).body.admins;
    const b0 = list.find((a) => a.name === 'B0');
    const del = (id, body, cookie = owner) => api('POST', `/api/platform/admins/${id}/delete`, cookie, body);
    assert.strictEqual((await del(b0.id, { confirmName: 'B0' }, leader)).status, 403, 'not the platform owner');
    assert.strictEqual((await del(1, { confirmName: 'Biserica' })).status, 403, 'never the platform church');
    assert.strictEqual((await del(b0.id, { confirmName: 'B0' })).status, 409, 'active: deactivate first');
    assert.strictEqual((await api('POST', `/api/platform/admins/${b0.id}/deactivate`, owner)).status, 200);
    assert.strictEqual((await del(b0.id, { confirmName: 'b0' })).status, 409, 'the exact name');
    assert.strictEqual((await del(b0.id, {})).status, 409);
    const t0 = Date.now();
    let r = await del(b0.id, { confirmName: 'B0' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const week = 7 * 24 * 60 * 60 * 1000;
    assert.ok(Math.abs(r.body.admin.deleteAt - (t0 + week)) < 5000, `deleteAt = now + 7 days (${r.body.admin.deleteAt})`);
    assert.strictEqual((await api('GET', '/api/platform/admins', owner)).body.admins.find((a) => a.id === b0.id).deleteAt, r.body.admin.deleteAt, 'pending in the list');
    r = await api('POST', `/api/platform/admins/${b0.id}/cancel-delete`, owner);
    assert.deepStrictEqual([r.status, r.body.admin.deleteAt], [200, null]);
    assert.strictEqual((await api('POST', `/api/platform/admins/${b0.id}/cancel-delete`, owner)).status, 409, 'nothing pending');
    assert.strictEqual((await del(b0.id, { confirmName: 'B0' })).status, 200);
    // the sweep: nothing due now; as if 8 days later (the test hook) the church is purged
    r = await api('POST', '/api/platform/deletions/sweep', owner, {});
    assert.deepStrictEqual([r.status, r.body.purged], [200, []]);
    const later = t0 + 8 * 24 * 60 * 60 * 1000;
    r = await api('POST', '/api/platform/deletions/sweep', owner, { now: later });
    assert.deepStrictEqual([r.status, r.body.purged, r.body.failed], [200, [b0.id], []], JSON.stringify(r.body));
    assert.strictEqual((await api('GET', `/api/platform/admins/${b0.id}`, owner)).status, 404, 'gone');
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'o0@b.ro', password: PASSWORD })).status, 401);
    const after = (await api('GET', '/api/platform/admins', owner)).body.admins;
    assert.deepStrictEqual([after.length, after.some((a) => a.id === b0.id), after.some((a) => a.id === 2)], [list.length - 1, false, true], 'the other churches stay');
    assert.strictEqual((await api('GET', '/api/platform/admins/2', owner)).status, 200);
    const zip = path.join(dataDir, 'deleted', `${b0.id}-${new Date(later).toISOString().slice(0, 10)}.zip`);
    assert.ok(fs.existsSync(zip) && fs.statSync(zip).size > 100, `the final backup ${zip}`);
    assert.strictEqual((await api('POST', '/api/platform/deletions/sweep', leader, {})).status, 403);
  });

  await step('platform: one church - detail (counts, never content), its team, its screens; others 403', async () => {
    const other2 = await login('alt@x.ro'); // church 2's owner
    const B = 2;
    // detail: counts and settings; no song / event / media names anywhere in the body
    const d = await api('GET', `/api/platform/admins/${B}`, owner);
    assert.strictEqual(d.status, 200, JSON.stringify(d.body));
    const a = d.body.admin;
    assert.deepStrictEqual([a.id, a.name, a.active, a.platform, a.usage.usersByRole.owner], [B, 'Alta', true, false, 1]);
    const evTotal = a.usage.eventsByStatus.finished + a.usage.eventsByStatus.live + a.usage.eventsByStatus.planned;
    assert.strictEqual(evTotal, a.events, 'events by status add up');
    assert.ok(a.usage.songs >= 1 && a.usage.screens >= 1 && a.usage.mediaFiles >= 0 && Number.isInteger(a.usage.screensOnline) && a.usage.screensOnline <= a.usage.screens, JSON.stringify(a.usage));
    assert.deepStrictEqual([a.settings.timezone, a.settings.themeDefault, a.settings.chordNotationDefault, a.settings.service.time], ['Europe/Oslo', 'dark', 'letters', '18:30']);
    assert.deepStrictEqual(Object.keys(a.backup).sort(), ['lastAt', 'lastBytes']);
    const text = JSON.stringify(d.body);
    for (const secret of ['Cânt', 'Șters', 'Ps 91', 'password_hash']) assert.ok(!text.includes(secret), `no content: ${secret}`);
    assert.strictEqual((await api('GET', '/api/platform/admins/999', owner)).status, 404);
    // its team: create (temp password once), rename / role, deactivate / reactivate, reset
    let users = (await api('GET', `/api/platform/admins/${B}/users`, owner)).body.users;
    assert.deepStrictEqual(users.map((u) => u.role), ['owner']);
    assert.ok(users.every((u) => u.password_hash === undefined && u.passwordHash === undefined));
    const created = await api('POST', `/api/platform/admins/${B}/users`, owner, { name: 'Vasile', email: 'Vasile@B.ro', role: 'leader' });
    assert.strictEqual(created.status, 201, JSON.stringify(created.body));
    const vasile = created.body.user;
    assert.deepStrictEqual([vasile.email, vasile.role, vasile.mustChangePassword], ['vasile@b.ro', 'leader', true]);
    assert.strictEqual((await api('POST', `/api/platform/admins/${B}/users`, owner, { name: 'Dublu', email: 'vasile@b.ro', role: 'member' })).status, 409);
    assert.strictEqual((await api('POST', `/api/platform/admins/${B}/users`, owner, { name: 'X', email: 'x@b.ro', role: 'owner' })).status, 400, 'never a second owner');
    assert.ok((await api('GET', '/api/team', other2)).body.users.some((u) => u.email === 'vasile@b.ro'), "B's owner sees the new user in /team");
    let vs = await login('vasile@b.ro', created.body.temporaryPassword);
    assert.strictEqual((await api('GET', '/api/songs', vs)).body.code, 'mustChangePassword');
    await api('POST', '/api/me/password', vs, { current: created.body.temporaryPassword, password: 'parola-vasile-1' });
    vs = await login('vasile@b.ro', 'parola-vasile-1');
    assert.strictEqual((await api('GET', '/api/auth/me', vs)).status, 200);
    let r = await api('PATCH', `/api/platform/admins/${B}/users/${vasile.id}`, owner, { name: 'Vasile P.', role: 'operator' });
    assert.deepStrictEqual([r.status, r.body.user.name, r.body.user.role], [200, 'Vasile P.', 'operator']);
    r = await api('POST', `/api/platform/admins/${B}/users/${vasile.id}/reset-password`, owner);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await api('GET', '/api/auth/me', vs)).status, 401, 'old sessions gone');
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'vasile@b.ro', password: 'parola-vasile-1' })).status, 401);
    assert.strictEqual((await api('GET', '/api/songs', await login('vasile@b.ro', r.body.temporaryPassword))).body.code, 'mustChangePassword');
    r = await api('POST', `/api/platform/admins/${B}/users/${vasile.id}/deactivate`, owner);
    assert.deepStrictEqual([r.status, r.body.user.active], [200, false]);
    assert.strictEqual((await api('POST', '/api/auth/login', null, { email: 'vasile@b.ro', password: r.body.temporaryPassword || 'x' })).status, 401);
    r = await api('POST', `/api/platform/admins/${B}/users/${vasile.id}/reactivate`, owner);
    assert.deepStrictEqual([r.status, r.body.user.active], [200, true]);
    const ownerB = users[0];
    for (const action of ['deactivate', 'reactivate', 'reset-password']) assert.strictEqual((await api('POST', `/api/platform/admins/${B}/users/${ownerB.id}/${action}`, owner)).status, 403, `the church's owner: ${action} only through the church`);
    assert.strictEqual((await api('PATCH', `/api/platform/admins/${B}/users/${ownerB.id}`, owner, { role: 'member' })).status, 403);
    assert.strictEqual((await api('GET', `/api/platform/admins/1/users/`, owner)).status, 200);
    assert.strictEqual((await api('POST', `/api/platform/admins/1/users/${vasile.id}/deactivate`, owner)).status, 404, 'a user of another church does not exist here');
    // its screens: list with online, revoke -> the screen is dropped
    const paired = await pairScreen(other2, 'Ecran B');
    const bScreen = connectScreen(paired.token);
    await frameWhere(bScreen, () => true);
    let sc = (await api('GET', `/api/platform/admins/${B}/screens`, owner)).body.screens;
    const mine = sc.find((x) => x.name === 'Ecran B');
    assert.ok(mine && mine.online === true && mine.lastSeenAt, JSON.stringify(sc));
    const dropped = next(bScreen, 'screen:revoked');
    assert.strictEqual((await api('POST', `/api/platform/admins/${B}/screens/${mine.id}/revoke`, owner)).status, 200);
    await dropped;
    assert.strictEqual((await api('GET', '/api/screen/me', null, undefined, { 'X-Screen-Token': paired.token })).status, 401, 'the token is dead');
    assert.strictEqual((await api('POST', `/api/platform/admins/${B}/screens/${mine.id}/revoke`, owner)).status, 404, 'already revoked');
    // everyone else: 403 on every route (B's own owner, a leader of the platform church, a member)
    for (const cookie of [other2, leader, member]) {
      for (const [method, url, body] of [
        ['GET', `/api/platform/admins/${B}`], ['GET', `/api/platform/admins/${B}/users`],
        ['POST', `/api/platform/admins/${B}/users`, { name: 'X', email: 'x2@b.ro', role: 'member' }],
        ['PATCH', `/api/platform/admins/${B}/users/${vasile.id}`, { name: 'X' }],
        ['POST', `/api/platform/admins/${B}/users/${vasile.id}/deactivate`], ['POST', `/api/platform/admins/${B}/users/${vasile.id}/reactivate`],
        ['POST', `/api/platform/admins/${B}/users/${vasile.id}/reset-password`],
        ['GET', `/api/platform/admins/${B}/screens`], ['POST', `/api/platform/admins/${B}/screens/1/revoke`],
      ]) {
        assert.strictEqual((await api(method, url, cookie, body)).status, 403, `${method} ${url}`);
      }
    }
  });
}

main()
  .then(() => {
    console.log(`test-live: ${results.length} checks passed in ${((Date.now() - STARTED) / 1000).toFixed(1)} s`);
  }, (err) => {
    console.error(`test-live: failed after ${results.length} passed checks\n  ${err.stack}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const socket of sockets) socket.close();
    await stopServer();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
