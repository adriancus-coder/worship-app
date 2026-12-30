// Browser tests only (preloaded with --require): a stand-in for Sanctuary Voice's bridge REST
// at https://sv.test (docs/BRIDGE.md). The pairing code "K7MNPQ" pairs once (then it is used);
// the pairing token is "pt-test"; two events (one live); connect hands out a bridge token.
// Every call is recorded in global.__svCalls. At https://sv.test the /bridge socket is not
// served: the hub's socket.io-client just retries in the background (the bridge degrades
// gracefully). The same REST is also served at http://127.0.0.1:<port> (the port is written to
// <DATA_DIR>/sv-mock.json), where a real socket.io /bridge namespace answers too: it greets
// with bridge.ready and a test drives it through POST /__sv/translate { partial, id,
// translations } and POST /__sv/languages { targetLanguages } (bridge.ready again).
// The events list follows <DATA_DIR>/sv-mode.json, written by a test: { "events": "live" }
// (the default: one live, one planned), "none" (no event) or "planned" (two, none live).
const dns = require('dns');
const fs = require('fs');
const path = require('path');
const http = require('http');

let languages = ['en', 'no'];
let mockHost = null;
const control = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    const data = body ? JSON.parse(body) : {};
    if (req.url === '/__sv/translate') {
      const payload = data.partial ? { entryId: data.id, partial: true, translations: data.translations } : { id: data.id, translations: data.translations };
      nsp.emit(data.partial ? 'translation.partial' : 'translation.final', payload);
    } else if (req.url === '/__sv/languages') {
      languages = data.targetLanguages;
      nsp.emit('bridge.ready', { svEventId: 'sv-live', targetLanguages: languages });
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
});
const nsp = new (require('socket.io').Server)(control).of('/bridge');
nsp.on('connection', (socket) => socket.emit('bridge.ready', { svEventId: 'sv-live', targetLanguages: languages }));
control.listen(0, '127.0.0.1', () => {
  mockHost = `127.0.0.1:${control.address().port}`;
  if (process.env.DATA_DIR) fs.writeFileSync(path.join(process.env.DATA_DIR, 'sv-mock.json'), JSON.stringify({ port: control.address().port }));
});
control.unref();

function mode() {
  try { return JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'sv-mode.json'), 'utf8')).events || 'live'; } catch (err) { return 'live'; }
}

global.__svCalls = [];
let codeUsed = false;
let unpaired = false;

const realLookup = dns.promises.lookup;
dns.promises.lookup = async (host, opts) => {
  if (host === 'sv.test') return opts && opts.all ? [{ address: '203.0.113.40', family: 4 }] : { address: '203.0.113.40', family: 4 };
  return realLookup(host, opts);
};

const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  const u = new URL(url);
  if (u.hostname !== 'sv.test' && u.host !== mockHost) return realFetch(url, opts);
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const headers = (opts && opts.headers) || {};
  const body = opts && opts.body ? JSON.parse(opts.body) : {};
  global.__svCalls.push({ path: u.pathname, auth: headers.Authorization || null, body });
  if (u.pathname === '/api/bridge/pair') {
    if (body.code !== 'K7MNPQ') return res(404, { ok: false, error: 'invalid_code' });
    if (codeUsed) return res(400, { ok: false, error: 'code_used' });
    codeUsed = true;
    unpaired = false;
    return res(200, { ok: true, pairingToken: 'pt-test', svOrgId: 'org-1', svOrgName: 'Biserica Harul (SV)', expiresAt: null });
  }
  if (headers.Authorization !== 'Bearer pt-test' || unpaired) return res(401, { ok: false, error: 'unpaired' });
  if (u.pathname === '/api/bridge/events') {
    const kind = mode();
    if (kind === 'none') return res(200, { ok: true, events: [] });
    if (kind === 'planned') {
      return res(200, { ok: true, events: [
        { svEventId: 'sv-next', name: 'Seara de rugăciune', startsAt: Date.now() + 86400000, status: 'planned', targetLanguages: ['en'] },
        { svEventId: 'sv-later', name: 'Tineret', startsAt: Date.now() + 2 * 86400000, status: 'planned', targetLanguages: ['en'] },
      ] });
    }
    return res(200, { ok: true, events: [
      { svEventId: 'sv-live', name: 'Serviciu duminică', startsAt: Date.now() - 600000, status: 'live', targetLanguages: languages },
      { svEventId: 'sv-next', name: 'Seara de rugăciune', startsAt: Date.now() + 86400000, status: 'planned', targetLanguages: ['en'] },
    ] });
  }
  if (u.pathname === '/api/bridge/connect') {
    if (!['sv-live', 'sv-next'].includes(body.svEventId)) return res(404, { ok: false, error: 'unknown_event' });
    return res(200, { ok: true, bridgeToken: `bt-${body.svEventId}`, svEventId: body.svEventId, targetLanguages: body.svEventId === 'sv-live' ? languages : ['en'], expiresAt: Date.now() + 12 * 3600000 });
  }
  if (u.pathname === '/api/bridge/programs') {
    fs.writeFileSync(path.join(process.env.DATA_DIR, 'sv-programs.json'), JSON.stringify(body.programs));
    return res(200, { ok: true, count: body.programs.length });
  }
  if (u.pathname === '/api/bridge/unpair') { unpaired = true; return res(200, { ok: true }); }
  if (u.pathname === '/api/bridge/revoke' || u.pathname === '/api/bridge/status') return res(200, { ok: true, connected: true });
  return res(404, { ok: false, error: 'not_found' });
};
