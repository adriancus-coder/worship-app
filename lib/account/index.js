'use strict';

// The church account sign-in, wired together (docs/ACCOUNT.md). null while it is not
// configured (config.ACCOUNT): then the app signs in exactly as before.

const { createAccountSignIn } = require('./sso');
const { createAccountSessions } = require('./sessions');
const { createAccountMembers } = require('./members');
const { createAccountRefresher } = require('./refresh');

// What a session may not call while LOCAL_SIGNIN is off: today's sign-in (password, passkey,
// "Ai uitat parola?" and its reset link). Invitations still set up the person's own entry.
const LOCAL_SIGNIN_PATHS = new Set(['/api/auth/login', '/api/auth/passkey/login', '/api/auth/passkey/login/options', '/api/auth/forgot']);
const RESET_PATH_RE = /^\/api\/reset\/[^/]+$/;

// hooks.onJoined(user): a person was created on their first sign-in (server.js tells the
// church's owners through the notifications centre).
function createAccount({ db, config, auth, logger, live, hooks = {} }) {
  if (!config.ACCOUNT) return null;
  // Plain http only for a local provider while developing and testing.
  const insecure = !config.IS_PRODUCTION && config.ACCOUNT.issuer.startsWith('http://');
  const sso = createAccountSignIn({ settings: config.ACCOUNT, insecure });
  const sessions = createAccountSessions(db);
  const members = createAccountMembers(db, { logger, platformAdminId: () => auth.platformAdminId(), onJoined: (user) => (hooks.onJoined ? hooks.onJoined(user) : undefined) });
  // Tests shorten the rounds (ACCOUNT_REFRESH_ROUND_MS / ACCOUNT_REFRESH_AFTER_MS); never set in production.
  const ms = (name) => (/^\d{2,9}$/.test(process.env[name] || '') && !config.IS_PRODUCTION ? Number(process.env[name]) : undefined);
  const refresher = createAccountRefresher({ sso, sessions, members, live, logger, roundMs: ms('ACCOUNT_REFRESH_ROUND_MS'), afterMs: ms('ACCOUNT_REFRESH_AFTER_MS') });
  return { sso, sessions, members, refresher };
}

// Express middleware: 403 for today's sign-in while LOCAL_SIGNIN is off.
function localSignInGuard(config) {
  return (req, res, next) => {
    if (config.LOCAL_SIGNIN || req.method !== 'POST') return next();
    if (!LOCAL_SIGNIN_PATHS.has(req.path) && !RESET_PATH_RE.test(req.path)) return next();
    res.status(403).json({ code: 'localSignInOff', error: req.t('errors.localSignInOff') });
  };
}

module.exports = { createAccount, localSignInGuard };
