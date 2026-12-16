'use strict';

// ACCOUNT-SIGNIN browser pass: the worship app next to a LOCAL COPY of the account service
// (a checkout of adriancus-coder/sanctuary-account, built with `npm ci && npm run build`),
// in headless Chromium at phone (360 px) and desktop width. Not part of `npm run check`
// (it needs that other checkout):
//
//   ACCOUNT_REPO=../sanctuary-account node scripts/browser-account.js [out-dir]
//   (CHROMIUM_PATH=<chromium> when Playwright's own browser is not installed, as for tests/browser)
//
// The account service runs in this process from its own built code (dist/server), seeded
// like its own browser pass: an owner with a password, the church maranata-stavanger, the
// app `worship` with a secret, access for the owner; a stranger (an email the worship app
// does not know) and a person whose access is for another church. The worship app is the
// real server.js. Walks: the sign-in page (church account first), the account service's own
// sign-in, back signed in, the app's sign-out (also out of the account), a new person created
// as a Guest on first sign-in and the owner's notice about them, the no-access page,
// the "not answering" notice, the church key on the platform page, and the export pasted
// into the account service's Import (dry run + apply). Screenshots go to out-dir.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');
const { freePort } = require('../tests/support/account-provider');
const { hashPassword: worshipHash } = require('../lib/auth');

