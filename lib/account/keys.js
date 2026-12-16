'use strict';

// The church key: how the account service (cont.sanctuaryvoice.com) names a church in the
// `apps` claim of a person's token. It must be the same key Sanctuary Voice uses for the
// church (its address slug, e.g. maranata-stavanger), so one access row at the account
// service covers both apps. Stored in admins.account_key (migration 070).
//
// A church without a key gets one from its name at start-up and when it is created, made
// the way Sanctuary Voice makes its slugs ("Maranata Stavanger" -> maranata-stavanger).
// The platform owner sees it on the church page and can change it there.

// The account service's own rule for a church key (sanctuary-account src/server/import.ts).
const KEY_RE = /^[a-z0-9][a-z0-9._-]{0,62}$/;

// The same steps as Sanctuary Voice's slugify (src/server/churches/churches.ts).
function slugify(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

// -> { value } (lower case, trimmed) or { error: 'invalid' }
function validateKey(value) {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return KEY_RE.test(key) ? { value: key } : { error: 'invalid' };
}

function createAccountKeys(db) {
  const missing = db.prepare('SELECT id, name FROM admins WHERE account_key IS NULL ORDER BY id');
  const taken = db.prepare('SELECT id FROM admins WHERE account_key = ?').pluck();
  const setKey = db.prepare('UPDATE admins SET account_key = ? WHERE id = ?');
  const getKey = db.prepare('SELECT account_key FROM admins WHERE id = ?').pluck();
  const byKey = db.prepare('SELECT id, name, active FROM admins WHERE account_key = ?');

  // Gives every church without a key one from its name (a taken one gets -2, -3, ...).
  // Returns [{ id, key }] of the keys set.
  const fillMissing = db.transaction(() => {
    const out = [];
    for (const row of missing.all()) {
      const base = slugify(row.name) || `church-${row.id}`;
      let key = base;
      for (let n = 2; taken.get(key) !== undefined; n++) key = `${base}-${n}`;
      setKey.run(key, row.id);
      out.push({ id: row.id, key });
    }
    return out;
  });

  // -> { ok } | { error: 'invalid' | 'taken' }
  function set(adminId, value) {
    const parsed = validateKey(value);
    if (parsed.error) return { error: 'invalid' };
    const owner = taken.get(parsed.value);
    if (owner !== undefined && owner !== adminId) return { error: 'taken' };
    setKey.run(parsed.value, adminId);
    return { ok: true, key: parsed.value };
  }

  return { fillMissing, set, get: (adminId) => getKey.get(adminId) || null, findByKey: (key) => byKey.get(key) || null };
}

module.exports = { KEY_RE, slugify, validateKey, createAccountKeys };
