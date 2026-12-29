'use strict';

// No chords anywhere by default (Adrian, 29 Dec 2026): the song page, Home, the event page,
// live, the big lyrics, the follow page, the console and the projector show the words and the
// key; no chord control is visible. The stored chords survive an edit of the words.

const { laterAnswers } = require('./harness');

const CONTROLS = '#text-only, .text-only-toggle, .arrange-text-only, .chords-toggle, .chords-check, .chords-settings, .chord-line, .chord-tap, .projector-chord';

module.exports = {
  name: 'chords-hidden',
  async run({ app, signIn, check }) {
    const { eventId: E, songs, items } = app.seed;
    const owner = app.cookies.owner;
    const visible = (p) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length).map((x) => x.id || x.className), CONTROLS);
    const p = await signIn('owner', { width: 1280 });
    await laterAnswers(p);

    await p.goto(`${app.url}/songs/${songs.G}`);
    await p.waitForSelector('#sections .lyrics');
    check(/Ne ridici din noaptea grea/.test(await p.innerText('#sections')) && !(await visible(p)).length, 'the song page: the words alone, no chord control', await visible(p));
    check((await p.innerText('#song-mark .key-name')) === 'G', 'the song page: the key stays');

    await p.goto(`${app.url}/events/${E}/edit`);
    await p.click('#items .item-main, .setlist .item-main >> nth=0');
    await p.waitForSelector('.item-detail:not(.is-empty)');
    check(!(await visible(p)).length, 'the event editor: "Ton" without "Cu acorduri"', await visible(p));

    await app.api(owner, 'POST', `/api/events/${E}/start`, {});
    await app.command({ type: 'worship.goto', itemId: items[0], step: 0 });
    await app.command({ type: 'chords.set', show: true }); // even when an event has them on
    await p.goto(`${app.url}/events/${E}/live?view=full`);
    await p.waitForSelector('.current-section .lyrics');
    check(!(await visible(p)).length, 'live: the words alone, no "Acorduri" toggle', await visible(p));
    await p.click('#big-open');
    await p.waitForSelector('.big-text .lyrics, .big-text .big-line');
    check(!(await visible(p)).length, 'the big lyrics: the words alone', await visible(p));

    const m = await signIn('member', { width: 390 });
    await m.goto(`${app.url}/events/${E}/follow`);
    await m.waitForSelector('.lyrics, .big-line');
    check(!(await visible(m)).length, 'the follow page: the words alone', await visible(m));

    await p.goto(`${app.url}/settings`);
    await p.waitForSelector('.settings-tabs');
    await p.click('.settings-tabs [role=tab] >> nth=1');
    check(!(await visible(p)).length, 'Settings: no "Acorduri pe proiector"', await visible(p));

    // the words edited without seeing the chords: the chords stay stored
    await p.goto(`${app.url}/songs/${songs.T3}/edit`);
    await p.waitForSelector('[id$="-0-content"]');
    const field = p.locator('[id$="-0-content"]').first();
    check((await field.inputValue()) === 'Mare ești Tu, Doamne\nMare-i numele Tău', 'the editor: the words alone', await field.inputValue());
    await field.fill('Mare ești Tu, Domnul\nMare-i numele Tău');
    await field.blur();
    await Promise.all([p.waitForResponse((r) => r.request().method() === 'PUT' && /\/api\/songs\/\d+$/.test(r.url())), p.click('#song-form button[type=submit]')]);
    const saved = (await app.api(owner, 'GET', `/api/songs/${songs.T3}`)).body.song.sections.map((s) => s.content);
    check(saved[0] === '[C]Mare ești Tu, [F]Domnul\n[G]Mare-i numele Tău' && saved[1] === '[F]Aleluia, [C]aleluia', 'saved: the new word, every chord still there', saved);
  },
};
