'use strict';

// For tests only: a real OpenID Connect provider (`oidc-provider`, the library the account
// service itself is built on), configured the way cont.sanctuaryvoice.com is
// (sanctuary-account's src/server/oidc/provider.ts): code flow with required PKCE, the
// scopes `openid profile email access roles`, the claims `apps`, `church_info` and
// `app_roles` (DEMO-CHURCH), rotating refresh tokens,
// RP-initiated and back-channel logout, no consent screen. The sign-in screen is replaced by
// "sign in as whoever the test says": signInAs(sub). Mirrors Sanctuary Voice's
// src/server/auth/test-account-provider.ts.
//
// Also a tiny browser (TestBrowser) that follows redirects and keeps cookies per origin, so a
// test walks the same addresses a real browser would.

const http = require('http');
const net = require('net');

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    }).on('error', reject);
  });
}

// The listed churches' entries of person[field] as the claim `claim` (absent when none).
function claimFor(person, field, claim) {
  if (!person.churches || !person[field]) return {};
  const entries = person.churches.filter((key) => key in person[field]).map((key) => [key, person[field][key]]);
  return entries.length ? { [claim]: Object.fromEntries(entries) } : {};
}

// options: { clientId, clientSecret, redirectUri, postLogoutRedirectUri, backchannelLogoutUri, port? }
async function startTestProvider(options) {
  const { default: Provider } = await import('oidc-provider');
  const jose = await import('jose');
  const port = options.port || await freePort();
  const issuer = `http://127.0.0.1:${port}`;
  // sub -> { sub, name, email, emailVerified, churches (array | null), disabled, churchInfo?,
  // appRoles?, churchRoles? }. churchInfo: church key -> { name, demo_until, live_minutes_per_day }, sent as
  // `church_info` for the listed keys it names (none given: no claim, as an account service
  // from before DEMO-CHURCH); appRoles: church key -> 'guest' | 'member' | 'admin';
  // churchRoles: church key -> { role, duties } (TEAM-ROLES, none given: no claim).
  const people = new Map();
  let current = null;

  const { privateKey } = await jose.generateKeyPair('RS256', { extractable: true });
  const signingKey = { ...(await jose.exportJWK(privateKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };

  const provider = new Provider(issuer, {
    jwks: { keys: [signingKey] },
    clients: [{
      client_id: options.clientId,
      client_secret: options.clientSecret,
      redirect_uris: [options.redirectUri],
      post_logout_redirect_uris: [options.postLogoutRedirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'client_secret_basic',
      scope: 'openid profile email access roles',
      backchannel_logout_uri: options.backchannelLogoutUri,
      backchannel_logout_session_required: true,
    }],
    claims: { openid: ['sub'], profile: ['name', 'locale'], email: ['email', 'email_verified'], access: ['apps', 'church_info'], roles: ['app_roles', 'church_roles'] },
    scopes: ['openid', 'offline_access'],
    conformIdTokenClaims: false,
    responseTypes: ['code'],
    pkce: { required: () => true },
    cookies: { keys: ['test-provider-cookie-key-0123456789'] },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: true },
      backchannelLogout: { enabled: true },
      rpInitiatedLogout: { enabled: true },
    },
    issueRefreshToken: () => true,
    rotateRefreshToken: true,
    interactions: { url: (ctx, interaction) => `/interaction/${interaction.uid}` },
    loadExistingGrant: async (ctx) => {
      const client = ctx.oidc.client;
      const session = ctx.oidc.session;
      if (!client || !session || !session.accountId) return undefined;
      const grantId = session.grantIdFor(client.clientId);
      let grant = grantId ? await ctx.oidc.provider.Grant.find(grantId) : undefined;
      grant = grant || new ctx.oidc.provider.Grant({ clientId: client.clientId, accountId: session.accountId });
      grant.addOIDCScope(client.scope || 'openid');
      await grant.save();
      return grant;
    },
    findAccount: (ctx, sub) => {
      const person = people.get(sub);
      if (!person || person.disabled) return undefined;
      return {
        accountId: sub,
        claims: () => ({
          sub,
          name: person.name,
          email: person.email,
          email_verified: person.emailVerified,
          locale: 'ro',
          ...(person.churches !== null ? { apps: { [options.clientId]: person.churches } } : {}),
          ...claimFor(person, 'churchInfo', 'church_info'),
          ...claimFor(person, 'appRoles', 'app_roles'),
          ...claimFor(person, 'churchRoles', 'church_roles'),
        }),
      };
    },
    // The library refuses to call private addresses; the back-channel goes to 127.0.0.1 here.
    fetch: (url, init) => {
      if (init) delete init.dispatcher;
      return fetch(url, init);
    },
  });
  const callback = provider.callback();

  const handle = (req, res) => {
    if (req.url && req.url.startsWith('/interaction/')) {
      (async () => {
        try {
          await provider.interactionDetails(req, res);
          if (current === null) throw new Error('nobody to sign in');
          await provider.interactionFinished(req, res, { login: { accountId: current } }, { mergeWithLastSubmission: false });
        } catch (err) {
          res.statusCode = 500;
          res.end(String(err));
        }
      })();
      return;
    }
    callback(req, res);
  };

  let server = http.createServer(handle);
  const listen = () => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const stopServer = () => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });
  await listen();

  return {
    issuer,
    people,
    signInAs: (sub) => { current = sub; },
    stop: stopServer, // the account service is down
    restart: async () => { server = http.createServer(handle); await listen(); },
    close: async () => { if (server.listening) await stopServer(); },
  };
}

