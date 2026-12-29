'use strict';

// The account side of app sessions (sessions.account_*, migration 070): what a session
// started through the account service keeps, so that a back-channel logout (server to
// server, no browser, no cookie) can find it by `sub` / `sid`, the sign-out can end the
// account session too (the ID token), and the background refresh can re-read the access
// (the rotating refresh token, always the newest one kept).

function createAccountSessions(db) {
  const save = db.prepare(`UPDATE sessions SET account_sub = ?, account_sid = ?, account_id_token = ?,
      account_refresh_token = ?, account_checked_at = ? WHERE id = ?`);
  const saveRefreshed = db.prepare('UPDATE sessions SET account_id_token = ?, account_refresh_token = ?, account_checked_at = ? WHERE id = ?');
  const markTried = db.prepare('UPDATE sessions SET account_checked_at = ? WHERE id = ?');
  const getOne = db.prepare('SELECT id, user_id, admin_id, account_sub, account_sid, account_id_token, account_refresh_token FROM sessions WHERE id = ?');
  const due = db.prepare(`SELECT id, user_id, admin_id, account_sub, account_refresh_token FROM sessions
    WHERE account_sub IS NOT NULL AND expires_at > ? AND (account_checked_at IS NULL OR account_checked_at <= ?) ORDER BY account_checked_at`);
  const bySub = db.prepare('SELECT id FROM sessions WHERE account_sub = ?').pluck();
  const bySubSid = db.prepare('SELECT id FROM sessions WHERE account_sub = ? AND account_sid = ?').pluck();
  const bySid = db.prepare('SELECT id FROM sessions WHERE account_sid = ?').pluck();
  const remove = db.prepare('DELETE FROM sessions WHERE id = ?');

  return {
    attach(sessionId, identity, now = Date.now()) {
      save.run(identity.sub, identity.sid, identity.idToken, identity.refreshToken, now, sessionId);
    },
    get: (sessionId) => getOne.get(sessionId) || null,
    dueForRefresh: (olderThan, now = Date.now()) => due.all(now, olderThan),
    saveRefreshed(sessionId, identity, now = Date.now()) {
      saveRefreshed.run(identity.idToken, identity.refreshToken, now, sessionId);
    },
    markTried: (sessionId, now = Date.now()) => markTried.run(now, sessionId),
    // Back-channel logout: every session of that person, or only that provider session when
    // the token names one. -> the session ids removed
    endForLogout: db.transaction((sub, sid) => {
      const ids = sub && sid ? bySubSid.all(sub, sid) : sub ? bySub.all(sub) : bySid.all(sid);
      for (const id of ids) remove.run(id);
      return ids;
    }),
    end: (sessionId) => remove.run(sessionId),
  };
}

module.exports = { createAccountSessions };
