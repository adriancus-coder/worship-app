'use strict';

// "Ce e nou" (loaded by public/shell.js on every menu page): the list of releases, opened only
// from the menu ("Mai mult → Ce e nou") - a date, a title, the short list. It never opens by
// itself (Adrian, 1 Jan 2027). While it is open, the invitations pop-up waits.

(function () {
  const { api, el, formatDate } = window.PAGE;
  const { t } = window.I18N;
  // One pop-up at a time (shared with public/answer-popup.js): whoever sets busy shows.
  const gate = window.POPUP_GATE = window.POPUP_GATE || { busy: false };
  let dialog = null;
  let data = null;

  function build() {
    dialog = el('dialog', { class: 'whats-new', id: 'whats-new', 'aria-labelledby': 'whats-new-title' });
    document.body.append(dialog);
  }

  function show(releases) {
    if (!dialog) build();
    const done = () => {
      dialog.close();
      gate.busy = false;
      if (window.ANSWER_POPUP) window.ANSWER_POPUP.check(); // the next pop-up, if any
    };
    gate.busy = true;
    dialog.onkeydown = (event) => { if (event.key === 'Escape') { event.preventDefault(); done(); } };
    // the × stays at the top while the list scrolls: closing never needs the end of the list
    dialog.replaceChildren(
      el('div', { class: 'whats-new-head' },
        el('p', { class: 'answer-popup-kicker', text: t('whatsNew.kicker') }),
        el('button', { type: 'button', class: 'secondary icon-button whats-new-close', id: 'whats-new-close', 'data-icon': 'close', 'aria-label': t('whatsNew.close'), title: t('whatsNew.close'), onclick: done })),
      el('h2', { id: 'whats-new-title', text: t('whatsNew.allTitle') }),
      ...releases.map((r) => el('section', { class: 'whats-new-release' },
        el('h3', { text: r.title }),
        el('p', { class: 'whats-new-date', text: formatDate(r.date, String(new Date().getFullYear())) }),
        el('ul', { class: 'whats-new-list' }, ...r.items.map((item) => el('li', { text: item }))))));
    if (!dialog.open) dialog.showModal();
    dialog.querySelector('#whats-new-close').focus();
  }

  async function load() {
    if (data) return data;
    const res = await api('/api/whats-new').catch(() => null);
    data = res && res.ok ? res.body : null;
    return data;
  }

  // The whole list, from the menu.
  async function open() {
    const d = await load();
    if (d && d.releases.length) show(d.releases);
  }

  window.WHATS_NEW = { open };
})();
