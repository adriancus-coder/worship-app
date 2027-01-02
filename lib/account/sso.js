'use strict';

// The OpenID Connect client for the church account (https://cont.sanctuaryvoice.com).
//
// Everything that is protocol is done by `openid-client` (discovery, the authorization
// request with PKCE, the code exchange and its ID-token checks, refresh, the end-session
// address) and `jose` (the back-channel logout token against the provider's published keys).
// Nothing here builds or checks a token by hand; this module only turns the answers into
// what the app needs: who signed in, in which churches they may use the app, and whether a
// session must end. It mirrors Sanctuary Voice's src/server/auth/account-sso.ts.
//
// Both libraries are ES modules; they are loaded once, on first use.

// The scopes the account service expects (INTEGRATION.md, section 3), and `roles` for the
// `church_roles` claim (the person's role and ticks) and the older `app_roles` (DEMO-CHURCH:
// only to make a demo church's admin its owner here).
const ACCOUNT_SCOPES = 'openid profile email access roles';
const { demoDate } = require('../demo');
const { TEAM_ROLES, cleanDuties } = require('../roles');

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
// How long a request to the account service may take before it counts as unreachable.
const TIMEOUT_SECONDS = 8;
const PENDING_MAX_AGE_SECONDS = 60 * 60;
// Between this server's clock and the account service's (auth_time is in whole seconds).
const CLOCK_SKEW_MS = 5000;

// The account service could not be reached (down, a timeout, a bad answer to discovery).
class AccountUnreachableError extends Error {
  constructor(cause) {
    super(`account service unreachable: ${cause && cause.message ? cause.message : String(cause)}`);
    this.name = 'AccountUnreachableError';
  }
}

let libs = null;
function load() {
  libs = libs || Promise.all([import('openid-client'), import('jose')]).then(([oidc, jose]) => ({ oidc, jose }));
  return libs;
}

// The OAuth `error` code of a failed request, when the provider answered with one.
function oauthError(err) {
  return err && typeof err.error === 'string' ? err.error : null;
}

const claimString = (claims, key) => (typeof claims[key] === 'string' && claims[key].length > 0 ? claims[key] : null);

// The church keys for this client from the `apps` claim; null when the client is not listed
// (the app was not given to the person).
function churchesFromClaims(claims, clientId) {
  const apps = claims && claims.apps;
  if (!apps || typeof apps !== 'object') return null;
  const entry = apps[clientId];
  if (!Array.isArray(entry)) return null;
  return entry.filter((k) => typeof k === 'string');
}

// The `church_info` claim (INTEGRATION.md, section 4a): church key -> { name, demoUntil },
// only for entries that are well formed; {} when absent (an account service from before it).
function churchInfoFromClaims(claims) {
  const info = claims && claims.church_info;
  const out = {};
  if (!info || typeof info !== 'object' || Array.isArray(info)) return out;
  for (const [key, entry] of Object.entries(info)) {
    if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !entry.name.trim()) continue;
    out[key] = { name: entry.name.trim(), demoUntil: demoDate(entry.demo_until) };
  }
  return out;
}

// The `app_roles` claim (scope `roles`): church key -> 'guest' | 'member' | 'admin'.
function appRolesFromClaims(claims) {
  const roles = claims && claims.app_roles;
  const out = {};
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) return out;
  for (const [key, role] of Object.entries(roles)) if (role === 'guest' || role === 'member' || role === 'admin') out[key] = role;
  return out;
}

// The `church_roles` claim (TEAM-ROLES, scope `roles`): church key -> { role, duties }, the
// person's one role in the church. A church left out has no role set there. Ticks this app
// does not know (the translation's) are left out by cleanDuties.
function churchRolesFromClaims(claims) {
  const roles = claims && claims.church_roles;
  const out = {};
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) return out;
  for (const [key, entry] of Object.entries(roles)) {
    if (entry && typeof entry === 'object' && TEAM_ROLES.includes(entry.role)) out[key] = { role: entry.role, duties: cleanDuties(entry.role, entry.duties) };
  }
  return out;
}

