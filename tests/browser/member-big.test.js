'use strict';

// "⤢ Versuri mari" for members: on the follow page the same full-screen view (chords above,
// label, next line, A− / A+, ✕ / Escape / F, wake lock), no live commands; in follow mode it
// follows every move with no control buttons; free mode -> "← Înapoi" / "Înainte →" move only
// this phone; detached -> "Revino la live"; ✕ returns at the same position.

const { layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'member-big',
  app: { env: { SHOW_CHORDS: '1' } }, // the chords are hidden by default (chords-hidden.test.js)
  timeout: 300000,
  async run({ app, signIn, check }) {
    const { eventId: E, items } = app.seed;
    const G = items[0];
    check((await app.command({ type: 'event.start' })).ok, 'the event is live');
    const big = (p) => p.evaluate(() => {
      const d = document.querySelector('dialog.big-lyrics');
      if (!d || !d.open) return null;
      return {
        label: d.querySelector('.big-label').textContent, text: d.querySelector('.big-text').innerText.replace(/\s+/g, ' ').trim(),
        next: d.querySelector('.big-next').textContent, font: parseFloat(getComputedStyle(d.querySelector('.big-text')).fontSize),
        chords: d.querySelectorAll('.big-text .chord-line').length, nav: !d.querySelector('.big-nav').classList.contains('big-nav-exit-only'),
        buttons: [...d.querySelectorAll('.big-nav > button:not(.big-exit)')].filter((b) => !b.hidden && b.getClientRects().length).map((b) => b.textContent.trim()),
        end: d.querySelectorAll('.end-item').length, status: (d.querySelector('.big-status') || {}).textContent || '',
      };
    });
    const at = async () => { const s = await app.state(); return `${s.worship.itemId === G ? 'G' : 'other'}.${s.worship.step}`; };
    const pageLabel = (p) => p.evaluate(() => (document.querySelector('#slide .section-label') || {}).textContent || document.getElementById('slide').innerText.slice(0, 40));

    for (const [lang, width] of [['ro', 375], ['en', 1024], ['ro', 1180]]) {
      const tag = `[${lang} ${width}]`;
      await app.command({ type: 'worship.goto', itemId: G, step: 0 });
      const p = await signIn('member', { width, lang });
      await p.evaluate(() => { try { localStorage.removeItem('wa_big_scale'); localStorage.setItem('wa_text_only', '0'); localStorage.setItem('wa_follow_mode', 'follow'); } catch (e) {} });
      await p.goto(`${app.url}/events/${E}/follow`);
      await p.waitForSelector('#big-open:not([hidden])');
      // follow mode: opens, follows, no control buttons
      await p.click('#big-open');
      await p.waitForSelector('dialog.big-lyrics[open]');
      await p.waitForFunction(() => document.querySelector('dialog.big-lyrics .big-text').innerText.trim().length > 0, null, { timeout: 4000 }).catch(() => {});
      let b = await big(p);
      check(b && /Sfânt în G/.test(b.label) && /Ne ridici/.test(b.text) && b.chords > 0 && b.font > 18 && /Refren|Chorus/.test(b.next) && /Sfânt, sfânt/.test(b.next), `${tag} "Versuri mari" opens: label, chords above, the next line`, b);
      check(!b.nav && b.end === 0 && /(Urmărești live|Following live)/.test(b.status), `${tag} follow mode: no control buttons, no "■ Sfârșit", status "Urmărești live"`, b);
      await app.command({ type: 'worship.next' });
      await p.waitForFunction(() => /Refren|Chorus/i.test(document.querySelector('dialog.big-lyrics .big-label').textContent), null, { timeout: 4000 });
      check(true, `${tag} live moves on -> the view follows (Refren)`);
      const a = await layoutAudit(p, 'dialog.big-lyrics');
      check(!a.overflow && !a.small.length, `${tag} no overflow, targets >= 44 px`, a);
      // ArrowRight / E do nothing to live in follow mode; → detaches this phone only
      await p.keyboard.press('e');
      await wait(300);
      check(await at() === 'G.1' && !(await app.state()).worship.ended, `${tag} E does nothing (no live commands)`);
      await p.keyboard.press('ArrowLeft');
      await wait(300);
      b = await big(p);
      check(await at() === 'G.1' && b.nav && b.buttons.some((x) => /Revino la live|Back to live/.test(x)) && /Ne ridici/.test(b.text), `${tag} ← moves only this phone: detached, "Revino la live" shown, live still at G.1`, b);
      await p.click('dialog.big-lyrics .big-back-live');
      await wait(300);
      b = await big(p);
      check(!b.nav && /Refren|Chorus/i.test(b.label), `${tag} "Revino la live": back at live, the bar is gone`, b);
      // A+ persists
      const before = b.font;
      await p.click('dialog.big-lyrics .big-tools button:nth-child(3)');
      await wait(200);
      check((await big(p)).font > before, `${tag} A+ enlarges`);
      if (width === 375) {
        // zoomed text wraps to the width and runs down (the body scrolls); nothing is cut
        await p.click('dialog.big-lyrics .big-tools button:nth-child(1)'); // "Doar text"
        for (let i = 0; i < 6; i++) { if (await p.evaluate(() => document.querySelector('dialog.big-lyrics .big-tools button:nth-child(3)').disabled)) break; await p.click('dialog.big-lyrics .big-tools button:nth-child(3)'); }
        await wait(300);
        const zoom = await p.evaluate(() => { const body = document.querySelector('dialog.big-lyrics .big-body'); const lines = [...document.querySelectorAll('dialog.big-lyrics .big-line')]; return { lines: lines.length, wide: lines.filter((l) => l.getBoundingClientRect().right > body.getBoundingClientRect().right + 1).length, wrapped: lines.filter((l) => l.classList.contains('fit-wrapped')).length, scrolls: document.querySelector('dialog.big-lyrics').classList.contains('scrolls'), font: parseFloat(getComputedStyle(document.querySelector('dialog.big-lyrics .big-text')).fontSize) };});
        check(zoom.lines > 0 && zoom.wide === 0 && zoom.wrapped > 0, `${tag} A+ at the maximum: the lines wrap to the width (the body scrolls when they run past it), none cut`, zoom);
        await p.click('dialog.big-lyrics .big-tools button:nth-child(1)');
        await p.evaluate(() => { try { localStorage.removeItem('wa_big_scale'); } catch (e) {} });
      }
      // ✕ returns at the same position
      await p.click('dialog.big-lyrics .big-close');
      await wait(200);
      check(!(await big(p)) && /Refren|Chorus/i.test(await pageLabel(p)), `${tag} ✕ closes at the same position (Refren)`);
      // free mode (this phone's own switch, "Derulează liber"): Înapoi / Înainte move only this phone
      await p.click('#follow-mode [data-mode="free"]');
      await wait(400);
      await p.keyboard.press('f');
      await p.waitForSelector('dialog.big-lyrics[open]');
      b = await big(p);
      check(b.nav && b.buttons.length === 2 && /(Navigare liberă|Free navigation)/.test(b.status), `${tag} free mode (key F): "← Înapoi" / "Înainte →", no Revino`, b);
      await p.click('dialog.big-lyrics .big-nav > button:last-child');
      await wait(300);
      b = await big(p);
      check(await at() === 'G.1' && !/Refren|Chorus/i.test(b.label) && b.label.length > 0, `${tag} "Înainte →" moves only the member (live still G.1): ${b.label}`, b);
      await p.keyboard.press('Escape');
      await wait(200);
      check(!(await big(p)) && !/Refren|Chorus/i.test(await pageLabel(p)), `${tag} Escape closes at the member's own position`);
      await p.context().close();
    }

  },
};
