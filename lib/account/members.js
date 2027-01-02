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
//      knows by its church key (active), with the role the token gives them there, else as
//      a member (follows, changes nothing), name and email from the token, linked by `sub`;
//      the church's owners get a notice (onJoined). No listed key known here, but the `church_info` claim names
//      one (DEMO-CHURCH): that church is created first (name from the claim, the key as its
//      account_key, default settings, the server's media quota). No church -> unknown_church
//   6. a deactivated user, or a deactivated church                         -> disabled
//   7. the church is a demo whose last day has passed (Europe/Oslo)        -> demo_ended
//   8. the user's church key (admins.account_key) is not among the
//      church keys the token lists                                         -> no_church
//
// The role (TEAM-ROLES) follows the token's `church_roles` at sign-in and refresh, and is then
// read-only in Echipa; a church left out of it has no role set at the account, so the role
// here stays as it is. Kept for now when it would take rights away while the church is live,
// and always when it would leave the church without an owner or the platform without its own.
// The older `app_roles` still makes the first admin of a church created from `church_info`
// its owner. On success the name and the
// email follow the account service (the email only when it is verified and no other user
// here has it), and the church's demo end date follows `church_info` (sign-in and refresh).

const crypto = require('crypto');
const { DEFAULTS } = require('../admin-settings');
const { demoEnded } = require('../demo');
const { validateKey } = require('./keys');

const { rolesOf, permsOf, pageFor } = require('../roles');

// The role a person created on their first sign-in gets when the token gives none.
const JOINED_ROLE = 'member';
// A church's name (lib/platform.js MAX_ADMIN_NAME).
const MAX_CHURCH_NAME = 100;

