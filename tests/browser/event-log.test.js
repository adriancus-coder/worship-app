'use strict';

// "Registru" on the event page: the owner opens it from "⋯" and reads who started the programme
// and who did what; the others have no such item.

const { layoutAudit } = require('./harness');

module.exports = {
  name: 'event-log',
  async run({ app, signIn, check }) {
    const { eventId, items } = app.seed;
    await app.command({ type: 'event.start' }, 'operator');
    await app.command({ type: 'worship.goto', itemId: items[2], step: 0 }, 'operator');
    await app.command({ type: 'operator.addItem', target: 'setlist', item: { type: 'song', songId: app.seed.songs.G } }, 'leader');

    for (const width of [375, 1280]) {
      const p = await signIn('owner', { width, lang: 'ro' });
      await p.goto(`${app.url}/events/${eventId}`);
      await p.click('#event-more');
      await p.click('#log-button');
      await p.waitForSelector('.event-log-list li');
      const seen = await p.evaluate(() => ({
        start: document.querySelector('.event-log-start').textContent,
        lines: [...document.querySelectorAll('.event-log-list p')].map((x) => x.textContent),
      }));
      check(/^Programul a fost început de Operator, .+, la \d{2}:\d{2}\.$/.test(seen.start), `${width}: who started it, on top`, seen.start);
      check(seen.lines[0] === 'Lider a adăugat în program: „Sfânt în G”' && seen.lines[1] === 'Operator a trecut proiectorul la: „Șase rânduri”' && seen.lines[2] === 'Operator a început programul' && seen.lines.at(-1) === 'Ana a creat evenimentul', `${width}: who did what, newest first`, seen.lines);
      check(!seen.lines.some((l) => /eventLog\.|\{|undefined/.test(l)), `${width}: every line is a sentence`, seen.lines);
      const a = await layoutAudit(p, '.event-log-view');
      check(!a.overflow && !a.small.length, `${width}: no overflow, targets >= 44 px`, a);
      await p.keyboard.press('Escape');
      await p.waitForSelector('.event-log-view', { state: 'hidden' });
    }

    const op = await signIn('operator', { width: 375, lang: 'ro' });
    await op.goto(`${app.url}/events/${eventId}`);
    await op.waitForSelector('#event-more:not([hidden])');
    check(await op.$eval('#log-button', (b) => b.hidden), 'the operator has no register');
  },
};
