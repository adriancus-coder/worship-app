'use strict';

const crypto = require('crypto');
const { promisify } = require('util');
const { demoEnded } = require('./demo');

const scrypt = promisify(crypto.scrypt);

const KEY_LENGTH = 64;
const SALT_BYTES = 16;

const SESSION_COOKIE = 'wa_sid';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_ID_RE = /^[0-9a-f]{64}$/;
// The roles an owner may view the app as (sessions.view_as, migration 025): a built-in
// role, or one of the admin's custom roles as 'custom:<id>' (lib/roles.js).
const VIEW_AS_ROLES = ['presenter', 'leader', 'operator', 'member'];
const VIEW_AS_CUSTOM_RE = /^custom:(\d{1,15})$/;
const { builtinPerms, parsePerms, liveRoleOf } = require('./roles');
const { isGuest, guestMay } = require('./guest');
// What a user with a temporary password may still call (logout needs no session check).
const PENDING_ALLOWED = ['GET /api/auth/me', 'POST /api/me/password', 'POST /api/auth/passkey/register/options', 'POST /api/auth/passkey/register'];

// Verified when the email is unknown, so both paths cost the same.
const DUMMY_HASH = `scrypt$${crypto.randomBytes(SALT_BYTES).toString('hex')}$${crypto.randomBytes(KEY_LENGTH).toString('hex')}`;

