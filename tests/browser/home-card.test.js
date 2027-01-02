'use strict';

// The home card as a programme sheet: the Program with each song's key on the right (in the
// reader's notation), the team as words, a line per answer (Vin / Poate / Nu pot /
// Fără răspuns), and, for the editors, "Gamă": tap a song's key, pick one, the song is
// transposed for this event in one tap. Members see the keys and the team, no choice.

const { layoutAudit, laterAnswers } = require('./harness');

module.exports = {
  name: 'home-card',
  timeout: 180000,
  async run({ app, signIn, check }) {
    const owner = app.cookies.owner;
    const { eventId: E, songs } = app.seed;
    const users = (await app.api(owner, 'GET', '/api/team')).body.users;
    const positions = (await app.api(owner, 'GET', '/api/positions')).body.positions;
    const uid = (email) => users.find((u) => u.email === email).id;
    await app.api(owner, 'PUT', `/api/events/${E}/assignments`, { assignments: [{ userId: uid('m@x.ro'), positionId: positions[0].id }, { userId: uid('op@x.ro'), positionId: positions[1].id }] });
    await app.api(owner, 'POST', `/api/events/${E}/attendance/send`, {});
    await app.api(app.cookies.member, 'POST', `/api/events/${E}/attendance/respond`, { status: 'accepted', note: '' });
    await app.api(app.cookies.leader, 'POST', `/api/events/${E}/attendance/respond`, { status: 'maybe', note: '' });
    await app.api(app.cookies.operator, 'POST', `/api/events/${E}/attendance/respond`, { status: 'declined', note: '' });

    // the member (375): the Program with the keys, the team, no key choice
    const m = await signIn('member', { width: 375, lang: 'ro' });
    await m.waitForSelector('#now .now-program-toggle');
    check(await m.locator('#now .now-items').count() === 1 && (await m.getAttribute('#now .now-program-toggle', 'aria-expanded')) === 'true', 'the songs are open: the Program is what Acasă is for');
    await m.click('#now .now-program-toggle');
    check(!(await m.locator('#now .now-items').count()), '"Program ⌄" folds them');
    await m.reload();
    await m.waitForSelector('#now .now-program-toggle');
    check(!(await m.locator('#now .now-items').count()), 'folded, it stays folded on this device');
    await m.click('#now .now-program-toggle');
    await m.waitForSelector('#now .now-items');
    const counts = await m.textContent('#now .now-team-counts');
    check(/^Vin: 1 · Poate: 1 · Nu pot: 1 · Fără răspuns: \d+$/.test(counts) && !(await m.$('#now .now-answer')), 'phone: the team is one row, a count per answer', counts);
    await m.click('#now .now-team-toggle');
    await m.waitForSelector('#now .now-answer');
    const card = await m.evaluate(() => ({
      items: [...document.querySelectorAll('#now .now-item')].map((li) => ({ title: li.querySelector('.now-item-title').textContent, key: li.querySelector('.now-item-key') ? li.querySelector('.now-item-key').textContent : null, keyButton: Boolean(li.querySelector('button.now-item-key')) })),
      people: [...document.querySelectorAll('#now .now-answer')].map((p) => ({ text: p.textContent, status: [...p.classList].find((c) => /^now-answer-/.test(c)).replace('now-answer-', '') })),
      keys: Boolean(document.querySelector('#now .now-keys')), hint: Boolean(document.querySelector('#now .now-key-hint')),
    }));
    check(card.items.length === 5 && card.items[0].title === 'Sfânt în G' && card.items[0].key === 'G' && card.items[1].key === null && !card.items.some((it) => it.keyButton), 'member: the Program, the songs with their key on the right, no key to change', card.items);
const line = (status) => (card.people.find((p) => p.status === status) || {}).text;
    check(line('accepted') === 'Vin: Membru' && line('maybe') === 'Poate: Lider' && line('declined') === 'Nu pot: Operator' && /^Fără răspuns: /.test(line('pending') || ''), 'member: the team as words, one line per answer (Vin / Poate / Nu pot / Fără răspuns)', card.people);
    check(!card.keys && !card.hint, 'member: no key choice');
    const a = await layoutAudit(m, '#now');
    check(!a.overflow && !a.small.length, 'the card 375: no overflow, targets >= 44 px', a);
    await m.context().close();

    // the owner (1024): tap the song, pick A -> transposed by 2 for this event; the badge follows
    const o = await signIn('owner', { width: 1024, lang: 'ro' });
    await laterAnswers(o); // the owner's own invitation pop-up is not this test's
    await o.waitForSelector('#now .now-items');
    check(/schimbă gama/.test(await o.getAttribute('#now .now-item-key >> nth=0', 'aria-label')) && !(await o.$('#now .now-key-hint')) && !(await o.$('#now .now-keys')), 'owner: the key is a button that says what it does, no hint line; the choice waits for a song');
    await o.click('#now .now-item .now-item-key >> nth=0');
    await o.waitForSelector('#now .now-keys');
    const where = await o.evaluate(() => { const li = document.querySelector('#now .now-item.is-picked'); const row = li && li.querySelector('.now-key-row'); const badge = li && li.querySelector('.now-item-key').getBoundingClientRect(); return { inRow: Boolean(row), underBadge: row ? row.getBoundingClientRect().top >= badge.bottom : false, first: li === document.querySelector('#now .now-item'), wide: row ? row.scrollWidth <= row.clientWidth + 1 : false }; });
    check(where.inRow && where.underBadge && where.first && where.wide, 'the key choice opens as a popover right under the picked row, nothing scrolls sideways', where);
    const keys = await o.$$eval('#now .now-keys button', (l) => ({ labels: l.map((b) => b.dataset.key), pressed: l.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.key) }));
    check(keys.labels.length === 12 && keys.labels[0] === 'C' && keys.labels.includes('G') && keys.pressed.join() === 'G', 'the 12 keys from C, the song\'s own (G) selected', keys);
    await o.click('#now .now-keys [data-key="A"]');
    await o.waitForFunction(() => document.querySelector('#now .now-item .now-item-key') && document.querySelector('#now .now-item .now-item-key').textContent === 'A', null, { timeout: 5000 });
    const item = (await app.api(owner, 'GET', `/api/events/${E}`)).body.items[0];
    check(item.transpose === 2 && item.displayKey === 'A', 'A: the song is transposed by 2 for this event (the badge says A)', { transpose: item.transpose, displayKey: item.displayKey });
    check((await o.$eval('#now .now-keys [aria-pressed="true"]', (b) => b.dataset.key)) === 'A' && (await o.$eval('#now .now-item .now-item-key >> nth=0', (b) => b.getAttribute('aria-pressed'))) === 'true', 'the choice shows A selected, the song still picked');
    await o.click('#now .now-keys [data-key="G"]');
    await o.waitForFunction(() => document.querySelector('#now .now-item .now-item-key').textContent === 'G', null, { timeout: 5000 });
    check((await app.api(owner, 'GET', `/api/events/${E}`)).body.items[0].transpose === 0, 'back to G: no transposition');
    const verse = (await app.api(owner, 'GET', `/api/events/${E}`)).body.items[1];
    check(verse.reference === 'Luca 2:1-7' && verse.body.startsWith('În zilele'), 'the other items are untouched by the save');
    // a song with no key: the row sets it in the library (minor too)
    const fresh = (await app.api(owner, 'POST', '/api/songs', { title: 'Fără ton', sections: [{ type: 'verse', content: 'La la' }] })).body.song;
    const evNow = (await app.api(owner, 'GET', `/api/events/${E}`)).body;
    await app.api(owner, 'PUT', `/api/events/${E}/items`, { items: [...evNow.items.map((it) => ({ id: it.id, type: it.type, songId: it.songId, title: it.title, body: it.body, reference: it.reference, url: it.url, who: it.who, mediaId: it.mediaId, durationMin: it.durationMin, teamNote: it.teamNote || '', ...(it.type === 'song' ? { transpose: it.transpose || 0, arrangement: it.arrangementIsDefault ? '' : it.arrangement || '', referenceUrl: it.referenceUrl || '' } : {}) })), { type: 'song', songId: fresh.id }] });
    await o.reload();
    await laterAnswers(o);
    await o.waitForSelector('#now .now-item:nth-child(6) .now-item-key.is-unset');
    await o.click('#now .now-item:nth-child(6) .now-item-key');
    await o.waitForSelector('#now .now-key-minor');
    const setter = await o.$$eval('#now .now-keys button', (l) => l.map((b) => b.dataset.key));
    check(setter.length === 12 && setter[0] === 'C' && setter.includes('Bb') && !(await o.$('#now .now-keys [aria-pressed="true"]')), 'no key: the 12 keys to pick from, none selected', setter);
    await o.click('#now .now-key-minor');
    await o.waitForSelector('#now .now-keys [data-key="Am"]');
    await o.click('#now .now-keys [data-key="Em"]');
    await o.waitForFunction(() => document.querySelector('#now .now-item:nth-child(6) .now-item-key') && document.querySelector('#now .now-item:nth-child(6) .now-item-key').textContent === 'Em', null, { timeout: 5000 });
    check((await app.api(owner, 'GET', `/api/songs/${fresh.id}`)).body.song.song_key === 'Em', '"minor" + Em: the song\'s key is Em in the library, the badge says so');
    await o.screenshot({ path: process.env.WA_SHOT || '/dev/null' }).catch(() => {});
    await o.context().close();
  },
};
