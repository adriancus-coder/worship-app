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
//   GET  /auth/app-code            the code page: type it in the installed app (see below)
//   GET  /auth/app-code/waiting    does this browser wait for such a code?
//   POST /auth/app-code            <- the installed app: the code typed, the person signs in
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
//
// The browser that comes back may not be the one that left (LOGIN-FIRST-TRY). On iPhone and
// iPad the installed app opens cont.* in a Safari view with its own cookies, and the callback
// arrives there without our cookie. Then:
//   - started in the installed app (/auth/login?app=1): the sign-in is finished here, no
//     session is given to the Safari view, and the page shows a one-time code. The app takes
//     the session with that code AND its own cookie. The code is typed, not just confirmed,
//     so that nobody can start a sign-in, send the link to someone and get their session.
//   - otherwise (cookie expired, server restarted): the sign-in starts once more by itself.
//     The account session exists by now, so nothing is asked. A second miss (the state
//     carries AGAIN) means this browser keeps no cookies: "expired", never a loop.

const PENDING_COOKIE = 'wa_account_login';
// As long as the account service keeps a started sign-in open (its Interaction ttl).
const PENDING_TTL_MS = 60 * 60 * 1000;
const AGAIN = 'again.';
const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_TRIES = 5;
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
  function pendingEntry(req) {
    const id = parseCookies(req.headers.cookie)[PENDING_COOKIE];
    if (!id || !PENDING_ID_RE.test(id)) return null;
    const entry = pending.get(id);
    return entry && entry.expires > Date.now() ? { id, entry } : null;
  }
  // Only the sign-in this answer belongs to: the browser may hold the cookie of another one.
  function takePending(req) {
    const found = pendingEntry(req);
    if (!found || found.entry.code || found.entry.value.state !== req.query.state) return null;
    pending.delete(found.id);
    return found.entry.value;
  }
  // A sign-in started in an installed app, whose answer arrived in another browser.
  function appPending(state) {
    if (typeof state !== 'string') return null;
    for (const entry of pending.values()) {
      if (entry.value.app && !entry.taken && entry.expires > Date.now() && entry.value.state === state) return entry;
    }
    return null;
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
      const { url, pending: value } = await sso.start({
        redirectUri: `${baseUrl(req)}/auth/callback`, next: safeNext(req.query.next), mark: req.query.again === '1' ? AGAIN : '',
      });
      value.app = req.query.app === '1';
      res.cookie(PENDING_COOKIE, keepPending(value), { ...cookieOptions(), maxAge: PENDING_TTL_MS });
      res.redirect(url);
    } catch (err) {
      logger.warn(`Account sign-in could not start: ${err instanceof AccountUnreachableError ? 'account service unreachable' : err.name}`);
      toLogin(res, err instanceof AccountUnreachableError ? 'unreachable' : 'failed');
    }
  }));

  // The code exchange -> the identity, or null when it failed (the answer is sent then).
  async function exchange(req, res, value) {
    try {
      return await sso.finish(new URL(req.originalUrl, value.redirectUri), value);
    } catch (err) {
      // Never the query or the tokens in the log: only what kind of failure it was.
      logger.warn(`Account sign-in: the code exchange failed (${err instanceof AccountUnreachableError ? 'account service unreachable' : err.name})`);
      toLogin(res, err instanceof AccountUnreachableError ? 'unreachable' : 'failed');
      return null;
    }
  }

  // This browser is signed in as user from now on.
  function enter(req, res, user, identity) {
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
    return locale;
  }

  router.get('/auth/callback', noStore, asyncRoute(async (req, res) => {
    const value = takePending(req);
    if (value) res.clearCookie(PENDING_COOKIE, cookieOptions());
    if (typeof req.query.error === 'string') return toLogin(res, 'cancelled');
    const entry = value ? null : appPending(req.query.state);
    if (!value && !entry) {
      const second = typeof req.query.state === 'string' && req.query.state.startsWith(AGAIN);
      logger.info(`Account sign-in came back to a browser that did not start it (${second ? 'again: given up' : 'starting once more'})`);
      return second ? toLogin(res, 'expired') : res.redirect('/auth/login?again=1');
    }
    if (entry) entry.taken = true; // the answer is used once
    const identity = await exchange(req, res, value || entry.value);
    if (!identity) return undefined;
    const outcome = members.memberFor(identity);
    if (!outcome.ok) {
      logger.info(`Account sign-in refused: ${outcome.reason}`);
      return toNoAccess(res, outcome.reason);
    }
    if (value) {
      enter(req, res, outcome.user, identity);
      return res.redirect(value.next);
    }
    entry.identity = identity;
    entry.code = String(crypto.randomInt(1e6)).padStart(6, '0');
    entry.tries = 0;
    entry.expires = Date.now() + CODE_TTL_MS;
    logger.info('Account sign-in: finished outside the installed app, which now waits for the code');
    // After "#": the code never reaches a server or its logs.
    return res.redirect(`/auth/app-code#${entry.code}`);
  }));

  router.get('/auth/app-code', noStore, (req, res) => {
    sendPage(req, res, 'app-code');
  });

  router.get('/auth/app-code/waiting', noStore, (req, res) => {
    const found = pendingEntry(req);
    res.json({ waiting: Boolean(found && found.entry.code) });
  });

  router.post('/auth/app-code', noStore, (req, res) => {
    const refuse = (key) => res.status(400).json({ code: key, error: req.t(`errors.${key}`) });
    const typed = String((req.body && req.body.code) || '').replace(/\D/g, '');
    const found = pendingEntry(req);
    if (!found || !found.entry.code) return refuse('appCodeGone');
    const { id, entry } = found;
    if (typed !== entry.code) {
      entry.tries += 1;
      if (entry.tries < CODE_TRIES) return refuse('appCodeWrong');
      pending.delete(id);
      return refuse('appCodeGone');
    }
    pending.delete(id);
    res.clearCookie(PENDING_COOKIE, cookieOptions());
    // Read again: the access may have changed since the code was shown.
    const outcome = members.memberFor(entry.identity);
    if (!outcome.ok) {
      logger.info(`Account sign-in refused: ${outcome.reason}`);
      return res.json({ redirect: `/auth/no-access?reason=${outcome.reason}` });
    }
    const locale = enter(req, res, outcome.user, entry.identity);
    return res.json({ redirect: entry.value.next, locale });
  });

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
