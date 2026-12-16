'use strict';

// The "Doar pe proiector" group under the Program on the live page: the owner sees it at
// any time and whoever holds the projector sees it; the leader (not holding it) does not.
// A tap shows the song on the projector (the owner gets the projector at once when nobody
// connected holds it); the LIVE badge marks the row; ✕ takes the song off the projector.

const { layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'live-projector-only',
  timeout: 120000,
  async run({ app, signIn, check }) {
    const { eventId: E } = app.seed;
    check((await app.command({ type: 'event.start' })).ok, 'the event is live');
    // a song of its own, put projector-only as the console does (not in the team's Program)
    const songId = (await app.api(app.cookies.owner, 'POST', '/api/songs', { title: 'Numai pe pânză', song_key: 'E', sections: [{ type: 'verse', content: '[E]Numai pe pânză\n[A]se vede' }] })).body.song.id;
    const added = await app.command({ type: 'operator.addItem', target: 'projector', item: { type: 'song', songId } });
    const item = added.ok ? (await app.state()).items.find((it) => it.scope === 'projector' && it.songId === songId) : null;
    check(Boolean(item), 'a projector-only song is on the event', added);
    const itemId = item.id;
    const rows = (p) => p.$$('#setlist .projector-only-row');
    const heading = (p) => p.$('#projector-only-heading');

    // --- the leader, not holding the projector: the Program as before ----------------------
    const l = await signIn('leader', { width: 390 });
    await l.goto(`${app.url}/events/${E}/live`);
    await l.waitForSelector('#setlist .live-item');
    await wait(300);
    check((await heading(l)) === null && (await rows(l)).length === 0 && !(await l.textContent('#setlist')).includes('Numai pe pânză'), 'the leader does not see the projector-only song');

    // --- the owner: the group, a tap puts it on the projector ------------------------------
    const o = await signIn('owner', { width: 390 });
    await o.goto(`${app.url}/events/${E}/live`);
    await o.waitForSelector('#projector-only-heading');
    const row = (await rows(o))[0];
    check(Boolean(row) && (await rows(o)).length === 1 && /DOAR PROIECTOR/.test(await row.textContent()) && /Numai pe pânză/.test(await row.textContent()), 'the owner sees "Doar pe proiector" with the song and its tag');
    const a = await layoutAudit(o, '#setlist');
    check(!a.overflow && !a.small.length, 'the live list 390: no overflow, targets >= 44 px', a);
    await o.click('#setlist .projector-only-row .live-item');
    await o.waitForSelector('#setlist .projector-only-row .live-item.current', { timeout: 10000 });
    const st = await app.state();
    check(st.projector.itemId === itemId && st.holder && st.holder.role === 'owner', 'a tap: the owner takes the projector (nobody held it) and the song is on it', { projector: st.projector, holder: st.holder });
    check(/LIVE/.test(await o.textContent('#setlist .projector-only-row')), 'the row carries the LIVE badge');
    await o.waitForFunction(() => /Numai pe pânză/.test((document.querySelector('#current .current-title') || {}).textContent || ''), null, { timeout: 10000 });
    check((await o.$$('#current .step-grid li')).length === 1 && (await o.$$('#setlist .live-badge')).length === 1, 'the page follows the projector: the song and its sections are in the middle, one LIVE badge in the list');
    // "Așteaptă strofa": the projector waits black until the section is picked
    check((await app.state()).projector.waiting === true, 'the projector waits for the section');
    await o.click('#current .step-grid .step');
    await o.waitForFunction(() => !document.getElementById('end-item-button').disabled, null, { timeout: 5000 });
    check((await app.state()).projector.waiting === false, 'the section picked: on the projector, the controls live');
    check((await rows(l)).length === 0, 'the leader still does not see it');

    // --- the operator holding the projector sees the group too -----------------------------
    const op = await signIn('operator', { width: 1024 });
    await op.goto(`${app.url}/events/${E}/live`);
    await op.waitForSelector('#setlist .live-item');
    await wait(300);
    check((await heading(op)) === null, 'the operator without the projector: no group');
    await app.takeProjector('operator');
    await op.waitForSelector('#projector-only-heading', { timeout: 10000 });
    check((await rows(op)).length === 1, 'holding the projector, the operator sees the group');
    const wide = await layoutAudit(op, '#setlist');
    const covered = await op.evaluate(() => { const b = document.querySelector('#setlist .projector-only-row .op-markers').getBoundingClientRect(); const x = document.querySelector('#setlist .projector-only-row .item-remove').getBoundingClientRect(); return b.right > x.left; });
    check(!wide.overflow && !wide.small.length && !covered, 'the live list 1024: no overflow, the tags are not under the ✕', { wide, covered });
    await o.waitForFunction(() => document.querySelector('#projector-only-heading'), null, { timeout: 10000 });
    check((await rows(o)).length === 1, 'the owner keeps seeing it without the projector');

    // --- the owner taps while the operator holds it: asked, then shown on its own ----------
    check(st.projector.itemId === itemId, 'the projector is still on the song');
    const back = await app.command({ type: 'projector.goto', itemId: app.seed.items[0], step: 0 }, 'operator');
    check(back.ok && (await app.state()).projector.itemId === app.seed.items[0], 'the operator moves the projector to the Program');
    await o.waitForFunction(() => !document.querySelector('#setlist .projector-only-row .live-item.current'), null, { timeout: 10000 });
    await o.click('#setlist .projector-only-row .live-item');
    await o.waitForFunction(() => /Ai cerut proiectorul/.test(document.getElementById('live-message').textContent), null, { timeout: 10000 });
    check(Boolean((await app.state()).handover), 'the tap asks for the projector and says to tap again once it is here');
    const accepted = await app.command({ type: 'handover.accept' }, 'operator');
    check(accepted.ok, 'the operator accepts', accepted);
    await o.waitForFunction(() => document.body.classList.contains('projector-away') === false, null, { timeout: 10000 }).catch(() => null);
    await wait(500);
    const got = await app.state();
    check(got.holder.role === 'owner' && got.projector.itemId === app.seed.items[0], 'the owner holds the projector; nothing moved on its own', { projector: got.projector, holder: got.holder });
    await o.click('#setlist .projector-only-row .live-item');
    await o.waitForSelector('#setlist .projector-only-row .live-item.current', { timeout: 10000 });
    check((await app.state()).projector.itemId === itemId, 'the second tap shows the song');

    // --- ✕ takes it off ---------------------------------------------------------------------
    await o.click('#setlist .projector-only-row .item-remove');
    await o.waitForFunction(() => !document.querySelector('#projector-only-heading'), null, { timeout: 10000 });
    const after = await app.state();
    check(!(after.items || []).some((it) => it.id === itemId) && (await rows(op)).length === 0, '✕: the song is gone from the projector list everywhere');
  },
};
