'use strict';

// The follow page on a phone: the lyrics large, near the top, without chords; the key beside
// the title; the line that says whom the phone follows; every setting in the "Aa" sheet; the
// slide under a finger (it goes with it, moves on past 60 px or with a flick, stays when let
// go while coming back or at the edge). RO 390 / EN 1024.

const { layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'follow-page',
  async run({ app, signIn, check }) {
    const { eventId: E, items } = app.seed;
    await app.command({ type: 'event.start' });
    const at = async () => { const s = await app.state(); return `${items.indexOf(s.worship.itemId)}.${s.worship.step}`; };

    for (const [lang, width, height] of [['ro', 390, 844], ['en', 1024, 768], ['ro', 320, 568]]) {
      const tag = `[${lang} ${width}]`;
      await app.command({ type: 'worship.goto', itemId: items[0], step: 0 });
      const p = await signIn('member', { width, height, lang });
      await p.goto(`${app.url}/events/${E}/follow`);
      await p.waitForSelector('#slide .lyrics');
      const view = await p.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const exit = box('.follow-head .shell-exit');
        const open = box('#options-open');
        const lyrics = document.querySelector('#slide .lyrics');
        return { top: box('#slide .lyrics').top / window.innerHeight, font: parseFloat(getComputedStyle(lyrics).fontSize), chords: document.querySelectorAll('#slide .chord-line').length,
          key: document.querySelector('#slide .slide-title .key-badge').textContent, oneRow: Math.abs(exit.top + exit.height / 2 - open.top - open.height / 2) < 6,
          following: document.getElementById('following').textContent, position: document.getElementById('position').textContent, text: lyrics.textContent };
      });
      check(view.top < (height < 600 ? 0.42 : 0.35) && view.font >= 24 && view.chords === 0 && /Ne ridici din noaptea grea/.test(view.text), `${tag} the lyrics start near the top, large, no chords`, view);
      check(/G/.test(view.key) && view.oneRow && view.following.length > 5 && /^(Cântare|Song) · 1 (din|of) 5$/.test(view.position), `${tag} the key by the title; exit and "Aa" in one row; whom it follows; "Cântare · 1 din 5"`, view);
      let a = await layoutAudit(p, '#follow');
      check(!a.overflow && !a.small.length, `${tag} no overflow, targets >= 44 px`, a);
      if (width < 900) {
        const nav = await p.evaluate(() => ({ bottom: Math.round(document.getElementById('manual-nav').getBoundingClientRect().bottom), screen: window.innerHeight }));
        check(Math.abs(nav.bottom - nav.screen) <= 1, `${tag} "← Înapoi / Înainte →" at the bottom of the screen`, nav);
      }
      check(!(await p.isVisible('#big-open')) && !(await p.isVisible('#follow-mode')), `${tag} the settings are out of the way`);

      await p.click('#options-open');
      check(await p.isVisible('#big-open') && await p.isVisible('#whole-song') && await p.isVisible('#follow-mode') && await p.isVisible('.follow-options .notation-switch'), `${tag} "Aa": big lyrics, the whole song, how to follow, the key's notation`);
      await wait(600);
      a = await layoutAudit(p, '#options');
      const fits = await p.evaluate(() => { const r = document.getElementById('options').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight + 1 && r.left >= 0 && r.right <= window.innerWidth + 1; });
      check(!a.overflow && !a.small.length && fits, `${tag} the sheet fits, targets >= 44 px`, a);
      const font = () => p.$eval('#slide .lyrics', (n) => parseFloat(getComputedStyle(n).fontSize));
      const before = await font();
      await p.click('#text-larger');
      check(await font() > before, `${tag} A+ enlarges the lyrics behind the sheet`);
      await p.click('#text-smaller');
      await p.mouse.click(5, 5);
      check(await p.waitForSelector('#options', { state: 'hidden', timeout: 1000 }).then(() => true, () => false), `${tag} a tap beside the sheet closes it`);

      if (width === 390) {
        const cdp = await p.context().newCDPSession(p);
        const box = await p.locator('#slide .lyrics').boundingBox();
        const y = box.y + 20;
        const clock = { at: Date.now() / 1000 };
        const touch = (type, x, dt = 0.016) => { clock.at += dt; return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }], timestamp: clock.at }); };
        const down = async (y0, ys, dt = 0.016) => {
          const send = (type, yy) => { clock.at += dt; return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: yy === undefined ? [] : [{ x: 60, y: yy }], timestamp: clock.at }); };
          clock.at = Date.now() / 1000;
          await send('touchStart', y0);
          for (const yy of ys) await send('touchMove', yy);
          return () => send('touchEnd');
        };
        const drag = async (from, xs, dt) => { clock.at = Date.now() / 1000; await touch('touchStart', from); for (const x of xs) await touch('touchMove', x, dt); };
        const left = () => p.$eval('#slide', (n) => Math.round(n.getBoundingClientRect().left));
        const label = () => p.$eval('#slide .section-label', (n) => n.textContent);
        const steps = (from, to, n) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);

        // the "Aa" sheet goes with the finger on its top part
        const top = () => p.$eval('#options', (n) => Math.round(n.getBoundingClientRect().top));
        await p.click('#options-open');
        await wait(600);
        const open = await top();
        let up = await down(open + 25, steps(open + 25, open + 85, 6));
        await wait(150); // held still: no speed left
        const pulled = await top() - open;
        clock.at += 0.15;
        await up();
        await wait(600);
        check(Math.abs(pulled - 60) <= 2 && await top() === open, 'the "Aa" sheet goes with the finger; let go near its place, it comes back', pulled);
        up = await down(open + 25, steps(open + 25, open + 85, 3));
        await up();
        check(await p.waitForSelector('#options', { state: 'hidden', timeout: 1000 }).then(() => true, () => false), 'a quick flick down closes it');

        await drag(300, steps(300, 180, 12));
        await p.waitForSelector('.slide-peek-right .lyrics', { state: 'attached' });
        await wait(100);
        const held = { left: await left(), peek: await p.$eval('.slide-peek-right', (n) => ({ left: Math.round(n.getBoundingClientRect().left), text: n.textContent })) };
        check(held.left <= -100 && held.left >= -120 && Math.abs(held.peek.left - held.left - 390) <= 2 && /Sfânt, sfânt/.test(held.peek.text), 'the slide goes with the finger, the next section beside it', held);
        await touch('touchEnd');
        await p.waitForFunction(() => /Refren/.test(document.querySelector('#slide .section-label').textContent));
        await wait(600);
        check(await left() === 0 && !(await p.$('.slide-peek')) && await at() === '0.0' && await p.isVisible('#back-live') && !(await p.$('dialog.big-lyrics[open]')), 'let go: this phone is on the next section, at rest; live did not move; "Revino la live"');

        await p.click('#manual-prev');
        await wait(40);
        await drag(200, []); // caught on its way, then let go: it finishes, and it is not a tap
        const caught = await left();
        await wait(120);
        const still = await left();
        await touch('touchEnd');
        await wait(600);
        check(caught !== 0 && still === caught && await left() === 0 && /Strofa 1/.test(await label()) && !(await p.$('dialog.big-lyrics[open]')), 'a finger stops the moving slide; let go, it goes on', { caught, still });
        await p.click('#manual-next');
        await wait(600);

        await drag(150, steps(150, 195, 3), 0.01);
        await touch('touchEnd');
        await wait(600);
        check(/Strofa 1/.test(await label()), 'a short quick flick is enough (back to the verse)', await label());

        await drag(200, steps(200, 330, 13));
        const edge = await left();
        await touch('touchEnd');
        await wait(600);
        check(edge > 20 && edge < 115 && await left() === 0 && /Strofa 1/.test(await label()), 'at the start it gives a little, then comes back', edge);

        await drag(320, [...steps(320, 200, 12), ...steps(200, 250, 4)]);
        await touch('touchEnd');
        await wait(600);
        check(/Strofa 1/.test(await label()) && await left() === 0, 'let go while coming back: it stays', await label());

        await p.click('#manual-next');
        check(/Refren/.test(await label()), '"Înainte →" moves at once');
        const apart = await p.evaluate(() => document.getElementById('back-live').getBoundingClientRect().bottom <= document.querySelector('#proposals button').getBoundingClientRect().top);
        check(apart, '"Revino la live" floats above the buttons, never over them');
        await p.click('#back-live');
        await wait(100);
        check(/Strofa 1/.test(await label()), '"Revino la live"');
        await p.click('#slide .lyrics');
        check(await p.waitForSelector('dialog.big-lyrics[open]', { timeout: 2000 }).then(() => true, () => false) && await p.locator('dialog.big-lyrics .chord-line').count() === 0, 'a tap on the lyrics: the big lyrics, no chords');
      }
      await p.context().close();
    }
  },
};
