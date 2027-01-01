'use strict';

// "Setări proiector" on the live page and the operator console: what is chosen once, or rarely,
// for the projector (screens, background, clock, key, video, translation) stays behind the "⋯"
// next to "Proiector", so during the service the column has only the preview, Cântare / Logo /
// Negru and, while a video is prepared, its bar (public/video-panel.js). Each tool is a row
// that says its state and opens in place. Always closed when the page opens; the keys K, G, C
// work either way. The screens left out of the projection are said under the preview too.
//
//   const settings = PROJECTOR_SETTINGS.mount(panel, { button, note, t, el });
//   settings.update(snap);      // the live snapshot (clock, songKey, chords, video, screens)
//   settings.setScreens(list);  // the church's screens [{ id, … }]
//   settings.setTranslation(on) // the bridge: connected or not
//   settings.close();
//   settings.render();          // after a language change
// panel: [data-tool="<name>"] <details> with the controls; the rows' titles are made here.

(function () {
  const VIDEO_ON = ['prepared', 'playing', 'paused', 'ended'];

  function mount(panel, { button, note, t, el }) {
    let snap = null;
    let screens = [];
    let translation = null; // null: not known (no right to it)
    const rows = [...panel.querySelectorAll('details[data-tool]')].map((details) => {
      const title = el('span', { class: 'projector-tool-title' });
      const state = el('span', { class: 'projector-tool-state' });
      details.prepend(el('summary', { class: 'projector-tool-row' }, title, state));
      return { name: details.dataset.tool, title, state };
    });

    const corner = (x) => (x && x.show ? t(`live.projector.corners.${x.position}`) : t('live.projector.tools.off'));
    const chosen = () => (snap && Array.isArray(snap.screens) ? screens.filter((s) => snap.screens.includes(s.id)).length : screens.length);
    const stateOf = {
      screens: () => {
        if (screens.length < 2) return '';
        const n = chosen();
        return n === screens.length ? t('live.projector.tools.allScreens', { n }) : t('live.projector.tools.someScreens', { n, total: screens.length });
      },
      clock: () => (snap ? corner(snap.clock) : ''),
      key: () => (snap ? corner(snap.songKey) : ''),
      video: () => (snap && snap.video && VIDEO_ON.includes(snap.video.state) ? t('live.projector.tools.videoReady') : ''),
      translation: () => (translation === null ? '' : t(translation ? 'live.projector.tools.connected' : 'live.projector.tools.notConnected')),
    };

    function render() {
      const label = t('live.projector.settings');
      button.setAttribute('aria-label', label);
      button.title = label;
      for (const row of rows) {
        row.title.textContent = t(`live.projector.tools.${row.name}`);
        row.state.textContent = stateOf[row.name]();
      }
      const some = Boolean(snap) && ['live', 'planned'].includes(snap.status) && screens.length > 1 && chosen() < screens.length;
      note.hidden = !some;
      note.textContent = some ? t('live.projector.tools.someNote', { n: chosen(), total: screens.length }) : '';
    }

    function toggle(open) {
      panel.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
    }

    button.addEventListener('click', () => toggle(panel.hidden));
    toggle(false);
    render();
    return {
      update(next) { snap = next || null; render(); },
      setScreens(list) { screens = list || []; render(); },
      setTranslation(on) { translation = Boolean(on); render(); },
      close() {
        if (panel.hidden) return;
        const inside = panel.contains(document.activeElement);
        toggle(false);
        if (inside) button.focus();
      },
      render,
    };
  }

  window.PROJECTOR_SETTINGS = { mount };
})();
