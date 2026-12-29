'use strict';

// The event head on phones: an event named after its day ("Duminica") does not say the day
// twice: the date line is the title ("Duminică, 18 octombrie · 15:00") and the name is left
// out. An event with a name of its own keeps the name as the title and the date under it.
// The Program comes first at every width: the notes and the team's answers ("Despre
// eveniment") stand in the details column while no item is open, on phones after the Program.

const { layoutAudit, laterAnswers } = require('./harness');

module.exports = {
  name: 'event-head',
  async run({ app, signIn, check }) {
    const owner = app.cookies.owner;
    const d = new Date(`${app.seed.today}T00:00:00Z`);
    do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() !== 0);
    const sunday = d.toISOString().slice(0, 10);
    const id = (await app.api(owner, 'POST', '/api/events', { name: 'Duminica', eventDate: sunday, startTime: '15:00', notes: 'Predica: Ovidiu Haidemak' })).body.event.id;
    await app.api(owner, 'PUT', `/api/events/${id}/items`, { items: [{ type: 'prayer', who: 'Daniel Iorga' }, { type: 'sermon', title: 'Predica', who: 'Ovidiu Haidemak' }] });
    const positions = (await app.api(owner, 'GET', '/api/positions')).body.positions;
    const users = (await app.api(owner, 'GET', '/api/team')).body.users;
    await app.api(owner, 'PUT', `/api/events/${id}/assignments`, { assignments: [{ userId: users.find((u) => u.email === 'm@x.ro').id, positionId: positions[0].id }] });

    const p = await signIn('owner', { width: 375, lang: 'ro' });
    await p.goto(`${app.url}/events/${id}`);
    await p.waitForSelector('#team-summary:not([hidden])');
    const head = await p.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const top = (s) => Math.round(rect(s).top);
      return { title: document.getElementById('event-name').textContent, whenHidden: document.getElementById('event-when').hidden, statusHidden: document.getElementById('event-status').hidden, aboutAfterList: top('#event-about') >= Math.round(rect('#items').bottom), notes: document.querySelector('#event-notes .note-value').textContent, summary: document.getElementById('team-summary').textContent, listTop: Math.round(rect('.setlist-scroll').top) };
    });
    check(/^Duminică, \d+ \S+( \d{4})? · 15:00$/.test(head.title) && head.whenHidden, 'named after its day: the date line is the title, the name is not repeated', head);
    check(head.aboutAfterList && head.notes === 'Ovidiu Haidemak' && head.statusHidden, 'the note and the team\'s answers come after the Program; "Planificat" is not said', head);
    check(/^Pe poziții: 1 netrimise$/.test(head.summary), 'the team\'s answers without the counts of 0', head);
    check(head.listTop < 222, 'the Program starts in the upper third of the phone screen', head);
    await p.screenshot({ path: process.env.WA_SHOT || '/dev/null' }).catch(() => {});
    const a = await layoutAudit(p, '.event-head');
    check(!a.overflow && !a.small.length, 'the head 375: no overflow, targets >= 44 px', a);

    await p.goto(`${app.url}/events/${id}/edit`);
    await p.waitForFunction(() => document.getElementById('tab-team-count').textContent === '1');
    check(await p.isHidden('#event-about'), '"Pregătește" has no "Despre eveniment": only the event page does');
    // there, live, on the console and on the follow page a button next to the name opens it
    for (const [role, sub] of [['owner', '/edit'], ['owner', '/live'], ['operator', '/operator'], ['member', '/follow']]) {
      for (const width of [320, 1280]) {
        const q = await signIn(role, { width });
        await q.goto(`${app.url}/events/${id}${sub}`);
        await laterAnswers(q);
        await q.click('#about-button');
        const text = await q.textContent('#about-dialog[open] .event-notes');
        const fit = await q.evaluate(() => { const r = document.getElementById('about-button').getBoundingClientRect(); return { size: Math.min(r.width, r.height), overflow: document.documentElement.scrollWidth > window.innerWidth }; });
        check(text === 'Predica: Ovidiu Haidemak' && fit.size >= 44 && !fit.overflow, `[${width}] ${sub}: "Despre eveniment" next to the name opens the notes`, { text, fit });
        await q.click('#about-close');
        await q.context().close();
      }
    }
    await p.goto(`${app.url}/events/${app.seed.eventId}/live`);
    await p.waitForSelector('#live:not([hidden])');
    check(await p.isHidden('#about-button'), 'an event without notes: no button');

    await p.goto(`${app.url}/events/${app.seed.eventId}/edit`);
    await p.waitForSelector('#event-actions .button');
    const own = await p.evaluate(() => ({ title: document.getElementById('event-name').textContent, when: document.getElementById('event-when').hidden ? null : document.getElementById('event-when').textContent }));
    check(own.title === 'Serviciu duminică' && /^\S+, \d+ \S+( \d{4})? · 10:00$/.test(own.when), 'a name of its own: the name is the title, the date under it', own);
    // nothing to save: no bar at the bottom, the Program has the screen; "Șterge evenimentul"
    // sits in the "⋯" menu, no delete card in the Program
    const clean = await p.evaluate(() => ({ bar: document.getElementById('save-bar').hidden, inTools: Boolean(document.querySelector('#event-tools #delete-button')), card: Boolean(document.querySelector('.setlist-scroll .delete-area')), more: !document.getElementById('event-more').hidden, deleteVisible: document.getElementById('delete-button').getBoundingClientRect().width > 0 }));
    check(clean.bar && clean.inTools && !clean.card && clean.more && !clean.deleteVisible, 'clean: no save bar; "Șterge evenimentul" waits in the "⋯" menu', clean);
    await p.click('#event-more');
    await p.waitForSelector('#event-tools.open');
    check(await p.evaluate(() => document.getElementById('delete-button').getBoundingClientRect().width > 0), 'the "⋯" menu shows "Șterge evenimentul"');
    await p.keyboard.press('Escape');
    // a change: the pill with the state and "Salvează" floats at the bottom
    await p.click('#items li:nth-child(1) .item-grip');
    await p.focus('#items li:nth-child(1) .item-grip');
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('#save-bar:not([hidden])');
    const bar = await p.evaluate(() => { const r = document.getElementById('save-bar').getBoundingClientRect(); const shell = document.getElementById('app-shell'); return { dirty: document.getElementById('save-bar').classList.contains('dirty'), state: document.getElementById('save-state').textContent, fixed: getComputedStyle(document.getElementById('save-bar')).position === 'fixed', bottomOnScreen: r.bottom <= window.innerHeight, aboveShell: shell ? r.bottom <= shell.getBoundingClientRect().top + 1 : true, room: document.body.classList.contains('save-bar-shown') }; });
    check(bar.dirty && /nesalvate/i.test(bar.state) && bar.fixed && bar.bottomOnScreen && bar.aboveShell && bar.room, 'unsaved: the pill floats above the bottom bar with the state and "Salvează"', bar);
    const b = await layoutAudit(p, '#save-bar');
    check(!b.overflow && !b.small.length, 'the pill 375: no overflow, targets >= 44 px', b);
    await p.click('#save-button');
    await p.waitForFunction(() => /Salvat/.test(document.getElementById('save-state').textContent));
    await p.waitForFunction(() => document.getElementById('save-bar').hidden, null, { timeout: 6000 });
    check(true, '"Salvat." shows, then the pill goes');
    await p.context().close();

    // a computer: "Despre eveniment" fills the details column, level with the list, until an
    // item is open; the Program starts right under one bar and the tabs
    const w = await signIn('owner', { width: 1440, height: 800 });
    await w.goto(`${app.url}/events/${id}`);
    await w.waitForSelector('#team-summary:not([hidden])');
    const side = () => w.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      return { listTop: Math.round(rect('.setlist-scroll').top), paneTop: Math.round(rect('#detail-home').top), inPane: Boolean(document.querySelector('#detail-home #event-about')), about: !document.getElementById('event-about').hidden, scrolls: document.querySelector('.setlist-scroll').scrollHeight > document.querySelector('.setlist-scroll').clientHeight + 1 };
    });
    const closed = await side();
    check(closed.listTop < 170 && closed.paneTop === closed.listTop && closed.inPane && closed.about && !closed.scrolls, '[1440] the list and "Despre eveniment" start level, near the top; the list fits', closed);
    await w.click('#items li:nth-child(2) .item-main');
    check(!(await side()).about, '[1440] an open item takes the column');
    await w.click('#items li:nth-child(2) .item-main');
    check((await side()).about, '[1440] closed again: "Despre eveniment" is back');
    await w.context().close();
  },
};
