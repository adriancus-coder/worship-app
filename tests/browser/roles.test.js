'use strict';

// TEAM-ROLES: Echipa → a person → "Editează": the role (Lider, Operator, Membru) and the
// ticks; the person's sheet and their own app follow; a role set at the church account is
// read-only here, with the link there; "Profilul meu" chooses the page an event opens on.
// RO 375 / EN 1024.

const path = require('path');
const Database = require('better-sqlite3');
const { layoutAudit } = require('./harness');

module.exports = {
  name: 'roles',
  timeout: 180000,
  async run({ app, signIn, check }) {
    const E = app.seed.eventId;
    const shots = process.env.ROLES_SHOTS;
    const o = await signIn('owner', { width: 375, lang: 'ro' });
    const edit = async (name) => {
      await o.goto(`${app.url}/team`);
      await o.locator('#team .team-row', { hasText: name }).first().locator('.person-open').click();
      await o.click('#person-actions button:has-text("Editează")');
      await o.waitForSelector('#edit-dialog[open]');
    };
    const ticked = () => o.$$eval('#edit-duties [data-duty]:checked', (l) => l.map((x) => x.dataset.duty).join(','));
    await edit('Membru');
    const options = await o.$$eval('#edit-role option', (l) => l.map((x) => x.value));
    check(options.join(',') === 'leader,operator,member' && !(await o.locator('#edit-duties').count()), 'three roles to choose from; a member has nothing to tick', options);
    await o.selectOption('#edit-role', 'operator');
    check(await ticked() === 'songs,live,projector', 'Operator starts with songs, live and the projector', await ticked());
    await o.uncheck('[data-duty="projector"]');
    check(await ticked() === 'songs,live', 'without the projector: live stays', await ticked());
    await o.uncheck('[data-duty="live"]');
    await o.check('[data-duty="projector"]');
    check(await ticked() === 'songs,live,projector', 'the projector brings live', await ticked());
    await o.uncheck('[data-duty="songs"]');
    check(await o.locator('[data-duty="school"]').count() === 1, '"only the Sunday school" is offered without the songs');
    await o.check('[data-duty="songs"]');
    await o.uncheck('[data-duty="projector"]');
    const a = await layoutAudit(o, '#edit-dialog');
    check(!a.overflow && !a.small.length, 'the dialog 375: no overflow, targets >= 44 px', a);
    if (shots) await o.screenshot({ path: path.join(shots, 'rol-375.png') });
    await o.click('#edit-submit');
    await o.waitForFunction(() => !document.getElementById('edit-dialog').open);
    await o.locator('#team .team-row', { hasText: 'Membru' }).first().locator('.person-open').click();
    await o.waitForSelector('#person-dialog[open] .person-duties');
    const sheet = await o.textContent('#person-body');
    check(/Operator/.test(sheet) && /Cântări și programe · Live/.test(sheet) && !/Proiector|null/.test(sheet), 'the person\'s sheet: the role and what is ticked', sheet);

    // that person's app: no projector pages; live without the projector
    const m = await signIn('member', { width: 1024, lang: 'en' });
    await m.goto(`${app.url}/app`);
    await m.waitForSelector('#app-shell .shell-label:not(:empty)');
    await m.click('.shell-more');
    await m.waitForSelector('#shell-panel:not([hidden])');
    const menu = await m.evaluate(() => [...document.querySelectorAll('#shell-panel li:not([hidden]) .shell-row[data-page]')].map((x) => x.dataset.page));
    check(!menu.includes('screens') && menu.includes('media') && /Operator/.test(await m.textContent('.shell-who-role')), 'the menu: Media, no Screens; the header names the role', menu);
    await m.goto(`${app.url}/profile`);
    await m.waitForSelector('#live-page:not([hidden])');
    const pages = await m.$$eval('#live-page button', (l) => l.map((b) => `${b.textContent.trim()}:${b.getAttribute('aria-pressed')}`));
    check(pages.length === 2 && pages.filter((x) => /true$/.test(x)).length === 1, 'My profile: the live page or the big lyrics (the console only with the projector)', pages);
    if (shots) await m.screenshot({ path: path.join(shots, 'profil-1024.png'), fullPage: true });
    await m.click('#live-page button[aria-pressed="false"]');
    await m.waitForFunction(() => document.querySelectorAll('#live-page button')[1].getAttribute('aria-pressed') === 'true');
    const me = (await app.api(app.cookies.member, 'GET', '/api/auth/me')).body.user;
    check(me.role === 'leader' && me.teamRole === 'operator' && me.perms.join(',') === 'library,events,media,live', 'the choice is kept; the rights are the same', me);
    await app.command({ type: 'event.start' });
    await m.goto(`${app.url}/events/${E}/live?view=full`);
    await m.waitForSelector('#live:not([hidden])');
    await m.waitForFunction(() => /\S/.test(document.getElementById('holder-text').textContent));
    check(/Ask for control/.test(await m.textContent('#projector-action')), 'live without the projector: "Ask for control of the projector"', await m.textContent('#projector-action'));
    if (shots) await m.screenshot({ path: path.join(shots, 'live-fara-proiector-1024.png'), fullPage: true });
    await m.click('#projector-action');
    await m.waitForFunction(() => /nobody|no one/i.test(document.body.innerText), null, { timeout: 4000 }).catch(() => {});
    check(/nobody|no one/i.test(await m.evaluate(() => document.body.innerText)) && (await app.state()).holder.role === 'owner', 'nobody connected who could hand it over: it says so, the projector stays where it is');
    await m.context().close();

    // set at the church account: read-only here
    const db = new Database(path.join(app.dataDir, 'worship.db'));
    db.prepare("UPDATE users SET role_from_account = 1 WHERE email = 'membru@x.ro' OR name = 'Membru'").run();
    db.close();
    await edit('Membru');
    check(await o.isDisabled('#edit-role') && await o.$eval('#edit-duties', (f) => f.disabled) && /cont/i.test(await o.textContent('.role-locked')), 'set at the account: the role is shown, not changed here', await o.textContent('#edit-role-box'));
    if (shots) await o.screenshot({ path: path.join(shots, 'rol-din-cont-375.png') });
    await o.fill('#edit-name', 'Membru Nou');
    await o.click('#edit-submit');
    await o.waitForFunction(() => !document.getElementById('edit-dialog').open);
    check(/Membru Nou/.test(await o.textContent('#team')), 'the name still changes');
  },
};
