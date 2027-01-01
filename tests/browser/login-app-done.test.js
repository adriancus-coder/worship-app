'use strict';

// LOGIN-FIRST-TRY, in a page: the app on an iPhone's home screen (navigator.standalone) and the
// Safari view are two browser contexts, so they share no cookies, as on iOS. The sign-in ends
// in the view, and the app, which waits, goes on by itself. Also the notices on /login.
// SHOTS=<dir> keeps screenshots.

const path = require('path');
const { freePort, startTestProvider } = require('../support/account-provider');

module.exports = {
  name: 'login-app-done',
  timeout: 120000,
  app: { env: {} },
  async run({ app, browser, check, errors }) {
    const provider = await startTestProvider({
      clientId: 'worship', clientSecret: 'x', redirectUri: `${app.url}/auth/callback`,
      postLogoutRedirectUri: app.url, backchannelLogoutUri: `${app.url}/auth/backchannel-logout`, port: await freePort(),
    });
    try {
      await app.stop();
      module.exports.app.env = { ACCOUNT_ISSUER: provider.issuer, ACCOUNT_CLIENT_ID: 'worship', ACCOUNT_CLIENT_SECRET: 'x', LOCAL_SIGNIN: 'false', PUBLIC_BASE_URL: app.url };
      await app.start();
      const Database = require('better-sqlite3');
      const db = new Database(path.join(app.dataDir, 'worship.db'));
      const church = db.prepare('SELECT account_key FROM admins ORDER BY id LIMIT 1').pluck().get();
      db.close();
      provider.people.set('sub-ana', { sub: 'sub-ana', name: 'Ana', email: 'ana.ipad@x.ro', emailVerified: true, churches: [church] });
      provider.signInAs('sub-ana');

      const open = async (standalone) => {
        const context = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, locale: 'ro-RO' });
        if (standalone) await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
        const p = await context.newPage();
        p.on('pageerror', (e) => errors.push(e.message));
        return p;
      };
      const shot = async (p, name) => { if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); };

      const home = await open(true);
      const view = await open(false);
      await home.goto(`${app.url}/login`);
      check(await home.locator('#app-waiting').isHidden(), 'nothing extra before it is needed');
      // iOS: the tap leaves the app's page where it is and the address opens in the view
      let to = null;
      await home.route('**/auth/login?app=1', async (route) => {
        to = (await home.context().request.get(route.request().url(), { maxRedirects: 0 })).headers().location;
        await route.fulfill({ status: 204 });
      });
      await home.click('#account-button');
      await home.waitForSelector('#app-waiting:not([hidden])');
      await shot(home, '2-aplicatia-asteapta');
      await view.goto(to);
      check(new URL(view.url()).pathname === '/auth/app-done', 'the view says to close it', view.url());
      await shot(view, '1-inchide-fereastra');
      await home.waitForURL(`${app.url}/app`);
      check(true, 'the app goes on by itself');
      // iOS started the app again while the view was open: the sign-in is taken at the start
      const again = await open(true);
      await again.goto(`${app.url}/login`);
      to = (await again.context().request.get(`${app.url}/auth/login?app=1`, { maxRedirects: 0 })).headers().location;
      await view.goto(to);
      await again.reload();
      await again.waitForURL(`${app.url}/app`);
      check(true, 'also after the app was started again');

      const plain = await open(false);
      for (const [notice, minutes] of [['expired', false], ['failed', false], ['cancelled', false], ['unreachable', true]]) {
        await plain.goto(`${app.url}/login?account=${notice}`);
        const text = await plain.locator('#account-message').textContent();
        check(text.includes('peste câteva minute') === minutes, `[${notice}] ${minutes ? 'says to wait' : 'does not say to wait'}`, text);
        check((text.match(/ncearcă din nou/g) || []).length <= 1, `[${notice}] "try again" at most once`, text);
      }
      check(await plain.locator('#account-button').getAttribute('href') === '/auth/login', 'a normal browser signs in as before');
    } finally {
      await provider.close();
    }
  },
};
