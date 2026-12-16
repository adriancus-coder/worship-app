'use strict';

// "Fără acces" (routes/account.js): the reason comes in the address (?reason=no_app |
// unknown | disabled | no_church | no_email | taken | unknown_church); the text is the page's own, never the address's.
(function () {
  const REASONS = ['no_app', 'unknown', 'disabled', 'no_church', 'no_email', 'taken', 'unknown_church'];
  const reason = new URLSearchParams(window.location.search).get('reason');
  const el = document.getElementById('reason');
  el.dataset.i18n = `account.noAccess.${REASONS.includes(reason) ? reason : 'unknown'}`;
  el.textContent = window.I18N.t(el.dataset.i18n);
})();
