'use strict';

// Stage 7, the notifications centre: rows appear in the person's language, the unread badge on
// "Mai mult", the list with unread marks, "Marchează toate ca citite", the per-kind switches;
// the same count on the "Notificări" row in the menu; a tap on a notification marks it read
// and opens its page. RO 375 / EN 1024.

const { layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'notifications',
  timeout: 180000,
  async run({ app, signIn, check }) {
    const owner = app.cookies.owner;
    const E2 = app.seed.event2Id;
    const positions = (await app.api(owner, 'GET', '/api/positions')).body.positions;
    const memberId = (await app.api(owner, 'GET', '/api/team')).body.users.find((u) => u.email === 'm@x.ro').id;
    await app.api(app.cookies.leader, 'PUT', '/api/me/locale', { locale: 'en' }); // rows are written in the person's language
    await app.api(app.cookies.member, 'PUT', '/api/me/locale', { locale: 'ro' });
    await app.api(app.cookies.leader, 'PUT', `/api/events/${E2}/assignments`, { assignments: [{ userId: memberId, positionId: positions[1].id }] });
    // a setlist change and a live start produce rows for the member; a decline for the leader
    await app.api(owner, 'PUT', `/api/events/${E2}/items`, { items: [{ type: 'verse', reference: 'Ps 100' }] });
    const mine = (await app.api(app.cookies.member, 'GET', `/api/events/${E2}/assignments`)).body.me[0];
    await app.api(app.cookies.member, 'POST', `/api/events/${E2}/assignments/${mine.id}/respond`, { status: 'declined', note: 'Plecat' });
    await wait(200);

    for (const [lang, width, role, expectKind, expectTitle] of [['ro', 375, 'member', 'setlist_changed', /Programul s-a schimbat: Seara/], ['en', 1024, 'leader', 'declined', /Membru cannot come: Chitară/]]) {
      const tag = `[${lang} ${width} ${role}]`;
      const p = await signIn(role, { width, lang });
      await p.goto(`${app.url}/app`);
      await p.waitForSelector('#app-shell .shell-label:not(:empty)');
      await p.waitForFunction(() => { const b = document.querySelector('.shell-badge'); return b && !b.hidden; }, null, { timeout: 5000 });
      const badge = await p.textContent('.shell-badge');
      check(Number(badge) >= 1, `${tag} the unread badge on "Mai mult" (${badge})`);
      await p.click('.shell-more');
      await p.waitForSelector('#shell-panel a[data-page="notifications"]', { state: 'visible' });
      const rowBadge = await p.evaluate(() => { const b = document.querySelector('#shell-panel a[data-page="notifications"] .shell-row-badge'); return b && !b.hidden ? b.textContent : null; });
      check(rowBadge === badge, `${tag} the menu row "Notificări" shows the same count (${rowBadge})`);
      await p.goto(`${app.url}/notifications`);
      await p.waitForSelector('.notif-row');
      const rows = await p.evaluate(() => [...document.querySelectorAll('.notif-row')].map((r) => ({ kind: r.dataset.kind, unread: r.classList.contains('unread'), title: r.querySelector('.notif-title').textContent })));
      const row = rows.find((r) => r.kind === expectKind);
      check(row && expectTitle.test(row.title) && row.unread, `${tag} the list: "${row && row.title}" unread, in the person's language`, rows);
      const a = await layoutAudit(p, 'main');
      check(!a.overflow && !a.small.length, `${tag} notifications page: no overflow, targets >= 44 px`, a);
      // the day heading and the time on the row
      const shape = await p.evaluate(() => ({ day: document.querySelector('.notif-day-head') && document.querySelector('.notif-day-head').textContent, time: document.querySelector('.notif-row .notif-time').textContent, icon: document.querySelector('.notif-row .notif-icon').textContent }));
      check(/^(Azi|Today)$/.test(shape.day) && /^\d{1,2}:\d{2}$/.test(shape.time) && shape.icon.length > 0, `${tag} the list by day: "${shape.day}", the time and an icon on the row`, shape);
      // per-kind switches, folded under "Ce primești"
      check(!(await p.evaluate(() => document.getElementById('notif-prefs-details').open)), `${tag} "Ce primești" starts folded`);
      await p.click('#notif-prefs-details summary');
      const kinds = await p.evaluate(() => [...document.querySelectorAll('#notif-prefs input')].map((i) => `${i.dataset.kind}:${i.checked}`));
      check(kinds.length === 13 && kinds.every((k) => k.endsWith(':true')), `${tag} thirteen kinds, all on`, kinds);
      await p.click('#notif-prefs input[data-kind="reminder"]');
      await p.waitForFunction(() => /\S/.test(document.getElementById('prefs-message').textContent));
      check((await app.api(app.cookies[role], 'GET', '/api/notifications')).body.prefs.reminder === false, `${tag} a switch saves (reminder off)`);
      await p.click('#notif-prefs input[data-kind="reminder"]');
      await wait(200);
      // a tap on one: marked read, then its page opens
      const before = (await app.api(app.cookies[role], 'GET', '/api/notifications')).body;
      const target = before.notifications.find((n) => n.kind === expectKind && !n.readAt);
      await p.click(`.notif-row.unread[data-kind="${expectKind}"] .notif-link`);
      await p.waitForURL(`**/events/${E2}**`);
      check(new URL(p.url()).pathname.startsWith(`/events/${E2}`), `${tag} a notification opens its event`);
      const after = (await app.api(app.cookies[role], 'GET', '/api/notifications')).body;
      check(after.notifications.find((n) => n.id === target.id).readAt && after.unread === before.unread - 1, `${tag} the tapped notification is read (${before.unread} -> ${after.unread} unread)`);
      // mark all read: the badge goes
      await p.goto(`${app.url}/notifications`);
      await p.waitForSelector('.notif-row');
      if (after.unread) await p.click('#notif-read-all');
      await p.waitForFunction(() => !document.querySelector('.notif-row.unread') && document.querySelector('.shell-badge').hidden, null, { timeout: 5000 });
      check(await p.isHidden('#notif-read-all'), `${tag} "Marchează toate ca citite": no unread rows, the badge gone`);
      await p.context().close();
    }

    // "Planifică" three Sundays: two quiet minutes later the team gets ONE "3 evenimente noi"
    // (the owner who planned them does not); it opens the events list
    const announce = (ms) => app.api(owner, 'POST', '/api/notifications/tick', { announce: true, now: new Date(Date.now() + ms).toISOString() });
    await announce(3 * 60 * 1000); // the seeded events: told first
    const seen = new Set((await app.api(app.cookies.member, 'GET', '/api/notifications')).body.notifications.map((n) => n.id));
    const planned = await app.api(owner, 'POST', '/api/events/plan', { dates: ['2031-03-02', '2031-03-09', '2031-03-16'], programme: 'empty' });
    check(planned.status === 201, '"Planifică": three events created', planned.body);
    check((await announce(30 * 1000)).body.sent === 0, 'new events: nothing while events may still be added');
    const told = (await announce(3 * 60 * 1000)).body.sent;
    check(told >= 2, `new events: the team is told once the adding stopped (${told} people)`);
    const news = (await app.api(app.cookies.member, 'GET', '/api/notifications')).body.notifications.filter((n) => n.kind === 'events_added' && !seen.has(n.id));
    check(news.length === 1 && news[0].title === '3 evenimente noi' && news[0].url === '/events', 'new events: the member gets one notice for the three', news);
    check(!(await app.api(owner, 'GET', '/api/notifications')).body.notifications.some((n) => n.kind === 'events_added' && n.title === '3 evenimente noi'), 'new events: not the owner who added them');
    check((await announce(10 * 60 * 1000)).body.sent === 0, 'new events: never twice');
    const p = await signIn('member', { width: 375, lang: 'ro' });
    await p.goto(`${app.url}/notifications`);
    await p.waitForSelector('.notif-row[data-kind="events_added"]');
    const row = await p.evaluate(() => { const r = document.querySelector('.notif-row[data-kind="events_added"]'); return { icon: r.querySelector('.notif-icon').textContent, title: r.querySelector('.notif-title').textContent }; });
    check(row.icon === '📅' && row.title === '3 evenimente noi', '[ro 375 member] the "new events" row with its icon', row);
    await p.context().close();
  },
};
