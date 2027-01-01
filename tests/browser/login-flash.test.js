'use strict';

// The sign-in page shows the right way in from its first frame, also when GET
// /api/auth/features is slow or fails: with LOCAL_SIGNIN=false the old form (password,
// passkey) is never there, not even for a moment; with it on, both ways are there; without
// the church account, the old form as always. SHOTS=<dir> keeps screenshots.

const path = require('path');

const ACCOUNT = { ACCOUNT_ISSUER: 'http://127.0.0.1:9', ACCOUNT_CLIENT_ID: 'worship', ACCOUNT_CLIENT_SECRET: 'x' };
const MODES = [
  { name: 'local off', env: { ...ACCOUNT, LOCAL_SIGNIN: 'false' }, account: true, local: false },
  { name: 'both', env: ACCOUNT, account: true, local: true },
  { name: 'no account', env: {}, account: false, local: true },
];

module.exports = {
  name: 'login-flash',
  timeout: 120000,
  app: { env: {} },
  async run({ app, browser, check, errors }) {
    for (const mode of MODES) {
      // the same server again with this mode's settings (the seeding needed the old sign-in)
      await app.stop();
      module.exports.app.env = mode.env;
      await app.start();
      const context = await browser.newContext({ viewport: { width: 390, height: 780 }, locale: 'ro-RO' });
      const p = await context.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.route('**/api/auth/features', async (route) => { await new Promise((r) => setTimeout(r, 400)); await route.abort().catch(() => {}); });
      // every frame: which of the two ways in is on the page
      await p.addInitScript(() => {
        window.seen = { account: 0, local: 0 };
        const shown = (id) => { const n = document.getElementById(id); return n && n.getClientRects().length > 0; };
        const look = () => {
          if (shown('account-button')) window.seen.account += 1;
          if (shown('login-form') || shown('passkey-button')) window.seen.local += 1;
          requestAnimationFrame(look);
        };
        look();
      });
      await p.goto(`${app.url}/login`);
      await p.waitForTimeout(700);
      const seen = await p.evaluate(() => window.seen);
      check((seen.local > 0) === mode.local, `[${mode.name}] the old form ${mode.local ? 'is there' : 'never shows, in no frame'}`, seen);
      check((seen.account > 0) === mode.account, `[${mode.name}] the church account button ${mode.account ? 'is there' : 'is not'}`, seen);
      if (mode.local) check(await p.evaluate(() => document.activeElement.name) === 'email', `[${mode.name}] the cursor is in the email field`);
      if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `${mode.name.replace(' ', '-')}.png`) });
      await context.close();
    }
  },
};
