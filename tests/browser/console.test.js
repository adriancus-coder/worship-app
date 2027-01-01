'use strict';

// The operator console: started from the console the operator holds the projector ("Proiectorul
// e al tău": moves the projector; "Echipa e la …", W brings the projector to the team); handed
// to the owner the console moves the one position (the banner says whose the projector is);
// keys → ← B L W, additions "Doar pe proiector" / "În setlist" from the library search, the
// layouts at 1440 / 1024 / 375, a member sent away.

const { layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'console',
  async run({ app, signIn, check }) {
    const { eventId: E } = app.seed;
    const p = await signIn('operator', { width: 1440 });
    await p.goto(`${app.url}/events/${E}`);
    await p.waitForSelector('#event:not([hidden])');
    await p.goto(`${app.url}/events/${E}/operator`);
    await p.waitForSelector('#console:not([hidden])');
    check(await p.$eval('#mode-banner', (b) => b.dataset.mode) === 'notLive', 'before the start: "Evenimentul nu este live"');
    const rows = await p.evaluate(() => [...document.querySelectorAll('#op-list li')].map((li) => Math.round(li.getBoundingClientRect().height)));
    check(rows.length >= 5 && rows.every((h) => h >= 44 && h <= 50), 'the Program in small rows (44 - 50 px each)', rows);
    check((await p.locator('#op-list .item-done-toggle').count()) >= 5 && (await p.locator('#op-list .item-done-toggle[disabled]').count()) >= 5, 'the ticks in the console list, disabled before the start');
    // before the start: both "În setlist" (at the end of the Program, the team sees it) and
    // "Doar pe proiector" (after the Program, projector only, the team never sees it)
    await p.click('#op-tab-add');
    await p.fill('#add-q', 'mare');
    await p.waitForSelector('#add-songs li');
    const beforeStart = await p.evaluate(() => ({ projector: document.querySelectorAll('#add-songs li button[aria-label^="Doar pe proiector"]').length, setlist: document.querySelectorAll('#add-songs li button[aria-label^="În setlist"]').length }));
    const countBefore = (await app.api(app.cookies.owner, 'GET', `/api/events/${E}`)).body.items.length;
    await p.click('#add-songs li >> nth=0 >> button:has-text("În setlist")');
    await p.waitForFunction(() => /Adăugat/.test(document.getElementById('add-search').textContent), null, { timeout: 5000 }); // the panel's message
    const itemsAfter = (await app.api(app.cookies.owner, 'GET', `/api/events/${E}`)).body.items;
    check(beforeStart.projector >= 1 && beforeStart.setlist >= 1 && itemsAfter.length === countBefore + 1 && /Mare ești Tu/.test(itemsAfter[itemsAfter.length - 1].title || itemsAfter[itemsAfter.length - 1].song.title), 'before the start: both options; "În setlist" puts the song at the end of the Program', { beforeStart, countBefore, after: itemsAfter.length });
    await p.click('#add-songs li >> nth=0 >> button:has-text("Doar pe proiector")');
    await p.waitForFunction(() => /echipa nu o vede/.test(document.getElementById('add-search').textContent), null, { timeout: 5000 });
    const teamSees = (await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length;
    await p.click('#op-tab-program');
    await p.waitForFunction((n) => document.querySelectorAll('#op-list li').length === n, countBefore + 2, { timeout: 5000 });
    const consoleRows = await p.evaluate(() => [...document.querySelectorAll('#op-list li')].map((li) => ({ projectorOnly: Boolean(li.querySelector('.op-item.projector-only')), remove: li.classList.contains('has-remove') })));
    check(teamSees === countBefore + 1 && consoleRows.length === countBefore + 2 && consoleRows[consoleRows.length - 1].projectorOnly && consoleRows.every((r) => r.remove) && consoleRows.filter((r) => r.projectorOnly).length === 1, 'before the start: "Doar pe proiector" adds a projector-only song after the Program; the team does not see it; ✕ on every row in the console', { teamSees, consoleRows });
    const evPage = (await app.api(app.cookies.owner, 'GET', `/api/events/${E}`)).body;
    check(Array.isArray(evPage.projectorItems) && evPage.projectorItems.length === 1 && evPage.projectorItems[0].scope === 'projector' && !(await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.projectorItems, 'GET event: projectorItems for the event roles, not for the team');
    const o = await signIn('owner', { width: 1024, lang: 'ro' });
    await o.goto(`${app.url}/events/${E}`);
    await o.waitForSelector('#projector-items:not([hidden]) .setlist-item');
    check(/Mare ești Tu/.test(await o.textContent('#projector-list')) && /DOAR PROIECTOR/.test(await o.textContent('#projector-list')), 'the event page: "Doar pe proiector" under the Program, the song marked');
    await o.click('#projector-list [data-action="projector-remove"]');
    await o.waitForFunction(() => document.getElementById('projector-items').hidden, null, { timeout: 5000 });
    check(/scoasă de pe proiector/.test(await o.textContent('#action-message')), 'its ✕ on the event page takes it out; the section goes');
    await o.context().close();
    await p.waitForFunction((n) => document.querySelectorAll('#op-list li').length === n, countBefore + 1, { timeout: 5000 });
    // the same once more, taken out with the console's ✕ this time
    await p.click('#op-tab-add');
    await p.click('#add-songs li >> nth=0 >> button:has-text("Doar pe proiector")');
    await p.waitForFunction(() => /echipa nu o vede/.test(document.getElementById('add-search').textContent), null, { timeout: 5000 });
    await p.click('#op-tab-program');
    await p.waitForSelector('#op-list li:last-child .item-remove');
    await p.click('#op-list li:last-child .item-remove'); // ✕ on the projector-only row before the start: the REST route, no question
    await p.waitForFunction((n) => document.querySelectorAll('#op-list li').length === n, countBefore + 1, { timeout: 5000 });
    check(true, '✕ before the start takes the projector-only song out again');
    await p.click('#op-tab-add');
    await p.click('#op-tab-program');
    await p.click('#start-button');
    await p.waitForFunction(() => document.getElementById('mode-banner').dataset.mode === 'split');
    // the tick by hand from the console: a tap ticks the second item for everyone, another clears it
    await p.click('#op-list li:nth-child(2) .item-done-toggle');
    await p.waitForSelector('#op-list li:nth-child(2) .item-done-toggle.item-done', { timeout: 5000 });
    check((await app.state()).shown[app.seed.items[1]].marked === true, 'console: a tap on the circle ticks the item by hand (shared)', (await app.state()).shown[app.seed.items[1]]);
    await p.click('#op-list li:nth-child(2) .item-done-toggle');
    await p.waitForFunction(() => !document.querySelector('#op-list li:nth-child(2) .item-done-toggle').classList.contains('item-done'), null, { timeout: 5000 });
    check((await app.state()).shown[app.seed.items[1]].marked === false, 'another tap clears it', (await app.state()).shown[app.seed.items[1]]);
    check(/Proiectorul e al tău/.test(await p.textContent('#mode-title')), 'started from the console: the operator holds the projector, banner "Proiectorul e al tău"');
    const s = () => app.state();
    check((await s()).holder.role === 'operator', 'the state names the operator as the holder');
    // handed to the owner (connected through the test socket): the console moves the one position
    const own = await signIn('owner', { width: 1024 });
    await own.goto(`${app.url}/events/${E}/live`);
    await own.waitForSelector('#live:not([hidden])');
    await p.waitForFunction(() => !document.getElementById('projector-action').disabled, null, { timeout: 5000 });
    await p.click('#projector-action');
    await p.waitForSelector('.handover-pick:not([hidden])');
    check(/Predă lui Ana \(Proprietar\)/.test(await p.textContent('.handover-pick')), '"Predă controlul proiectorului" lists the owner connected', await p.textContent('.handover-pick'));
    await p.click('.handover-pick button');
    await p.waitForFunction(() => document.getElementById('mode-banner').dataset.mode === 'together');
    check(/Proiectorul e la Ana/.test(await p.textContent('#mode-title')), 'handed over: banner "Proiectorul e la Ana (Proprietar)"', await p.textContent('#mode-title'));
    await own.waitForSelector('#mode-controls .handover-line:not([hidden])', { timeout: 3000 }).catch(() => {});
    check(/Operator ți-a predat proiectorul.*apare pe proiector/.test(await own.textContent('#mode-controls .handover-line')), 'the owner is told: "Operator ți-a predat proiectorul: ce schimbi aici apare pe proiector"', await own.textContent('#mode-controls .handover-line'));
    await p.keyboard.press('ArrowRight');
    await wait(300);
    check((await s()).worship.step === 1, 'together: → moves the one main position');
    await p.keyboard.press('b');
    await wait(300);
    check((await s()).projector.source === 'content', 'B without the projector: nothing changes (the sources are the holder\'s)');
    // the operator asks for it back; the owner accepts
    await p.click('#projector-action');
    await own.waitForSelector('.handover-toast:not([hidden])', { timeout: 3000 });
    check(/Operator cere controlul proiectorului/.test(await own.textContent('.handover-toast p')), 'the owner gets "Operator cere controlul proiectorului"');
    await own.click('.handover-toast button:has-text("Acceptă")');
    await p.waitForFunction(() => document.getElementById('mode-banner').dataset.mode === 'split');
    check(!(await p.isHidden('#cross')), 'accepted: the projector is the operator\'s again, "Echipa e la …" with "Sari acolo"');
    await p.keyboard.press('ArrowRight');
    await p.keyboard.press('ArrowRight');
    await wait(400);
    let st = await s();
    check(st.projector.itemId !== st.worship.itemId || st.projector.step !== st.worship.step, 'split: → moves only the projector', { projector: st.projector, worship: st.worship });
    await p.keyboard.press('w');
    await wait(400);
    st = await s();
    check(st.projector.itemId === st.worship.itemId && st.projector.step === st.worship.step, 'W: the projector goes to the team');
    await own.context().close();
    await app.takeProjector('owner'); // the console moves the one position again
    await p.waitForFunction(() => document.getElementById('mode-banner').dataset.mode === 'together');

    // The left column: "Program" fills it; "Adaugă" shows the add panel instead, remembered
    const left = await p.evaluate(() => ({ add: document.getElementById('op-add').hidden, list: document.getElementById('op-list').hidden, tabs: [...document.querySelectorAll('.op-left-tabs [role="tab"]')].map((b) => b.getAttribute('aria-selected')) }));
    check(left.add && !left.list && left.tabs.join() === 'true,false', 'the left column: the Program alone, the add panel behind its tab', left);
    await p.click('#op-tab-add');
    const added = await p.evaluate(() => ({ add: document.getElementById('op-add').hidden, list: document.getElementById('op-list').hidden, stored: localStorage.getItem('wa_op_left') }));
    check(!added.add && added.list && added.stored === 'add', '"Adaugă": the add panel alone, the Program hidden, the choice stored', added);
    // Additions from the library search
    await p.fill('#add-q', 'mare');
    await p.waitForSelector('#add-songs li');
    await p.click('#add-songs li >> nth=0 >> button:has-text("Doar pe proiector")');
    await p.waitForFunction(() => /proiector/.test(document.getElementById('op-message').textContent + (document.querySelector('#add-songs .row-state') || {}).textContent), null, { timeout: 4000 }).catch(() => {});
    await wait(400);
    check(await p.locator('.op-item.projector-only').count() === 1, '"Doar pe proiector": a projector-only item in the console list');
    const place = await p.evaluate(() => { const lis = [...document.querySelectorAll('#op-list > li')]; return { last: lis[lis.length - 1].querySelector('.op-item.projector-only') !== null, remove: Boolean(lis[lis.length - 1].querySelector('.item-remove')) }; });
    check(place.last && place.remove, 'the projector-only item sits last, after the team\'s Program, with a ✕', place);
    // its tick works too, in the accent colour (a small circle inside the 44 px target)
    await p.click('#op-tab-program');
    await p.click('#op-list > li:last-child .item-done-toggle');
    await p.waitForSelector('#op-list > li:last-child .item-done-toggle.is-projector.item-done', { timeout: 5000 });
    const tickBox = await p.evaluate(() => { const b = document.querySelector('#op-list > li:last-child .item-done-toggle'); const c = b.querySelector('.item-done-number').getBoundingClientRect(); const r = b.getBoundingClientRect(); return { target: Math.round(r.width), circle: Math.round(c.width), accent: getComputedStyle(b.querySelector('.item-done-number')).backgroundColor !== getComputedStyle(document.querySelector('#op-list > li:first-child .item-done-number')).backgroundColor }; });
    check(tickBox.target >= 44 && tickBox.circle <= 28 && tickBox.accent, 'the projector-only item ticks by hand: a small circle in another colour, the target still 44 px', tickBox);
    await p.click('#op-list > li:last-child .item-done-toggle');
    await p.waitForFunction(() => !document.querySelector('#op-list > li:last-child .item-done-toggle').classList.contains('item-done'), null, { timeout: 5000 });
    await p.click('#op-tab-add');
    const team = (await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length;
    check(team === 6, 'the team does not see it (the 5 seeded + the one appended before the start)', team);
    await p.fill('#add-q', 'sfant');
    await p.waitForSelector('#add-songs li');
    await p.click('#add-songs li >> nth=0 >> button:has-text("În setlist")');
    await wait(600);
    check((await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length === 7, '"În setlist": the team sees it at once');
    // the projector-only item added by mistake: ✕ takes it out (on the Program tab)
    await p.click('#op-tab-program');
    await p.click('#op-list li:last-child .item-remove');
    await p.waitForFunction(() => document.querySelectorAll('#op-list .op-item.projector-only').length === 0, null, { timeout: 5000 });
    check((await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length === 7, '✕ on it: gone from the console, the team\'s Program untouched');
    // ✕ on a shared song asks once ("Scoate?"), then takes it out of the team's Program; Aranjează on every song
    const arranges = await p.evaluate(() => [...document.querySelectorAll('#op-list li')].map((li) => Boolean(li.querySelector('.item-arrange'))));
    check(arranges.filter(Boolean).length >= 2, 'Aranjează on every song of the list', arranges);
    await p.click('#op-list li:last-child .item-remove');
    check((await p.textContent('#op-list li:last-child .item-remove')).trim() === 'Scoate?' && (await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length === 7, 'a shared item: the first tap asks "Scoate?", nothing removed yet');
    await p.click('#op-list li:last-child .item-remove');
    await p.waitForFunction((n) => document.querySelectorAll('#op-list li').length === n, 6, { timeout: 5000 });
    check((await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length === 6, 'the second tap takes it out of the team\'s Program');
    // "DOAR PROIECTOR" is a button: one tap offers "Pune în setlist", the next puts the song into the team's Program
    await p.click('#op-tab-add');
    await p.fill('#add-q', 'mare');
    await p.waitForSelector('#add-songs li');
    await p.click('#add-songs li >> nth=0 >> button:has-text("Doar pe proiector")');
    await p.waitForFunction(() => /proiector/.test(document.getElementById('op-message').textContent + (document.querySelector('#add-songs .row-state') || {}).textContent), null, { timeout: 4000 }).catch(() => {});
    await p.click('#op-tab-program');
    await p.waitForSelector('#op-list .op-tag-button');
    await p.click('#op-list .op-tag-button');
    check((await p.textContent('#op-list .op-tag-button')).trim() === 'Pune în setlist' && (await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length === 6, 'the tag tapped: "Pune în setlist", nothing changed yet');
    await p.click('#op-list .op-tag-button');
    await p.waitForFunction(() => document.querySelectorAll('#op-list .op-item.projector-only').length === 0, null, { timeout: 5000 });
    check((await app.api(app.cookies.member, 'GET', `/api/events/${E}`)).body.items.length === 7, 'tapped again: the song is in the team\'s Program (the team sees it)');
    for (const [w, h] of [[1440, 900], [1024, 768], [375, 800]]) {
      await p.setViewportSize({ width: w, height: h });
      await wait(300);
      const a = await layoutAudit(p, '#console');
      check(!a.overflow && !a.small.length, `${w}px: no overflow, targets >= 44 px`, a);
    }
    const m = await signIn('member', { width: 375 });
    await m.goto(`${app.url}/events/${E}/operator`);
    check(!new URL(m.url()).pathname.endsWith('/operator'), `a member is sent away (${new URL(m.url()).pathname})`);
  },
};
