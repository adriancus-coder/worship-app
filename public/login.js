'use strict';

(function () {
  const form = document.getElementById('login-form');
  const message = document.getElementById('message');
  const button = form.querySelector('button[type="submit"]');
  const { t } = window.I18N;
  // What this server offers (lib/sign-in-features.js), sent with the page itself: nothing to
  // wait for, so a sign-in that is off never shows, not even for a moment.
  const features = JSON.parse(document.documentElement.dataset.features || '{}');
  const local = features.localSignIn !== false;

  // Messages from a dictionary key re-translate on a language switch;
  // server messages are cleared because they are in the previous language.
  function showErrorKey(key, vars) {
    message.dataset.i18n = key;
    if (vars) message.dataset.i18nVars = JSON.stringify(vars);
    else delete message.dataset.i18nVars;
    message.textContent = t(key, vars);
    message.className = 'message error';
  }

  function showErrorText(text) {
    clearMessage();
    message.textContent = text;
    message.className = 'message error';
  }

  function clearMessage() {
    delete message.dataset.i18n;
    delete message.dataset.i18nVars;
    message.textContent = '';
  }

  document.addEventListener('i18n:change', () => {
    if (!message.dataset.i18n) clearMessage();
    if (!forgotMessage.dataset.i18n) forgotMessage.textContent = '';
  });

  // --- "Ai uitat parola?" (only when the server can send email) ---------------------

  const forgotForm = document.getElementById('forgot-form');
  const forgotMessage = document.getElementById('forgot-message');
  const forgotButton = document.getElementById('forgot-submit');

  function showForgot(on) {
    forgotForm.hidden = !on;
    form.hidden = on;
    delete forgotMessage.dataset.i18n;
    forgotMessage.textContent = '';
    forgotMessage.className = 'message';
    forgotButton.hidden = false;
    if (on) {
      document.getElementById('forgot-email').value = form.elements.email.value.trim();
      document.getElementById('forgot-email').focus();
    } else {
      form.elements.email.focus();
    }
  }

  document.getElementById('forgot-link').addEventListener('click', () => showForgot(true));
  document.getElementById('forgot-back').addEventListener('click', () => showForgot(false));

  forgotForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = document.getElementById('forgot-email').value.trim();
    forgotMessage.className = 'message error';
    if (!email) {
      forgotMessage.dataset.i18n = 'login.forgotMissing';
      forgotMessage.textContent = t('login.forgotMissing');
      return;
    }
    forgotButton.disabled = true;
    try {
      const res = await fetch('/api/auth/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        // The same answer whether the account exists or not.
        forgotMessage.className = 'message success';
        forgotMessage.dataset.i18n = 'login.forgotDone';
        forgotMessage.textContent = t('login.forgotDone');
        forgotButton.hidden = true;
        return;
      }
      delete forgotMessage.dataset.i18n;
      forgotMessage.textContent = body.error || t('common.networkError');
    } catch (err) {
      forgotMessage.dataset.i18n = 'common.networkError';
      forgotMessage.textContent = t('common.networkError');
    } finally {
      forgotButton.disabled = false;
    }
  });

  // --- "Intră cu Face ID sau amprentă" (public/passkeys.js) -------------------------------
  // The button shows when the browser has a platform authenticator; while the page waits, the
  // passkey is also offered in the email field (conditional mediation), which the button's own
  // request aborts.
  const passkeyRow = document.getElementById('passkey-row');
  const passkeyButton = document.getElementById('passkey-button');
  const passkeyMessage = document.getElementById('passkey-message');
  let conditional = null;
  function passkeyDone(body) {
    const locale = body.user && body.user.locale;
    if (locale) window.I18N.setLang(locale);
    window.location.replace('/app');
  }
  function passkeyFailed(err) {
    passkeyMessage.className = 'message error';
    passkeyMessage.textContent = err.code === 'cancelled' ? t('passkey.cancelled') : (err.message || t('passkey.failed'));
  }
  async function passkeyLogin() {
    passkeyMessage.textContent = '';
    if (conditional) { conditional.abort(); conditional = null; }
    passkeyButton.disabled = true;
    try { passkeyDone(await window.PASSKEYS.login()); } catch (err) { passkeyFailed(err); } finally { passkeyButton.disabled = false; }
  }
  (async () => {
    if (!local || !window.PASSKEYS || !window.PASSKEYS.supported()) return;
    const [platform, autofill] = await Promise.all([window.PASSKEYS.platformAvailable(), window.PASSKEYS.conditionalAvailable()]);
    if (platform || autofill) {
      passkeyRow.hidden = false;
      passkeyButton.addEventListener('click', passkeyLogin);
    }
    if (autofill) {
      conditional = new AbortController();
      window.PASSKEYS.login({ mediation: 'conditional', signal: conditional.signal }).then(passkeyDone).catch(() => { /* no passkey picked */ });
    }
  })();

  // --- "Intră cu contul bisericii" (routes/account.js) -------------------------------------
  // First when the server has it; ?account=<notice> is why the last try did not end signed
  // in. Today's sign-in stays below, as the secondary way, while LOCAL_SIGNIN is on.
  const NOTICES = ['unreachable', 'failed', 'expired', 'cancelled'];
  function showAccount() {
    if (!features.accountSignIn) return;
    const params = new URLSearchParams(window.location.search);
    document.getElementById('account-row').hidden = false;
    document.getElementById('account-or').hidden = !local;
    // one primary action: the church account; the rest become secondary
    if (local) {
      passkeyButton.classList.add('secondary');
      button.classList.add('secondary');
    }
    const notice = params.get('account');
    if (NOTICES.includes(notice)) {
      const box = document.getElementById('account-message');
      box.hidden = false;
      const render = () => {
        // Another way in below, when there is one; "in a few minutes" only when waiting helps.
        const more = local ? 'account.fallback' : notice === 'unreachable' ? 'account.noFallback' : null;
        box.textContent = [`account.notice.${notice}`, more].filter(Boolean).map((key) => t(key)).join(' ');
      };
      render();
      document.addEventListener('i18n:change', render);
    }
    // navigator.standalone exists only on iPhone / iPad: true in the app on the home screen.
    if (window.navigator.standalone === true) appCode();
  }

  // The app on an iPhone's home screen: cont.* opens in a Safari view that shares no cookies
  // with it, so the sign-in comes back here as a code the person types.
  function appCode() {
    const codeForm = document.getElementById('app-code-form');
    const codeMessage = document.getElementById('app-code-message');
    const input = codeForm.elements.code;
    const submit = codeForm.querySelector('button');
    const show = () => { codeForm.hidden = false; };
    const link = document.getElementById('account-button');
    link.href = '/auth/login?app=1';
    // This page stays under the Safari view: the field is ready when the view is closed.
    link.addEventListener('click', () => {
      codeMessage.textContent = '';
      input.value = '';
      setTimeout(show, 1000);
    });
    // iOS may have started the app again meanwhile.
    fetch('/auth/app-code/waiting').then((res) => res.json()).then((body) => { if (body.waiting) show(); }).catch(() => {});
    document.addEventListener('i18n:change', () => { codeMessage.textContent = ''; });
    codeForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      codeMessage.textContent = '';
      if (!input.value.trim()) { input.focus(); return; }
      submit.disabled = true;
      try {
        const res = await fetch('/auth/app-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: input.value }),
        });
        const body = await res.json().catch(() => ({}));
        if (res.ok) {
          if (body.locale) window.I18N.setLang(body.locale);
          window.location.replace(body.redirect);
          return;
        }
        codeMessage.textContent = body.error || t('common.networkError');
        input.select();
      } catch (err) {
        codeMessage.textContent = t('common.networkError');
      } finally {
        submit.disabled = false;
      }
    });
  }

  document.getElementById('local-signin').hidden = !local;
  showAccount();
  document.getElementById('forgot-row').hidden = !features.emailEnabled;
  if (features.emailEnabled && new URLSearchParams(window.location.search).get('forgot') === '1') showForgot(true);
  else if (local) form.elements.email.focus();

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearMessage();

    const data = {
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
      remember: form.elements.remember.checked,
    };
    if (!data.email || !data.password) {
      showErrorKey('login.missingFields');
      return;
    }

    button.disabled = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        // Switch to the user's saved language before leaving the page.
        const locale = body.user && body.user.locale;
        if (locale) window.I18N.setLang(locale);
        window.location.replace('/app');
        return;
      }
      if (body.error) showErrorText(body.error);
      else showErrorKey('login.failed');
    } catch (err) {
      showErrorKey('common.networkError');
    } finally {
      button.disabled = false;
    }
  });
})();
