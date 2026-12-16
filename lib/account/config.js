'use strict';

// The sign-in with the church's one account (https://cont.sanctuaryvoice.com, an OpenID
// Connect provider; sanctuary-account's docs/INTEGRATION.md). Off by default: it exists
// only when ACCOUNT_ISSUER, ACCOUNT_CLIENT_ID and ACCOUNT_CLIENT_SECRET are all set. Some of
// them only is a mistake the server refuses to start with (a half-configured sign-in would
// fail for everyone at the worst moment).
//
// LOCAL_SIGNIN (on by default) keeps today's sign-in (password, passkey, "Ai uitat parola?")
// next to it. It can be turned off only while the account sign-in is configured: without it
// the app always keeps its own sign-in, so nobody is ever locked out by a setting.

const ACCOUNT_VARS = ['ACCOUNT_ISSUER', 'ACCOUNT_CLIENT_ID', 'ACCOUNT_CLIENT_SECRET'];
const OFF = ['false', '0', 'off', 'no'];
const ON = ['true', '1', 'on', 'yes', ''];

class AccountConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AccountConfigError';
  }
}

// -> { account: null | { issuer, clientId, clientSecret }, localSignIn: boolean }
function readAccountConfig(env) {
  const value = (name) => String(env[name] || '').trim();
  const set = ACCOUNT_VARS.filter((name) => value(name) !== '');
  if (set.length > 0 && set.length < ACCOUNT_VARS.length) {
    const missing = ACCOUNT_VARS.filter((name) => !set.includes(name));
    throw new AccountConfigError(`Church account sign-in is half configured: ${set.join(', ')} set but ${missing.join(', ')} missing. Set all three (ACCOUNT_ISSUER, ACCOUNT_CLIENT_ID, ACCOUNT_CLIENT_SECRET) or none.`);
  }
  let account = null;
  if (set.length === ACCOUNT_VARS.length) {
    let issuer;
    try {
      issuer = new URL(value('ACCOUNT_ISSUER'));
    } catch {
      throw new AccountConfigError('ACCOUNT_ISSUER is not an address (expected https://cont.sanctuaryvoice.com).');
    }
    if (issuer.protocol !== 'https:' && issuer.protocol !== 'http:') {
      throw new AccountConfigError('ACCOUNT_ISSUER must start with https:// (expected https://cont.sanctuaryvoice.com).');
    }
    account = { issuer: value('ACCOUNT_ISSUER').replace(/\/+$/, ''), clientId: value('ACCOUNT_CLIENT_ID'), clientSecret: value('ACCOUNT_CLIENT_SECRET') };
  }
  const local = value('LOCAL_SIGNIN').toLowerCase();
  if (!OFF.includes(local) && !ON.includes(local)) {
    throw new AccountConfigError(`LOCAL_SIGNIN must be true or false (got "${value('LOCAL_SIGNIN')}").`);
  }
  return { account, localSignIn: account === null || !OFF.includes(local) };
}

module.exports = { readAccountConfig, AccountConfigError, ACCOUNT_VARS };
