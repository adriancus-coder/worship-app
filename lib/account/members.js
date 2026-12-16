'use strict';

// Which person of the worship app someone from the account service is, and whether they may
// come in. The app's own decision (INTEGRATION.md, sections 4-5). The owner adds people only
// at cont.sanctuaryvoice.com, so a person given the app there is created here on their first
// sign-in (ACCOUNT-AUTOCREATE):
//
//   1. the app was not given to them (no `apps` entry for this client)    -> no_app
//   2. the user already linked to this `sub`; or else
//   3. the token's email is not verified                                  -> no_email
//   4. the user with this email, not linked yet: linked now, once (role, positions and rights
//      stay as they are); the email already linked to another account     -> taken
//   5. nobody with this email: created in the first church the token lists that this app
//      knows by its church key (active), as a guest ('guest', ROLE-GUEST: sees events,
//      setlists and songs, changes nothing; no custom role, no admin rights), name and email from the token, linked by `sub`; the church's owners
//      get a notice (onJoined). No listed key known here                  -> unknown_church
//   6. a deactivated user, or a deactivated church                         -> disabled
//   7. the user's church key (admins.account_key) is not among the
//      church keys the token lists                                         -> no_church
//
// Nobody is ever given owner rights here, and an existing user's role never changes. On
// success the name and the email follow the account service (the email only when it is
// verified and no other user here has it).

const crypto = require('crypto');

// The role a person created on their first sign-in gets: Oaspete (lib/guest.js), until a
// church owner gives them a role in Echipa.
const JOINED_ROLE = 'guest';

function createAccountMembers(db, { logger = null, onJoined = () => {} } = {}) {
  const bySub = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.locale, u.theme, u.active, u.account_sub,
      a.name AS admin_name, a.active AS admin_active, a.account_key
    FROM users u JOIN admins a ON a.id = u.admin_id WHERE u.account_sub = ?`);
  const byEmail = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.locale, u.theme, u.active, u.account_sub,
      a.name AS admin_name, a.active AS admin_active, a.account_key
    FROM users u JOIN admins a ON a.id = u.admin_id WHERE u.email = ?`);
  const byId = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.locale, u.theme, u.active, u.account_sub,
      a.name AS admin_name, a.active AS admin_active, a.account_key
    FROM users u JOIN admins a ON a.id = u.admin_id WHERE u.id = ?`);
  const linkSub = db.prepare('UPDATE users SET account_sub = ? WHERE id = ? AND account_sub IS NULL');
  const setName = db.prepare('UPDATE users SET name = ? WHERE id = ?');
  const emailOwner = db.prepare('SELECT id FROM users WHERE email = ?').pluck();
  const setEmail = db.prepare('UPDATE users SET email = ? WHERE id = ?');
  const churchByKey = db.prepare('SELECT id, name FROM admins WHERE account_key = ? AND active = 1');
  const insertUser = db.prepare(`INSERT INTO users
    (admin_id, email, name, password_hash, role, custom_role_id, active, must_change_password, created_by, created_at, account_sub, locale)
    VALUES (?, ?, ?, ?, '${JOINED_ROLE}', NULL, 1, 0, NULL, ?, ?, ?)`);

  // The person's display name from the token, else the part of the email before @.
  const nameOf = (identity) => {
    const name = (identity.name || '').trim();
    return (name && name.length <= 100 ? name : String(identity.email).split('@')[0]).slice(0, 100);
  };

  // Step 5: the new team member, in the first listed church known here. -> user row | null
  const createJoined = db.transaction((identity) => {
    const church = identity.churches.map((key) => churchByKey.get(key)).find(Boolean);
    if (!church) return null;
    // No password anyone knows ("account$...": never a valid scrypt hash); "Ai uitat
    // parola?" can still give them one while LOCAL_SIGNIN is on.
    const unusable = `account$${crypto.randomBytes(32).toString('hex')}`;
    const locale = identity.locale === 'ro' || identity.locale === 'en' ? identity.locale : null;
    const id = Number(insertUser.run(church.id, identity.email.toLowerCase(), nameOf(identity), unusable, Date.now(), identity.sub, locale).lastInsertRowid);
    return byId.get(id);
  });

  // Whether the token's church keys include the user's church.
  const mayUseChurch = (user, churches) => Boolean(user.account_key) && Array.isArray(churches) && churches.includes(user.account_key);

  function follow(user, identity) {
    if (identity.name && identity.name.length <= 100 && identity.name !== user.name) setName.run(identity.name, user.id);
    if (identity.email && identity.emailVerified && identity.email.length <= 254 && identity.email.toLowerCase() !== String(user.email).toLowerCase()) {
      const other = emailOwner.get(identity.email);
      if (other === undefined) setEmail.run(identity.email.toLowerCase(), user.id);
    }
    return byId.get(user.id);
  }

  // identity: from lib/account/sso.js. -> { ok: true, user } | { ok: false, reason }
  function memberFor(identity) {
    if (identity.churches === null) return { ok: false, reason: 'no_app' };
    let user = bySub.get(identity.sub);
    if (!user) {
      if (!identity.email || !identity.emailVerified) return { ok: false, reason: 'no_email' };
      const found = byEmail.get(identity.email);
      if (found) {
        if (found.account_sub || linkSub.run(identity.sub, found.id).changes !== 1) return { ok: false, reason: 'taken' };
        user = byId.get(found.id);
      } else {
        user = createJoined(identity);
        if (!user) return { ok: false, reason: 'unknown_church' };
        if (logger) logger.info(`Account sign-in: user #${user.id} created as ${JOINED_ROLE} in admin #${user.admin_id} (first sign-in with the church account)`);
        try { onJoined(user); } catch (err) { if (logger) logger.warn(`Joined notice failed: ${err && err.name}`); }
      }
    }
    if (!user.active || !user.admin_active) return { ok: false, reason: 'disabled' };
    if (!mayUseChurch(user, identity.churches)) return { ok: false, reason: 'no_church' };
    return { ok: true, user: follow(user, identity) };
  }

  // For the background refresh: may this session's user still come in with these claims?
  function stillAllowed(userId, identity) {
    const user = byId.get(userId);
    return Boolean(user && user.active && user.admin_active && user.account_sub === identity.sub
      && identity.churches !== null && mayUseChurch(user, identity.churches));
  }

  return { memberFor, stillAllowed, follow: (userId, identity) => { const u = byId.get(userId); return u ? follow(u, identity) : null; } };
}

module.exports = { createAccountMembers, JOINED_ROLE };