// Constant-time string comparison (hashing first makes lengths equal).
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Returns "scrypt$<salt hex>$<hash hex>".
async function hashPassword(password) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  if (salt.length === 0 || expected.length === 0) return false;
  const actual = await scrypt(String(password), salt, expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

function parseCookies(header) {
  const cookies = {};
  for (const part of String(header || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name || name in cookies) continue;
    try {
      cookies[name] = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      // Ignore malformed values.
    }
  }
  return cookies;
}

function createAuth({ db, config }) {
  const insertSession = db.prepare(`INSERT INTO sessions (id, user_id, admin_id, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)`);
  const selectSession = db.prepare(`SELECT u.id, u.name, u.email, u.role, u.locale, u.chord_notation, u.theme, u.palette, u.must_change_password,
      s.view_as, a.id AS admin_id, a.name AS admin_name, a.demo_until,
      r.id AS custom_role_id, r.name AS custom_role_name, r.emoji AS custom_role_emoji, r.perms AS custom_role_perms,
      v.id AS view_role_id, v.name AS view_role_name, v.emoji AS view_role_emoji, v.base AS view_role_base, v.perms AS view_role_perms,
      rs.perms AS role_perms
    FROM sessions s
    JOIN users u ON u.id = s.user_id AND u.admin_id = s.admin_id
    JOIN admins a ON a.id = s.admin_id
    LEFT JOIN custom_roles r ON r.id = u.custom_role_id AND r.admin_id = u.admin_id
    LEFT JOIN custom_roles v ON u.role = 'owner' AND s.view_as LIKE 'custom:%' AND v.id = CAST(substr(s.view_as, 8) AS INTEGER) AND v.admin_id = u.admin_id
    LEFT JOIN role_settings rs ON rs.admin_id = u.admin_id
      AND rs.role = CASE WHEN u.role = 'owner' AND s.view_as IS NOT NULL THEN s.view_as ELSE u.role END
    WHERE s.id = ? AND s.expires_at > ? AND u.active = 1 AND a.active = 1`);
  const selectPlatformAdmin = db.prepare('SELECT id FROM admins WHERE platform_owner = 1 ORDER BY id LIMIT 1').pluck();
  const deleteSessionStmt = db.prepare('DELETE FROM sessions WHERE id = ?');
  const deleteExpiredStmt = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const updateViewAs = db.prepare('UPDATE sessions SET view_as = ? WHERE id = ?');
  const selectDemoUntil = db.prepare('SELECT demo_until FROM admins WHERE id = ?').pluck();

  // DEMO-CHURCH: the church is a demo whose last day has passed (nobody of it signs in).
  function demoEndedFor(adminId) {
    return demoEnded(selectDemoUntil.get(adminId));
  }

  function getSessionId(req) {
    const id = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    return id && SESSION_ID_RE.test(id) ? id : null;
  }

  // The admin that runs the platform: PLATFORM_ADMIN_ID, else the one marked in the database.
  function platformAdminId() {
    if (config.PLATFORM_ADMIN_ID) return config.PLATFORM_ADMIN_ID;
    const id = selectPlatformAdmin.get();
    return id === undefined ? null : id;
  }

  // Only the OWNER user of the platform admin; its leaders and members are ordinary users.
  // Always the real role, and never while the owner is viewing the app as another role.
  function isPlatformOwner(user, admin) {
    return Boolean(user && admin && (user.realRole || user.role) === 'owner' && !user.viewAs && admin.id === platformAdminId());
  }

  // Returns { sessionId, user, admin } for a valid session, else null.
  // user.role is the EFFECTIVE role: the session's view_as ("Vezi aplicația ca", an owner
  // looking at the app as leader / operator / member) when set, else the real one. Every
  // guard, page, socket command and menu reads user.role, so one place decides.
  // user.realRole is what the account is; user.viewAs the role viewed as (or null).
  // user.role is the experience (which page an event opens on); user.perms the rights
  // (lib/roles.js: the built-in role's, or the custom role's), user.liveRole what the live
  // engine works with, user.customRole { id, name, emoji } or null.
  function getSession(req) {
    const sessionId = getSessionId(req);
    if (!sessionId) return null;
    const row = selectSession.get(sessionId, Date.now());
    if (!row) return null;
    // DEMO-CHURCH: after a demo church's last day nobody of it is signed in any more.
    if (demoEnded(row.demo_until)) return null;
    // viewing as a custom role: its base is the experience, its rights the perms (a role
    // deleted meanwhile leaves the owner as owner)
    const viewCustom = row.role === 'owner' && row.view_role_id ? { id: row.view_role_id, name: row.view_role_name, emoji: row.view_role_emoji || null, base: row.view_role_base, perms: row.view_role_perms } : null;
    const viewAs = row.role === 'owner' && (VIEW_AS_ROLES.includes(row.view_as) || viewCustom) ? row.view_as : null;
    const role = viewCustom ? viewCustom.base : (viewAs || row.role);
    const custom = viewCustom ? { id: viewCustom.id, name: viewCustom.name, emoji: viewCustom.emoji }
      : (!viewAs && row.role !== 'owner' && row.custom_role_id ? { id: row.custom_role_id, name: row.custom_role_name, emoji: row.custom_role_emoji || null } : null);
    const perms = viewCustom ? parsePerms(viewCustom.perms) : custom ? parsePerms(row.custom_role_perms) : builtinPerms(role, row.role_perms); // the owner's choice for a built-in role (migration 047)
    const user = {
      id: row.id, name: row.name, email: row.email, role, realRole: row.role, viewAs,
      perms, liveRole: liveRoleOf(role, perms), customRole: custom,
      locale: row.locale, chordNotation: row.chord_notation,
      theme: row.theme,
      palette: row.palette,
      mustChangePassword: Boolean(row.must_change_password),
    };
    return {
      sessionId,
      user,
      admin: { id: row.admin_id, name: row.admin_name, demoUntil: row.demo_until || null },
      platformOwner: isPlatformOwner(user, { id: row.admin_id }),
      // The account itself is the platform's owner (also while viewing as another role): the
      // "Mai mult" header names it so ("Proprietar <app>").
      platformAccount: (user.realRole || user.role) === 'owner' && row.admin_id === platformAdminId(),
    };
  }

  // "Vezi aplicația ca": role = 'leader' | 'operator' | 'member' | 'custom:<id>' | null (back
  // to the owner). The custom role must be the admin's (routes/me.js checks).
  function setViewAs(sessionId, role) {
    updateViewAs.run(role, sessionId);
  }

  // A session that may use the app: null while the user must first change a temporary
  // password (only /change-password, GET /api/auth/me, logout and POST /api/me/password).
  function getActiveSession(req) {
    const session = getSession(req);
    return session && !session.user.mustChangePassword ? session : null;
  }

  function createSession(user, remember) {
    const id = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const maxAgeMs = remember ? REMEMBER_TTL_MS : SESSION_TTL_MS;
    insertSession.run(id, user.id, user.admin_id, now, now + maxAgeMs);
    return { id, maxAgeMs };
  }

  function deleteSession(id) {
    deleteSessionStmt.run(id);
  }

  function deleteExpiredSessions() {
    return deleteExpiredStmt.run(Date.now()).changes;
  }

  function cookieOptions() {
    return { httpOnly: true, sameSite: 'lax', secure: config.IS_PRODUCTION, path: '/' };
  }

  function setSessionCookie(res, id, maxAgeMs) {
    res.cookie(SESSION_COOKIE, id, { ...cookieOptions(), maxAge: maxAgeMs });
  }

  function clearSessionCookie(res) {
    res.clearCookie(SESSION_COOKIE, cookieOptions());
  }

  function requireUser(req, res, next) {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: req.t('errors.unauthenticated') });
    if (session.user.mustChangePassword && !PENDING_ALLOWED.includes(`${req.method} ${req.originalUrl.split('?')[0]}`)) {
      return res.status(403).json({ code: 'mustChangePassword', error: req.t('errors.mustChangePassword') });
    }
    // A guest (Oaspete) only reads and changes their own settings (lib/guest.js).
    if (isGuest(session.user) && !guestMay(req.method, req.originalUrl.split('?')[0])) {
      return res.status(403).json({ code: 'guest', error: req.t('errors.guest') });
    }
    req.sessionId = session.sessionId;
    req.user = session.user;
    req.admin = session.admin;
    req.adminId = session.admin.id;
    req.platformOwner = session.platformOwner;
    req.platformAccount = Boolean(session.platformAccount);
    next();
  }

  // Use after requireUser: the platform owner only (/api/platform), else 403.
  function requirePlatformOwner(req, res, next) {
    if (!isPlatformOwner(req.user, req.admin)) return res.status(403).json({ error: req.t('errors.forbidden') });
    next();
  }

  return {
    demoEndedFor,
    getSessionId,
    getSession,
    getActiveSession,
    createSession,
    deleteSession,
    deleteExpiredSessions,
    setViewAs,
    setSessionCookie,
    clearSessionCookie,
    requireUser,
    requirePlatformOwner,
    platformAdminId,
    isPlatformOwner,
  };
}

// Use after requireUser.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: req.t('errors.forbidden') });
    }
    next();
  };
}

module.exports = {
  DUMMY_HASH,
  VIEW_AS_ROLES,
  VIEW_AS_CUSTOM_RE,
  parseCookies,
  safeEqual,
  hashPassword,
  verifyPassword,
  createAuth,
  requireRole,
};
