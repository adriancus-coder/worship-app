'use strict';

// "Ecrane de traducere" (the operator console, the live page; the roles that manage screens):
// one row per screen fixed on the translation ("Ce arată acest ecran" on /screens): its name,
// whether it is online, and the connected bridge's target languages as a selection control
// (aria-pressed on the screen's current language). One tap changes that screen's language at
// once (PUT /api/screens/:id/display): saved on the screen (fixed_lang), so it is still set
// at the next event; the screen clears and continues with the new language from the live
// edge. A saved language the bridge no longer offers: the screen shows the idle screen and
// the row says so; nothing is switched by itself. Hidden while no screen is fixed on the
// translation. The main projector and the other screens are never touched from here.
//
//   const panel = TRANSLATION_SCREENS.create(container, { t, el, api, canManage });
//   panel.set(screenList, translation);  // projector:watch / projector:screens: [{ id, name,
//                                        // online, fixedSource, fixedLang, textSize }],
//                                        // { connected, live, dirIn, languages }
//   panel.refresh();                     // who this page is became known

(function () {
  function create(container, { t, el, api, canManage = () => true }) {
    let list = [];
    let info = { connected: false, live: false, dirIn: false, languages: [] };
    let busy = null; // the screen id being changed
    const label = el('span', { class: 'mode-label', id: 'translation-screens-label' });
    const rows = el('div', { class: 'translation-screens-rows', role: 'group', 'aria-labelledby': 'translation-screens-label' });
    const hint = el('p', { class: 'hint translation-screens-hint' });
    container.classList.add('translation-screens');
    container.hidden = true;
    container.replaceChildren(label, rows, hint);

    const fixed = () => list.filter((s) => s.fixedSource === 'translation');
    const available = () => (info.connected && info.dirIn ? info.languages : []);

    async function pick(screen, lang) {
      if (busy || screen.fixedLang === lang) return;
      busy = screen.id;
      render();
      const res = await api(`/api/screens/${screen.id}/display`, { method: 'PUT', body: { source: 'translation', lang, textSize: screen.textSize || 'm' } });
      busy = null;
      if (res.ok) {
        list = list.map((s) => (s.id === screen.id ? { ...s, ...res.body.screen } : s));
        if (res.body.translation) info = res.body.translation;
      } else hint.textContent = (res.body && res.body.error) || t('common.networkError');
      render();
    }

    function row(screen) {
      const langs = available();
      const current = screen.fixedLang || null;
      // the saved language, not offered by the connected bridge (no bridge at all: the hint says so)
      const gone = Boolean(current && langs.length && !langs.includes(current));
      const options = current && !langs.includes(current) ? [...langs, current] : langs;
      return el('div', { class: 'translation-screen-row', 'data-translation-screen': String(screen.id) },
        el('span', { class: 'translation-screen-name' },
          el('span', { class: `online-dot${screen.online ? ' on' : ''}`, 'aria-hidden': 'true' }),
          el('span', { text: screen.name }),
          el('span', { class: 'sr-only', text: t(screen.online ? 'screens.online' : 'screens.offline') })),
        options.length ? el('div', { class: 'choice-group translation-screen-langs', role: 'group', 'aria-label': t('live.projector.translationLangLabel', { name: screen.name }) },
          ...options.map((lang) => el('button', {
            type: 'button', class: 'secondary', 'data-lang': lang, 'aria-pressed': String(lang === current),
            disabled: busy === screen.id || !langs.includes(lang) ? 'disabled' : null,
            text: lang.toUpperCase(), onclick: () => pick(screen, lang),
          }))) : null,
        gone ? el('span', { class: 'hint translation-screen-note', text: t('live.projector.translationLangGone', { lang: current.toUpperCase() }) }) : null);
    }

    function render() {
      const screens = fixed();
      container.hidden = !(screens.length && canManage());
      if (container.hidden) return;
      label.textContent = t('live.projector.translationScreens');
      rows.replaceChildren(...screens.map(row));
      hint.textContent = !available().length ? t('live.projector.translationNoBridge') : t('live.projector.translationScreensHint');
    }

    return {
      set(screens, translation) {
        list = Array.isArray(screens) ? screens : [];
        if (translation && typeof translation === 'object') info = translation;
        render();
      },
      refresh: render,
    };
  }

  window.TRANSLATION_SCREENS = { create };
})();