// A browser for tests: follows redirects, keeps cookies per origin, can submit a simple form.
class TestBrowser {
  constructor() {
    this.jars = new Map();
  }

  jar(url) {
    if (!this.jars.has(url.origin)) this.jars.set(url.origin, new Map());
    return this.jars.get(url.origin);
  }

  cookie(origin, name) {
    const jar = this.jars.get(origin);
    return jar ? jar.get(name) : undefined;
  }

  setCookie(origin, name, value) {
    this.jar(new URL(origin)).set(name, value);
  }

  cookieHeader(origin) {
    const jar = this.jars.get(origin);
    return jar ? [...jar].map(([k, v]) => `${k}=${v}`).join('; ') : '';
  }

  // One request without following redirects; cookies captured.
  async request(url, init = {}) {
    const target = new URL(url);
    const jar = this.jar(target);
    const headers = { ...(init.headers || {}) };
    if (jar.size > 0) headers.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (init.contentType) headers['content-type'] = init.contentType;
    const res = await fetch(target, { method: init.method || 'GET', headers, redirect: 'manual', body: init.body });
    for (const line of res.headers.getSetCookie()) {
      const [pair = '', ...attrs] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a) || /^\s*expires=Thu, 01 Jan 1970/i.test(a));
      if (value === '' || expired) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  }

  // Follows redirects from url; -> { res, url } of the last answer.
  async go(url, init = {}) {
    let current = url;
    let res = await this.request(current, init);
    for (let i = 0; i < 20 && res.status >= 300 && res.status < 400; i++) {
      const location = res.headers.get('location');
      if (!location) break;
      current = new URL(location, current).href;
      res = await this.request(current);
    }
    return { res, url: current };
  }

  // Submits the first form of an HTML page with its hidden fields plus extra.
  async submitForm(pageUrl, html, extra) {
    const action = (/<form[^>]*action="([^"]*)"/i.exec(html) || [])[1] || pageUrl;
    const fields = new URLSearchParams();
    for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/gi)) {
      const name = (/name="([^"]*)"/.exec(m[0]) || [])[1];
      const value = (/value="([^"]*)"/.exec(m[0]) || [])[1] || '';
      if (name !== undefined) fields.set(name, value);
    }
    for (const [k, v] of Object.entries(extra)) fields.set(k, v);
    return this.go(new URL(action, pageUrl).href, { method: 'POST', body: fields.toString(), contentType: 'application/x-www-form-urlencoded' });
  }
}

module.exports = { freePort, startTestProvider, TestBrowser };
