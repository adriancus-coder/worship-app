'use strict';

// "Poză" on the event page, "Pune cântările în program" (fixtures/mock-anthropic.js stands in for the Claude API):
// the leader uploads a photo of a written song list; the dialog shows each line with the song
// found (misspelt titles and a first line too) and the key from the photo; the one that is not
// in the library is looked up with the picker; the songs enter in the list's order, transposed,
// at the end or in place of the current songs. Nothing is saved before "Salvează".

const path = require('path');
const sharp = require('sharp');
const { FIXTURES, layoutAudit } = require('./harness');

module.exports = {
  name: 'event-photo',
  timeout: 180000,
  app: { preload: [path.join(FIXTURES, 'mock-anthropic.js')], env: { ANTHROPIC_API_KEY: 'test-key', AI_API_URL: 'https://api.anthropic.test', AI_MONTHLY_CALLS: '50' } },
  async run({ app, signIn, check }) {
    const { G, SIX, T3 } = app.seed.songs;
    const photo = await sharp({ create: { width: 600, height: 900, channels: 3, background: '#ffee55' } }).png().toBuffer();
    const upload = { name: 'lista.png', mimeType: 'image/png', buffer: photo };
    const saved = async (id) => (await app.api(app.cookies.owner, 'GET', `/api/events/${id}`)).body.items;
    const rowsOf = (p) => p.$$eval('.photo-row', (rs) => rs.map((r) => ({
      on: r.querySelector('.plan-photo-include') && r.querySelector('.plan-photo-include').getAttribute('aria-pressed'),
      song: r.querySelector('.plan-photo-include') ? r.querySelector('.plan-photo-include').textContent.replace(/^\d+\. /, '') : null,
      key: r.querySelector('.photo-key') && r.querySelector('.photo-key').textContent, warn: Boolean(r.querySelector('.photo-warn')),
    })));

    // the photo is shown first, then it is read into the programme
    const choose = async (pg) => { await pg.setInputFiles('#photo-file', upload); await pg.click('#photo-put:visible'); await pg.waitForSelector('.photo-row', { timeout: 30000 }); };

    // an event without songs, on a phone
    const p = await signIn('leader', { width: 375, lang: 'ro' });
    await p.goto(`${app.url}/events/${app.seed.event2Id}/edit`);
    await p.waitForSelector('#photo-button:not([hidden])');
    const bar = await layoutAudit(p, '#add-bar');
    const at = await p.evaluate(() => ['[data-add="song"]', '#add-more-button', '#photo-button'].map((s) => { const b = document.querySelector(s); return { top: Math.round(b.getBoundingClientRect().top), text: b.textContent.trim(), cut: b.scrollWidth > b.clientWidth }; }));
    check(!bar.overflow && !bar.small.length && at[0].top === at[1].top && at[2].top > at[0].top && at[2].text === 'Încarcă poza cu cântări' && !at.some((b) => b.cut), 'the add bar 375: Cântare and Altele on one row, the photo under them, no overflow, targets >= 44 px', { bar, at });
    await choose(p);
    let rows = await rowsOf(p);
    check(rows.length === 4 && rows[0].song === 'Mare ești Tu' && rows[1].song === 'Șase rânduri' && rows[2].song === 'Sfânt în G' && rows[3].song === null
      && rows.map((r) => r.on).join() === 'true,true,true,' && rows[3].warn, 'each line with the song found; the unknown one says so', rows);
    check(/E/.test(rows[0].key) && /C/.test(rows[0].key) && rows[2].key === null, 'the key of the photo, next to the library\'s', rows);
    check((await p.textContent('#photo-add')).trim() === 'Pune 3 cântări' && await p.isHidden('#photo-mode'), 'the button counts; no songs yet: nothing to replace');
    const a = await layoutAudit(p, '#photo-dialog');
    check(!a.overflow && !a.small.length, 'the list 375: no overflow, targets >= 44 px', a);
    // "Versuri": the words of the song found, and back to the list as it was
    await p.click('.photo-row:nth-child(2) .plan-photo-include');
    await p.click('.photo-row:nth-child(3) .photo-words');
    await p.waitForSelector('#photo-song-words .song-section');
    const peek = await p.evaluate(() => ({ title: document.getElementById('photo-song-title').textContent, words: document.getElementById('photo-song-words').textContent }));
    check(peek.title === 'Sfânt în G' && /Ne ridici din noaptea grea/.test(peek.words) && /Dumnezeu/.test(peek.words) && !/\[/.test(peek.words), '"Versuri" shows the whole song', peek);
    const w = await layoutAudit(p, '#photo-song-dialog');
    check(!w.overflow && !w.small.length, 'the song 375: no overflow, targets >= 44 px', w);
    await p.click('#photo-song-close');
    await p.waitForSelector('#photo-song-dialog', { state: 'hidden' });
    check(await p.isVisible('#photo-dialog') && (await rowsOf(p)).map((r) => r.on).join() === 'true,false,true,', 'back to the list, the choices kept');
    await p.click('.photo-row:nth-child(2) .plan-photo-include');
    check(await p.$('.photo-row:nth-child(4) .photo-words') === null, 'no song found: nothing to open');
    // look the missing one up: the picker opens with what was written and gives the song back
    await p.click('.photo-row:nth-child(4) .photo-search');
    await p.waitForSelector('#song-dialog[open]');
    check(await p.inputValue('#pick-q') === 'Cântare necunoscută', 'the picker searches what was written');
    await p.fill('#pick-q', 'Sfant');
    await p.click('#pick-songs .result-row button[data-icon="plus"]');
    await p.waitForSelector('.photo-row:nth-child(4) .plan-photo-include'); // filled in once the picker has closed
    rows = await rowsOf(p);
    check(rows[3].song === 'Sfânt în G' && rows[3].on === 'true' && !rows[3].warn, 'the song picked takes the line', rows);
    await p.click('.photo-row:nth-child(3) .plan-photo-include');
    check((await rowsOf(p))[2].on === 'false' && (await p.textContent('#photo-add')).trim() === 'Pune 3 cântări', 'a line left out');
    await p.click('#photo-add');
    await p.waitForSelector('#photo-dialog', { state: 'hidden' });
    check((await saved(app.seed.event2Id)).length === 1, 'nothing saved yet');
    await p.click('#save-button');
    await p.waitForFunction(() => /Salvat/.test(document.getElementById('save-state').textContent));
    let items = await saved(app.seed.event2Id);
    check(items.map((i) => i.songId || 0).join() === [0, T3, SIX, G].join() && items[1].displayKey === 'E' && items[1].transpose === 4 && items[2].transpose === 0, 'saved in the list\'s order, in the written key', items.map((i) => [i.title, i.transpose, i.displayKey]));
    await p.context().close();

    // an event with songs, on a computer: they are in the programme already; "in place of"
    const d = await signIn('leader', { width: 1280, lang: 'ro' });
    await d.goto(`${app.url}/events/${app.seed.eventId}/edit`);
    await d.waitForSelector('#photo-button:not([hidden])');
    await choose(d);
    check((await rowsOf(d)).map((r) => r.on).join() === 'false,false,false,' && await d.isDisabled('#photo-add') && await d.isVisible('#photo-mode'), 'songs already in the programme start left out');
    await d.click('#photo-mode [data-mode="replace"]');
    check((await d.textContent('#photo-add')).trim() === 'Pune 3 cântări', 'in place of the songs: all of them');
    await d.click('#photo-add');
    await d.click('#save-button');
    await d.waitForFunction(() => /Salvat/.test(document.getElementById('save-state').textContent));
    items = await saved(app.seed.eventId);
    check(items.map((i) => i.songId || i.type).join() === [T3, 'verse', SIX, 'announcement', G].join(), 'the songs replaced in place, the rest keeps its places', items.map((i) => i.title || i.reference));
    await d.context().close();

    // the API
    const image = `data:image/png;base64,${photo.toString('base64')}`;
    check((await app.api(app.cookies.member, 'POST', '/api/events/songs/photo', { image })).status === 403, 'a member cannot');
    check((await app.api(app.cookies.leader, 'POST', '/api/events/songs/photo', { image: 'data:image/png;base64,AAAA' })).status === 400, 'not a picture: 400');
  },
};