const ROOT = path.resolve(__dirname, '..');
const REPO = path.resolve(process.env.ACCOUNT_REPO || path.join(ROOT, '..', 'sanctuary-account'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'test-results', 'account'));
const PASSWORD = 'correct horse battery';
const LOCAL_PASSWORD = 'parola-lunga-1';
const VIEWPORTS = [
  { name: 'telefon-360', width: 360, height: 780, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'desktop', width: 1280, height: 800, isMobile: false, hasTouch: false, deviceScaleFactor: 1 },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const steps = [];
const ok = (name) => { steps.push(name); console.log(`  ok  ${name}`); };

async function accountService() {
  if (!fs.existsSync(path.join(REPO, 'dist', 'server', 'app.js'))) throw new Error(`${REPO}: run npm ci && npm run build there first`);
  const imp = (file) => import(path.join(REPO, 'dist', 'server', file));
  const [{ buildApp }, { loadConfig }, crypto, { MemoryMailer }, repo] = await Promise.all([imp('app.js'), imp('config.js'), imp('crypto.js'), imp('mail.js'), imp('repo.js')]);
  const port = await freePort();
  const issuer = `http://localhost:${port}`;
  const config = {
    ...loadConfig({ NODE_ENV: 'test', PORT: String(port), ISSUER: issuer, DATA_DIR: '.', SECRET_KEY: 'browser-pass-secret-browser-pass-secret', LOG_LEVEL: 'silent' }),
    dbPath: ':memory:',
    scryptN: 1 << 10,
  };
  const cwd = process.cwd();
  process.chdir(REPO); // its pages are served from dist/web relative to its own folder
  const { app, deps } = await buildApp(config, { mailer: new MemoryMailer(), webRoot: 'dist/web' });
  process.chdir(cwd);
  await app.listen({ port, host: '127.0.0.1' });
  return { app, deps, repo, crypto, issuer };
}

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const acc = await accountService();
  const { db } = acc.deps;
  const wport = await freePort();
  const wbase = `http://localhost:${wport}`;
  const secret = acc.crypto.randomToken();
  acc.repo.saveApp(db, {
    id: 'worship', name: 'Worship', icon: 'worship', sort: 2, homeUrl: wbase, initiateLoginUri: `${wbase}/auth/login`,
    redirectUris: [`${wbase}/auth/callback`], postLogoutRedirectUris: [wbase], backchannelLogoutUri: `${wbase}/auth/backchannel-logout`,
    needsChurch: true, scopes: 'openid profile email access', authMethod: 'client_secret_basic', enabled: true,
  }, acc.crypto.seal(acc.deps.sealKey, secret));
  const maranata = acc.repo.createChurch(db, { key: 'maranata-stavanger', name: 'Maranata Stavanger' });
  const betel = acc.repo.createChurch(db, { key: 'betel-oslo', name: 'Betel Oslo' });
  // strain@x.ro is not in the worship app: created on the first sign-in (ACCOUNT-AUTOCREATE)
  const people = [['ana@x.ro', 'Ana Pop', maranata, true], ['strain@x.ro', 'Om Străin', maranata, false], ['lider@x.ro', 'Lider', betel, false]];
  for (const [email, name, church, isOwner] of people) {
    const p = acc.repo.createPerson(db, { email, name, lang: 'ro', isOwner });
    acc.repo.updatePerson(db, p.id, { password_hash: await acc.crypto.hashPassword(PASSWORD, 1 << 10), status: 'active' });
    acc.repo.setMembership(db, p.id, church.id, isOwner ? 'admin' : 'member');
    acc.repo.grantAccess(db, { personId: p.id, appId: 'worship', churchId: church.id, by: null });
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-browser-account-'));
  const worship = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(wport), PUBLIC_BASE_URL: wbase, SETUP_TOKEN: 'pass', NODE_ENV: 'test', LOG_LEVEL: 'warn', DISK_MIN_FREE_PCT: '1', ACCOUNT_ISSUER: acc.issuer, ACCOUNT_CLIENT_ID: 'worship', ACCOUNT_CLIENT_SECRET: secret },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`${wbase}/api/health`)).ok) break; } catch { /* not yet */ }
    await sleep(50);
  }
  const setup = await fetch(`${wbase}/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setupToken: 'pass', adminName: 'Maranata Stavanger', ownerName: 'Ana', ownerEmail: 'ana@x.ro', ownerPassword: LOCAL_PASSWORD }) });
  assert.strictEqual(setup.status, 200);
  const Database = require('better-sqlite3');
  const wdb = new Database(path.join(dataDir, 'worship.db'));
  wdb.prepare("INSERT INTO users (admin_id, email, name, password_hash, role, created_at) VALUES (1, 'lider@x.ro', 'Lider', ?, 'leader', 0)").run(await worshipHash(LOCAL_PASSWORD));
  wdb.close();

  let browser = null;
  const problems = [];
  try {
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    for (const vp of VIEWPORTS) {
      console.log(`\n${vp.name} (${vp.width}×${vp.height})`);
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor, locale: 'ro-RO' });
      let page = await context.newPage();
      page.on('pageerror', (e) => problems.push(`${vp.name} pageerror: ${e.message}`));
      // only the worship app's own pages (the account service's pages are its own repo's business)
      page.on('console', (m) => { if (m.type() === 'error' && new URL(page.url()).origin === wbase && !/status of 40[0139]/.test(m.text())) problems.push(`${vp.name} console: ${m.text()} at ${page.url()}`); });
      const shot = async (name) => {
        await page.waitForLoadState('networkidle');
        const overflow = await page.evaluate('document.documentElement.scrollWidth - window.innerWidth');
        assert.ok(overflow <= 0, `${name}: ${overflow}px wider than the screen`);
        await page.screenshot({ path: path.join(OUT, `${vp.name}-${name}.png`), fullPage: true });
      };
      const signInAtAccount = async (email) => {
        await page.getByRole('button', { name: 'Folosesc emailul și parola' }).click();
        await page.getByLabel('Email').fill(email);
        await page.getByLabel('Parolă').fill(PASSWORD);
        await page.getByRole('button', { name: 'Intră cu parola' }).click();
      };

      await page.goto(`${wbase}/login`);
      const accountButton = page.getByRole('link', { name: 'Intră cu contul bisericii' });
      await accountButton.waitFor();
      const [btnBox, formBox] = [await accountButton.boundingBox(), await page.locator('#login-form').boundingBox()];
      assert.ok(btnBox.y < formBox.y, 'the church account comes first');
      assert.ok(btnBox.height >= 44, 'the button is at least 44 px high');
      await shot('1-intrare');
      ok('sign-in page: "Intră cu contul bisericii" first, today\'s sign-in below');

      await accountButton.click();
      await page.waitForURL((u) => u.origin === acc.issuer);
      await signInAtAccount('ana@x.ro');
      await page.waitForURL(`${wbase}/app`);
      await page.locator('.shell-more').waitFor();
      await page.locator('#whats-new[open]').waitFor(); // "Ce e nou" greets her with this release
      await shot('2-in-aplicatie-ce-e-nou');
      await page.keyboard.press('Escape');
      await page.locator('#whats-new[open]').waitFor({ state: 'detached' }).catch(() => page.locator('#whats-new').waitFor({ state: 'hidden' }));
      ok('the account service signs Ana in and sends her back into the app, signed in ("Ce e nou" shows the release)');

      await page.locator('.shell-more').click();
      await page.getByRole('button', { name: 'Deconectare' }).click();
      await page.waitForURL(`${wbase}/login`);
      await page.goto(`${acc.issuer}/`);
      await page.getByRole('heading', { name: 'Autentificare' }).waitFor();
      ok('"Deconectare" signs out of the app and of the account service, back to the app\'s sign-in page');

      // a person the app does not know yet, given the app at the account service: created as
      // a Guest on this first sign-in (ACCOUNT-AUTOCREATE, ROLE-GUEST)
      await page.goto(`${wbase}/login`);
      await page.getByRole('link', { name: 'Intră cu contul bisericii' }).click();
      await page.waitForURL((u) => u.origin === acc.issuer);
      await signInAtAccount('strain@x.ro');
      await page.waitForURL(`${wbase}/app`);
      await page.locator('.shell-more').waitFor();
      if (await page.locator('#whats-new[open]').count()) {
        await page.keyboard.press('Escape');
        await page.locator('#whats-new[open]').waitFor({ state: 'detached' }).catch(() => page.locator('#whats-new').waitFor({ state: 'hidden' }));
      }
      await page.locator('#guest-bar:not([hidden])').waitFor();
      await shot('3-persoana-noua-intra-ca-oaspete');
      ok('a new person given the app at the account service comes straight in (created as a Guest, with the guest line)');
      await page.locator('.shell-more').click();
      await page.getByRole('button', { name: 'Deconectare' }).click();
      await page.waitForURL(`${wbase}/login`);

      // access for another church only: "Fără acces"; "Intră cu alt cont" asks once at the
      // account service (no ID token: nobody is signed in here), then back to the sign-in page
      await page.getByRole('link', { name: 'Intră cu contul bisericii' }).click();
      await page.waitForURL((u) => u.origin === acc.issuer);
      await signInAtAccount('lider@x.ro');
      await page.waitForURL(/\/auth\/no-access\?reason=no_church$/);
      await shot('4-fara-acces-alta-biserica');
      await page.getByRole('link', { name: 'Intră cu alt cont' }).click();
      await page.waitForURL((u) => u.origin === acc.issuer);
      await page.locator('#signout-yes').waitFor();
      await shot('4b-intra-cu-alt-cont');
      await page.locator('#signout-yes').click();
      await page.waitForURL(`${wbase}/login`);
      ok('access for another church only: "Fără acces"; "Intră cu alt cont" signs out at the account service');

      await page.goto(`${wbase}/login?account=unreachable`);
      await page.getByText('Serviciul de conturi nu răspunde acum.').waitFor();
      await shot('5-serviciu-oprit');
      ok('the account service not answering: said, with today\'s sign-in below');

      if (vp.name === 'desktop') {
        // the platform owner sees the church key (today's sign-in, as a fallback)
        await page.locator('#login-form input[name="email"]').fill('ana@x.ro');
        await page.locator('#login-form input[name="password"]').fill(LOCAL_PASSWORD);
        await page.locator('#login-form button[type="submit"]').click();
        await page.waitForURL(`${wbase}/app`);
        // the owner's notice about the new person, and its link straight to their role
        await page.goto(`${wbase}/notifications`);
        await page.getByText('Om Străin a intrat în echipă').first().waitFor();
        await shot('5b-notificare-persoana-noua');
        await page.getByText('Om Străin a intrat în echipă').first().click();
        await page.waitForURL(/\/team\?guest=\d+$/);
        await page.locator('#guest-list .guest-row.highlight').waitFor();
        await shot('5c-echipa-oaspeti');
        ok('the owner reads "Om Străin a intrat în echipă" and its link shows them among the Guests at the top of Echipa');
        await page.goto(`${wbase}/platform/1`);
        await page.getByText('maranata-stavanger', { exact: true }).waitFor();
        await shot('6-platforma-cheia-bisericii');
        await page.getByRole('button', { name: 'Cheia contului' }).click();
        await page.locator('#account-key-dialog').waitFor();
        await shot('7-platforma-schimba-cheia');
        ok('Platformă: the church key shown and editable for the platform owner');

        // the export, pasted into the account service's Import
        const out = path.join(dataDir, 'team.json');
        const child = spawn(process.execPath, ['scripts/export-accounts.js', '--out', out], { cwd: ROOT, env: { ...process.env, DATA_DIR: dataDir }, stdio: 'ignore' });
        assert.strictEqual(await new Promise((r) => child.once('exit', r)), 0);
        const json = fs.readFileSync(out, 'utf8');
        // Ana in a browser of her own at the account service
        const adminContext = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, locale: 'ro-RO' });
        const adminPage = await adminContext.newPage();
        const accountPage = page;
        page = adminPage;
        await page.goto(`${acc.issuer}/`);
        await signInAtAccount('ana@x.ro');
        await page.getByRole('link', { name: /Administrare/ }).click();
        await page.getByRole('navigation').getByRole('link', { name: 'Import' }).click();
        await page.getByLabel('…sau lipește JSON-ul aici').fill(json);
        await page.getByRole('button', { name: 'Verifică (nu se schimbă nimic)' }).click();
        await page.getByRole('heading', { name: 'Ce s-ar întâmpla' }).waitFor();
        await page.screenshot({ path: path.join(OUT, `${vp.name}-8-import-verificare.png`), fullPage: true });
        page.once('dialog', (d) => d.accept());
        await page.getByRole('button', { name: /^Importă \d+ rânduri?$/ }).click();
        await page.getByRole('heading', { name: 'Importat' }).waitFor();
        await page.screenshot({ path: path.join(OUT, `${vp.name}-9-import-gata.png`), fullPage: true });
        ok(`the export (${JSON.parse(json).length} people) is accepted by the account service's Import (dry run + apply)`);
        page = accountPage;
        await adminContext.close();
      }
      await context.close();
    }
    assert.deepStrictEqual(problems, []);
  } finally {
    if (browser) await browser.close();
    worship.kill('SIGTERM');
    await acc.app.close();
  }
  console.log(`\nbrowser-account: ${steps.length} steps passed; screenshots in ${OUT}`);
}

main().then(() => process.exit(0)).catch((err) => {
  console.error(`browser-account FAILED after ${steps.length} steps:\n${err.stack}`);
  process.exit(1);
});
