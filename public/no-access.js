'use strict';

// "Fără acces" (routes/account.js): the reason comes in the address (?reason=no_app |
// unknown | disabled | no_church | no_email | taken | unknown_church | demo_ended); the text is the page's own, never the
// address's. A demo church whose last day has passed: the heading says "Demo încheiat".
(function () {
  const REASONS = ['no_app', 'unknown', 'disabled', 'no_church', 'no_email', 'taken', 'unknown_church', 'demo_ended'];
  const reason = new URLSearchParams(window.location.search).get('reason');
  const el = document.getElementById('reason');
  el.dataset.i18n = `account.noAccess.${REASONS.includes(reason) ? reason : 'unknown'}`;
  el.textContent = window.I18N.t(el.dataset.i18n);
  if (reason === 'demo_ended') {
    const heading = document.querySelector('h1');
    heading.dataset.i18n = 'account.noAccess.demoEndedHeading';
    heading.textContent = window.I18N.t(heading.dataset.i18n);
  }
})();
