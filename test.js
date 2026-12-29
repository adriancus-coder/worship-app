'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 20000 + (process.pid % 20000);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moved-'));
fs.writeFileSync(path.join(dataDir, 'worship.db'), 'untouched');
const child = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, MOVED_TO: '' }, stdio: 'inherit' });
const get = (url, options) => fetch(`http://127.0.0.1:${PORT}${url}`, options);

(async () => {
  for (let i = 0; i < 100; i += 1) if (await get('/api/health').then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 50));
  for (const url of ['/', '/app', '/events/12', '/answer/abc?a=yes', '/login', '/offline']) {
    const res = await get(url, { headers: { 'Accept-Language': 'ro-RO,ro;q=0.9,en;q=0.8' } });
    const body = await res.text();
    assert.strictEqual(res.status, 410, url);
    assert.strictEqual(res.headers.get('cache-control'), 'no-store');
    assert(body.includes('<h1>Ne-am mutat</h1>') && body.includes('href="https://worship.sanctuaryvoice.com"') && !body.includes('{{'), url);
  }
  assert((await (await get('/app', { headers: { Cookie: 'wa_lang=en', 'Accept-Language': 'ro' } })).text()).includes('We have moved'), 'the saved language wins');
  const api = await get('/api/events', { headers: { 'Accept-Language': 'ro' } });
  assert.deepStrictEqual([api.status, (await api.json()).code], [410, 'moved']);
  assert.strictEqual((await get('/api/songs', { method: 'POST', body: '{}' })).status, 410);
  assert.strictEqual((await get('/sw.js')).headers.get('content-type').split(';')[0], 'application/javascript');
  assert.strictEqual((await get('/%2e%2e/server.js')).status, 404);
  assert.deepStrictEqual([fs.readdirSync(dataDir), fs.readFileSync(path.join(dataDir, 'worship.db'), 'utf8')], [['worship.db'], 'untouched']);
  console.log('moved-page: all tests passed');
})().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => { child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });
