'use strict';

// ACCOUNT-SIGNIN: the team signs in with the church account (cont.sanctuaryvoice.com),
// against a real OpenID Connect provider configured like the account service
// (tests/support/account-provider.js). Each rig is a real server (fresh temp DATA_DIR,
// random port) next to its provider; a small browser walks the same redirects a real one
// would. No external network.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const { io } = require('socket.io-client');
const { hashPassword } = require('../lib/auth');
const { freePort, startTestProvider, TestBrowser } = require('../tests/support/account-provider');
const { exportAccounts } = require('./export-accounts');

const ROOT = path.resolve(__dirname, '..');
const CLIENT_ID = 'worship';
const SECRET = 'test-client-secret';
const PASSWORD = 'parola-lunga-1';
const STARTED = Date.now();
const rigs = [];
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The test provider's own development notices (in-memory store, default TTLs) are noise here.
for (const level of ['warn', 'info', 'log']) {
  const original = console[level];
  console[level] = (...args) => { if (!String(args[0]).startsWith('oidc-provider ')) original(...args); };
}

function spawnServer(env) {
  return spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ACCOUNT_ISSUER: '', ACCOUNT_CLIENT_ID: '', ACCOUNT_CLIENT_SECRET: '', LOCAL_SIGNIN: '', NODE_ENV: 'test', LOG_LEVEL: 'error', DISK_MIN_FREE_PCT: '1', SETUP_TOKEN: 'account-test', ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

// A server (+ its provider unless account is false) with the church "Maranata Stavanger"
// (owner Ana), a leader, a member, and a second church "Betel Oslo" with its owner.
async function rig({ account = true, env = {} } = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-account-'));
  const provider = account ? await startTestProvider({
    clientId: CLIENT_ID,
    clientSecret: SECRET,
    redirectUri: `${base}/auth/callback`,
    postLogoutRedirectUri: base,
    backchannelLogoutUri: `${base}/auth/backchannel-logout`,
  }) : null;
  const server = spawnServer({
    DATA_DIR: dataDir, PORT: String(port), PUBLIC_BASE_URL: base,
    ...(account ? { ACCOUNT_ISSUER: provider.issuer, ACCOUNT_CLIENT_ID: CLIENT_ID, ACCOUNT_CLIENT_SECRET: SECRET } : {}),
    ...env,
  });
  let stderr = '';
  server.stderr.on('data', (c) => { stderr += c; });
  const r = {
    base, provider, dataDir, server, sockets: [],
    stderr: () => stderr,
    db: () => dbOf(r),
    async close() {
      for (const s of r.sockets) s.close();
      if (server.exitCode === null) {
        await new Promise((resolve) => { server.once('exit', resolve); server.kill('SIGTERM'); });
      }
      if (provider) await provider.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
  rigs.push(r);
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* not yet */ }
    if (server.exitCode !== null) throw new Error(`server exited: ${stderr}`);
    await sleep(50);
  }
  assert.strictEqual((await api(r, 'POST', '/api/setup', null, {
    setupToken: 'account-test', adminName: 'Maranata Stavanger', ownerName: 'Ana', ownerEmail: 'ana@x.ro', ownerPassword: PASSWORD,
  })).status, 200);
  const db = r.db();
  const hash = await hashPassword(PASSWORD);
  const addUser = db.prepare('INSERT INTO users (admin_id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, 0)');
  addUser.run(1, 'lider@x.ro', 'Lider', hash, 'leader');
  addUser.run(1, 'membru@x.ro', 'Membru', hash, 'member');
  db.prepare("INSERT INTO admins (id, name, created_at) VALUES (2, 'Betel Oslo', 0)").run();
  addUser.run(2, 'betel@x.ro', 'Betel', hash, 'owner');
  db.close();
  return r;
}
function dbOf(r) { return new Database(path.join(r.dataDir, 'worship.db')); }

async function api(r, method, url, cookie, body) {
  const res = await fetch(r.base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
}

async function passwordLogin(r, email) {
  return api(r, 'POST', '/api/auth/login', null, { email, password: PASSWORD });
}

// Walks /auth/login -> provider -> /auth/callback as sub; -> the URL where it ended.
async function signIn(r, browser, sub, next) {
  r.provider.signInAs(sub);
  const { url } = await browser.go(`${r.base}/auth/login${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  return new URL(url);
}

const me = async (r, browser) => (await browser.request(`${r.base}/api/auth/me`)).status;
const person = (r, sub, email, churches, extra = {}) => r.provider.people.set(sub, { sub, name: extra.name || sub, email, emailVerified: extra.emailVerified !== false, churches });

async function step(name, fn) {
  await fn();
  results.push(name);
}

async function main() {
  await step('ACCOUNT-SIGNIN-01 settings unset: everything as today (no /auth routes, local sign-in, logout without redirect)', async () => {
    const r = await rig({ account: false });
    const features = await api(r, 'GET', '/api/auth/features');
    assert.strictEqual(features.body.accountSignIn, false);
    assert.strictEqual(features.body.localSignIn, true);
    assert.strictEqual((await fetch(`${r.base}/auth/login`, { redirect: 'manual' })).status, 404);
    assert.strictEqual((await fetch(`${r.base}/auth/backchannel-logout`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'logout_token=x' })).status, 404);
    const login = await passwordLogin(r, 'ana@x.ro');
    assert.strictEqual(login.status, 200);
    const cookie = /wa_sid=[0-9a-f]+/.exec(login.headers.get('set-cookie'))[0];
    const out = await api(r, 'POST', '/api/auth/logout', cookie);
    assert.deepStrictEqual(out.body, { ok: true });
    // the church key is there anyway, from the name, for the platform owner to see
    const key = r.db().prepare('SELECT account_key FROM admins WHERE id = 1').pluck().get();
    assert.strictEqual(key, 'maranata-stavanger');
    await r.close();
  });

  await step('ACCOUNT-SIGNIN-02 partial settings refused at start with a clear message; LOCAL_SIGNIN must be a yes or no', async () => {
    for (const env of [
      { ACCOUNT_ISSUER: 'https://cont.sanctuaryvoice.com' },
      { ACCOUNT_ISSUER: 'https://cont.sanctuaryvoice.com', ACCOUNT_CLIENT_ID: 'worship' },
      { ACCOUNT_CLIENT_SECRET: 'x' },
      { LOCAL_SIGNIN: 'maybe' },
    ]) {
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-account-'));
      const child = spawnServer({ DATA_DIR: dataDir, PORT: String(await freePort()), ...env });
      let stderr = '';
      child.stderr.on('data', (c) => { stderr += c; });
      const code = await new Promise((resolve) => child.once('exit', resolve));
      fs.rmSync(dataDir, { recursive: true, force: true });
      assert.strictEqual(code, 1, JSON.stringify(env));
      assert.match(stderr, env.LOCAL_SIGNIN ? /LOCAL_SIGNIN must be true or false/ : /half configured: .* Set all three/);
    }
  });

  const r = await rig();
  const KEY = 'maranata-stavanger';

  await step('ACCOUNT-SIGNIN-03 settings set: the sign-in page offers the church account first, local sign-in still on', async () => {
    const features = await api(r, 'GET', '/api/auth/features');
    assert.strictEqual(features.body.accountSignIn, true);
    assert.strictEqual(features.body.localSignIn, true);
    const page = await (await fetch(`${r.base}/login`)).text();
    assert.ok(page.indexOf('id="account-row"') < page.indexOf('id="login-form"'), 'the account button comes first');
    const start = await fetch(`${r.base}/auth/login`, { redirect: 'manual' });
    const to = new URL(start.headers.get('location'));
    assert.strictEqual(to.origin, r.provider.issuer);
    assert.strictEqual(to.searchParams.get('scope'), 'openid profile email access roles');
    assert.strictEqual(to.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(to.searchParams.get('code_challenge') && to.searchParams.get('state') && to.searchParams.get('nonce'));
    assert.strictEqual(to.searchParams.get('redirect_uri'), `${r.base}/auth/callback`);
  });

  await step('ACCOUNT-SIGNIN-04 first sign-in matches the person by verified email, links the account, keeps role; later by sub, name follows', async () => {
    person(r, 'sub-lider', 'Lider@x.ro', [KEY], { name: 'Lider Nou' });
    const browser = new TestBrowser();
    const at = await signIn(r, browser, 'sub-lider', '/events');
    assert.strictEqual(at.href, `${r.base}/events`);
    const who = await (await browser.request(`${r.base}/api/auth/me`)).json();
    assert.strictEqual(who.user.email, 'lider@x.ro');
    assert.strictEqual(who.user.role, 'leader', 'the role stays the worship app\'s');
    assert.strictEqual(who.user.name, 'Lider Nou');
    const db = r.db();
    assert.strictEqual(db.prepare("SELECT account_sub FROM users WHERE email = 'lider@x.ro'").pluck().get(), 'sub-lider');
    const s = db.prepare('SELECT account_sub, account_sid, account_id_token, account_refresh_token FROM sessions WHERE account_sub = ?').get('sub-lider');
    assert.ok(s.account_sid && s.account_id_token && s.account_refresh_token, 'sid, ID token and refresh token kept with the session');
    db.close();
    // the email changes at the account service: the link holds (matched by sub, not email)
    r.provider.people.get('sub-lider').email = 'lider.nou@x.ro';
    const again = new TestBrowser();
    assert.strictEqual((await signIn(r, again, 'sub-lider')).pathname, '/app');
    assert.strictEqual((await (await again.request(`${r.base}/api/auth/me`)).json()).user.email, 'lider.nou@x.ro');
    // an unverified email never links
    person(r, 'sub-unverified', 'membru@x.ro', [KEY], { emailVerified: false });
    const third = new TestBrowser();
    const refused = await signIn(r, third, 'sub-unverified');
    assert.strictEqual(refused.pathname + refused.search, '/auth/no-access?reason=no_email');
    assert.strictEqual(r.db().prepare("SELECT account_sub FROM users WHERE email = 'membru@x.ro'").pluck().get(), null);
  });

  await step('ACCOUNT-SIGNIN-05 a church key this app does not know is refused with the no-access page; nobody is created', async () => {
    person(r, 'sub-stranger', 'strain@x.ro', ['nowhere-church']);
    const browser = new TestBrowser();
    const at = await signIn(r, browser, 'sub-stranger');
    assert.strictEqual(at.pathname + at.search, '/auth/no-access?reason=unknown_church');
    const page = await browser.request(at.href);
    assert.strictEqual(page.status, 200);
    assert.match(await page.text(), /no-access\.js/);
    assert.strictEqual(await me(r, browser), 401);
    assert.strictEqual(r.db().prepare("SELECT COUNT(*) FROM users WHERE email = 'strain@x.ro'").pluck().get(), 0);
  });

  await step('ACCOUNT-SIGNIN-06 church not listed in the token, or app not given: the no-access page; the platform owner sets a church key', async () => {
    person(r, 'sub-membru', 'membru@x.ro', ['betel-oslo']);
    const browser = new TestBrowser();
    let at = await signIn(r, browser, 'sub-membru');
    assert.strictEqual(at.pathname + at.search, '/auth/no-access?reason=no_church');
    person(r, 'sub-membru', 'membru@x.ro', null);
    at = await signIn(r, new TestBrowser(), 'sub-membru');
    assert.strictEqual(at.pathname + at.search, '/auth/no-access?reason=no_app');
    // Betel Oslo was added without a key: the platform owner gives it one, and its owner comes in
    const owner = /wa_sid=[0-9a-f]+/.exec((await passwordLogin(r, 'ana@x.ro')).headers.get('set-cookie'))[0];
    assert.strictEqual((await api(r, 'GET', '/api/platform/admins/1', owner)).body.admin.accountKey, KEY, 'shown to the platform owner');
    assert.strictEqual((await api(r, 'PATCH', '/api/platform/admins/2', owner, { accountKey: KEY })).status, 409, 'a key belongs to one church');
    assert.strictEqual((await api(r, 'PATCH', '/api/platform/admins/2', owner, { accountKey: 'Not a key!' })).status, 400);
    const set = await api(r, 'PATCH', '/api/platform/admins/2', owner, { accountKey: 'Betel-Oslo' });
    assert.strictEqual(set.status, 200);
    assert.strictEqual(set.body.admin.accountKey, 'betel-oslo');
    const leader = /wa_sid=[0-9a-f]+/.exec((await passwordLogin(r, 'lider.nou@x.ro')).headers.get('set-cookie'))[0];
    assert.strictEqual((await api(r, 'PATCH', '/api/platform/admins/2', leader, { accountKey: 'x' })).status, 403, 'only the platform owner');
    person(r, 'sub-betel', 'betel@x.ro', ['betel-oslo'], { name: 'Betel' });
    at = await signIn(r, new TestBrowser(), 'sub-betel');
    assert.strictEqual(at.pathname, '/app');
  });

  await step('ACCOUNT-SIGNIN-07 the app\'s sign-out also ends the account session (RP-initiated logout)', async () => {
    person(r, 'sub-ana', 'ana@x.ro', [KEY], { name: 'Ana' });
    const browser = new TestBrowser();
    await signIn(r, browser, 'sub-ana');
    const out = await browser.request(`${r.base}/api/auth/logout`, { method: 'POST', body: '{}', contentType: 'application/json' });
    const { redirect } = await out.json();
    const end = new URL(redirect);
    assert.strictEqual(`${end.origin}${end.pathname}`, `${r.provider.issuer}/session/end`);
    assert.ok(end.searchParams.get('id_token_hint'));
    assert.strictEqual(end.searchParams.get('post_logout_redirect_uri'), r.base);
    assert.strictEqual(await me(r, browser), 401);
    const page = await browser.go(redirect);
    const back = await browser.submitForm(page.url, await page.res.text(), { logout: 'yes' });
    assert.strictEqual(new URL(back.url).origin, r.base);
    assert.strictEqual(new URL(back.url).pathname, '/login', 'home leads to the sign-in page');
    r.provider.signInAs('nobody');
    const again = await browser.go(`${r.base}/auth/login`);
    assert.notStrictEqual(new URL(again.url).origin, r.base, 'the account service wants a sign-in again');
  });

  await step('ACCOUNT-SIGNIN-08 signing out elsewhere ends that session here (back-channel logout), the live socket too; a bad token is refused', async () => {
    const phone = new TestBrowser();
    const laptop = new TestBrowser();
    await signIn(r, phone, 'sub-ana');
    await signIn(r, laptop, 'sub-ana');
    const socket = io(r.base, { transports: ['websocket'], extraHeaders: { Cookie: phone.cookieHeader(r.base) }, reconnection: false });
    r.sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    const dropped = new Promise((resolve) => socket.once('disconnect', resolve));
    // On the phone, the person signs out at the account service (as from another app).
    const page = await phone.go(`${r.provider.issuer}/session/end?client_id=${CLIENT_ID}`);
    await phone.submitForm(page.url, await page.res.text(), { logout: 'yes' });
    for (let i = 0; i < 100 && (await me(r, phone)) === 200; i++) await sleep(20);
    assert.strictEqual(await me(r, phone), 401);
    await dropped;
    assert.strictEqual(await me(r, laptop), 200, 'the other device keeps its own session');
    const bad = await fetch(`${r.base}/auth/backchannel-logout`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'logout_token=not.a.token' });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual(await me(r, laptop), 200);
  });

  await step('ACCOUNT-SIGNIN-09 the account service down: the page says so and today\'s sign-in still works', async () => {
    await r.provider.stop();
    const browser = new TestBrowser();
    const { url } = await browser.go(`${r.base}/auth/login`);
    assert.strictEqual(new URL(url).pathname + new URL(url).search, '/login?account=unreachable');
    assert.strictEqual((await passwordLogin(r, 'ana@x.ro')).status, 200);
    await r.provider.restart();
    assert.strictEqual((await signIn(r, new TestBrowser(), 'sub-ana')).pathname, '/app', 'and back when it answers again');
  });

  await step('LOGIN-FIRST-TRY-01 the callback without our cookie starts once more by itself and signs in; a browser that keeps no cookies gets "expired", no loop', async () => {
    r.provider.signInAs('sub-ana');
    const browser = new TestBrowser();
    const forget = () => browser.jar(new URL(r.base)).delete('wa_account_login');
    // up to the callback, with the cookie lost on the way
    const callbackOf = async (url) => {
      let at = url;
      while (new URL(at).pathname !== '/auth/callback') at = new URL((await browser.request(at)).headers.get('location'), at).href;
      return at;
    };
    const first = await callbackOf(`${r.base}/auth/login`);
    forget();
    const again = await browser.request(first);
    assert.strictEqual(again.headers.get('location'), '/auth/login?again=1');
    assert.strictEqual(new URL((await browser.go(`${r.base}/auth/login?again=1`)).url).pathname, '/app');
    assert.strictEqual(await me(r, browser), 200);
    const second = await callbackOf(`${r.base}/auth/login?again=1`);
    forget();
    assert.strictEqual((await browser.request(second)).headers.get('location'), '/login?account=expired');
    // cancelled there: back to the page, not into the sign-in again
    assert.strictEqual((await browser.request(`${r.base}/auth/callback?error=access_denied&state=x`)).headers.get('location'), '/login?account=cancelled');
    // the cookie of another sign-in does not belong to this answer, and stays usable
    const mine = await callbackOf(`${r.base}/auth/login`);
    assert.strictEqual((await browser.request(`${r.base}/auth/callback?code=x&state=other`)).headers.get('location'), '/auth/login?again=1');
    assert.strictEqual((await browser.request(mine)).headers.get('location'), '/app');
  });

  await step('LOGIN-FIRST-TRY-02 the installed app on iOS: the sign-in ends in another browser; the app, waiting, gets the session once, by itself', async () => {
    r.provider.signInAs('sub-ana');
    const start = async (app) => (await app.request(`${r.base}/auth/login?app=1`)).headers.get('location');
    const claim = async (b) => (await b.request(`${r.base}/auth/app-claim`, { method: 'POST' })).json();
    const app = new TestBrowser();
    const view = new TestBrowser();
    assert.strictEqual((await claim(app)).state, 'none');
    const to = await start(app);
    assert.strictEqual((await claim(app)).state, 'waiting');
    assert.strictEqual(new URL((await view.go(to)).url).pathname, '/auth/app-done');
    assert.strictEqual(await me(r, view), 401, 'the Safari view gets no session');
    assert.strictEqual((await claim(view)).state, 'none', 'nor can it, or anyone else, take the sign-in');
    const done = await claim(app);
    assert.deepStrictEqual([done.state, done.redirect], ['done', '/app']);
    assert.strictEqual(await me(r, app), 200);
    assert.strictEqual((await claim(app)).state, 'none', 'once');
    // an ordinary sign-in is never handed over this way
    const plain = new TestBrowser();
    await plain.request(`${r.base}/auth/login`);
    assert.strictEqual((await claim(plain)).state, 'none');
    // an app that keeps its cookies in one place goes straight in
    const same = new TestBrowser();
    assert.strictEqual(new URL((await same.go(`${r.base}/auth/login?app=1`)).url).pathname, '/app');
    // signing out from the last page ends the app's session too
    const page = await view.go(`${r.base}/auth/switch`);
    await view.submitForm(page.url, await page.res.text(), { logout: 'yes' });
    for (let i = 0; i < 100 && (await me(r, app)) === 200; i++) await sleep(20);
    assert.strictEqual(await me(r, app), 401);
  });

  await step('LOGIN-FIRST-TRY-03 a link to a sign-in someone else started, opened by a signed-in person, gives their session to nobody', async () => {
    r.provider.signInAs('sub-ana');
    const victim = new TestBrowser();
    await victim.go(`${r.base}/auth/login`);
    victim.jar(new URL(r.base)).clear(); // signed in at the account service, not here
    await sleep(6500); // their sign-in is older than the one below, clocks' allowance included
    r.provider.signInAs(null); // from here on nobody signs in again
    const thief = new TestBrowser();
    const link = new URL((await thief.request(`${r.base}/auth/login?app=1`)).headers.get('location'));
    assert.strictEqual(link.searchParams.get('prompt'), 'login');
    const asked = await victim.go(link.href);
    assert.match(asked.url, /\/interaction\//, 'they are asked to sign in again');
    // the same address without the request for a new sign-in: refused by the sign-in time
    for (const maxAge of [null, '100000']) {
      const next = new URL((await thief.request(`${r.base}/auth/login?app=1`)).headers.get('location'));
      next.searchParams.delete('prompt');
      if (maxAge) next.searchParams.set('max_age', maxAge); else next.searchParams.delete('max_age');
      const end = new URL((await victim.go(next.href)).url);
      assert.strictEqual(end.pathname + end.search, '/login?account=failed');
      const got = await (await thief.request(`${r.base}/auth/app-claim`, { method: 'POST' })).json();
      assert.strictEqual(got.state, 'none');
      assert.strictEqual(await me(r, thief), 401);
    }
  });

  await step('ACCOUNT-SIGNIN-10 export: every active person in the account service\'s import format', async () => {
    const db = r.db();
    db.prepare("UPDATE users SET locale = 'en' WHERE email = 'betel@x.ro'").run();
    db.prepare("INSERT INTO users (admin_id, email, name, password_hash, role, active, created_at) VALUES (1, 'plecat@x.ro', 'Plecat', 'x', 'member', 0, 0)").run();
    const entries = exportAccounts(db, { app: 'worship' });
    db.close();
    assert.ok(entries.every((e) => e.app === 'worship' && /^[a-z0-9][a-z0-9._-]{0,62}$/.test(e.church)));
    assert.ok(!entries.some((e) => e.email === 'plecat@x.ro'), 'deactivated people are left out');
    const ana = entries.find((e) => e.email === 'ana@x.ro');
    assert.deepStrictEqual({ ...ana, lang: undefined }, { email: 'ana@x.ro', name: 'Ana', app: 'worship', church: KEY, churchName: 'Maranata Stavanger', role: 'owner', lang: undefined });
    assert.deepStrictEqual(entries.find((e) => e.email === 'betel@x.ro'), { email: 'betel@x.ro', name: 'Betel', app: 'worship', church: 'betel-oslo', churchName: 'Betel Oslo', role: 'owner', lang: 'en' });
    assert.deepStrictEqual(entries.map((e) => e.email).sort(), ['ana@x.ro', 'betel@x.ro', 'lider.nou@x.ro', 'membru@x.ro']);
    // the command line writes the same to a file
    const out = path.join(r.dataDir, 'team.json');
    const child = spawn(process.execPath, ['scripts/export-accounts.js', '--out', out, '--church', KEY], { cwd: ROOT, env: { ...process.env, DATA_DIR: r.dataDir, ACCOUNT_ISSUER: '', ACCOUNT_CLIENT_ID: '', ACCOUNT_CLIENT_SECRET: '' }, stdio: 'ignore' });
    assert.strictEqual(await new Promise((resolve) => child.once('exit', resolve)), 0);
    const written = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepStrictEqual(written.map((e) => e.church), [KEY, KEY, KEY]);
  });

  await step('ACCOUNT-AUTOCREATE-01 + TEAM-ROLES-04 a new person given the app is created as a Member of the listed church, linked by sub, no admin rights', async () => {
    person(r, 'sub-nou', 'Nou@x.ro', ['nowhere-church', KEY], { name: 'Om Nou' });
    const browser = new TestBrowser();
    assert.strictEqual((await signIn(r, browser, 'sub-nou')).pathname, '/app');
    const row = r.db().prepare("SELECT admin_id, name, email, role, team_role, duties, active, must_change_password, account_sub FROM users WHERE email = 'nou@x.ro'").get();
    assert.deepStrictEqual(row, { admin_id: 1, name: 'Om Nou', email: 'nou@x.ro', role: 'member', team_role: 'member', duties: '', active: 1, must_change_password: 0, account_sub: 'sub-nou' });
    const who = await (await browser.request(`${r.base}/api/auth/me`)).json();
    assert.strictEqual(who.user.role, 'member');
    assert.deepStrictEqual(who.user.perms, []);
    assert.strictEqual(who.platformOwner, false);
    const cookie = browser.cookieHeader(r.base);
    assert.strictEqual((await api(r, 'GET', '/api/team', cookie)).status, 403, 'not the team admin');
    assert.strictEqual((await api(r, 'GET', '/api/settings', cookie)).status, 403, 'no church settings');
    assert.strictEqual((await api(r, 'GET', '/api/platform/admins', cookie)).status, 403, 'not the platform');
    assert.strictEqual((await api(r, 'POST', '/api/team', cookie, { name: 'X', email: 'x9@x.ro', role: 'owner' })).status, 403);
    // the next sign-in finds them by sub; nothing about them changes
    assert.strictEqual((await signIn(r, new TestBrowser(), 'sub-nou')).pathname, '/app');
    assert.strictEqual(r.db().prepare("SELECT COUNT(*) FROM users WHERE account_sub = 'sub-nou'").pluck().get(), 1);
    assert.strictEqual(r.db().prepare("SELECT role FROM users WHERE account_sub = 'sub-nou'").pluck().get(), 'member');
  });

  await step('ACCOUNT-AUTOCREATE-02 the church\'s owners get a notice in the app with the link to set the role; nobody else, no email', async () => {
    const id = r.db().prepare("SELECT id FROM users WHERE email = 'nou@x.ro'").pluck().get();
    const notes = r.db().prepare("SELECT u.email, n.title, n.body, n.url FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind = 'joined'").all();
    assert.deepStrictEqual(notes.map((n) => [n.email, n.url]), [['ana@x.ro', `/team?person=${id}`]], 'only the owner of that church');
    assert.match(notes[0].title, /Om Nou/);
    assert.match(notes[0].body, /nou@x\.ro/);
    const owner = /wa_sid=[0-9a-f]+/.exec((await passwordLogin(r, 'ana@x.ro')).headers.get('set-cookie'))[0];
    const list = (await api(r, 'GET', '/api/notifications', owner)).body;
    assert.ok(list.notifications.some((n) => n.kind === 'joined' && n.url === `/team?person=${id}`), 'listed in the owner\'s notifications');
    assert.ok(list.kinds.includes('joined'));
    // the owner sets the role; a later sign-in never changes it back
    assert.strictEqual((await api(r, 'PATCH', `/api/team/${id}`, owner, { name: 'Om Nou', role: 'operator' })).status, 200);
    await signIn(r, new TestBrowser(), 'sub-nou');
    assert.strictEqual(r.db().prepare('SELECT role FROM users WHERE id = ?').pluck().get(id), 'operator');
  });

  await step('ACCOUNT-AUTOCREATE-03 refused without a verified email, without a listed church, or an email already linked to another account; existing users unchanged', async () => {
    const count = () => r.db().prepare('SELECT COUNT(*) FROM users').pluck().get();
    const before = count();
    const roles = () => r.db().prepare('SELECT email, role, account_sub FROM users ORDER BY id').all();
    const rolesBefore = roles();
    person(r, 'sub-neconfirmat', 'neconfirmat@x.ro', [KEY], { emailVerified: false });
    let at = await signIn(r, new TestBrowser(), 'sub-neconfirmat');
    assert.strictEqual(at.search, '?reason=no_email');
    person(r, 'sub-faraapp', 'faraapp@x.ro', null);
    at = await signIn(r, new TestBrowser(), 'sub-faraapp');
    assert.strictEqual(at.search, '?reason=no_app');
    person(r, 'sub-faralista', 'faralista@x.ro', []);
    at = await signIn(r, new TestBrowser(), 'sub-faralista');
    assert.strictEqual(at.search, '?reason=unknown_church');
    person(r, 'sub-altul', 'lider.nou@x.ro', [KEY]); // the leader's email, linked to sub-lider
    at = await signIn(r, new TestBrowser(), 'sub-altul');
    assert.strictEqual(at.search, '?reason=taken');
    assert.strictEqual(count(), before, 'nobody created');
    assert.deepStrictEqual(roles(), rolesBefore, 'no role or link changed');
    // the existing leader, by sub: still leader
    assert.strictEqual((await signIn(r, new TestBrowser(), 'sub-lider')).pathname, '/app');
    assert.strictEqual(r.db().prepare("SELECT role FROM users WHERE account_sub = 'sub-lider'").pluck().get(), 'leader');
  });

  // TEAM-ROLES: what a new person (a Member) may and may not do, on the server.
  const owner = /wa_sid=[0-9a-f]+/.exec((await passwordLogin(r, 'ana@x.ro')).headers.get('set-cookie'))[0];
  const today = (await api(r, 'GET', '/api/home', owner)).body.today;
  const song = (await api(r, 'POST', '/api/songs', owner, { title: 'Cântare', sections: [{ type: 'verse', content: 'Do\nversul unu' }] })).body.song;
  const ev = (await api(r, 'POST', '/api/events', owner, { name: 'Duminică', eventDate: today })).body.event;
  assert.strictEqual((await api(r, 'PUT', `/api/events/${ev.id}/items`, owner, { items: [{ type: 'song', songId: song.id }] })).status, 200);
  person(r, 'sub-nou2', 'nou2@x.ro', [KEY], { name: 'Om Nou Doi' });
  const newBrowser = new TestBrowser();
  await signIn(r, newBrowser, 'sub-nou2');
  const newcomer = newBrowser.cookieHeader(r.base);
  const newId = r.db().prepare("SELECT id FROM users WHERE email = 'nou2@x.ro'").pluck().get();
  const memberId = r.db().prepare("SELECT id FROM users WHERE email = 'membru@x.ro'").pluck().get();
  const snapshot = () => JSON.stringify([
    r.db().prepare('SELECT id, role, team_role, duties, name, active FROM users ORDER BY id').all(),
    r.db().prepare('SELECT id, title, updated_at FROM songs ORDER BY id').all(),
    r.db().prepare('SELECT id, name, status, event_date FROM events ORDER BY id').all(),
    r.db().prepare('SELECT id, event_id, song_id, position FROM setlist_items ORDER BY id').all(),
  ]);

  await step('TEAM-ROLES-05 every action that changes something is refused for a Member, and nothing changes', async () => {
    const before = snapshot();
    const FORBIDDEN = [
      ['POST', '/api/songs', { title: 'X', sections: [{ type: 'verse', content: 'x' }] }],
      ['PUT', `/api/songs/${song.id}`, { title: 'Y', sections: [{ type: 'verse', content: 'y' }] }],
      ['DELETE', `/api/songs/${song.id}`],
      ['PUT', `/api/songs/${song.id}/presentation`, {}],
      ['PUT', `/api/songs/${song.id}/background`, {}],
      ['POST', '/api/songs/import', {}],
      ['POST', '/api/events', { name: 'X', eventDate: today }],
      ['POST', '/api/events/quick', {}],
      ['PUT', `/api/events/${ev.id}`, { name: 'Y' }],
      ['DELETE', `/api/events/${ev.id}`],
      ['PUT', `/api/events/${ev.id}/items`, { items: [] }],
      ['POST', `/api/events/${ev.id}/items/order`, {}],
      ['POST', `/api/events/${ev.id}/start`],
      ['POST', `/api/events/${ev.id}/end`],
      ['PUT', `/api/events/${ev.id}/assignments`, { assignments: [] }],
      ['POST', `/api/events/${ev.id}/assignments/send`],
      ['POST', `/api/events/${ev.id}/bridge/connect`, {}],
      ['GET', '/api/team'],
      ['POST', '/api/team', { name: 'X', email: 'x8@x.ro', role: 'member' }],
      ['PATCH', `/api/team/${newId}`, { role: 'leader' }],
      ['PATCH', `/api/team/${memberId}`, { role: 'owner' }],
      ['POST', `/api/team/${memberId}/deactivate`],
      ['POST', '/api/positions', { name: 'Voce' }],
      ['GET', '/api/unavailability'],
      ['GET', '/api/screens'],
      ['POST', '/api/screens', {}],
      ['POST', '/api/screens/claim', {}],
      ['GET', '/api/settings'],
      ['PUT', '/api/settings/clock', {}],
      ['PUT', '/api/settings/backgrounds', {}],
      ['POST', '/api/media/url', {}],
      ['GET', '/api/media'],
      ['POST', '/api/guides', { title: 'X' }],
      ['POST', '/api/resurse/search', { q: 'x' }],
      ['POST', '/api/bridge/pair', {}],
      ['GET', '/api/backup'],
      ['GET', '/api/platform/admins'],
      ['PUT', '/api/me/view-as', { role: 'member' }],
    ];
    for (const [method, url, body] of FORBIDDEN) {
      const res = await api(r, method, url, newcomer, body);
      assert.strictEqual(res.status, 403, `${method} ${url}`);
    }
    // the live socket: no command, no projector
    const socket = io(r.base, { transports: ['websocket'], extraHeaders: { Cookie: newcomer }, reconnection: false });
    r.sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    const emit = (name, payload) => new Promise((resolve) => socket.emit(name, payload, resolve));
    assert.strictEqual((await emit('live:join', { eventId: ev.id })).ok, true, 'follows the event');
    for (const type of ['event.start', 'worship.next', 'event.end']) {
      const reply = await emit('live:command', { type, eventId: ev.id });
      assert.deepStrictEqual([reply.ok, reply.code], [false, 'forbidden'], type);
    }
    assert.strictEqual((await emit('projector:watch', {})).ok, false);
    socket.close();
    // the pages a member is sent away from
    for (const page of ['/settings', '/screens', '/media', `/events/${ev.id}/live`, `/events/${ev.id}/edit`]) {
      const res = await fetch(r.base + page, { headers: { Cookie: newcomer }, redirect: 'manual' });
      assert.strictEqual(res.status, 302, page);
    }
    assert.strictEqual(snapshot(), before, 'nothing changed');
  });

  await step('TEAM-ROLES-06 a Member sees the events, setlists, songs, the team, the guides and their own schedule, and keeps their own settings', async () => {
    const ok = async (method, url, body) => { const res = await api(r, method, url, newcomer, body); assert.strictEqual(res.status, 200, `${method} ${url}: ${JSON.stringify(res.body)}`); return res.body; };
    assert.ok((await ok('GET', '/api/events')).events.some((e) => e.id === ev.id));
    const found = await ok('GET', `/api/events/${ev.id}`);
    const items = found.items || found.event.items;
    assert.deepStrictEqual(items.map((i) => i.songId), [song.id], 'the setlist');
    assert.ok((await ok('GET', '/api/songs')).songs.some((s) => s.id === song.id));
    const full = (await ok('GET', `/api/songs/${song.id}`)).song;
    assert.match(JSON.stringify(full.sections), /versul unu/, 'the lyrics');
    await ok('GET', `/api/events/${ev.id}/items/${items[0].id}/song`);
    await ok('GET', '/api/team/directory');
    await ok('GET', '/api/guides');
    await ok('GET', '/api/home');
    await ok('GET', '/api/my-invitations');
    await ok('GET', '/api/notifications');
    await ok('GET', '/api/auth/me');
    await ok('PUT', '/api/me/theme', { theme: 'light' });
    await ok('PUT', '/api/me/locale', { locale: 'en' });
    for (const page of ['/app', '/events', `/events/${ev.id}`, `/events/${ev.id}/follow`, '/library', `/songs/${song.id}`, '/team', '/guides', '/profile', '/notifications']) {
      const res = await fetch(r.base + page, { headers: { Cookie: newcomer }, redirect: 'manual' });
      assert.strictEqual(res.status, 200, page);
    }
  });

  const at = (email) => r.db().prepare('SELECT role, team_role, duties, role_from_account, owner_added FROM users WHERE email = ?').get(email);
  const setAtAccount = (sub, given) => { r.provider.people.get(sub).churchRoles = given ? { [KEY]: given } : undefined; };

  await step('TEAM-ROLES-07 the role set at the church account arrives at sign-in and is then read-only here; not set there any more: Echipa sets it again, nothing lost', async () => {
    setAtAccount('sub-nou2', { role: 'operator', duties: ['songs', 'live', 'translation'] });
    await signIn(r, new TestBrowser(), 'sub-nou2');
    assert.deepStrictEqual(at('nou2@x.ro'), { role: 'presenter', team_role: 'operator', duties: 'songs,live', role_from_account: 1, owner_added: 0 });
    assert.strictEqual((await api(r, 'GET', '/api/screens', newcomer)).status, 403, 'no projector');
    assert.strictEqual((await api(r, 'POST', '/api/events', newcomer, { name: 'Al meu', eventDate: today })).status, 201, 'the open session has the new rights');
    const refused = await api(r, 'PATCH', `/api/team/${newId}`, owner, { role: 'leader', duties: [] });
    assert.deepStrictEqual([refused.status, refused.body.code], [409, 'role_from_account']);
    assert.strictEqual((await api(r, 'PATCH', `/api/team/${newId}`, owner, { name: 'Alt Nume' })).status, 200, 'the rest stays editable');
    const listed = (await api(r, 'GET', '/api/team', owner)).body;
    assert.deepStrictEqual([listed.users.find((u) => u.id === newId).roleFromAccount, typeof listed.accountUrl], [true, 'string']);
    setAtAccount('sub-nou2', null);
    await signIn(r, new TestBrowser(), 'sub-nou2');
    assert.deepStrictEqual(at('nou2@x.ro'), { role: 'presenter', team_role: 'operator', duties: 'songs,live', role_from_account: 0, owner_added: 0 });
    assert.strictEqual((await api(r, 'PATCH', `/api/team/${newId}`, owner, { role: 'member', duties: [] })).status, 200);
  });

  await step('TEAM-ROLES-08 rights are not taken away while an event is live (more are given at once); the next sign-in after it does', async () => {
    setAtAccount('sub-nou2', { role: 'operator', duties: ['live', 'projector'] });
    await signIn(r, new TestBrowser(), 'sub-nou2');
    r.db().prepare("UPDATE events SET status = 'live' WHERE id = ?").run(ev.id);
    setAtAccount('sub-nou2', { role: 'member', duties: [] });
    await signIn(r, new TestBrowser(), 'sub-nou2');
    assert.deepStrictEqual([at('nou2@x.ro').team_role, at('nou2@x.ro').duties], ['operator', 'live,projector'], 'kept during the event');
    setAtAccount('sub-nou2', { role: 'leader', duties: ['songs', 'live', 'projector'] });
    await signIn(r, new TestBrowser(), 'sub-nou2');
    assert.deepStrictEqual([at('nou2@x.ro').team_role, at('nou2@x.ro').duties], ['leader', 'songs,live,projector'], 'more: at once');
    r.db().prepare("UPDATE events SET status = 'planned' WHERE id = ?").run(ev.id);
    setAtAccount('sub-nou2', { role: 'member', duties: [] });
    await signIn(r, new TestBrowser(), 'sub-nou2');
    assert.deepStrictEqual([at('nou2@x.ro').team_role, at('nou2@x.ro').duties], ['member', '']);
  });

  await step('TEAM-ROLES-09 the platform owner and a church\'s last owner are kept; one more owner (also on a first sign-in) is never the platform owner', async () => {
    person(r, 'sub-ana', 'ana@x.ro', [KEY]);
    setAtAccount('sub-ana', { role: 'member', duties: [] });
    await signIn(r, new TestBrowser(), 'sub-ana');
    assert.strictEqual(at('ana@x.ro').role, 'owner');
    setAtAccount('sub-nou2', { role: 'owner', duties: [] });
    person(r, 'sub-doi', 'doi@x.ro', [KEY], { name: 'Al Doilea' });
    setAtAccount('sub-doi', { role: 'owner', duties: [] });
    for (const sub of ['sub-nou2', 'sub-doi']) {
      const browser = new TestBrowser();
      await signIn(r, browser, sub);
      const me = await (await browser.request(`${r.base}/api/auth/me`)).json();
      assert.deepStrictEqual([me.user.role, me.platformOwner], ['owner', false], sub);
      assert.strictEqual((await api(r, 'GET', '/api/platform/admins', browser.cookieHeader(r.base))).status, 403);
      assert.strictEqual((await api(r, 'GET', '/api/team', browser.cookieHeader(r.base))).status, 200, 'an owner of the church');
    }
    await signIn(r, new TestBrowser(), 'sub-ana');
    assert.strictEqual(at('ana@x.ro').role, 'owner', 'the platform owner, also with other owners');
    setAtAccount('sub-nou2', { role: 'member', duties: [] });
    await signIn(r, new TestBrowser(), 'sub-nou2');
    assert.deepStrictEqual([at('nou2@x.ro').role, at('nou2@x.ro').team_role], ['member', 'member'], 'another owner can be taken back');
  });
  await r.close();

  await step('ACCOUNT-SIGNIN-11 LOCAL_SIGNIN=false: only the church account; password, passkey and reset refuse', async () => {
    const q = await rig({ env: { LOCAL_SIGNIN: 'false' } });
    const features = await api(q, 'GET', '/api/auth/features');
    assert.strictEqual(features.body.localSignIn, false);
    assert.strictEqual(features.body.emailEnabled, false);
    // the page carries the settings and ships the old sign-in hidden: it never flashes
    const page = await (await fetch(`${q.base}/login`)).text();
    assert.deepStrictEqual(JSON.parse(/<html[^>]* data-features="([^"]*)"/.exec(page)[1].replaceAll('&quot;', '"')), features.body);
    assert.match(page, /<div id="local-signin" hidden>/);
    assert.strictEqual((await passwordLogin(q, 'ana@x.ro')).body.code, 'localSignInOff');
    assert.strictEqual((await api(q, 'POST', '/api/auth/passkey/login/options', null, {})).status, 403);
    assert.strictEqual((await api(q, 'POST', '/api/auth/forgot', null, { email: 'ana@x.ro' })).status, 403);
    assert.strictEqual((await api(q, 'POST', '/api/reset/abc', null, { password: 'x' })).status, 403);
    person(q, 'sub-ana', 'ana@x.ro', [KEY]);
    assert.strictEqual((await signIn(q, new TestBrowser(), 'sub-ana')).pathname, '/app');
    await q.close();
  });

  await step('ACCOUNT-SIGNIN-12 refresh during a live event: background, rotating; the live socket and the live view carry on, also with the account service down; an ended access waits until the person leaves the live view', async () => {
    const q = await rig({ env: { ACCOUNT_REFRESH_ROUND_MS: '150', ACCOUNT_REFRESH_AFTER_MS: '10' } });
    person(q, 'sub-ana', 'ana@x.ro', [KEY]);
    const browser = new TestBrowser();
    await signIn(q, browser, 'sub-ana');
    const cookie = browser.cookieHeader(q.base);
    // an event, live, and a projector screen paired with a code (no user session at all)
    const today = (await api(q, 'GET', '/api/home', cookie)).body.today;
    const ev = (await api(q, 'POST', '/api/events', cookie, { name: 'Duminică', eventDate: today })).body.event;
    const socket = io(q.base, { transports: ['websocket'], extraHeaders: { Cookie: cookie }, reconnection: false });
    q.sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    let disconnected = false;
    socket.on('disconnect', () => { disconnected = true; });
    const ack = await new Promise((resolve) => socket.emit('live:join', { eventId: ev.id }, resolve));
    assert.strictEqual(ack.ok, true);
    const token = () => q.db().prepare("SELECT account_refresh_token FROM sessions WHERE account_sub = 'sub-ana'").pluck().get();
    const first = token();
    for (let i = 0; i < 100 && token() === first; i++) await sleep(30);
    const second = token();
    assert.ok(second && second !== first, 'the refresh token rotated in the background');
    for (let i = 0; i < 100 && token() === second; i++) await sleep(30);
    assert.ok(!disconnected, 'the live socket never dropped');
    assert.strictEqual((await new Promise((resolve) => socket.emit('live:join', { eventId: ev.id }, resolve))).ok, true, 'the live view still answers');
    assert.strictEqual(await me(q, browser), 200);
    // the account service down: nothing changes
    await q.provider.stop();
    await sleep(500);
    assert.strictEqual(await me(q, browser), 200);
    assert.ok(!disconnected);
    await q.provider.restart();
    // the access ends at the account service while the person is in the live view: kept until they leave
    q.provider.people.get('sub-ana').disabled = true;
    await sleep(600);
    assert.ok(!disconnected, 'not interrupted in the middle of the service');
    assert.strictEqual(await me(q, browser), 200);
    socket.close();
    for (let i = 0; i < 100 && (await me(q, browser)) === 200; i++) await sleep(30);
    assert.strictEqual(await me(q, browser), 401, 'ends once they left the live view');
    await q.close();
  });

  // DEMO-CHURCH: a demo church made at the account service arrives here by itself.
  {
    const q = await rig();
    const DEMO = 'elim-bergen';
    const FUTURE = '2099-12-31';
    const LATER = '2100-06-30';
    const info = (demoUntil) => ({ [DEMO]: { name: 'Elim Bergen', demo_until: demoUntil, live_minutes_per_day: 90 } });
    const church = () => q.db().prepare('SELECT id, name, account_key, demo_until, created_from_account, media_max_bytes, active FROM admins WHERE account_key = ?').get(DEMO);
    const platform = async () => {
      const owner = /wa_sid=[0-9a-f]+/.exec((await passwordLogin(q, 'ana@x.ro')).headers.get('set-cookie'))[0];
      return (await api(q, 'GET', '/api/platform/admins', owner)).body.admins;
    };
    q.provider.people.set('sub-elim-admin', { sub: 'sub-elim-admin', name: 'Admin Elim', email: 'admin@elim.no', emailVerified: true, churches: [DEMO], churchInfo: info(FUTURE), appRoles: { [DEMO]: 'admin' } });
    q.provider.people.set('sub-elim-membru', { sub: 'sub-elim-membru', name: 'Membru Elim', email: 'membru@elim.no', emailVerified: true, churches: [DEMO], churchInfo: info(FUTURE), appRoles: { [DEMO]: 'member' } });
    const adminBrowser = new TestBrowser();

    await step('DEMO-CHURCH-01 an unknown church key named by church_info is created at the first sign-in (name, key, demo date, default settings, server media quota); its account admin becomes its owner', async () => {
      assert.strictEqual(church(), undefined);
      assert.strictEqual((await signIn(q, adminBrowser, 'sub-elim-admin')).pathname, '/app');
      const row = church();
      assert.deepStrictEqual({ ...row, id: undefined }, { id: undefined, name: 'Elim Bergen', account_key: DEMO, demo_until: FUTURE, created_from_account: 1, media_max_bytes: null, active: 1 });
      const settings = q.db().prepare('SELECT key FROM admin_settings WHERE admin_id = ? ORDER BY key').pluck().all(row.id);
      assert.deepStrictEqual(settings, ['chord_notation_default', 'theme_default', 'timezone']);
      const user = q.db().prepare("SELECT admin_id, role, email FROM users WHERE account_sub = 'sub-elim-admin'").get();
      assert.deepStrictEqual(user, { admin_id: row.id, role: 'owner', email: 'admin@elim.no' });
      assert.strictEqual(q.db().prepare("SELECT COUNT(*) FROM notifications WHERE kind = 'joined'").pluck().get(), 0, 'nobody to tell about the first owner');
      const me = await (await adminBrowser.request(`${q.base}/api/auth/me`)).json();
      assert.deepStrictEqual(me.admin, { id: row.id, name: 'Elim Bergen', demoUntil: FUTURE }, 'the banner "Demo până la" reads this');
    });

    await step('DEMO-CHURCH-02 everyone else starts as a Member (also an account admin of an existing church); existing churches stay as they were', async () => {
      assert.strictEqual((await signIn(q, new TestBrowser(), 'sub-elim-membru')).pathname, '/app');
      assert.strictEqual(q.db().prepare("SELECT role FROM users WHERE account_sub = 'sub-elim-membru'").pluck().get(), 'member');
      const notes = q.db().prepare("SELECT u.email FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.kind = 'joined'").pluck().all();
      assert.deepStrictEqual(notes, ['admin@elim.no'], 'the demo church\'s owner hears of the newcomer');
      // Maranata: church_info says no demo, app_roles says admin: a newcomer is still a Member, the church unchanged
      const before = q.db().prepare("SELECT id, name, account_key, demo_until, created_from_account, media_max_bytes FROM admins WHERE account_key = 'maranata-stavanger'").get();
      q.provider.people.set('sub-nou-m', { sub: 'sub-nou-m', name: 'Nou M', email: 'noum@x.ro', emailVerified: true, churches: ['maranata-stavanger'], churchInfo: { 'maranata-stavanger': { name: 'Alt nume', demo_until: null, live_minutes_per_day: null } }, appRoles: { 'maranata-stavanger': 'admin' } });
      assert.strictEqual((await signIn(q, new TestBrowser(), 'sub-nou-m')).pathname, '/app');
      assert.strictEqual(q.db().prepare("SELECT role FROM users WHERE account_sub = 'sub-nou-m'").pluck().get(), 'member');
      assert.deepStrictEqual(q.db().prepare("SELECT id, name, account_key, demo_until, created_from_account, media_max_bytes FROM admins WHERE account_key = 'maranata-stavanger'").get(), before);
      const anaMe = (await api(q, 'GET', '/api/auth/me', /wa_sid=[0-9a-f]+/.exec((await passwordLogin(q, 'ana@x.ro')).headers.get('set-cookie'))[0])).body;
      assert.strictEqual(anaMe.admin.demoUntil, null, 'no banner for a normal church');
      // a key the account service could never send is not created
      q.provider.people.set('sub-rau', { sub: 'sub-rau', name: 'Rau', email: 'rau@x.ro', emailVerified: true, churches: ['Nu E Cheie'], churchInfo: { 'Nu E Cheie': { name: 'X', demo_until: null } } });
      assert.strictEqual((await signIn(q, new TestBrowser(), 'sub-rau')).search, '?reason=unknown_church');
    });

    await step('DEMO-CHURCH-03 the demo date follows church_info at every sign-in; the platform page marks the demo church and its last day', async () => {
      q.provider.people.get('sub-elim-admin').churchInfo = info(LATER);
      await signIn(q, new TestBrowser(), 'sub-elim-admin');
      assert.strictEqual(church().demo_until, LATER);
      const admins = await platform();
      const elim = admins.find((a) => a.accountKey === DEMO);
      assert.deepStrictEqual([elim.demoUntil, elim.demoEnded], [LATER, false]);
      const maranata = admins.find((a) => a.accountKey === 'maranata-stavanger');
      assert.deepStrictEqual([maranata.demoUntil, maranata.demoEnded], [null, false]);
    });

    await step('DEMO-CHURCH-04 after the last day nobody of the church signs in ("Demo încheiat"): account, password, open sessions; nothing deleted', async () => {
      const usersBefore = q.db().prepare('SELECT COUNT(*) FROM users WHERE admin_id = ?').pluck().get(church().id);
      assert.strictEqual(await me(q, adminBrowser), 200);
      q.db().prepare('UPDATE admins SET demo_until = ? WHERE account_key = ?').run('2020-01-31', DEMO);
      // the account service leaves the church out of apps and church_info after its last day
      q.provider.people.get('sub-elim-admin').churches = [];
      assert.strictEqual(await me(q, adminBrowser), 401, 'the open session ends');
      assert.strictEqual((await signIn(q, new TestBrowser(), 'sub-elim-admin')).search, '?reason=demo_ended');
      const page = await (await fetch(`${q.base}/auth/no-access?reason=demo_ended`)).text();
      assert.match(page, /no-access\.js/);
      q.db().prepare("UPDATE users SET password_hash = ? WHERE account_sub = 'sub-elim-admin'").run(await hashPassword(PASSWORD));
      const login = await passwordLogin(q, 'admin@elim.no');
      assert.deepStrictEqual([login.status, login.body.code], [403, 'demoEnded']);
      assert.match(login.body.error, /Demo încheiat/);
      const row = church();
      assert.strictEqual(row.active, 1, 'not deactivated');
      assert.strictEqual(q.db().prepare('SELECT COUNT(*) FROM users WHERE admin_id = ?').pluck().get(row.id), usersBefore, 'nobody deleted');
      const elim = (await platform()).find((a) => a.accountKey === DEMO);
      assert.deepStrictEqual([elim.demoUntil, elim.demoEnded], ['2020-01-31', true]);
      // Maranata is untouched
      assert.strictEqual((await passwordLogin(q, 'ana@x.ro')).status, 200);
    });

    await step('DEMO-CHURCH-05 extending the demo (or no demo any more) at the account service lets everyone in again', async () => {
      const p = q.provider.people.get('sub-elim-admin');
      p.churches = [DEMO];
      p.churchInfo = info(LATER);
      assert.strictEqual((await signIn(q, new TestBrowser(), 'sub-elim-admin')).pathname, '/app');
      assert.strictEqual(church().demo_until, LATER);
      p.churchInfo = info(null);
      await signIn(q, new TestBrowser(), 'sub-elim-admin');
      assert.strictEqual(church().demo_until, null, 'no longer a demo');
      assert.strictEqual((await passwordLogin(q, 'admin@elim.no')).status, 200);
    });
    await q.close();
  }

  await step('DEMO-CHURCH-06 the background refresh carries the demo date too, and ends the session after the last day', async () => {
    const q = await rig({ env: { ACCOUNT_REFRESH_ROUND_MS: '150', ACCOUNT_REFRESH_AFTER_MS: '10' } });
    const DEMO = 'elim-bergen';
    const p = { sub: 'sub-elim', name: 'Admin Elim', email: 'admin@elim.no', emailVerified: true, churches: [DEMO], churchInfo: { [DEMO]: { name: 'Elim Bergen', demo_until: '2099-12-31', live_minutes_per_day: null } }, appRoles: { [DEMO]: 'admin' } };
    q.provider.people.set('sub-elim', p);
    const browser = new TestBrowser();
    await signIn(q, browser, 'sub-elim');
    const until = () => q.db().prepare('SELECT demo_until FROM admins WHERE account_key = ?').pluck().get(DEMO);
    p.churchInfo = { [DEMO]: { name: 'Elim Bergen', demo_until: '2100-01-15', live_minutes_per_day: null } };
    for (let i = 0; i < 100 && until() !== '2100-01-15'; i++) await sleep(30);
    assert.strictEqual(until(), '2100-01-15', 'refreshed without signing in again');
    assert.strictEqual(await me(q, browser), 200);
    p.churchInfo = { [DEMO]: { name: 'Elim Bergen', demo_until: '2020-01-31', live_minutes_per_day: null } };
    for (let i = 0; i < 100 && (await me(q, browser)) === 200; i++) await sleep(30);
    assert.strictEqual(await me(q, browser), 401);
    assert.strictEqual(until(), '2020-01-31');
    await q.close();
  });

  console.log(`test-account: ${results.length} passed in ${((Date.now() - STARTED) / 1000).toFixed(1)} s`);
  for (const name of results) console.log(`  ok ${name}`);
}

main().then(() => process.exit(0)).catch(async (err) => {
  console.error(`test-account FAILED after ${results.length} passed:\n${err.stack}`);
  for (const r of rigs) {
    const tail = r.stderr().trim();
    if (tail) console.error(`--- server stderr (${r.base}) ---\n${tail.slice(-3000)}`);
    await r.close().catch(() => {});
  }
  process.exit(1);
});
