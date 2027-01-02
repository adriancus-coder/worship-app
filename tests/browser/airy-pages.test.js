'use strict';

// Evenimente, Echipa and "Mai mult" as groups (DESIGN.md "Airy and easy to use"): the next event
// on its card, long lists that start short, the search in a long team, the choices folded in the menu.

const { layoutAudit } = require('./harness');

module.exports = {
  name: 'airy-pages',
  async run({ app, signIn, check }) {
    const owner = app.cookies.owner;
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    for (const { id } of (await app.api(owner, 'GET', '/api/events?when=upcoming')).body.events) await app.api(owner, 'DELETE', `/api/events/${id}`);
    for (const [lang, width] of [['ro', 375], ['en', 1180]]) {
      const tag = `[${lang} ${width}]`;
      const p = await signIn('owner', { width, lang });
      if (lang === 'ro') {
        await p.goto(`${app.url}/events`);
        await p.waitForSelector('.next-card.is-empty');
        await p.click('.next-card.is-empty button');
        check(await p.waitForSelector('#new-dialog[open]').then(() => true, () => false), `${tag} nothing planned: the card says so and its button opens the new event form`);
        for (let n = 1; n <= 9; n++) await app.api(owner, 'POST', '/api/events', { name: `Slujba ${n}`, eventDate: day(n * 7), startTime: '10:00' });
        await app.api(owner, 'POST', '/api/events', { name: 'Trecut demult', eventDate: day(-30), startTime: '10:00' });
      }
      await p.goto(`${app.url}/events`);
      await p.waitForSelector('#events .event-card');
      const first = await p.evaluate(() => ({ next: document.querySelector('.next-card').textContent, rows: document.querySelectorAll('#events li').length, past: /Trecut demult/.test(document.querySelector('main').textContent) }));
      check(/Slujba 1/.test(first.next) && /(peste 7 zile|in 7 days)/.test(first.next) && first.rows === 8 && !first.past, `${tag} Viitoare: the next event on its card, the others after it, no past event`, first);
      const a = await layoutAudit(p, 'main');
      check(!a.overflow && !a.small.length, `${tag} Evenimente: no overflow, targets >= 44 px`, a);
      await p.click('#tab-past');
      await p.waitForFunction(() => /Trecut demult/.test(document.getElementById('events').textContent));
      check(await p.isHidden('#events-next') && !/Slujba/.test(await p.textContent('#events-panel')) && /when=past/.test(p.url()), `${tag} Trecute: only the past ones, the tab in the URL`);
      await p.reload();
      await p.waitForFunction(() => /Trecut demult/.test(document.getElementById('events').textContent));
      check(await p.getAttribute('#tab-past', 'aria-selected') === 'true', `${tag} a reload stays on Trecute`);
      await p.click('#tab-upcoming');
      await p.waitForSelector('a.next-card');
      await p.click('.next-card');
      await p.waitForURL(/\/events\/\d+\/edit/);
      check(true, `${tag} the card opens the event`);

      if (lang === 'ro') for (let n = 1; n <= 9; n++) await app.api(owner, 'POST', '/api/team', { name: `Ștefan ${n}`, email: `s${n}@x.ro`, role: 'member' });
      await p.goto(`${app.url}/team`);
      await p.waitForSelector('#team .team-row');
      check(await p.locator('#team .team-row').count() === 10 && await p.isVisible('#member-search') && await p.isVisible('#members-more'), `${tag} a long team: ten people, the search, "Arată toți"`);
      const b = await layoutAudit(p, 'main');
      check(!b.overflow && !b.small.length, `${tag} Echipa: no overflow, targets >= 44 px`, b);
      await p.fill('#member-search', 'stefan 9');
      check((await p.$$eval('#team .team-name', (l) => l.map((x) => x.textContent))).join() === 'Ștefan 9', `${tag} the search finds a name without diacritics`);
      await p.fill('#member-search', 'zzz');
      check(await p.isVisible('#search-none') && await p.isHidden('#team'), `${tag} nobody found: a sentence, no empty card`);
      await p.fill('#member-search', '');
      await p.click('#members-more');
      check(await p.locator('#team .team-row').count() > 10 && await p.isHidden('#members-more'), `${tag} everybody`);

      await p.click('.shell-more');
      await p.waitForSelector('.shell-panel.visible');
      check(!(await p.isVisible('[data-theme-choice="dark"]')) && !(await p.isVisible('[data-view-as="member"]')) && /·/.test(await p.textContent('[data-fold="look"] .shell-row-value')), `${tag} the menu starts short: the look and "Vezi aplicația ca" say what is on`);
      await p.click('[data-fold="look"] > summary');
      await p.waitForTimeout(250);
      const c = await layoutAudit(p, '.shell-panel');
      check(await p.isVisible('[data-theme-choice="dark"]') && !c.overflow && !c.small.length, `${tag} the look opens under its row: no overflow, targets >= 44 px`, c);
      await p.context().close();
    }
  },
};
