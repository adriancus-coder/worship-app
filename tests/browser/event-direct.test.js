'use strict';

// No separate "Pregătește" (Adrian, 2 Jan 2027): until the event starts its page is the editor,
// for who has the 'events' right; live or over it reads only, with "Editează programul" in "⋯".
// "Trimite poza": a member sends a photo of the list, the operator sees it on the event page and
// on the console, puts its songs in the programme (settled once saved) or says "Gata".

const path = require('path');
const sharp = require('sharp');
const { FIXTURES, layoutAudit } = require('./harness');

module.exports = {
  name: 'event-direct',
  timeout: 180000,
  app: { preload: [path.join(FIXTURES, 'mock-anthropic.js')], env: { ANTHROPIC_API_KEY: 'test-key', AI_API_URL: 'https://api.anthropic.test', AI_MONTHLY_CALLS: '50' } },
  async run({ app, signIn, check }) {
    const E = app.seed.eventId;
    const E2 = app.seed.event2Id;
    const items = async (id) => (await app.api(app.cookies.owner, 'GET', `/api/events/${id}`)).body.items;
    const photosOf = async (id) => (await app.api(app.cookies.owner, 'GET', `/api/events/${id}/photos`)).body.photos;
    const upload = { name: 'lista.png', mimeType: 'image/png', buffer: await sharp({ create: { width: 600, height: 900, channels: 3, background: '#ffee55' } }).png().toBuffer() };

    // a member: reads, and may send the photo
    const m = await signIn('member', { width: 375, lang: 'ro' });
    await m.goto(`${app.url}/events/${E2}`);
    await m.waitForSelector('#photo-button:visible');
    check(await m.isHidden('#add-bar') && !(await m.locator('.item-grip').count()) && (await m.textContent('#photo-button')) === 'Trimite poza', 'member: nothing to edit, only "Trimite poza"');
    await m.setInputFiles('#photo-file', upload);
    await m.waitForSelector('#photo-send:visible');
    const choice = await layoutAudit(m, '#photo-dialog');
    check(await m.isHidden('#photo-put') && !choice.overflow && !choice.small.length, 'member: only "Trimite operatorului"', choice);
    await m.fill('#photo-note', 'Lista pentru Cina');
    await m.click('#photo-send');
    await m.waitForSelector('#photos-mine .event-photo-row');
    check(await m.isHidden('#photo-dialog') && /la operator/.test(await m.textContent('#photos-mine')) && /a ajuns/.test(await m.textContent('#action-message')), 'member: sent, and it says so');

    // the operator: the notification's link opens it; its songs go in; settled when saved
    const o = await signIn('operator', { width: 375, lang: 'ro' });
    const url = (await app.api(app.cookies.operator, 'GET', '/api/notifications')).body.notifications.find((n) => n.kind === 'event_photo').url;
    await o.goto(`${app.url}${url}`);
    await o.waitForSelector('.event-photo-view[open]');
    const view = await layoutAudit(o, '.event-photo-view');
    check(/Membru/.test(await o.textContent('#event-photo-heading')) && /Lista pentru Cina/.test(await o.textContent('.event-photo-note')) && !view.overflow && !view.small.length, 'operator: the photo large, who sent it and the note', view);
    await o.click('[data-photo-action="use"]');
    await o.waitForSelector('.photo-row', { timeout: 30000 });
    await o.click('#photo-add');
    check((await photosOf(E2))[0].done === false, 'not settled before the programme is saved');
    const before = (await items(E2)).length;
    await o.click('#save-button');
    await o.waitForFunction(() => document.getElementById('photos-in').hidden);
    check((await items(E2)).length === before + 3 && (await photosOf(E2))[0].done, 'saved: the songs are in, the photo is settled');
    await o.context().close();

    // the console: a photo sent now shows at once; "Gata"
    const c = await signIn('operator', { width: 1280, lang: 'ro' });
    await c.goto(`${app.url}/events/${E}/operator`);
    await c.waitForSelector('#console:not([hidden])');
    await m.goto(`${app.url}/events/${E}`);
    await m.setInputFiles('#photo-file', upload);
    await m.click('#photo-send:visible');
    await c.waitForSelector('#photos-in .event-photo-row', { timeout: 8000 });
    check(true, 'the console shows it without a reload');
    await c.click('#photos-in .event-photo-row');
    await c.click('[data-photo-action="done"]');
    await c.waitForSelector('#photos-in', { state: 'hidden' });
    check(/rezolvată/.test(await c.textContent('#op-message')), 'console: "Gata" settles it');
    await c.context().close();

    // the owner: unsaved changes go live with "Începe programul"; live, the page reads only
    const w = await signIn('owner', { width: 375, lang: 'ro' });
    await w.goto(`${app.url}/events/${E}`);
    await w.waitForSelector('#items .item-grip');
    const count = (await items(E)).length;
    await w.click('#items li:last-child [data-action="remove"]');
    await w.click('#event-start');
    await w.waitForURL(`**/events/${E}/live**`);
    check((await items(E)).length === count - 1 && (await app.state(E)).status === 'live', 'a change not saved yet is saved when the event starts');
    await w.goto(`${app.url}/events/${E}`);
    await w.waitForSelector('#event-more:visible');
    check(await w.isHidden('#add-bar') && !(await w.locator('.item-grip').count()), 'live: the page reads only');
    await w.click('#event-more');
    await w.click('#edit-link');
    await w.waitForSelector('#items .item-grip');
    check(/\/edit$/.test(new URL(w.url()).pathname), 'live: "⋯ → Editează programul" edits');
    await w.context().close();
    await m.context().close();
  },
};
