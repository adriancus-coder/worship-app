'use strict';

// ROLE-GUEST: a Guest (Oaspete, someone who came in with the church account and has no role
// yet) at phone and desktop width: the line "Ești oaspete; …" on every page, the events, the
// setlist and the songs to read, no editing controls, no Echipa / Ghiduri; the owner sees
// the Guests at the top of Echipa and gives the Member role in one click.
// GUEST_SHOTS=<dir> keeps screenshots of each screen.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { hashPassword } = require('../../lib/auth');
const { PASSWORD, layoutAudit, wait } = require('./harness');

const GUEST = 'oaspete@x.ro';

module.exports = {
  name: 'guest',
  timeout: 180000,
  async run(ctx) {
    const { app, check } = ctx;
    const { eventId: E, songs } = app.seed;
    const shots = process.env.GUEST_SHOTS || null;
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const shot = async (p, name) => { if (shots) await p.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false }); };

    const db = new Database(path.join(app.dataDir, 'worship.db'));
    const guestId = Number(db.prepare("INSERT INTO users (admin_id, email, name, password_hash, role, created_at, account_sub) VALUES (1, ?, 'Oaspete Nou', ?, 'guest', 0, 'sub-oaspete')")
      .run(GUEST, await hashPassword(PASSWORD)).lastInsertRowid);
    db.close();
    const roleOf = () => { const d = new Database(path.join(app.dataDir, 'worship.db')); const r = d.prepare('SELECT role FROM users WHERE id = ?').pluck().get(guestId); d.close(); return r; };

    const guestPage = async (width, lang) => {
      const context = await ctx.browser.newContext({ viewport: { width, height: width < 600 ? 740 : 820 }, hasTouch: width < 600, isMobile: width < 600 });
      const p = await context.newPage();
      p.on('pageerror', (err) => ctx.errors.push(`guest ${width}: ${err.message}`));
      await p.goto(`${app.url}/login`);
      await p.fill('[name=email]', GUEST);
      await p.fill('[name=password]', PASSWORD);
      await p.click('button[type=submit]');
      await p.waitForURL('**/app');
      await p.request.put(`${app.url}/api/me/locale`, { data: { locale: lang } });
      ctx.pages.push(p);
      return p;
    };
    const guestBar = (p) => p.evaluate(() => { const b = document.getElementById('guest-bar'); return b && !b.hidden ? b.textContent : null; });

    for (const [lang, width] of [['ro', 360], ['en', 1280]]) {
      const tag = `[${lang} ${width}]`;
      const p = await guestPage(width, lang);
      await p.goto(`${app.url}/app`);
      await p.waitForSelector('#app-shell .shell-label:not(:empty)');
      await p.waitForSelector('#guest-bar:not([hidden])');
      const text = await guestBar(p);
      check(/(Ești oaspete; cere unui administrator al bisericii un rol|You are a guest; ask a church admin for a role)/.test(text), `${tag} home: the guest line "${(text || '').trim()}"`);
      check(await p.isHidden('#app-shell [data-section="team"]'), `${tag} no Echipa in the main menu`);
      let a = await layoutAudit(p);
      check(!a.overflow, `${tag} home: no horizontal overflow`, a);
      await shot(p, `${lang}-${width}-1-acasa`);
      await p.click('.shell-more');
      await p.waitForSelector('#shell-panel:not([hidden])');
      const pages = await p.evaluate(() => [...document.querySelectorAll('#shell-panel li:not([hidden]) .shell-row[data-page]')].map((x) => x.dataset.page));
      check(!pages.includes('guides') && !pages.includes('settings') && !pages.includes('media') && pages.includes('notifications') && pages.includes('profile'), `${tag} Mai mult: no Ghiduri / Setări / Media; Notificări and Profil stay`, pages);
      await p.keyboard.press('Escape');
      await wait(250);

      // the library: the songs to read, no "Cântare nouă"
      await p.goto(`${app.url}/library`);
      await p.waitForSelector('#songs li');
      check(await p.isHidden('#new-song') && await guestBar(p) !== null, `${tag} library: the songs, no "Cântare nouă", the line stays`);
      await shot(p, `${lang}-${width}-2-biblioteca`);
      // a song: lyrics and chords, no edit
      await p.goto(`${app.url}/songs/${songs.G}`);
      await p.waitForFunction(() => /Ne ridici din/.test(document.body.textContent));
      const edit = await p.locator('a[href$="/edit"]:visible, #edit-song:visible').count();
      check(edit === 0, `${tag} song: the lyrics, no edit action`, edit);
      await shot(p, `${lang}-${width}-3-cantare`);
      // the event: the setlist, no edit, no proposals
      await p.goto(`${app.url}/events/${E}`);
      await p.waitForSelector('#items .item-main');
      check(await p.locator('#event-actions a[href*="/edit"]').count() === 0 && await p.isHidden('#tab-proposals'), `${tag} event: the setlist, no edit action, no Propuneri`);
      a = await layoutAudit(p);
      check(!a.overflow, `${tag} event: no horizontal overflow`, a);
      await shot(p, `${lang}-${width}-4-eveniment`);
      // the follow page works
      await p.goto(`${app.url}/events/${E}/follow`);
      check(await p.waitForSelector('#follow:not([hidden])', { timeout: 5000 }).then(() => true, () => false), `${tag} follow page opens`);
      // Echipa / Ghiduri / the editor: sent away
      for (const [url, to] of [['/team', '/app'], ['/guides', '/app'], [`/events/${E}/edit`, `/events/${E}`], [`/events/${E}/live`, `/events/${E}`]]) {
        await p.goto(`${app.url}${url}`);
        check(new URL(p.url()).pathname === to, `${tag} ${url} -> ${to}`, p.url());
      }
      // the server refuses with the sentence, whatever the page shows
      const refused = await p.request.post(`${app.url}/api/songs`, { data: { title: 'X', sections: [{ type: 'verse', content: 'x' }] } });
      const body = await refused.json();
      check(refused.status() === 403 && body.code === 'guest' && /(oaspete|guest)/i.test(body.error), `${tag} API refuses a new song with the guest sentence`, body);
      await p.context().close();
    }

    // the owner: the Guests at the top of Echipa, one click gives the Member role
    for (const [lang, width] of [['ro', 360], ['en', 1280]]) {
      const tag = `[owner ${lang} ${width}]`;
      if (roleOf() !== 'guest') {
        const d = new Database(path.join(app.dataDir, 'worship.db'));
        d.prepare("UPDATE users SET role = 'guest' WHERE id = ?").run(guestId);
        d.close();
      }
      const p = await ctx.signIn('owner', { width, lang });
      await p.goto(`${app.url}/team?guest=${guestId}`);
      await p.waitForSelector('#guests:not([hidden]) .guest-row');
      await p.waitForSelector('.guest-row.highlight', { timeout: 4000 }).catch(() => {});
      const top = await p.evaluate(() => {
        const guests = document.getElementById('guests');
        const list = document.getElementById('team');
        return {
          above: Boolean(guests.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING),
          names: [...guests.querySelectorAll('.guest-row .person-open .team-name')].map((b) => b.textContent),
          inList: [...list.querySelectorAll('.person-open')].some((b) => /Oaspete Nou/.test(b.textContent)),
          highlighted: Boolean(document.querySelector('.guest-row.highlight')),
          focused: document.activeElement && document.activeElement.classList.contains('guest-give'),
        };
      });
      check(top.above && top.names.length === 1 && /Oaspete Nou/.test(top.names[0]) && !top.inList, `${tag} the Guest sits above the team list, not in it`, top);
      check(top.highlighted && top.focused, `${tag} ?guest=<id> (the notice's link): their row highlighted, "Dă rolul Membru" focused`, top);
      const a = await layoutAudit(p, '#guests');
      check(!a.overflow && !a.small.length, `${tag} Guests: no overflow, targets >= 44 px`, a);
      await shot(p, `owner-${lang}-${width}-5-echipa-oaspeti`);
      await p.click('#guest-list .guest-give');
      await p.waitForSelector('#guests', { state: 'hidden' });
      const message = await p.textContent('#page-message');
      check(/(Oaspete Nou are acum rolul|Oaspete Nou now has the)/.test(message) && roleOf() === 'member', `${tag} one click: Member ("${message.trim()}")`, roleOf());
      check(await p.locator('#team .person-open', { hasText: 'Oaspete Nou' }).count() === 1, `${tag} the person moved into the team list`);
      await shot(p, `owner-${lang}-${width}-6-echipa-dupa`);
      await p.context().close();
    }
  },
};
