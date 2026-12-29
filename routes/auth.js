'use strict';

const express = require('express');
const asyncRoute = require('../lib/async-route');
const { DUMMY_HASH, verifyPassword } = require('../lib/auth');
const { createFailureLimiter } = require('../lib/rate-limit');
const { isLang, setLangCookie } = require('../lib/i18n');
const { createAdminSettings } = require('../lib/admin-settings');
const { createRoleStore } = require('../lib/roles');
const { setThemeCookie, themeCookie, setPaletteCookie, paletteCookie } = require('../lib/theme');
const { accountEndSessionUrl } = require('./account');

function createAuthRouter({ db, auth, config, logger, live, account = null }) {
  const router = express.Router();
  const limiter = createFailureLimiter({ maxFailures: 5, windowMs: 15 * 60 * 1000 });
  const settings = createAdminSettings(db);
  const roleStore = createRoleStore(db);

  const findUser = db.prepare(`SELECT u.id, u.admin_id, u.name, u.email, u.role, u.locale, u.theme, u.password_hash,
      a.name AS admin_name
    FROM users u JOIN admins a ON a.id = u.admin_id
    WHERE u.email = ? AND u.active = 1 AND a.active = 1`); // a deactivated church: nobody logs in
  const updateLocale = db.prepare('UPDATE users SET locale = ? WHERE id = ? AND admin_id = ?');
  const touchLogin = db.prepare('UPDATE users SET last_login_at = ? WHERE id = ? AND admin_id = ?');

  router.post('/api/auth/login', asyncRoute(async (req, res) => {
    const ip = req.ip;
    const retryAfter = limiter.retryAfterSeconds(ip);
    if (retryAfter > 0) {
      res.set('Retry-After', String(retryAfter));
      return res.status(429).json({ error: req.t('errors.tooManyAttempts') });
    }

    const body = req.body || {};
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const remember = body.remember === true;

    const user = email ? findUser.get(email) : undefined;
    const valid = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !valid) {
      limiter.recordFailure(ip);
      logger.info(`Failed login from ${ip}`);
      return res.status(401).json({ error: req.t('errors.invalidLogin') });
    }

    limiter.reset(ip);
    if (auth.demoEndedFor(user.admin_id)) {
      logger.info(`Login refused for user #${user.id}: the demo of admin #${user.admin_id} ended`);
      return res.status(403).json({ code: 'demoEnded', error: req.t('errors.demoEnded') });
    }
    const previous = auth.getSessionId(req);
    if (previous) auth.deleteSession(previous);

    const session = auth.createSession(user, remember);
    touchLogin.run(Date.now(), user.id, user.admin_id);
    auth.setSessionCookie(res, session.id, session.maxAgeMs);

    // A saved language wins; otherwise the current one becomes the user's preference.
    let locale = user.locale;
    if (!isLang(locale)) {
      locale = req.lang;
      updateLocale.run(locale, user.id, user.admin_id);
    }
    setLangCookie(res, locale, config);
    // The effective theme (own, else the church default): signed-out pages follow it too.
    setThemeCookie(res, user.theme || settings.themeDefault(user.admin_id), config);
    logger.info(`User #${user.id} logged in (admin #${user.admin_id})`);
    res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role, locale },
      admin: { id: user.admin_id, name: user.admin_name },
    });
  }));

  // A session started through the church account also ends the account session: the answer
  // carries `redirect`, the account service's end-session address (RP-initiated logout),
  // which brings the browser back to this app's home.
  router.post('/api/auth/logout', asyncRoute(async (req, res) => {
    const sessionId = auth.getSessionId(req);
    const redirect = account ? await accountEndSessionUrl({
      sso: account.sso, sessions: account.sessions, sessionId,
      postLogoutRedirectUri: config.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`,
    }) : null;
    if (sessionId) {
      auth.deleteSession(sessionId);
      live.closeSession(sessionId);
    }
    auth.clearSessionCookie(res);
    res.json(redirect ? { ok: true, redirect } : { ok: true });
  }));

  router.get('/api/auth/me', auth.requireUser, (req, res) => {
    res.set('Cache-Control', 'no-store');
    // chordNotation and theme are the effective ones: the user's own, else the church default.
    const own = req.user.chordNotation || null;
    const theme = req.user.theme || settings.themeDefault(req.adminId);
    // Keeps this device's cookie in step (a choice made on another device, a new default).
    if (themeCookie(req) !== theme) setThemeCookie(res, theme, config);
    const palette = req.user.palette || settings.paletteDefault(req.adminId);
    if (paletteCookie(req) !== palette) setPaletteCookie(res, palette, config);
    res.json({
      user: {
        ...req.user,
        chordNotation: own || settings.chordNotationDefault(req.adminId),
        chordNotationOwn: own,
        theme,
        themeOwn: req.user.theme || null,
        palette,
        paletteOwn: req.user.palette || null,
      },
      admin: req.admin,
      platformOwner: Boolean(req.platformOwner), // "Mai mult → Platformă"
      platformAccount: Boolean(req.platformAccount), // the account is the platform's owner (even viewing as)
      roleNames: roleStore.names(req.adminId), // built-in roles the owner renamed: { role: { name, emoji } }
      // the admin's custom roles, for "Vezi aplicația ca" (a real owner, also while viewing as)
      customRoles: (req.user.realRole || req.user.role) === 'owner' ? roleStore.list(req.adminId).map((r) => ({ id: r.id, name: r.name, emoji: r.emoji })) : undefined,
    });
  });

  return router;
}

module.exports = createAuthRouter;
