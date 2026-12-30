'use strict';

// Church pairing with Sanctuary Voice (docs/BRIDGE.md): the owner pairs once in Settings with a
// code from SV's admin; the event page / live page / console then connect with ONE tap
// ("Conectează la Serviciu duminică (live)"), the code form behind "Conectează cu cod"; a
// non-owner sees no pairing card; "Desparte" forgets it; the token never reaches a browser.
// The bridge is the owner's and the operator's ('screens'): a leader has no Traducere tab,
// no bridge API, no translation source.
// "Trimite automat cântările la traducere" (bridge_auto, Settings, off by default): off = as
// today; on = an event that goes live connects itself to SV's live event with dir_out on and
// the panel says so; no live SV event = nothing; a manual disconnect is respected.
// Against the SV stand-in in fixtures/mock-sv.js (https://sv.test).

const fs = require('fs');
const path = require('path');
const { FIXTURES, layoutAudit, wait } = require('./harness');

module.exports = {
  name: 'bridge-pairing',
  app: { preload: [path.join(FIXTURES, 'mock-sv.js')] },
  timeout: 180000,
  async run({ app, signIn, check }) {
    const { eventId: E } = app.seed;
    const owner = app.cookies.owner;
    // not paired: the event page offers the code form and the hint; the API agrees
    const leader = await signIn('leader', { width: 1024 });
    await leader.goto(`${app.url}/events/${E}`);
    await leader.waitForSelector('#tab-team:not([hidden])');
    check(await leader.isHidden('#tab-bridge') && (await app.api(app.cookies.leader, 'GET', `/api/events/${E}/bridge`)).status === 403, 'a leader: no Traducere tab, the bridge API refused (403)');
    await leader.goto(`${app.url}/events/${E}/live`);
    await leader.waitForSelector('#live:not([hidden])');
    check(await leader.isHidden('#bridge-panel') && await leader.isHidden('#live-translation-sources'), 'a leader\'s live page: no bridge panel, no translation sources');
    await leader.context().close();
    const lp = await signIn('operator', { width: 1024 });
    await lp.goto(`${app.url}/events/${E}`);
    await lp.click('#tab-bridge'); // translation has its own tab
    await lp.waitForSelector('#bridge-card .bridge-connect');
    check(/(Setări|Settings)/.test(await lp.textContent('#bridge-card')) && !(await lp.isHidden('#bridge-code')), 'not paired (the operator): the code form with the hint about pairing in Settings');
    check((await app.api(app.cookies.operator, 'GET', '/api/bridge/pairing')).status === 403, 'the pairing API is the owner\'s');
    // the owner pairs in Settings
    const p = await signIn('owner', { width: 1024 });
    await p.goto(`${app.url}/settings?tab=advanced`);
    await p.waitForSelector('#sv-form:not([hidden])');
    check(/(Neîmperecheată|Not paired)/.test(await p.textContent('#sv-status')), 'Settings: "Neîmperecheată", the pairing form');
    await p.click('#sv-form summary');
    await p.fill('#sv-url', 'https://sv.test');
    await p.fill('#sv-code', 'wrong1');
    await p.click('#sv-pair');
    await p.waitForFunction(() => /\S/.test(document.getElementById('sv-message').textContent));
    check(/(greșit|not valid|wrong)/i.test(await p.textContent('#sv-message')), 'a wrong code: "Cod de conectare greșit"', await p.textContent('#sv-message'));
    await p.fill('#sv-code', 'k7mnpq');
    await p.click('#sv-pair');
    await p.waitForFunction(() => document.getElementById('sv-form').hidden, null, { timeout: 5000 });
    check(/Biserica Harul \(SV\)/.test(await p.textContent('#sv-status')) && !(await p.isHidden('#sv-unpair')), 'paired: "Împerecheată cu „Biserica Harul (SV)”", "Desparte"', await p.textContent('#sv-status'));
    const pairing = (await app.api(owner, 'GET', '/api/bridge/pairing')).body.pairing;
    check(pairing.paired && pairing.svOrgName === 'Biserica Harul (SV)' && !JSON.stringify(pairing).includes('pt-test'), 'the API shows the pairing without the token');
    check(/https:\/\/sv\.test/.test(await p.textContent('#sv-address')) && !(await p.isHidden('#sv-auto-row')) && (await p.getAttribute('#sv-auto', 'aria-pressed')) === 'false' && (await app.api(owner, 'GET', '/api/settings')).body.bridgeAuto === false, 'paired: the address the church is paired with, and "Trimite automat cântările la traducere", off');
    const a = await layoutAudit(p, '#sv-card');
    check(!a.overflow && !a.small.length, 'the card: no overflow, targets >= 44 px', a);
    // "Arată participanților următorul program": off at first; on = SV has the coming events
    // (name, date, time and nothing else); off = an empty list
    const programs = () => JSON.parse(fs.readFileSync(path.join(app.dataDir, 'sv-programs.json'), 'utf8'));
    check((await p.getAttribute('#sv-programs', 'aria-pressed')) === 'false' && !fs.existsSync(path.join(app.dataDir, 'sv-programs.json')), 'the next programme: off, nothing sent to SV');
    await p.click('#sv-programs');
    await p.waitForFunction(() => document.getElementById('sv-programs').getAttribute('aria-pressed') === 'true', null, { timeout: 5000 });
    check(programs().length > 0 && programs().every((e) => Object.keys(e).sort().join() === 'date,name,startsAt,time,timeZone'), 'on: SV gets name, date and time only', programs());
    if (process.env.PROGRAM_SHOTS) await p.locator('#sv-card').screenshot({ path: path.join(process.env.PROGRAM_SHOTS, 'worship-setari.png') });
    await p.click('#sv-programs');
    await p.waitForFunction(() => document.getElementById('sv-programs').getAttribute('aria-pressed') === 'false', null, { timeout: 5000 });
    check(programs().length === 0, 'off: SV is told to show nothing');
    // the event page: one tap
    await lp.reload();
    await lp.click('#tab-bridge');
    await lp.waitForSelector('#bridge-card .bridge-paired');
    await lp.waitForSelector('#bridge-card [data-sv-event]', { timeout: 5000 });
    const buttons = await lp.$$eval('#bridge-card [data-sv-event]', (l) => l.map((b) => `${b.dataset.svEvent}:${b.classList.contains('secondary') ? 'secondary' : 'primary'}:${b.textContent.trim()}`));
    check(buttons.length === 2 && /^sv-live:primary:Conectează la Serviciu duminică.*\(live\)$/.test(buttons[0]) && /^sv-next:secondary:Conectează la Seara/.test(buttons[1]), 'paired: "Conectează la …" per SV event, the live one primary', buttons);
    check(await lp.isHidden('#bridge-code') && /Biserica Harul \(SV\)/.test(await lp.textContent('#bridge-card')), 'no code field until "Conectează cu cod"; the organisation named');
    await lp.click('#bridge-with-code');
    await lp.waitForSelector('#bridge-code');
    check(!(await lp.isHidden('#bridge-code')), '"Conectează cu cod" opens the code form');
    await lp.click('#bridge-card [data-sv-event="sv-live"]');
    await lp.waitForSelector('#bridge-card .bridge-connected', { timeout: 5000 });
    check(/(Limbi|Languages): en, no/.test(await lp.textContent('#bridge-card')), 'one tap: connected to the live SV event (languages en, no)', await lp.textContent('#bridge-card'));
    const status = (await app.api(app.cookies.operator, 'GET', `/api/events/${E}/bridge`)).body;
    check(status.connected && status.connection.svEventId === 'sv-live' && status.pairing.paired && !JSON.stringify(status).includes('bt-sv-live'), 'the event bridge: SV event sv-live, no token in the API');
    // the console shows the same connection; disconnect there
    const op = await signIn('operator', { width: 1280 });
    await op.goto(`${app.url}/events/${E}/operator`);
    await op.waitForSelector('#bridge-panel .bridge-connected', { timeout: 5000 });
    op.on('dialog', (d) => d.accept());
    await op.click('#bridge-panel button:has-text("Deconectează")');
    await op.waitForSelector('#bridge-panel .bridge-paired', { timeout: 5000 });
    await op.waitForSelector('#bridge-panel [data-sv-event]', { timeout: 5000 });
    check(true, 'the console: disconnected, the one-tap list is back');

    // --- "Trimite automat cântările la traducere" (the second seed event goes live) ----------
    const E2 = app.seed.event2Id;
    const svMode = (events) => fs.writeFileSync(path.join(app.dataDir, 'sv-mode.json'), JSON.stringify({ events }));
    const bridgeOf = async () => (await app.api(owner, 'GET', `/api/events/${E2}/bridge`)).body;
    const goLive = async () => { const r = await app.command({ type: 'event.start', eventId: E2 }); if (!r.ok) throw new Error(`event.start: ${JSON.stringify(r)}`); await wait(900); };
    const withdraw = async () => { await app.command({ type: 'event.withdraw', eventId: E2 }); await wait(200); };
    await goLive();
    check((await bridgeOf()).connected === false && global.__svCalls === undefined, 'the switch off: an event going live connects nothing (as today)');
    await withdraw();
    await p.click('#sv-auto');
    await p.waitForFunction(() => document.getElementById('sv-auto').getAttribute('aria-pressed') === 'true', null, { timeout: 5000 });
    check(/(Pornit|On)/.test(await p.textContent('#sv-message')) && (await app.api(owner, 'GET', '/api/settings')).body.bridgeAuto === true, 'the owner turns it on: "Pornit…", the setting is on');
    svMode('none');
    await goLive();
    check((await bridgeOf()).connected === false, 'on, but no SV event: nothing happens');
    await withdraw();
    svMode('planned');
    await goLive();
    check((await bridgeOf()).connected === false, 'on, two SV events and none live: nothing happens');
    await withdraw();
    svMode('live');
    await goLive();
    const autoStatus = await bridgeOf();
    check(autoStatus.connected && autoStatus.connection.svEventId === 'sv-live' && autoStatus.connection.dirOut === true && autoStatus.connection.dirIn === false && autoStatus.connection.auto === true, 'on + a live SV event: connected to it by itself, "Trimite cântările" on, "Afișează traducerea" untouched', autoStatus.connection);
    await lp.goto(`${app.url}/events/${E2}`);
    await lp.click('#tab-bridge');
    await lp.waitForSelector('#bridge-card .bridge-connected', { timeout: 5000 });
    check(!(await lp.isHidden('#bridge-card .bridge-auto-note')) && (await lp.getAttribute('#bridge-dir-out', 'aria-pressed')) === 'true', 'the panel: "Conectat automat …", the dir_out switch on');
    lp.on('dialog', (d) => d.accept());
    await lp.click('#bridge-card button:has-text("Deconectează")');
    await lp.waitForSelector('#bridge-card .bridge-paired', { timeout: 5000 });
    await withdraw();
    await goLive();
    check((await bridgeOf()).connected === false, 'disconnected by hand: the event is not reconnected by itself');
    await withdraw();
    await p.click('#sv-auto');
    await p.waitForFunction(() => document.getElementById('sv-auto').getAttribute('aria-pressed') === 'false', null, { timeout: 5000 });
    check((await app.api(owner, 'GET', '/api/settings')).body.bridgeAuto === false, 'the owner turns it off again');
    await lp.goto(`${app.url}/events/${E}`);
    // unpair: the event page falls back to the code form
    p.on('dialog', (d) => d.accept());
    await p.click('#sv-unpair');
    await p.waitForSelector('#sv-form:not([hidden])', { timeout: 5000 });
    check(/(Neîmperecheată|Not paired)/.test(await p.textContent('#sv-status')), 'unpaired: "Neîmperecheată" again');
    await lp.reload();
    await lp.click('#tab-bridge');
    await lp.waitForSelector('#bridge-card .bridge-connect');
    check(!(await lp.isHidden('#bridge-code')), 'unpaired: the event page offers the code form again');
    await wait(200);
  },
};
