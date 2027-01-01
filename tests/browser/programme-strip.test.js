'use strict';

// The programme strip (public/programme-strip.js) on live and the console: every song with its
// key and title, what is not a song thin and without words until it is on, the current one
// marked; on a phone it scrolls by itself (not the page) and follows a move; it cannot be tapped.

const { wait } = require('./harness');

const TITLES = ['Să-nalț Jertfa Ta', 'Doamne, Tu ești tot ce am mai scump pe acest pământ', 'Aleluia', 'Vreau să Te laud', 'Mare e credincioșia Ta', 'Isus, Tu ești lumina', 'Cât de mare ești'];

const read = (p, id) => p.evaluate((sel) => {
  const box = document.querySelector(sel);
  const edge = box.getBoundingClientRect();
  const now = box.querySelector('.is-current').getBoundingClientRect();
  return {
    titles: [...box.querySelectorAll('.is-song .strip-title')].map((n) => n.textContent),
    keys: box.querySelectorAll('.is-song .strip-key').length,
    other: [...box.querySelectorAll('.strip-item:not(.is-song)')].map((n) => n.textContent),
    current: box.querySelector('.is-current').textContent,
    inView: now.left >= edge.left - 1 && now.right <= edge.right + 1,
    scrolls: box.scrollWidth > box.clientWidth + 1,
    left: Math.round(box.scrollLeft),
    height: Math.round(edge.height),
    page: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    buttons: box.querySelectorAll('button, a').length,
  };
}, id);

module.exports = {
  name: 'programme-strip',
  async run({ app, signIn, check }) {
    const owner = app.cookies.owner;
    const E = app.seed.eventId;
    const items = [];
    for (const [i, title] of TITLES.entries()) {
      const song = (await app.api(owner, 'POST', '/api/songs', { title, song_key: ['Dm', 'C', 'Am', 'G', 'A', 'Em', 'C#m'][i], sections: [{ type: 'verse', content: `Rând ${i}` }] })).body.song;
      items.push({ type: 'song', songId: song.id });
      if (i === 1) items.push({ type: 'announcement', title: 'Agapă', body: 'x' });
    }
    await app.api(owner, 'PUT', `/api/events/${E}/items`, { items });

    const p = await signIn('operator', { width: 1440 });
    await p.goto(`${app.url}/events/${E}/operator`);
    await p.waitForSelector('#console:not([hidden])');
    check(!(await p.isVisible('#op-strip')), 'before the start: no strip');
    await p.click('#start-button');
    await p.waitForSelector('#op-strip .is-current');
    const wide = await read(p, '#op-strip');
    check(wide.titles.join('|') === TITLES.join('|') && wide.keys === TITLES.length, 'the console: every song with its key and title', wide);
    check(wide.other.length === 1 && wide.other[0] === '' && wide.current.includes(TITLES[0]), 'the announcement has no words, the first song is marked', wide);
    check(!wide.scrolls && !wide.page && wide.buttons === 0 && wide.height <= 48, 'it fits at 1440, one row, nothing to tap', wide);

    const m = await signIn('leader', { width: 390, height: 780 });
    await m.goto(`${app.url}/events/${E}/live`);
    await m.waitForSelector('#live-strip .is-current');
    const phone = await read(m, '#live-strip');
    check(phone.scrolls && !phone.page && phone.inView && phone.left === 0, 'a phone: the strip scrolls, not the page; the current song in view', phone);
    await m.close();

    await p.click('#op-list li:nth-child(3) .op-item');
    await p.waitForFunction(() => /Agapă/.test(document.querySelector('#op-strip .is-current').textContent));
    check(true, 'the announcement is named while it is on');

    // narrower, so that the console's strip scrolls too
    await p.setViewportSize({ width: 390, height: 780 });
    await p.click('#op-list li:nth-child(7) .op-item');
    await p.waitForFunction((title) => document.querySelector('#op-strip .is-current').textContent.includes(title), TITLES[5]);
    await wait(100);
    const moved = await read(p, '#op-strip');
    check(moved.inView && moved.left > 0 && !moved.page, 'after a move the current song is brought into view', moved);
    // scrolled by hand, it stays there when the same song goes on (a tick renders it again)
    await p.evaluate(() => { document.getElementById('op-strip').scrollLeft = 0; });
    await p.click('#op-list li:nth-child(1) .item-done-toggle');
    await wait(500);
    check((await read(p, '#op-strip')).left === 0, 'scrolled by hand, it stays there until the next move');
  },
};
