'use strict';

// The live speech translation as the projector source ("Traducere · <limbă>"): flowing
// text (public/captions.js). Four rows from a quarter of the screen down at one size; as a paragraph streams in, the size and the
// rows already on the screen stay as they are, the text moves up a row at a time, a paragraph
// runs on into the next; the console preview breaks the rows the same way; translated lyrics
// keep the fitted, centred look. Against the SV stand-in in fixtures/mock-sv.js.

const fs = require('fs');
const path = require('path');
const { FIXTURES, wait } = require('./harness');

const FIRST = 'Vær vår beskytter, vær du den som våker over oss hver enkelt. Og hjelp oss, Herre, å forbli nær deg i året som kommer.';
const SECOND = 'Hjelp oss så vi ikke fjerner oss fra deg, men hjelp oss til å bevare ditt ord i våre hjerter og å tjene deg med glede.';

module.exports = {
  name: 'projector-captions',
  app: { preload: [path.join(FIXTURES, 'mock-sv.js')] },
  timeout: 120000,
  async run({ app, browser, signIn, check }) {
    const owner = app.cookies.owner;
    const { eventId: E } = app.seed;
    const screen = (await app.api(owner, 'POST', '/api/screens', { name: 'Sală' })).body.screen;
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    page.on('pageerror', (err) => check(false, 'screen page error', err.message));
    await page.goto(`${app.url}${screen.link}`);
    await page.waitForSelector('#output:not([hidden])', { timeout: 6000 });
    await app.command({ type: 'event.start' });
    let port = null;
    for (let i = 0; i < 50 && !port; i += 1) { try { port = JSON.parse(fs.readFileSync(path.join(app.dataDir, 'sv-mock.json'), 'utf8')).port; } catch (err) { await wait(100); } }
    const sv = `http://127.0.0.1:${port}`;
    const say = (id, text, partial = true) => fetch(`${sv}/__sv/translate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ partial, id, translations: { no: text } }) });
    await app.api(owner, 'POST', '/api/bridge/pair', { code: 'K7MNPQ', svBaseUrl: sv });
    await app.api(owner, 'POST', `/api/events/${E}/bridge/connect`, { svEventId: 'sv-live' });
    await app.api(owner, 'POST', `/api/events/${E}/bridge/switches`, { dirIn: true, dirOut: false });
    for (let i = 0; i < 50; i += 1) { if ((await app.api(owner, 'GET', `/api/events/${E}/bridge`)).body.connection.live) break; await wait(100); }
    const op = await signIn('operator', { width: 1280 });
    await op.goto(`${app.url}/events/${E}/operator`);
    check((await app.command({ type: 'projector.source', source: 'translation', lang: 'no' })).ok, 'the projector on Traducere · NO');
    await page.waitForSelector('#output .projector-captions', { timeout: 5000 });
    const look = (p, root) => p.evaluate((sel) => {
      const box = document.querySelector(`${sel} .projector-captions`);
      return box && { size: box.style.fontSize, rows: [...box.querySelectorAll('.captions-rows .caption-row')].map((n) => n.textContent), top: Math.round(box.getBoundingClientRect().top - box.closest('.projector').getBoundingClientRect().top), overflow: [...box.querySelectorAll('.captions-rows .caption-row')].some((n) => n.scrollWidth > n.clientWidth + 1) };
    }, root);

    // --- word by word ------------------------------------------------------------------------
    const seen = [];
    const stream = async (id, text, from = 1) => {
      const words = text.split(' ');
      for (let n = from; n <= words.length; n += 1) { await say(id, words.slice(0, n).join(' ')); await wait(90); seen.push(await look(page, '#output')); }
    };
    await stream('no-1', FIRST);
    await say('no-1', FIRST, false);
    await stream('no-2', SECOND);
    await say('no-2', SECOND, false);
    for (let i = 0; i < 100 && !seen[seen.length - 1].rows.join(' ').endsWith('med glede.'); i += 1) { await wait(100); seen.push(await look(page, '#output')); } // the words still waiting come in
    check(new Set(seen.map((s) => s.size)).size === 1, 'one text size from the first word to the last', [...new Set(seen.map((s) => s.size))]);
    check(seen.every((s) => s.rows.length <= 4 && !s.overflow), 'never more than four rows, inside the safe margin');
    check(seen.every((s) => s.top === 180), 'the rows begin a quarter of the way down (720 px)', seen[0].top);
    // Every step: each row is as it was (the last may have grown), or all moved up by one.
    const kept = (a, b) => a.every((row, i) => i >= b.length || (i === a.length - 1 && a.length < 4 ? b[i].startsWith(row) : b[i] === row || (i === a.length - 1 && b[i].startsWith(row))));
    const jumps = seen.slice(1).filter((s, i) => !kept(seen[i].rows, s.rows) && !kept(seen[i].rows.slice(1), s.rows));
    check(jumps.length === 0, 'words on the screen keep their place; the text only moves up by one row', jumps.slice(0, 2));
    // Several words at once: let in one by one.
    await say('no-2b', 'Vi ber om fred, om kraft og om tro.');
    await wait(150);
    const early = (await look(page, '#output')).rows.join(' ');
    await wait(4000);
    const late = (await look(page, '#output')).rows.join(' ');
    check(!early.endsWith('om tro.') && late.endsWith('Vi ber om fred, om kraft og om tro.'), 'words that arrive together come in one after the other', { early, late });
    const last = seen[seen.length - 1];
    check(last.rows.join(' ').endsWith('tjene deg med glede.'), 'the end of the text is on the screen', last);
    check((await look(op, '#projector-preview')).rows.join('|') === (await look(page, '#output')).rows.join('|'), 'the console preview shows the same rows', await look(op, '#projector-preview'));

    // --- translated lyrics keep their look --------------------------------------------------
    await say('song-0123456789abcdef-1', 'Hellig, hellig, hellig\nHerre Gud allmektig', false);
    await page.waitForSelector('#output .projector-translation', { timeout: 5000 });
    const lyrics = await page.evaluate(() => ({ lines: [...document.querySelectorAll('#output .projector-line')].map((n) => n.textContent), align: getComputedStyle(document.querySelector('#output .projector-text')).textAlign }));
    check(lyrics.lines.join('|') === 'Hellig, hellig, hellig|Herre Gud allmektig' && lyrics.align === 'center', 'a translated song section: its own lines, centred', lyrics);
    await say('no-3', 'Takk, Herre.');
    await page.waitForSelector('#output .projector-captions', { timeout: 5000 });
    check((await look(page, '#output')).rows.join('|') === 'Takk, Herre.', 'after the song the speech starts afresh', await look(page, '#output'));
  },
};