function createAccountMembers(db, { logger = null, platformAdminId = () => null, onJoined = () => {} } = {}) {
  const bySub = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.team_role, u.duties, u.role_from_account, u.owner_added, u.locale, u.theme, u.active, u.account_sub,
      a.name AS admin_name, a.active AS admin_active, a.account_key, a.demo_until
    FROM users u JOIN admins a ON a.id = u.admin_id WHERE u.account_sub = ?`);
  const byEmail = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.team_role, u.duties, u.role_from_account, u.owner_added, u.locale, u.theme, u.active, u.account_sub,
      a.name AS admin_name, a.active AS admin_active, a.account_key, a.demo_until
    FROM users u JOIN admins a ON a.id = u.admin_id WHERE u.email = ?`);
  const byId = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.team_role, u.duties, u.role_from_account, u.owner_added, u.locale, u.theme, u.active, u.account_sub,
      a.name AS admin_name, a.active AS admin_active, a.account_key, a.demo_until
    FROM users u JOIN admins a ON a.id = u.admin_id WHERE u.id = ?`);
  const linkSub = db.prepare('UPDATE users SET account_sub = ? WHERE id = ? AND account_sub IS NULL');
  const setName = db.prepare('UPDATE users SET name = ? WHERE id = ?');
  const emailOwner = db.prepare('SELECT id FROM users WHERE email = ?').pluck();
  const setEmail = db.prepare('UPDATE users SET email = ? WHERE id = ?');
  const setRole = db.prepare('UPDATE users SET role = ?, team_role = ?, duties = ?, owner_added = ?, role_from_account = 1 WHERE id = ?');
  const clearFromAccount = db.prepare('UPDATE users SET role_from_account = 0 WHERE id = ?');
  const otherOwners = db.prepare("SELECT COUNT(*) FROM users WHERE admin_id = ? AND id <> ? AND role = 'owner' AND active = 1").pluck();
  const liveNow = db.prepare("SELECT 1 FROM events WHERE admin_id = ? AND status = 'live' LIMIT 1").pluck();
  const churchByKey = db.prepare('SELECT id, name, account_key, created_from_account FROM admins WHERE account_key = ? AND active = 1');
  const anyChurchByKey = db.prepare('SELECT id FROM admins WHERE account_key = ?').pluck();
  const insertChurch = db.prepare('INSERT INTO admins (name, created_at, account_key, demo_until, created_from_account) VALUES (?, ?, ?, ?, 1)');
  const insertSetting = db.prepare('INSERT INTO admin_settings (admin_id, key, value) VALUES (?, ?, ?)');
  const setDemo = db.prepare('UPDATE admins SET demo_until = ? WHERE id = ? AND demo_until IS NOT ?');
  const insertUser = db.prepare(`INSERT INTO users
    (admin_id, email, name, password_hash, role, team_role, duties, role_from_account, owner_added, active, must_change_password, created_by, created_at, account_sub, locale)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, NULL, ?, ?, ?)`);

  // The person's display name from the token, else the part of the email before @.
  const nameOf = (identity) => {
    const name = (identity.name || '').trim();
    return (name && name.length <= 100 ? name : String(identity.email).split('@')[0]).slice(0, 100);
  };

  // DEMO-CHURCH: a church the token lists that no church here has (active or not), created
  // from its `church_info` entry, as the platform owner creates one (lib/platform.js) minus
  // the owner: default settings, the server's media quota (NULL). -> church row | null
  function churchFromInfo(identity) {
    for (const key of identity.churches) {
      const info = identity.churchInfo && identity.churchInfo[key];
      const parsed = validateKey(key);
      if (!info || parsed.error || parsed.value !== key || anyChurchByKey.get(key) !== undefined) continue;
      const name = info.name.slice(0, MAX_CHURCH_NAME).trim();
      if (!name) continue;
      const id = Number(insertChurch.run(name, Date.now(), key, info.demoUntil).lastInsertRowid);
      for (const setting of ['timezone', 'chord_notation_default', 'theme_default']) insertSetting.run(id, setting, DEFAULTS[setting]);
      if (logger) logger.info(`Account sign-in: admin #${id} created from the church account${info.demoUntil ? ` (demo until ${info.demoUntil})` : ''}`);
      return churchByKey.get(key);
    }
    return null;
  }

  // Step 5: the new team member, in the first listed church known here, else in a church
  // created from `church_info`. -> user row | null
  const createJoined = db.transaction((identity) => {
    const church = identity.churches.map((key) => churchByKey.get(key)).find(Boolean) || churchFromInfo(identity);
    if (!church) return null;
    // Only in a church created from the account: its `admin` there is its owner here.
    const given = (identity.churchRoles || {})[church.account_key] || null;
    const firstAdmin = church.created_from_account && identity.appRoles && identity.appRoles[church.account_key] === 'admin';
    const { role, duties } = given || { role: firstAdmin ? 'owner' : JOINED_ROLE, duties: [] };
    // One more owner of a church that has its own: never the platform owner (lib/auth.js).
    const ownerAdded = role === 'owner' && otherOwners.get(church.id, 0) > 0 ? 1 : 0;
    // No password anyone knows ("account$...": never a valid scrypt hash); "Ai uitat
    // parola?" can still give them one while LOCAL_SIGNIN is on.
    const unusable = `account$${crypto.randomBytes(32).toString('hex')}`;
    const locale = identity.locale === 'ro' || identity.locale === 'en' ? identity.locale : null;
    const id = Number(insertUser.run(church.id, identity.email.toLowerCase(), nameOf(identity), unusable, pageFor(role, duties), role, duties.join(','), given ? 1 : 0, ownerAdded, Date.now(), identity.sub, locale).lastInsertRowid);
    return byId.get(id);
  });

  // Whether the token's church keys include the user's church.
  const mayUseChurch = (user, churches) => Boolean(user.account_key) && Array.isArray(churches) && churches.includes(user.account_key);

  // The church's demo end date follows `church_info` when the token names the church (a
  // longer demo, or none any more, takes effect here at once). A church the token does not
  // name keeps what it had: after its last day the account service leaves it out. -> the
  // user row read again
  function syncDemo(user, identity) {
    const info = user.account_key && identity.churchInfo ? identity.churchInfo[user.account_key] : undefined;
    if (!info || setDemo.run(info.demoUntil, user.admin_id, info.demoUntil).changes === 0) return user;
    if (logger) logger.info(`Account sign-in: admin #${user.admin_id} demo until ${info.demoUntil || 'none (no longer a demo)'}`);
    return byId.get(user.id);
  }

  // The role set at the account (see the top). -> nothing; the row is read again by follow
  function syncRole(user, identity) {
    const given = identity.churchRoles && user.account_key ? identity.churchRoles[user.account_key] : undefined;
    if (!given) {
      if (user.role_from_account) clearFromAccount.run(user.id); // no longer set there: Echipa sets it again
      return;
    }
    const now = rolesOf(user);
    const same = now.teamRole === given.role && now.duties.join() === given.duties.join();
    if (same) {
      if (!user.role_from_account || user.team_role === null) setRole.run(user.role, given.role, given.duties.join(','), user.owner_added, user.id);
      return;
    }
    const keep = (why) => { if (logger) logger.info(`Account role: user #${user.id} stays ${now.teamRole} (${why}), admin #${user.admin_id}`); };
    if (user.role === 'owner') {
      if (user.admin_id === platformAdminId() && !user.owner_added) return keep('the platform owner');
      if (otherOwners.get(user.admin_id, user.id) === 0) return keep('the last owner');
    }
    const rights = permsOf(given.role, given.duties);
    if (permsOf(now.teamRole, now.duties).some((p) => !rights.includes(p)) && liveNow.get(user.admin_id)) return keep('a live event is running');
    const added = given.role === 'owner' ? 1 : user.owner_added;
    setRole.run(pageFor(given.role, given.duties, user.role), given.role, given.duties.join(','), added, user.id);
    if (logger) logger.info(`Account role: user #${user.id} ${now.teamRole} (${now.duties.join(' ')}) -> ${given.role} (${given.duties.join(' ')}), admin #${user.admin_id}`);
  }

  function follow(user, identity) {
    syncRole(user, identity);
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
        if (logger) logger.info(`Account sign-in: user #${user.id} created as ${rolesOf(user).teamRole} in admin #${user.admin_id} (first sign-in with the church account)`);
        // the owners hear of a newcomer; a church's first owner (DEMO-CHURCH) has nobody to tell
        if (user.role !== 'owner') {
          try { onJoined(user); } catch (err) { if (logger) logger.warn(`Joined notice failed: ${err && err.name}`); }
        }
      }
    }
    if (!user.active || !user.admin_active) return { ok: false, reason: 'disabled' };
    user = syncDemo(user, identity);
    if (demoEnded(user.demo_until)) return { ok: false, reason: 'demo_ended' };
    if (!mayUseChurch(user, identity.churches)) return { ok: false, reason: 'no_church' };
    return { ok: true, user: follow(user, identity) };
  }

  // For the background refresh: may this session's user still come in with these claims?
  function stillAllowed(userId, identity) {
    let user = byId.get(userId);
    if (!user || !user.active || !user.admin_active || user.account_sub !== identity.sub || identity.churches === null) return false;
    user = syncDemo(user, identity);
    return !demoEnded(user.demo_until) && mayUseChurch(user, identity.churches);
  }

  return { memberFor, stillAllowed, follow: (userId, identity) => { const u = byId.get(userId); return u ? follow(u, identity) : null; } };
}

module.exports = { createAccountMembers, JOINED_ROLE };
