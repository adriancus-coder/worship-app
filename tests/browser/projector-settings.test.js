'use strict';

// "Setări proiector" on the live page and the console: the rare choices (screens, background,
// clock, key, video, translation) are behind the "⋯" next to "Proiector"; closed every time the
// page opens; each row says its state and opens in place; the keys (K) work while it is closed;
// a prepared video has its bar in view; screens left out of the projection are said outside.

const fs = require('fs');
const path = require('path');
const { FIXTURES, layoutAudit } = require('./harness');

module.exports = {
  name: 'projector-settings',
  async run({ app, browser, signIn, check }) {
    const { eventId: E } = app.seed;
    const owner = app.cookies.owner;
    const up = await app.api(owner, 'POST', `/api/media/upload?title=${encodeURIComponent('Clip anunț')}`, fs.readFileSync(path.join(FIXTURES, 'clip.webm')), { 'Content-Type': 'video/webm' });
    check(up.status === 201, 'a clip in the media library');
    const screens = [];
    for (const name of ['Proiector sală', 'Ecran balcon']) screens.push((await app.api(owner, 'POST', '/api/screens', { name })).body.screen.id);
    const fold = () => { try { localStorage.setItem('wa_test_fold', '1'); } catch (err) { /* none */ } }; // the harness leaves the "⋯" alone
    for (const [who, page, width] of [['operator', 'operator', 1366], ['operator', 'operator', 1024], ['operator', 'operator', 375], ['owner', 'live', 1280]]) {
      const tag = `${who} ${width}`;
      const p = await signIn(who, { width, height: 900 });
      await p.context().addInitScript(fold);
      await p.evaluate(fold);
      await app.command({ type: 'clock.set', show: false }, who);
      await p.goto(`${app.url}/events/${E}/${page}`);
      await p.waitForSelector(page === 'live' ? '#live:not([hidden])' : '#console:not([hidden])');
      const rowState = (name) => p.textContent(`[data-tool="${name}"] .projector-tool-state`);
      const text = (selector, re) => p.waitForFunction(([s, r]) => new RegExp(r).test(document.querySelector(s).textContent), [selector, re.source], { timeout: 4000 }).then(() => true, () => false);
      check(await p.isHidden('#projector-settings') && await p.isHidden('#video-bar'), `${tag}: the rare choices start closed`);
      check(await p.isVisible('[data-source="content"]') && await p.isVisible('#projector-preview'), `${tag}: the preview and Cântare / Logo / Negru stay in view`);
      await p.click('#start-button');
      await p.waitForSelector('#start-button', { state: 'hidden' });
      await p.waitForTimeout(300);
      await p.keyboard.press('k');
      check(await text('[data-tool="clock"] .projector-tool-state', /Dreapta jos/), `${tag}: K turns the clock on while closed`, await rowState('clock'));
      check(await p.isHidden('#projector-settings'), `${tag}: the key does not open it`);
      await p.click('#projector-settings-button');
      check(await p.getAttribute('#projector-settings-button', 'aria-expanded') === 'true' && await p.isVisible('[data-tool="video"] summary') && await p.isVisible('#bg-live button'), `${tag}: "⋯" shows the rows`);
      check(await p.isHidden('#clock-panel') && await p.isHidden('#video-panel') && await p.isHidden('#bridge-panel'), `${tag}: every tool closed`);
      check(await text('[data-tool="screens"] .projector-tool-state', /toate \(2\)/) && await text('[data-tool="translation"] .projector-tool-state', /^neconectată$/), `${tag}: the rows say their state`, [await rowState('screens'), await rowState('translation')]);
      for (const row of await p.$$('#projector-settings summary.projector-tool-row')) await row.click();
      check(await p.getAttribute('#clock-panel .clock-toggle', 'aria-pressed') === 'true' && await p.isVisible('#bridge-panel'), `${tag}: a row opens its controls`);
      const audit = await layoutAudit(p, '#projector-settings');
      check(!audit.overflow && audit.small.length === 0, `${tag}: open, no overflow and the targets stay large`, audit);
      await p.click(`[data-screen="${screens[1]}"]`);
      check(await text('#projector-note', /1 din 2/), `${tag}: a screen left out is said under the preview`, await p.textContent('#projector-note'));
      // a video: prepared, the "⋯" closes and its bar is in view; removed, the bar goes
      await p.click('#video-panel .video-row button');
      await p.waitForSelector('#video-bar:not([hidden])');
      await p.waitForSelector('#projector-settings', { state: 'hidden' });
      check(await text('#video-bar', /Clip anunț/) && await p.isVisible('#projector-note'), `${tag}: a prepared video: its bar, the "⋯" closed`);
      const bar = await layoutAudit(p, '#video-bar');
      check(!bar.overflow && bar.small.length === 0, `${tag}: the bar fits`, bar);
      await p.click('#video-clear');
      await p.waitForSelector('#video-bar', { state: 'hidden' });
      await app.command({ type: 'projector.screens', screenIds: null }, who);
      await p.click('#projector-settings-button');
      await p.reload();
      await p.waitForSelector('#projector-settings-button');
      check(await p.isHidden('#projector-settings'), `${tag}: closed again after a reload`);
      await app.command({ type: 'event.withdraw' }, 'owner'); // back to planned for the next role
      await p.context().close();
    }
  },
};
