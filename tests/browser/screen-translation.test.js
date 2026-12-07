'use strict';

// A screen fixed on the translation ("Ce arată acest ecran", migration 069): the default
// screen is unchanged (the song), the fixed one shows the idle screen without a bridge and,
// once the bridge is connected with dir_in on, the translated text for its language flowing
// (size from text_size, inside the safe margin, newest at the bottom), while the main
// projector keeps the song; "Pe ce ecrane" leaves it alone; the language is changed live from
// the console ("Ecrane de traducere") and reaches only that screen, saved; a saved language
// the bridge no longer offers shows the idle screen; the text re-flows on resize (two widths).
// Against the SV stand-in in fixtures/mock-sv.js (its /bridge socket on 127.0.0.1).

const fs = require('fs');
const path = require('path');
const { FIXTURES, layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'screen-translation',
  app: { preload: [path.join(FIXTURES, 'mock-sv.js')] },
  timeout: 240000,
  async run({ app, browser, signIn, check }) {
    const owner = app.cookies.owner;
    const { eventId: E } = app.seed;
    const hall = (await app.api(owner, 'POST', '/api/screens', { name: 'Sală' })).body.screen;
    const side = (await app.api(owner, 'POST', '/api/screens', { name: 'Traducere' })).body.screen;
    const openScreen = async (screen, width) => {
      const p = await (await browser.newContext({ viewport: { width, height: 720 } })).newPage();
      p.on('pageerror', (err) => check(false, `screen "${screen.name}" page error`, err.message));
      await p.goto(`${app.url}${screen.link}`);
      await p.waitForSelector('#output:not([hidden])', { timeout: 6000 });
      return p;
    };
    const textOf = (p) => p.evaluate(() => document.querySelector('#output .projector-stage').innerText.replace(/\n+/g, ' / ').trim());
    const flowOf = (p) => p.evaluate(() => {
      const box = document.querySelector('#output .projector-flow');
      const entries = box ? [...box.querySelectorAll('.flow-entry')] : [];
      const last = entries[entries.length - 1];
      const r = box ? box.getBoundingClientRect() : null;
      return {
        present: Boolean(box), size: box ? Math.round(parseFloat(box.style.fontSize) * 10) / 10 : null,
        entries: entries.map((n) => `${n.classList.contains('is-partial') ? '~' : ''}${n.innerText.replace(/\n/g, ' ')}`),
        inside: r ? r.left >= innerWidth * 0.05 - 1 && r.right <= innerWidth * 0.95 + 1 && r.bottom <= innerHeight * 0.95 + 1 : null,
        lastAtBottom: last && r ? Math.abs(last.getBoundingClientRect().bottom - r.bottom) < 2 : null,
        rows: last ? Math.round(last.getBoundingClientRect().height / parseFloat(box.style.fontSize) / 1.22) : null,
      };
    });
    const hallPage = await openScreen(hall, 1280);
    const sidePage = await openScreen(side, 640);

    // --- the default screen is unchanged; the fixed one idles without a bridge ---------------
    check((await app.command({ type: 'event.start' })).ok, 'the event is live');
    await hallPage.waitForFunction(() => /\S/.test(document.querySelector('#output .projector-stage').innerText), null, { timeout: 5000 });
    const hallText = await textOf(hallPage);
    check(/Ne ridici/.test(hallText), 'the default screen shows the song', hallText);
    const fix = await app.api(owner, 'PUT', `/api/screens/${side.id}/display`, { source: 'translation', lang: 'en', textSize: 'm' });
    check(fix.status === 200 && fix.body.screen.fixedLang === 'en' && fix.body.translation.connected === false, 'the side screen is fixed on the translation · EN (no bridge yet)');
    await wait(400);
    check((await textOf(sidePage)) === '' && !(await flowOf(sidePage)).present, 'no bridge: the fixed screen shows the idle screen while the main projector shows the song');
    check((await textOf(hallPage)) === hallText, 'the default screen is untouched');

    // --- the bridge (the stand-in's real /bridge socket), dir_in on: the text flows ----------
    let port = null;
    for (let i = 0; i < 50 && !port; i += 1) { try { port = JSON.parse(fs.readFileSync(path.join(app.dataDir, 'sv-mock.json'), 'utf8')).port; } catch (err) { await wait(100); } }
    check(Boolean(port), 'the SV stand-in serves its socket', port);
    const sv = `http://127.0.0.1:${port}`;
    const control = (p, body) => fetch(`${sv}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    check((await app.api(owner, 'POST', '/api/bridge/pair', { code: 'K7MNPQ', svBaseUrl: sv })).status === 200, 'paired with the stand-in at its local address');
    check((await app.api(owner, 'POST', `/api/events/${E}/bridge/connect`, { svEventId: 'sv-live' })).status === 200, 'the event connected');
    check((await app.api(owner, 'POST', `/api/events/${E}/bridge/switches`, { dirIn: true, dirOut: false })).status === 200, 'dir_in on');
    let status = null;
    for (let i = 0; i < 50 && !(status && status.connection.live); i += 1) { status = (await app.api(owner, 'GET', `/api/events/${E}/bridge`)).body; if (!status.connection.live) await wait(100); }
    check(status && status.connection.live && status.connection.targetLanguages.join(',') === 'en,no', 'the bridge socket is ready (languages en, no)', status && status.connection);
    await sidePage.waitForSelector('#output .projector-flow', { timeout: 5000 });
    await control('/__sv/translate', { partial: true, id: 'e1', translations: { en: 'Holy is the', no: 'Hellig er' } });
    await sidePage.waitForFunction(() => document.querySelector('#output .flow-entry'), null, { timeout: 5000 });
    let f = await flowOf(sidePage);
    check(f.entries.length === 1 && f.entries[0] === '~Holy is the' && f.size === 39.6, 'a partial shows lighter, at the medium size (5.5 % of 720 px)', f);
    await control('/__sv/translate', { partial: false, id: 'e1', translations: { en: 'Holy is the Lord God Almighty, who was and is and is to come.', no: 'Hellig er Herren Gud den allmektige.' } });
    await sidePage.waitForFunction(() => document.querySelector('#output .flow-entry:not(.is-partial)'), null, { timeout: 5000 });
    await control('/__sv/translate', { partial: false, id: 'e2', translations: { en: 'The whole earth is full of his glory.', no: 'Hele jorden er full av hans herlighet.' } });
    await sidePage.waitForFunction(() => document.querySelectorAll('#output .flow-entry').length === 2, null, { timeout: 5000 });
    f = await flowOf(sidePage);
    check(f.entries[0] === 'Holy is the Lord God Almighty, who was and is and is to come.' && f.entries[1] === 'The whole earth is full of his glory.' && f.inside && f.lastAtBottom, 'the finals in full white, in order, the newest at the bottom, inside the safe margin', f);
    const st = await app.state();
    check(st.projector.source === 'content' && (await textOf(hallPage)) === hallText, 'the main projector source and the default screen are unchanged by the translation');
    const a = await layoutAudit(sidePage, '#output');
    check(!a.overflow, 'the screen page 640: no overflow', a);

    // --- text size, "Pe ce ecrane" ----------------------------------------------------------
    check((await app.api(owner, 'PUT', `/api/screens/${side.id}/display`, { source: 'translation', lang: 'en', textSize: 'l' })).status === 200, 'size large');
    await sidePage.waitForFunction(() => parseFloat(document.querySelector('#output .projector-flow').style.fontSize) > 50, null, { timeout: 5000 });
    f = await flowOf(sidePage);
    check(f.size === 54 && f.entries.length === 2, 'the large size (7.5 % of 720 px); the text stays', f);
    const targets = await app.command({ type: 'projector.screens', screenIds: [hall.id] });
    await wait(500);
    check(targets.ok && (await flowOf(sidePage)).entries.length === 2 && /Ne ridici/.test(await textOf(hallPage)), '"Pe ce ecrane" without the fixed screen leaves it on the translation (the exclusion is for the song projection)');
    await app.command({ type: 'projector.screens', screenIds: null });

    // --- the console: "Ecrane de traducere", a tap changes the language of that screen ------
    const op = await signIn('operator', { width: 1280 });
    op.on('pageerror', (err) => check(false, 'console page error', err.message));
    await op.goto(`${app.url}/events/${E}/operator`);
    await op.waitForSelector('#translation-screens:not([hidden])', { timeout: 5000 });
    const rows = await op.$$eval('#translation-screens .translation-screen-row', (l) => l.map((r) => `${r.querySelector('.translation-screen-name').innerText.trim()}:${[...r.querySelectorAll('[data-lang]')].map((b) => `${b.dataset.lang}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`).join(',')}`));
    check(rows.length === 1 && /^Traducere/.test(rows[0]) && /en\*,no$/.test(rows[0]), 'one row: the fixed screen, EN marked, NO offered', rows);
    const b = await layoutAudit(op, '#translation-screens');
    check(!b.overflow && !b.small.length, 'the group: no overflow, targets >= 44 px', b);
    await op.click('#translation-screens [data-lang="no"]');
    await op.waitForFunction(() => document.querySelector('#translation-screens [data-lang="no"]').getAttribute('aria-pressed') === 'true', null, { timeout: 5000 });
    await sidePage.waitForFunction(() => document.querySelectorAll('#output .flow-entry').length === 0, null, { timeout: 5000 });
    check((await app.api(owner, 'GET', '/api/screens')).body.screens.find((s) => s.id === side.id).fixedLang === 'no', 'saved on the screen: NO');
    check((await flowOf(sidePage)).present && (await textOf(hallPage)) === hallText, 'the screen cleared (no replay of the older text), the default screen untouched');
    await control('/__sv/translate', { partial: false, id: 'e3', translations: { en: 'Blessed is he who comes.', no: 'Velsignet er han som kommer.' } });
    await sidePage.waitForFunction(() => document.querySelectorAll('#output .flow-entry').length === 1, null, { timeout: 5000 });
    f = await flowOf(sidePage);
    check(f.entries[0] === 'Velsignet er han som kommer.', 'the new language from the live edge', f);
    check((await app.state()).projector.source === 'content', 'the main projector still on the song');

    // --- a saved language the bridge no longer offers: the idle screen, the row says so -----
    await control('/__sv/languages', { targetLanguages: ['en'] });
    await sidePage.waitForFunction(() => !document.querySelector('#output .projector-flow'), null, { timeout: 5000 });
    await op.waitForSelector('#translation-screens .translation-screen-note', { timeout: 5000 });
    check((await textOf(sidePage)) === '' && /NO/.test(await op.textContent('#translation-screens .translation-screen-note')) && (await op.getAttribute('#translation-screens [data-lang="no"]', 'aria-pressed')) === 'true' && await op.isDisabled('#translation-screens [data-lang="no"]'), 'NO gone from the bridge: the screen idles, the row says so, nothing switched by itself');
    await op.click('#translation-screens [data-lang="en"]');
    await sidePage.waitForSelector('#output .projector-flow', { timeout: 5000 });
    await control('/__sv/translate', { partial: false, id: 'e4', translations: { en: 'Worthy is the Lamb who was slain to receive power and wealth and wisdom and strength and honour and glory and praise.' } });
    await sidePage.waitForFunction(() => document.querySelectorAll('#output .flow-entry').length === 1, null, { timeout: 5000 });

    // --- re-flow on resize: the same text in a narrow and a wide window ---------------------
    const narrow = await flowOf(sidePage);
    await sidePage.setViewportSize({ width: 1280, height: 720 });
    await wait(400);
    const wide = await flowOf(sidePage);
    check(narrow.inside && wide.inside && narrow.rows > wide.rows && narrow.size === wide.size && wide.lastAtBottom, 'the text re-flows with the window: fewer rows when wide, the same size (from the height), inside the safe margin, at the bottom', { narrow, wide });
  },
};
