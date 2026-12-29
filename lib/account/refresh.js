'use strict';

// Re-reads, in the background, the access of every session started through the account
// service, with its refresh token (INTEGRATION.md, section 6). Server to server: the
// browser is never involved, so the live page, the operator view and the projector carry
// on untouched while this runs.
//
//   - refreshed: the new ID token and refresh token are kept (the refresh token rotates);
//   - the account service cannot be reached: nothing changes, tried again next round
//     (a refresh is never a reason to stop a service);
//   - the provider refuses (signed out there, account disabled) or the new token no longer
//     lists the person's church: the session ends; but while that session is connected to
//     the live view, the end waits until it leaves (a deliberate sign-out from anywhere
//     still ends it at once through the back-channel logout).

const ROUND_MS = 5 * 60 * 1000; // how often the work list is looked at
const AFTER_MS = 45 * 60 * 1000; // how old a session's access may get (the tokens live an hour)

function createAccountRefresher({ sso, sessions, members, live, logger, roundMs = ROUND_MS, afterMs = AFTER_MS }) {
  let running = false;

  async function round(now = Date.now()) {
    const result = { refreshed: 0, ended: 0, deferred: 0, unreachable: 0 };
    if (running) return result;
    running = true;
    try {
      for (const session of sessions.dueForRefresh(now - afterMs, now)) {
        if (!session.account_refresh_token) {
          sessions.markTried(session.id, now); // nothing to refresh with; it ends at its own time
          continue;
        }
        const outcome = await sso.refresh(session.account_refresh_token);
        if (outcome.kind === 'unreachable') {
          result.unreachable += 1;
          sessions.markTried(session.id, now);
          logger.warn(`Account refresh: account service unreachable (${outcome.error}), session of user #${session.user_id} kept`);
          continue;
        }
        const keep = outcome.kind === 'ok' && outcome.identity.sub === session.account_sub && members.stillAllowed(session.user_id, outcome.identity);
        if (!keep) {
          if (live.hasSession(session.id)) {
            result.deferred += 1; // in the live view now: checked again next round
            logger.info(`Account refresh: access of user #${session.user_id} ended, kept until they leave the live view`);
            continue;
          }
          result.ended += 1;
          sessions.end(session.id);
          live.closeSession(session.id);
          logger.info(`Account refresh: access of user #${session.user_id} ended (${outcome.kind === 'ended' ? 'refused' : 'no access'}), signed out`);
          continue;
        }
        result.refreshed += 1;
        sessions.saveRefreshed(session.id, outcome.identity, now);
        members.follow(session.user_id, outcome.identity);
      }
    } finally {
      running = false;
    }
    return result;
  }

  function start() {
    const timer = setInterval(() => {
      round().catch((err) => logger.warn(`Account refresh round failed: ${err && err.name}`));
    }, roundMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  return { round, start };
}

module.exports = { createAccountRefresher, ROUND_MS, AFTER_MS };
