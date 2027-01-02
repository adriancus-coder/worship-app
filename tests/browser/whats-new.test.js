'use strict';

// "Ce e nou" never opens by itself: a device that saw none gets only the invitation pop-up
// (RO 375). "Mai mult → Ce e nou" opens the whole list (RO 375, EN 1024); × closes it.

const { layoutAudit, wait, laterAnswers } = require('./harness');

module.exports = {
  name: 'whats-new',
  timeout: 180000,
  async run({ app, signIn, check }) {
    const E = app.seed.eventId;
    await app.api(app.cookies.leader, 'POST', `/api/events/${E}/attendance/send`, {}); // an invitation for everyone
    const news = (await app.api(app.cookies.member, 'GET', '/api/whats-new')).body;

    const p = await signIn('member', { width: 375, lang: 'ro' });
    await p.goto(`${app.url}/app`);
    await p.waitForSelector('#answer-popup[open]'); // the invitation comes at once, nothing before it
    await p.click('#answer-popup-later');
    await wait(1500);
    check(!(await p.isVisible('#whats-new')), 'a device that saw no release: nothing opens by itself');
    await p.click('.shell-more');
    await p.click('#shell-panel .shell-whats-new');
    await p.waitForSelector('#whats-new[open]');
    const shape = await p.evaluate(() => ({ kicker: document.querySelector('#whats-new .answer-popup-kicker').textContent, titles: document.querySelectorAll('#whats-new h3').length, dates: [...document.querySelectorAll('#whats-new .whats-new-date')].map((d) => d.textContent) }));
    check(shape.kicker === 'Ce e nou' && shape.titles === news.releases.length, 'the menu opens the list, every release for this person', shape);
    // the weekday comes from the release's date, the real day it reached production
    const weekday = (d) => new Intl.DateTimeFormat('ro', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
    check(news.releases.every((r, i) => shape.dates[i].toLowerCase().startsWith(`${weekday(r.date)}, ${Number(r.date.slice(8))} `)), 'every release shows its date, the weekday worked out from it', shape.dates);
    const a = await layoutAudit(p, '#whats-new');
    check(!a.overflow && !a.small.length, 'the list 375: no overflow, targets >= 44 px', a);
    await p.click('#whats-new-close');
    await p.waitForSelector('#whats-new', { state: 'hidden' });
    await p.context().close();

    // the same in English (EN 1024)
    const e = await signIn('member', { width: 1024, lang: 'en' });
    await e.goto(`${app.url}/app`);
    await laterAnswers(e); // the invitation pop-up (answer-popup.test.js) is not this test's
    await e.waitForSelector('#app-shell .shell-label:not(:empty)');
    await e.click('.shell-more');
    await e.waitForSelector('#shell-panel .shell-whats-new', { state: 'visible' });
    check((await e.textContent('#shell-panel .shell-whats-new')).includes('What’s new'), 'the menu has "What’s new"');
    await e.click('#shell-panel .shell-whats-new');
    await e.waitForSelector('#whats-new[open]');
    const all = await e.evaluate(() => ({ title: document.getElementById('whats-new-title').textContent, titles: document.querySelectorAll('#whats-new h3').length, close: document.getElementById('whats-new-close').getAttribute('aria-label'), bottomButton: Boolean(document.querySelector('#whats-new .form-actions')) }));
    check(all.title === 'What’s new in the app' && all.titles >= 1 && all.close === 'Close' && !all.bottomButton, 'the whole list, in English; the × at the top, no button at the end', all);
    await e.context().close();
  },
};
