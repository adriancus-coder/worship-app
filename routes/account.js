'use strict';

const crypto = require('crypto');
const express = require('express');
const asyncRoute = require('../lib/async-route');
const { parseCookies } = require('../lib/auth');
const { isLang, setLangCookie } = require('../lib/i18n');
const { createAdminSettings } = require('../lib/admin-settings');
const { setThemeCookie } = require('../lib/theme');
const { AccountUnreachableError } = require('../lib/account/sso');

// Sign-in with the church's one account (single sign-on, docs/ACCOUNT.md):
//
//   GET  /auth/login               -> the account service (code flow with PKCE)
//   GET  /auth/callback            <- back from it: the person signs in here
//   GET  /auth/no-access           the "no access" page (no app, no verified email, church
//                                  not listed or unknown here, deactivated)
//   GET  /auth/switch              -> sign out at the account service, to use another account
//   POST /auth/backchannel-logout  <- the account service: this person signed out elsewhere
//
// The app's own sign-out (POST /api/auth/logout, routes/auth.js) answers with the address
// that ends the account session too (RP-initiated logout). Nothing here exists while
// ACCOUNT_ISSUER / ACCOUNT_CLIENT_ID / ACCOUNT_CLIENT_SECRET are unset. A technical failure
// goes back to /login?account=<notice>, where the page says what happened and offers
// today's sign-in while LOCAL_SIGNIN is on.

const PENDING_COOKIE = 'wa_account_login';
const PENDING_TTL_MS = 10 * 60 * 1000;
const PENDING_MAX = 2000;
const PENDING_ID_RE = /^[0-9a-f]{48}$/;
const NOTICES = new Set(['unreachable', 'failed', 'expired', 'cancelled']);
const REFUSALS = new Set(['no_app', 'unknown', 'disabled', 'no_church', 'no_email', 'taken', 'unknown_church', 'demo_ended']);

// A path in the app to return to: only a plain local path, never another site.
function safeNext(next) {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/app';
  if (next.startsWith('/auth/') || next.startsWith('/api/') || next === '/login' || next === '/') return '/app';
  return next.slice(0, 300);
}

