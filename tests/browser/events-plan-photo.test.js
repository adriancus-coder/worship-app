'use strict';

// ✨ "Din poză" in "Planifică" (fixtures/mock-anthropic.js stands in for the Claude API): the
// leader (RO 375) uploads a planner photo; the dialog swaps the calendar for the services read
// from it (name, date, time, note each), a day that already has an event starts left out; the
// leader corrects a name, leaves one out, creates the rest; they appear with their own name,
// time and note. Nothing is created before "Creează". The API: a member cannot; not a picture: 400.

const path = require('path');
const sharp = require('sharp');
const { FIXTURES, layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'events-plan-photo',
  timeout: 180000,
  app: { preload: [path.join(FIXTURES, 'mock-anthropic.js')], env: { ANTHROPIC_API_KEY: 'test-key', AI_API_URL: 'https://api.anthropic.test', AI_MONTHLY_CALLS: '50' } },
  async run({ app, signIn, check }) {
    const plus = (n) => new Date(Date.parse(`${app.seed.today}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    const photo = await sharp({ create: { width: 1800, height: 700, channels: 3, background: '#ffffff' } }).png().toBuffer();
    // a service already planned on the third day of the photo
    await app.api(app.cookies.leader, 'POST', '/api/events/plan', { dates: [plus(64)], name: 'Deja planificat', programme: 'empty' });
    const before = (await app.api(app.cookies.owner, 'GET', '/api/events?when=upcoming')).body.events.length;

    const p = await signIn('leader', { width: 375, lang: 'ro' });
    await p.goto(`${app.url}/events`);
    await p.waitForSelector('#plan-events:not([hidden])');
    await p.click('#plan-events');
    await p.waitForSelector('#plan-dialog[open] #plan-photo-start:not([hidden])');
    check(await p.isVisible('#plan-photo-pick') && await p.isVisible('#plan-calendar'), 'AI on: "Din poză" above the calendar');
    await p.setInputFiles('#plan-photo-file', { name: 'planificator.png', mimeType: 'image/png', buffer: photo });
    await p.waitForSelector('#plan-photo:not([hidden]) .plan-photo-row', { timeout: 30000 });
    const rows = await p.$$eval('.plan-photo-row', (rs) => rs.map((r) => ({
      on: r.querySelector('.plan-photo-include').getAttribute('aria-pressed'),
      name: r.querySelector('.plan-photo-name').value, date: r.querySelector('.plan-photo-date').value, time: r.querySelector('.plan-photo-time').value,
      notes: r.querySelector('textarea').value, existing: Boolean(r.querySelector('.plan-photo-existing')),
    })));
    check(rows.length === 3 && rows[0].name === 'Cina' && rows[0].date === plus(50) && rows[0].time === '11:00' && /Predica: Ion Popescu/.test(rows[0].notes)
      && rows[1].name === '' && rows[2].time === '' && rows[2].existing && rows.map((r) => r.on).join() === 'true,true,false', 'the services read: name, date, time, note; the busy day starts left out', rows);
    check(await p.isHidden('#plan-calendar') && await p.isHidden('#plan-notes-field') && await p.isHidden('#plan-photo-start') && (await p.textContent('#plan-create')) === 'Creează 2 evenimente', 'the review replaces the calendar; the button counts');
    check((await app.api(app.cookies.owner, 'GET', '/api/events?when=upcoming')).body.events.length === before, 'nothing created yet');
    const a = await layoutAudit(p, '#plan-dialog');
    check(!a.overflow && !a.small.length, 'the review 375: no overflow, targets >= 44 px', a);
    // correct the second one's name, leave the first out
    await p.fill('.plan-photo-row[data-index="1"] .plan-photo-name', 'Seară de laudă');
    await p.click('.plan-photo-row[data-index="0"] .plan-photo-include');
    check((await p.textContent('#plan-create')) === 'Creează 1 eveniment', 'one left out: the button counts');
    await p.click('.plan-photo-row[data-index="0"] .plan-photo-include');
    await p.click('.plan-photo-row[data-index="1"] .plan-photo-include');
    await p.click('#plan-programme [data-programme="empty"]');
    await p.click('#plan-create');
    await p.waitForSelector('#plan-dialog', { state: 'hidden' });
    await wait(300);
    const events = (await app.api(app.cookies.owner, 'GET', '/api/events?when=upcoming')).body.events;
    const made = events.filter((e) => e.eventDate === plus(50));
    check(events.length === before + 1 && made.length === 1 && made[0].name === 'Cina' && made[0].startTime === '11:00', 'only the checked one is created, with its own name and time', events.map((e) => [e.eventDate, e.name]));
    const full = (await app.api(app.cookies.owner, 'GET', `/api/events/${made[0].id}`)).body;
    check(/Îndemn \/ Rugăciune: Maria Ionescu, Dan Pop/.test(full.event.notes || ''), 'its note from the photo', full.event.notes);
    // "Înapoi la calendar" leaves the review
    await p.click('#plan-events');
    await p.waitForSelector('#plan-dialog[open] #plan-photo-start:not([hidden])');
    await p.setInputFiles('#plan-photo-file', { name: 'planificator.png', mimeType: 'image/png', buffer: photo });
    await p.waitForSelector('#plan-photo:not([hidden]) .plan-photo-row', { timeout: 30000 });
    check(await p.getAttribute('.plan-photo-row[data-index="0"] .plan-photo-include', 'aria-pressed') === 'false', 'read again: the day just created starts left out');
    await p.click('#plan-photo-back');
    check(await p.isVisible('#plan-calendar') && await p.isHidden('#plan-photo'), '"Înapoi la calendar"');
    await p.context().close();

    // the API
    check((await app.api(app.cookies.member, 'POST', '/api/events/plan/photo', { image: `data:image/png;base64,${photo.toString('base64')}` })).status === 403, 'a member cannot');
    check((await app.api(app.cookies.leader, 'POST', '/api/events/plan/photo', { image: 'data:image/png;base64,AAAA' })).status === 400, 'not a picture: 400');
    const items = await app.api(app.cookies.leader, 'POST', '/api/events/plan', { items: [{ eventDate: plus(80), name: '', startTime: '', notes: 'x' }], programme: 'empty' });
    const ev = (await app.api(app.cookies.owner, 'GET', `/api/events/${items.body.events[0].id}`)).body.event;
    check(items.status === 201 && /^Serviciu de /.test(ev.name) && ev.startTime, 'items without a name or time: the usual name and time', ev);
    check((await app.api(app.cookies.leader, 'POST', '/api/events/plan', { items: [{ eventDate: plus(81), startTime: '25:00' }] })).status === 400, 'a bad time: 400');
  },
};
