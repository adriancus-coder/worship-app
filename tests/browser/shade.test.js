'use strict';

// "Nuanță" (the shade of the colours): "Mai mult" → Preferințe changes it at once and keeps it
// after a reload, for that person only, in both themes; the owner sets the church default in
// Setări. The projector never changes.

const { layoutAudit } = require('./harness');

module.exports = {
  name: 'shade',
  async run({ app, signIn, check }) {
    const colours = (p) => p.evaluate(() => {
      const probe = getComputedStyle(document.body).backgroundColor;
      return { background: probe, bar: document.querySelector('meta[name="theme-color"]').content, shade: document.documentElement.dataset.palette };
    });
    const m = await signIn('member', { width: 375, lang: 'ro' });
    await m.goto(`${app.url}/library`);
    await m.waitForSelector('#app-shell .shell-label:not(:empty)');
    const before = await colours(m);
    await m.click('.shell-more');
    await m.click('.shell-panel.visible [data-fold="look"] > summary');
    await m.waitForSelector('.shell-panel.visible [data-palette-choice="warm"]');
    const labels = await m.$$eval('[data-palette-choice]', (l) => l.map((b) => [b.textContent, b.getAttribute('aria-pressed')].join(':')));
    check(labels.join() === 'Albastră:true,Neagră:false,Caldă:false', '"Nuanță": Albastră (selected) · Neagră · Caldă', labels);
    const audit = await layoutAudit(m, '.shell-panel');
    check(!audit.overflow && !audit.small.length, 'the panel 375: no overflow, targets >= 44 px', audit);
    const [saved] = await Promise.all([m.waitForResponse((r) => r.url().endsWith('/api/me/palette')), m.click('[data-palette-choice="warm"]')]);
    const warm = await colours(m);
    check(saved.ok() && warm.shade === 'warm' && warm.background !== before.background && warm.bar !== before.bar, 'Caldă: the page and the browser bar change at once', { before, warm });
    if (process.env.WA_SHOT) { await m.waitForTimeout(400); await m.screenshot({ path: process.env.WA_SHOT }); }
    await m.reload();
    const again = await colours(m);
    check(again.background === warm.background && again.bar === warm.bar, 'it stays after a reload', again);
    await m.request.put(`${app.url}/api/me/theme`, { data: { theme: 'light' } });
    await m.reload();
    const light = await colours(m);
    check(light.shade === 'warm' && ![before.background, warm.background].includes(light.background), 'the light theme has its warm shade too', light);

    const o = await signIn('owner', { width: 1024, lang: 'ro' });
    await o.goto(`${app.url}/settings`);
    await o.waitForSelector('[data-palette-default="navy"][aria-pressed="true"]');
    check((await colours(o)).background === before.background, 'the others keep theirs');
    await o.click('[data-palette-default="warm"]');
    await o.waitForSelector('[data-palette-default="warm"][aria-pressed="true"]');
    await o.reload();
    check((await colours(o)).shade === 'warm', 'the church default reaches a person without a choice');
    await o.goto(`${app.url}/screen`);
    check((await o.evaluate(() => document.documentElement.dataset.palette)) === 'navy', 'the projector ignores the shade');
    await m.context().close();
    await o.context().close();
  },
};
