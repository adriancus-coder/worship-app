'use strict';

// The programme as one strip (the live page, the operator console): a segment per item, in
// order; a song's segment has its key, the current one is wider, taller and on the marker, so
// one look says where the service is and in which key the next song starts. It only shows:
// nothing on it can be tapped by mistake.
//
//   PROGRAMME_STRIP.render(container, { items, currentId, titleOf })

(function () {
  function render(container, { items, currentId, titleOf }) {
    const { el } = window.PAGE;
    const { t } = window.I18N;
    const index = items.findIndex((it) => it.id === currentId);
    container.classList.toggle('is-long', items.length > 12);
    container.setAttribute('role', 'img');
    container.setAttribute('aria-label', index < 0
      ? t('live.stripLabelIdle', { n: items.length })
      : t('live.stripLabel', { i: index + 1, n: items.length, title: titleOf(items[index]) }));
    container.replaceChildren(...items.map((item) => {
      const song = item.type === 'song';
      const key = song && item.displayKey ? window.NOTATION.chord(item.displayKey) : '';
      return el('span', { class: `strip-item${song ? ' is-song' : ''}${item.id === currentId ? ' is-current' : ''}`, 'aria-hidden': 'true', text: key });
    }));
  }

  window.PROGRAMME_STRIP = { render };
})();
