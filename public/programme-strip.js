'use strict';

// The programme as one strip (the live page, the operator console): a segment per item, in
// order; a song's segment has its key and its title, the current one is wider and on the
// marker, so one look says where the service is, which song comes next and in which key. What
// is not a song is a thin segment, named only while it is on. A tap on another song goes there,
// as in the programme list (`goTo`; Adrian, 1 Jan 2027); the current one is not a button, so a
// tap on it does not start it again. What does not fit scrolls sideways; a move brings the
// current one into view.
//
//   PROGRAMME_STRIP.render(container, { items, currentId, titleOf, goTo })

(function () {
  // The current segment in the middle, only after a move: a strip scrolled by hand stays there.
  function showCurrent(container, currentId) {
    if (!container.clientWidth || container.dataset.shown === String(currentId)) return;
    container.dataset.shown = String(currentId);
    const node = container.querySelector('.is-current');
    if (!node) return;
    const box = container.getBoundingClientRect();
    const at = node.getBoundingClientRect();
    container.scrollLeft += at.left - box.left - (box.width - at.width) / 2;
  }

  function render(container, { items, currentId, titleOf, goTo }) {
    const { el } = window.PAGE;
    const { t } = window.I18N;
    const index = items.findIndex((it) => it.id === currentId);
    container.setAttribute('role', 'group');
    container.setAttribute('aria-label', index < 0
      ? t('live.stripLabelIdle', { n: items.length })
      : t('live.stripLabel', { i: index + 1, n: items.length, title: titleOf(items[index]) }));
    const { scrollLeft } = container;
    container.replaceChildren(...items.map((item) => {
      const song = item.type === 'song';
      const current = item.id === currentId;
      const title = titleOf(item);
      const tap = song && !current;
      return el(tap ? 'button' : 'span', {
        type: tap ? 'button' : null,
        class: `strip-item${song ? ' is-song' : ''}${current ? ' is-current' : ''}`,
        'aria-current': current ? 'step' : null,
        'aria-hidden': song || current ? null : 'true',
        title,
        onclick: tap ? () => goTo(item) : null,
      },
        song && item.displayKey ? el('span', { class: 'strip-key', text: window.NOTATION.chord(item.displayKey) }) : null,
        song || current ? el('span', { class: 'strip-title', text: title }) : null);
    }));
    container.scrollLeft = scrollLeft;
    showCurrent(container, currentId);
  }

  window.PROGRAMME_STRIP = { render };
})();
