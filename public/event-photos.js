'use strict';

// The photos sent to the operator for an event (routes/event-photos.js): the event page and
// the console.
//   EVENT_PHOTOS.create(container, { eventId, onUse, say })
//     event roles: a row per photo still to settle (the picture, who sent it, the note); a tap
//       opens it large, with "Pune cântările în program" (onUse(photo), when given) and "Gata"
//     others: their own photos, with what became of them
//   canUse() -> boolean: may the songs go in from here, now
//   say(text, undo): the page's message line
//   -> { load(), open(id), settle(id, done) }
// Reloads on the document event 'photos:changed' and every 30 s.

(function () {
  const { api, el } = window.PAGE;
  const { t } = window.I18N;
  const REFRESH_MS = 30000;

  function create(container, { eventId, onUse = () => {}, canUse = () => false, say = () => {} }) {
    const state = { data: null, drawn: '' };
    let dialog = null;

    async function load() {
      const res = await api(`/api/events/${eventId}/photos`);
      if (!res.ok) return;
      state.data = res.body;
      render();
    }

    const time = (at) => new Date(at).toLocaleString(window.I18N.lang === 'en' ? 'en-GB' : 'ro-RO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

    async function settle(id, done = true) {
      const res = await api(`/api/events/${eventId}/photos/${id}`, { method: 'PUT', body: { done } }).catch(() => null);
      if (!res || !res.ok) { say((res && res.body && res.body.error) || t('common.networkError')); return false; }
      state.data = res.body;
      render();
      return true;
    }

    function open(id) {
      const photo = state.data && state.data.photos.find((p) => p.id === id);
      if (!photo) return;
      if (!dialog) {
        dialog = el('dialog', { class: 'event-photo-view', 'aria-labelledby': 'event-photo-heading' });
        dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
        document.body.append(dialog);
      }
      const settles = state.data.canSettle && !photo.done;
      const use = settles && canUse();
      dialog.replaceChildren(...[
        el('div', { class: 'event-photo-head' },
          el('div', null,
            el('h2', { id: 'event-photo-heading', text: t('eventPhotos.from', { name: photo.senderName }) }),
            el('p', { class: 'muted', text: time(photo.createdAt) })),
          el('button', { type: 'button', class: 'shell-close preview-close-x', 'aria-label': t('shell.close'), text: '✕', onclick: () => dialog.close() })),
        photo.note ? el('p', { class: 'event-photo-note', text: photo.note }) : null,
        // a tap shows the picture at its full size, to read small writing
        el('div', { class: 'event-photo-frame' }, el('button', {
          type: 'button', class: 'event-photo-zoom', 'aria-pressed': 'false', 'aria-label': t('eventPhotos.zoom'),
          onclick: (event) => {
            const button = event.currentTarget;
            const on = button.getAttribute('aria-pressed') !== 'true';
            button.setAttribute('aria-pressed', String(on));
            button.parentElement.classList.toggle('is-large', on);
          },
        }, el('img', { src: photo.image, alt: t('eventPhotos.alt', { name: photo.senderName }) }))),
        settles ? el('div', { class: 'form-actions' },
          use ? el('button', { type: 'button', 'data-icon': 'plus', 'data-photo-action': 'use', text: t('eventPhotos.use'), onclick: () => { dialog.close(); onUse(photo); } }) : null,
          el('button', {
            type: 'button', class: use ? 'secondary' : '', 'data-icon': 'check', 'data-photo-action': 'done', text: t('eventPhotos.done'),
            onclick: async () => { dialog.close(); if (await settle(photo.id)) say(t('eventPhotos.settled'), () => settle(photo.id, false)); },
          })) : null,
      ].filter(Boolean));
      if (!dialog.open) dialog.showModal();
    }

    function row(photo) {
      const mine = !state.data.canSettle;
      return el('li', null, el('button', { type: 'button', class: 'event-photo-row', 'data-photo': String(photo.id), onclick: () => open(photo.id) },
        el('img', { src: photo.image, alt: '', loading: 'lazy' }),
        el('span', { class: 'event-photo-text' },
          el('strong', { text: mine ? t(photo.done ? 'eventPhotos.mineDone' : 'eventPhotos.mineSent') : t('eventPhotos.from', { name: photo.senderName }) }),
          el('span', { class: 'muted', text: photo.note || time(photo.createdAt) })),
        el('span', { class: 'group-go', 'aria-hidden': 'true' })));
    }

    function render() {
      const d = state.data;
      if (!d) return;
      const shown = d.canSettle ? d.photos.filter((p) => !p.done) : d.photos;
      const drawn = JSON.stringify([window.I18N.lang, d.canSettle, shown]);
      if (drawn === state.drawn) return; // the 30 s reload changes nothing: the focus stays
      state.drawn = drawn;
      container.hidden = !shown.length;
      container.replaceChildren(...(shown.length ? [el('ul', { class: 'event-photo-list', 'aria-label': t('eventPhotos.heading') }, ...shown.map(row))] : []));
    }

    document.addEventListener('photos:changed', () => load().catch(() => {}));
    document.addEventListener('i18n:change', render);
    setInterval(() => { if (!document.hidden) load().catch(() => {}); }, REFRESH_MS);
    return { load, open, settle };
  }

  window.EVENT_PHOTOS = { create };
})();