function createAccountRouter({ db, auth, config, logger, live, sso, sessions, members, sendPage }) {
  const router = express.Router();
  const settings = createAdminSettings(db);
  const touchLogin = db.prepare('UPDATE users SET last_login_at = ? WHERE id = ? AND admin_id = ?');
  const updateLocale = db.prepare('UPDATE users SET locale = ? WHERE id = ? AND admin_id = ?');

  // The browser's round trip to the account service: kept here, the cookie only names it.
  // Lost on a restart (the person just starts again: "expired").
  const pending = new Map();
  function keepPending(value) {
    const now = Date.now();
    for (const [id, entry] of pending) if (entry.expires <= now) pending.delete(id);
    if (pending.size >= PENDING_MAX) pending.delete(pending.keys().next().value);
    const id = crypto.randomBytes(24).toString('hex');
    pending.set(id, { value, expires: now + PENDING_TTL_MS });
    return id;
  }
  function takePending(req) {
    const id = parseCookies(req.headers.cookie)[PENDING_COOKIE];
    if (!id || !PENDING_ID_RE.test(id)) return null;
    const entry = pending.get(id);
    pending.delete(id);
    return entry && entry.expires > Date.now() ? entry.value : null;
  }
  const cookieOptions = () => ({ httpOnly: true, sameSite: 'lax', secure: config.IS_PRODUCTION, path: '/auth' });

  const baseUrl = (req) => config.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const noStore = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  const toLogin = (res, notice) => res.redirect(`/login?account=${NOTICES.has(notice) ? notice : 'failed'}`);
  const toNoAccess = (res, reason) => res.redirect(`/auth/no-access?reason=${REFUSALS.has(reason) ? reason : 'unknown'}`);

  router.get('/auth/login', noStore, asyncRoute(async (req, res) => {
    try {
      const { url, pending: value } = await sso.start({ redirectUri: `${baseUrl(req)}/auth/callback`, next: safeNext(req.query.next) });
      res.cookie(PENDING_COOKIE, keepPending(value), { ...cookieOptions(), maxAge: PENDING_TTL_MS });
      res.redirect(url);
    } catch (err) {
      logger.warn(`Account sign-in could not start: ${err instanceof AccountUnreachableError ? 'account service unreachable' : err.name}`);
      toLogin(res, err instanceof AccountUnreachableError ? 'unreachable' : 'failed');
    }
  }));

  router.get('/auth/callback', noStore, asyncRoute(async (req, res) => {
    const value = takePending(req);
    res.clearCookie(PENDING_COOKIE, cookieOptions());
    if (!value) return toLogin(res, 'expired');
    if (typeof req.query.error === 'string') return toLogin(res, 'cancelled');
    let identity;
    try {
      identity = await sso.finish(new URL(req.originalUrl, value.redirectUri), value);
    } catch (err) {
      // Never the query or the tokens in the log: only what kind of failure it was.
      logger.warn(`Account sign-in: the code exchange failed (${err instanceof AccountUnreachableError ? 'account service unreachable' : err.name})`);
      return toLogin(res, err instanceof AccountUnreachableError ? 'unreachable' : 'failed');
    }
    const outcome = members.memberFor(identity);
    if (!outcome.ok) {
      logger.info(`Account sign-in refused: ${outcome.reason}`);
      return toNoAccess(res, outcome.reason);
    }
    const user = outcome.user;
    const previous = auth.getSessionId(req);
    if (previous) { auth.deleteSession(previous); live.closeSession(previous); }
    // Stays signed in on this device (as "Ține-mă minte"); the background refresh ends it
    // as soon as the account service says the access ended.
    const session = auth.createSession({ id: user.id, admin_id: user.admin_id }, true);
    sessions.attach(session.id, identity);
    auth.setSessionCookie(res, session.id, session.maxAgeMs);
    touchLogin.run(Date.now(), user.id, user.admin_id);
    let locale = user.locale;
    if (!isLang(locale)) { locale = req.lang; updateLocale.run(locale, user.id, user.admin_id); }
    setLangCookie(res, locale, config);
    setThemeCookie(res, user.theme || settings.themeDefault(user.admin_id), config);
    logger.info(`User #${user.id} logged in with the church account (admin #${user.admin_id})`);
    res.redirect(value.next);
  }));

  // The person has no access with this account: the page says why, with a way to sign in
  // with another account (/auth/switch) and today's sign-in while it is on.
  router.get('/auth/no-access', noStore, (req, res) => {
    sendPage(req, res, 'no-access');
  });

  router.get('/auth/switch', noStore, asyncRoute(async (req, res) => {
    try {
      res.redirect(await sso.endSessionUrl({ idToken: null, postLogoutRedirectUri: baseUrl(req) }));
    } catch (err) {
      toLogin(res, 'unreachable');
    }
  }));

  // Server to server: no cookies, no redirects; 200 when done, 400 for a token that does
  // not verify.
  router.post('/auth/backchannel-logout', express.urlencoded({ extended: false, limit: '16kb' }), noStore, asyncRoute(async (req, res) => {
    const token = req.body && typeof req.body.logout_token === 'string' ? req.body.logout_token : '';
    let who;
    try {
      who = await sso.verifyLogoutToken(token);
    } catch (err) {
      logger.warn(`Account back-channel logout refused (${err && err.name})`);
      return res.status(400).json({ error: 'invalid_request' });
    }
    const ended = sessions.endForLogout(who.sub, who.sid);
    for (const id of ended) live.closeSession(id);
    logger.info(`Account back-channel logout: ${ended.length} session(s) ended`);
    res.status(200).end();
  }));

  return router;
}

// The address that ends the account session for this app session (RP-initiated logout), or
// null when there is none or it cannot be built now (the app session ends anyway).
async function accountEndSessionUrl({ sso, sessions, sessionId, postLogoutRedirectUri }) {
  if (!sso || !sessionId) return null;
  const row = sessions.get(sessionId);
  if (!row || !row.account_id_token) return null;
  try {
    return await sso.endSessionUrl({ idToken: row.account_id_token, postLogoutRedirectUri });
  } catch {
    return null;
  }
}

module.exports = { createAccountRouter, accountEndSessionUrl, safeNext };