// settings: { issuer, clientId, clientSecret }; insecure: allow a plain-http provider (only
// a local one while developing and testing, never in production).
function createAccountSignIn({ settings, insecure = false }) {
  let configPromise = null;
  let jwks = null;

  async function discover() {
    const { oidc } = await load();
    try {
      return await oidc.discovery(new URL(settings.issuer), settings.clientId, settings.clientSecret, oidc.ClientSecretBasic(settings.clientSecret), {
        timeout: TIMEOUT_SECONDS,
        ...(insecure ? { execute: [oidc.allowInsecureRequests] } : {}),
      });
    } catch (err) {
      throw new AccountUnreachableError(err);
    }
  }

  // The provider's configuration from its discovery document, fetched once; a failure is
  // tried again next time.
  function configuration() {
    if (!configPromise) {
      configPromise = discover().catch((err) => {
        configPromise = null;
        throw err;
      });
    }
    return configPromise;
  }

  // Read afresh before a browser is sent away: when the account service is down the person
  // is told so on the sign-in page (with today's sign-in) instead of a browser error page.
  async function fresh() {
    const config = await discover();
    configPromise = Promise.resolve(config);
    return config;
  }

  function identity(tokens, previousRefresh) {
    const claims = tokens.claims();
    if (!claims || !tokens.id_token) throw new Error('the account service sent no ID token');
    const sub = claimString(claims, 'sub');
    if (!sub) throw new Error('the ID token names no person');
    return {
      sub,
      sid: claimString(claims, 'sid'),
      name: claimString(claims, 'name'),
      locale: claimString(claims, 'locale'),
      email: claimString(claims, 'email'),
      emailVerified: claims.email_verified === true,
      churches: churchesFromClaims(claims, settings.clientId),
      churchInfo: churchInfoFromClaims(claims),
      appRoles: appRolesFromClaims(claims),
      churchRoles: churchRolesFromClaims(claims),
      idToken: tokens.id_token,
      refreshToken: tokens.refresh_token || previousRefresh || null,
    };
  }

  // Starts a sign-in: the address to send the browser to, and what to remember (in a signed
  // cookie) until it returns.
  // `mark` goes in front of the random state, so the callback can tell which kind of try it is.
  // `fresh`: the person must sign in now, also when the account session exists (finish checks it).
  async function start({ redirectUri, next, mark = '', fresh: freshSignIn = false }) {
    const config = await fresh();
    const { oidc } = await load();
    const verifier = oidc.randomPKCECodeVerifier();
    const pending = { verifier, state: mark + oidc.randomState(), nonce: oidc.randomNonce(), next, redirectUri, ...(freshSignIn ? { freshSince: Date.now() } : {}) };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: redirectUri,
      scope: ACCOUNT_SCOPES,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state: pending.state,
      nonce: pending.nonce,
      ...(freshSignIn ? { prompt: 'login', max_age: '0' } : {}),
    });
    return { url: url.href, pending };
  }

  // The browser came back: exchange the code (the library checks state, nonce, iss, aud,
  // exp and the signature).
  async function finish(currentUrl, pending) {
    const config = await configuration();
    const { oidc } = await load();
    const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
      // makes the library require auth_time
      ...(pending.freshSince ? { maxAge: PENDING_MAX_AGE_SECONDS } : {}),
    });
    // The address the browser was sent to can be edited (prompt=login taken out), so the
    // sign-in time in the ID token is what counts: not before this sign-in began. Checked here
    // because the library allows 30 s more.
    if (pending.freshSince && tokens.claims().auth_time * 1000 < pending.freshSince - CLOCK_SKEW_MS) {
      const err = new Error('the person did not sign in anew');
      err.name = 'StaleSignIn';
      throw err;
    }
    return identity(tokens, null);
  }

  // Re-reads the access with the refresh token (server to server, no browser).
  //   { kind: 'ok', identity } | { kind: 'ended' } (the provider refused: signed out,
  //   account disabled) | { kind: 'unreachable', error } (anything else: keep the session)
  async function refresh(refreshToken) {
    let config;
    try {
      config = await configuration();
    } catch (err) {
      return { kind: 'unreachable', error: err.message };
    }
    const { oidc } = await load();
    try {
      const tokens = await oidc.refreshTokenGrant(config, refreshToken);
      return { kind: 'ok', identity: identity(tokens, refreshToken) };
    } catch (err) {
      const code = oauthError(err);
      if (code === 'invalid_grant' || code === 'unauthorized_client' || code === 'invalid_client') return { kind: 'ended' };
      return { kind: 'unreachable', error: code || (err && err.name) || 'error' };
    }
  }

  // Where to send the browser so the account session ends too (RP-initiated logout).
  async function endSessionUrl({ idToken, postLogoutRedirectUri }) {
    const config = await configuration();
    const { oidc } = await load();
    const params = idToken
      ? { id_token_hint: idToken, post_logout_redirect_uri: postLogoutRedirectUri }
      : { client_id: settings.clientId, post_logout_redirect_uri: postLogoutRedirectUri };
    return oidc.buildEndSessionUrl(config, params).href;
  }

  // A back-channel logout token: signed by the provider's keys, for this client, from this
  // issuer, with the logout event and without a nonce. -> { sub, sid } or throws.
  async function verifyLogoutToken(token) {
    const config = await configuration();
    const { jose } = await load();
    const meta = config.serverMetadata();
    if (!meta.jwks_uri) throw new Error('the provider publishes no keys');
    jwks = jwks || jose.createRemoteJWKSet(new URL(meta.jwks_uri), { timeoutDuration: TIMEOUT_SECONDS * 1000 });
    const { payload } = await jose.jwtVerify(token, jwks, { issuer: meta.issuer, audience: settings.clientId, algorithms: ['RS256'] });
    const events = payload.events;
    if (!events || typeof events !== 'object' || !(LOGOUT_EVENT in events)) throw new Error('not a logout token');
    if ('nonce' in payload) throw new Error('a logout token carries no nonce');
    const sub = typeof payload.sub === 'string' ? payload.sub : null;
    const sid = typeof payload.sid === 'string' ? payload.sid : null;
    if (!sub && !sid) throw new Error('a logout token names a person or a session');
    return { sub, sid };
  }

  return { clientId: settings.clientId, configuration, start, finish, refresh, endSessionUrl, verifyLogoutToken };
}

module.exports = { ACCOUNT_SCOPES, AccountUnreachableError, churchesFromClaims, churchInfoFromClaims, appRolesFromClaims, churchRolesFromClaims, createAccountSignIn };
