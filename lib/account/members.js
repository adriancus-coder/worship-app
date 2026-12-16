'use strict';

// Which person of the worship app someone from the account service is, and whether they may
// come in. The app's own decision (INTEGRATION.md, sections 4-5, with the owner's rule that
// nobody is created here: a church admin adds people, the account service only confirms who
// they are):
//
//   1. the app was not given to them (no `apps` entry for this client)    -> no_app
//   2. the user already linked to this `sub`; or else
//   3. the user with this email, when the email is verified and that user is not linked
//      yet: linked now, once (role, positions and rights stay as they are);
//      nobody                                                              -> unknown
//   4. a deactivated user, or a deactivated church                         -> disabled
//   5. the user's church key (admins.account_key) is not among the
//      church keys the token lists                                         -> no_church
//
// On success the name and the email follow the account service (the email only when it is
// verified and no other user here has it).

function createAccountMembers(db) {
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
    if (!user && identity.email && identity.emailVerified) {
      const found = byEmail.get(identity.email);
      if (found && !found.account_sub && linkSub.run(identity.sub, found.id).changes === 1) user = byId.get(found.id);
    }
    if (!user) return { ok: false, reason: 'unknown' };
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

module.exports = { createAccountMembers };
