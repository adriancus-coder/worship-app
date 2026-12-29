'use strict';

// An event's note is on the event page ("Despre eveniment", Adrian, 30 Dec 2026), not on the
// cards of Evenimente and Acasă: there the name and the time are enough. RO 375.

const { layoutAudit } = require('./harness');

module.exports = {
  name: 'events-note',
  timeout: 120000,
  async run({ app, signIn, check }) {
    const owner = app.cookies.owner;
    const top = (await app.api(owner, 'GET', `/api/events/${app.seed.eventId}`)).body.event;
    await app.api(owner, 'PUT', `/api/events/${top.id}`, { name: top.name, eventDate: top.eventDate, startTime: top.startTime, notes: 'Predica: Nelu Gaju\nAgapă după serviciu' });
    const p = await signIn('leader', { width: 375, lang: 'ro' });
    await p.goto(`${app.url}/events`);
    await p.waitForSelector('.event-card');
    const list = await p.textContent('#events');
    check(!/Agapă/.test(list) && !/Planificat/.test(list), 'Evenimente: no note and no "Planificat" on the cards', list);
    const a = await layoutAudit(p, 'main');
    check(!a.overflow, 'no overflow', a);
    await p.goto(`${app.url}/app`);
    await p.waitForSelector('#now-title');
    check(!/Nelu Gaju/.test(await p.textContent('.home-layout')), 'Acasă: no note under the top event');
    await p.goto(`${app.url}/events/${top.id}`);
    await p.waitForSelector('#event-about:not([hidden])');
    check(/Agapă după serviciu/.test(await p.textContent('#event-notes')), 'the event page has it, under "Despre eveniment"');
    await p.context().close();
  },
};
