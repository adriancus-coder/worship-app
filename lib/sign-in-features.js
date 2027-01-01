'use strict';

// What the login page needs to know: whether "Ai uitat parola?" can do anything, whether
// "Intră cu contul bisericii" is offered (docs/ACCOUNT.md) and whether today's sign-in
// (password, passkey) is on. The page carries it from the server (routes/pages.js), so the
// right sign-in shows at once, nothing flashes; GET /api/auth/features answers the same.
function signInFeatures({ config, email }) {
  return { emailEnabled: email.enabled && config.LOCAL_SIGNIN, accountSignIn: Boolean(config.ACCOUNT), localSignIn: config.LOCAL_SIGNIN };
}

module.exports = { signInFeatures };
