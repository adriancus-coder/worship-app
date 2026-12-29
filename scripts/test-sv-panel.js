'use strict';

// WORSHIP-TRANSLATE-PANEL: the operator screen asks Sanctuary Voice (through the church
// pairing) whether this person may run the live translation from here, and frames SV's panel.
// A real server (fresh temp DATA_DIR, random port) next to a stand-in for SV's
// /api/bridge/operator-panel that answers like SV does (src/server/routes/worship-panel.ts
// there). No external network.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const { hashPassword } = require('../lib/auth');
const { freePort } = require('../tests/support/account-provider');
const { sourcesOf } = require('../lib/sv-panel');

const ROOT = path.resolve(__dirname, '..');
const PASSWORD = 'parola-lunga-1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

// SV's side: Owner / Operator of the church "maranata-stavanger" by sub; everyone else no.
async function fakeSv() {
  const port = await freePort();
  const calls = [];
  let down = false;
  const roles = { 'sub-ana': 'owner', 'sub-op': 'operator', 'sub-guest': 'guest', 'sub-betel': 'owner' };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (down) { req.socket.destroy(); return; }
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ path: req.url, auth: req.headers.authorization, body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url !== '/api/bridge/operator-panel') { res.statusCode = 404; return res.end('{}'); }
      if (req.headers.authorization !== 'Bearer pairing-token-1') { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, error: 'unpaired' })); }
      if (body.churchKey !== 'maranata-stavanger') return res.end(JSON.stringify({ ok: true, allowed: false, reason: 'other_church' }));
      const role = roles[body.sub];
      if (role !== 'owner' && role !== 'operator') return res.end(JSON.stringify({ ok: true, allowed: false, reason: role ? 'role' : 'not_member' }));
      res.end(JSON.stringify({ ok: true, allowed: true, role, url: `http://localhost:${port}/team/worship-panel?c=one-time-code-0123456789`, expiresAt: Date.now() + 120000 }));
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${port}`, port, calls, setDown(v) { down = v; }, close: () => new Promise((r) => server.close(r)) };
}

async function rig(sv) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-svpanel-'));
  const server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ACCOUNT_ISSUER: '', ACCOUNT_CLIENT_ID: '', ACCOUNT_CLIENT_SECRET: '', LOCAL_SIGNIN: '', NODE_ENV: 'test', LOG_LEVEL: 'error', DISK_MIN_FREE_PCT: '1', SETUP_TOKEN: 'panel-test', DATA_DIR: dataDir, PORT: String(port), PUBLIC_BASE_URL: base },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  server.stderr.on('data', (c) => { stderr += c; });
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not yet */ }
    if (server.exitCode !== null) throw new Error(`server exited: ${stderr}`);
    await sleep(50);
  }
  const setup = await fetch(`${base}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setupToken: 'panel-test', adminName: 'Maranata Stavanger', ownerName: 'Ana', ownerEmail: 'ana@x.ro', ownerPassword: PASSWORD }) });
  assert.strictEqual(setup.status, 200);
  const db = new Database(path.join(dataDir, 'worship.db'));
  const hash = await hashPassword(PASSWORD);
  db.prepare("UPDATE users SET account_sub = 'sub-ana' WHERE email = 'ana@x.ro'").run();
  const add = db.prepare('INSERT INTO users (admin_id, email, name, password_hash, role, created_at, account_sub) VALUES (?, ?, ?, ?, ?, 0, ?)');
  add.run(1, 'op@x.ro', 'Operator', hash, 'operator', 'sub-op');
  add.run(1, 'oaspete@x.ro', 'Oaspete SV', hash, 'operator', 'sub-guest'); // an operator here, a guest in SV
  add.run(1, 'local@x.ro', 'Local', hash, 'operator', null); // signed in with a password only
  db.prepare("INSERT INTO admins (id, name, created_at, account_key) VALUES (2, 'Betel Oslo', 0, 'betel-oslo')").run();
  add.run(2, 'betel@x.ro', 'Betel', hash, 'owner', 'sub-betel'); // an owner in SV too, of another church
  db.close();
  return {
    base,
    pair(adminId, baseUrl = sv.base, token = 'pairing-token-1') {
      const d = new Database(path.join(dataDir, 'worship.db'));
      d.prepare(`INSERT INTO bridge_pairings (admin_id, sv_base_url, pairing_token, token_fingerprint, sv_org_id, sv_org_name, status, paired_at)
        VALUES (?, ?, ?, 'fp', 'church-1', 'Maranata', 'paired', 0)
        ON CONFLICT (admin_id) DO UPDATE SET sv_base_url = excluded.sv_base_url, pairing_token = excluded.pairing_token, status = 'paired'`).run(adminId, baseUrl, token);
      d.close();
    },
    async close() {
      if (server.exitCode === null) await new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGTERM'); });
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

async function login(r, email) {
  const res = await fetch(`${r.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  assert.strictEqual(res.status, 200, email);
  return /wa_sid=[0-9a-f]+/.exec(res.headers.get('set-cookie'))[0];
}
async function panel(r, cookie, query = '?lang=ro&theme=dark') {
  const res = await fetch(`${r.base}/api/sv-panel${query}`, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function step(name, fn) {
  await fn();
  results.push(name);
  console.log(`  ok ${name}`);
}

async function main() {
  const sv = await fakeSv();
  const r = await rig(sv);
  const cookies = {
    ana: await login(r, 'ana@x.ro'),
    op: await login(r, 'op@x.ro'),
    guest: await login(r, 'oaspete@x.ro'),
    local: await login(r, 'local@x.ro'),
    betel: await login(r, 'betel@x.ro'),
  };

  try {
    await step('WORSHIP-PANEL-01 not paired: a short note, and SV is not asked', async () => {
      const got = await panel(r, cookies.op);
      assert.strictEqual(got.status, 200);
      assert.deepStrictEqual(got.body, { state: 'not_paired' });
      assert.strictEqual(sv.calls.length, 0);
      assert.strictEqual((await panel(r, null)).status, 401);
    });

    r.pair(1);

    await step('WORSHIP-PANEL-02 SV says Owner / Operator: the panel, with the person\'s sub, the church key and this page\'s origin', async () => {
      for (const [who, role] of [['op', 'operator'], ['ana', 'owner']]) {
        const got = await panel(r, cookies[who], '?lang=en&theme=light');
        assert.strictEqual(got.body.state, 'ready', who);
        assert.strictEqual(got.body.role, role);
        assert.strictEqual(got.body.svOrigin, `http://localhost:${sv.port}`);
        const url = new URL(got.body.url);
        assert.strictEqual(url.pathname, '/team/worship-panel');
        assert.strictEqual(url.searchParams.get('c'), 'one-time-code-0123456789');
        assert.strictEqual(url.searchParams.get('lang'), 'en');
        assert.strictEqual(url.searchParams.get('theme'), 'light');
      }
      const call = sv.calls[sv.calls.length - 1];
      assert.strictEqual(call.auth, 'Bearer pairing-token-1');
      assert.deepStrictEqual(call.body, { sub: 'sub-ana', churchKey: 'maranata-stavanger', origin: r.base });
      // the pairing token never reaches a browser
      assert.ok(!JSON.stringify(await panel(r, cookies.op)).includes('pairing-token-1'));
    });

    await step('WORSHIP-PANEL-03 SV says Guest / Member, or does not know the person: nothing at all', async () => {
      assert.deepStrictEqual((await panel(r, cookies.guest)).body, { state: 'hidden' });
      // signed in with a password only: SV cannot tell who this is, and is not asked
      const before = sv.calls.length;
      assert.deepStrictEqual((await panel(r, cookies.local)).body, { state: 'hidden' });
      assert.strictEqual(sv.calls.length, before);
    });

    await step('WORSHIP-PANEL-04 another church: its own pairing decides (here none: the note); a wrong church key gets nothing', async () => {
      assert.deepStrictEqual((await panel(r, cookies.betel)).body, { state: 'not_paired' });
      r.pair(2); // church 2 paired with the same SV, whose church is maranata-stavanger
      assert.deepStrictEqual((await panel(r, cookies.betel)).body, { state: 'hidden' });
      assert.strictEqual(sv.calls[sv.calls.length - 1].body.churchKey, 'betel-oslo');
    });

    await step('WORSHIP-PANEL-05 SV not reachable: a short note (no error page); back when SV answers again', async () => {
      sv.setDown(true);
      assert.deepStrictEqual((await panel(r, cookies.op)).body, { state: 'unreachable' });
      sv.setDown(false);
      assert.strictEqual((await panel(r, cookies.op)).body.state, 'ready');
    });

    await step('WORSHIP-PANEL-06 SV unpaired the church: the note, and the pairing is marked for the owner', async () => {
      r.pair(1, sv.base, 'revoked-token');
      assert.deepStrictEqual((await panel(r, cookies.op)).body, { state: 'not_paired' });
      const pairing = await (await fetch(`${r.base}/api/bridge/pairing`, { headers: { Cookie: cookies.ana } })).json();
      assert.strictEqual(pairing.pairing.status, 'unpaired_remote');
      r.pair(1);
    });

    await step('WORSHIP-PANEL-07 the operator page may frame the paired SV (frame-src), and the console loads the panel script', async () => {
      await sleep(10 * 1000 + 200); // the frame list is read again after ten seconds
      const page = await fetch(`${r.base}/events/1/operator`, { headers: { Cookie: cookies.op }, redirect: 'manual' });
      const csp = page.headers.get('content-security-policy');
      assert.match(csp, /frame-src 'self' https:\/\/www\.youtube-nocookie\.com https:\/\/player\.vimeo\.com http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*/);
      assert.deepStrictEqual(sourcesOf('https://sanctuaryvoice.com'), ['https://sanctuaryvoice.com', 'https://*.sanctuaryvoice.com']);
      assert.deepStrictEqual(sourcesOf('https://sanctuary-voice-staging.onrender.com'), ['https://sanctuary-voice-staging.onrender.com']);
      assert.deepStrictEqual(sourcesOf('javascript:alert(1)'), []);
      const html = fs.readFileSync(path.join(ROOT, 'public/operator.html'), 'utf8');
      assert.ok(html.indexOf('/sv-panel.js') > 0 && html.indexOf('/sv-panel.js') < html.indexOf('/operator.js'));
    });
  } finally {
    await r.close();
    await sv.close();
  }
  console.log(`sv-panel: ${results.length} passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
