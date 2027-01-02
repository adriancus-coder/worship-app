'use strict';

// Passkeys in the browser (routes/passkeys.js, lib/passkeys.js): "Intră cu Face ID / amprentă".
//   PASSKEYS.supported()                      -> the browser has WebAuthn (and a secure context)
//   PASSKEYS.signsIn()                        -> a key made here signs in later (this server's own
//     sign-in is on, lib/sign-in-features.js); off: do not offer to add one
//   await PASSKEYS.platformAvailable()        -> a Face ID / Touch ID / fingerprint authenticator here
//   await PASSKEYS.conditionalAvailable()     -> the passkey can be offered in the email field's autofill
//   await PASSKEYS.register({ name })         -> adds a passkey for the signed-in person; { passkeys }
//   await PASSKEYS.registerInvite({ token, name }) -> the invitation without a password; { user }
//   await PASSKEYS.login({ mediation, signal }) -> signs in; { user, admin }
//   PASSKEYS.forget({ rpId, credentialId })   -> a key removed from the server: asks the device to
//     drop it too (iOS / macOS 26, Chrome 132; elsewhere nothing happens)
//   PASSKEYS.deviceName()                     -> 'iphone' | 'ipad' | 'android' | 'mac' | 'windows' | 'other'
//   PASSKEYS.deviceState(userId)              -> what this device remembers for that person:
//     'added' (a key was made here), 'used' (signed in with one here), 'later' ("Nu acum"), or null
//   PASSKEYS.markDevice(userId, state)        -> remembers it (localStorage wa_passkey_device:<id>)
// Home offers "Data viitoare intri cu Face ID?" once per device, while deviceState is null.
// Every failure throws an Error with .code: 'cancelled' (the person closed the prompt),
// 'passkeyExists' (this device already holds a key of theirs), 'unsupported', 'network', or the
// server's code (passkeyUnknown, passkeyInvalid, passkeyChallenge, …). .message is always in the
// person's language, never the browser's own English text.

(function () {
  const b64url = {
    decode(text) { const bin = atob(String(text).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(text).length / 4) * 4, '=')); return Uint8Array.from(bin, (c) => c.charCodeAt(0)).buffer; },
    encode(buffer) { return btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  };

  function supported() {
    return Boolean(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  }
  function signsIn() {
    return JSON.parse(document.documentElement.dataset.features || '{}').localSignIn !== false;
  }
  async function platformAvailable() {
    if (!supported()) return false;
    try { return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (err) { return false; }
  }
  async function conditionalAvailable() {
    if (!supported() || !window.PublicKeyCredential.isConditionalMediationAvailable) return false;
    try { return await window.PublicKeyCredential.isConditionalMediationAvailable(); } catch (err) { return false; }
  }

  // What this device remembers for a person (per browser; a key made on another device is not here).
  const deviceKey = (userId) => `wa_passkey_device:${userId}`;
  function deviceState(userId) {
    if (!userId) return null;
    try { return window.localStorage.getItem(deviceKey(userId)) || null; } catch (err) { return null; }
  }
  function markDevice(userId, state) {
    if (!userId) return;
    try { window.localStorage.setItem(deviceKey(userId), state); } catch (err) { /* this page only */ }
  }

  function fail(code, message) { const err = new Error(message || window.I18N.t('passkey.failed')); err.code = code; return err; }

  async function post(url, body) {
    let res;
    try {
      res = await fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    } catch (err) { throw fail('network', window.I18N.t('common.networkError')); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw fail(data.code || 'failed', data.error || '');
    return data;
  }

  // The server's options (base64url strings) -> what navigator.credentials wants (buffers).
  function creationOptions(pk) {
    return { ...pk, challenge: b64url.decode(pk.challenge), user: { ...pk.user, id: b64url.decode(pk.user.id) }, excludeCredentials: (pk.excludeCredentials || []).map((c) => ({ ...c, id: b64url.decode(c.id) })) };
  }
  function requestOptions(pk) {
    return { ...pk, challenge: b64url.decode(pk.challenge), allowCredentials: (pk.allowCredentials || []).map((c) => ({ ...c, id: b64url.decode(c.id) })) };
  }
  // What the browser threw. Go by name: a DOMException has a numeric .code of its own (11, 20).
  function wrap(err) {
    if (err && (err.name === 'NotAllowedError' || err.name === 'AbortError')) return fail('cancelled');
    if (err && err.name === 'InvalidStateError') return fail('passkeyExists', window.I18N.t('errors.passkeyExists'));
    return fail('unsupported');
  }

  async function create(optionsUrl) {
    if (!supported()) throw fail('unsupported');
    const { publicKey } = await post(optionsUrl);
    let cred;
    try { cred = await navigator.credentials.create({ publicKey: creationOptions(publicKey) }); } catch (err) { throw wrap(err); }
    if (!cred) throw fail('cancelled');
    const transports = cred.response.getTransports ? cred.response.getTransports() : [];
    return {
      challenge: publicKey.challenge,
      credential: { id: cred.id, type: cred.type, response: { clientDataJSON: b64url.encode(cred.response.clientDataJSON), attestationObject: b64url.encode(cred.response.attestationObject), transports } },
    };
  }

  // Only for a server whose own sign-in is off: iOS 26 may drop other people's keys for the same
  // site along with it (WebKit bug 322267). Not awaited: some versions never answer (298951).
  function forget({ rpId, credentialId }) {
    if (!supported() || !window.PublicKeyCredential.signalUnknownCredential) return;
    try { Promise.resolve(window.PublicKeyCredential.signalUnknownCredential({ rpId, credentialId })).catch(() => {}); } catch (err) { /* the key stays on the device */ }
  }

  function deviceName() {
    const ua = navigator.userAgent || '';
    if (/iPhone/.test(ua)) return 'iphone';
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
    if (/Android/.test(ua)) return 'android';
    if (/Macintosh/.test(ua)) return 'mac';
    if (/Windows/.test(ua)) return 'windows';
    return 'other';
  }

  async function register({ name } = {}) {
    const made = await create('/api/auth/passkey/register/options');
    const data = await post('/api/auth/passkey/register', { ...made, name: name || '' });
    markDevice(data.userId, 'added');
    return data;
  }

  async function registerInvite({ token, name }) {
    const made = await create(`/api/invite/${encodeURIComponent(token)}/passkey/options`);
    const data = await post(`/api/invite/${encodeURIComponent(token)}/passkey`, { ...made, name: name || '' });
    markDevice(data.user && data.user.id, 'added');
    return data;
  }

  async function login({ mediation = 'optional', signal, remember = true, label = '' } = {}) {
    if (!supported()) throw fail('unsupported');
    const { publicKey } = await post('/api/auth/passkey/login/options');
    let cred;
    try { cred = await navigator.credentials.get({ publicKey: requestOptions(publicKey), mediation, signal }); } catch (err) { throw wrap(err); }
    if (!cred) throw fail('cancelled');
    const r = cred.response;
    const data = await post('/api/auth/passkey/login', {
      challenge: publicKey.challenge, remember,
      credential: { id: cred.id, type: cred.type, response: { clientDataJSON: b64url.encode(r.clientDataJSON), authenticatorData: b64url.encode(r.authenticatorData), signature: b64url.encode(r.signature), userHandle: r.userHandle ? b64url.encode(r.userHandle) : null } },
      label,
    });
    markDevice(data.user && data.user.id, 'used');
    return data;
  }

  window.PASSKEYS = { supported, signsIn, platformAvailable, conditionalAvailable, register, registerInvite, login, forget, deviceName, deviceState, markDevice };
})();
