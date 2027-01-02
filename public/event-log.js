'use strict';

// "Registru" (routes/event-log.js): who did what at the event, for the owner; opened from the
// event page's "⋯". Who started it stands on top, then the lines, newest first, by day.
//   EVENT_LOG.open(eventId)

(function () {
  const { api, el } = window.PAGE;
  const { t } = window.I18N;
  let dialog = null;
  let data = null; // the answer of the server, or { error }
  let asked = 0;

  const locale = () => (window.I18N.lang === 'en' ? 'en-GB' : 'ro-RO');
  const time = (at) => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const day = (at) => new Date(at).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  const listText = (parts) => parts.join(', ');

  // The sentence after the name: "a adăugat în program: „X”, „Y” și încă 3".
  function sentence({ action, detail }) {
    const d = detail || {};
    const vars = { name: d.name || '' };
    if (d.items) {
      vars.items = listText(d.items.map((it) => (typeof it === 'string' ? t('eventLog.title', { title: it }) : t(`setlist.types.${it.type}`))));
      if (d.more) vars.items = t('eventLog.more', { items: vars.items, n: d.more });
    }
    if (d.fields) vars.fields = listText(d.fields.map((f) => t(`eventLog.fields.${f}`)));
    if (d.what) vars.what = t(`eventLog.settings.${d.what}`);
    if (d.source) vars.source = t(`eventLog.sources.${d.source}`);
    return t(`eventLog.actions.${action}`, vars);
  }

  function lines() {
    const out = [];
    let shown = null;
    let list = null;
    for (const entry of data.entries) {
      const on = day(entry.at);
      if (on !== shown) {
        shown = on;
        list = el('ol', { class: 'event-log-list' });
        out.push(el('h3', { text: on }), list);
      }
      list.append(el('li', null,
        el('time', { datetime: new Date(entry.at).toISOString(), text: time(entry.at) }),
        el('p', null, el('strong', { text: entry.name }), ` ${sentence(entry)}`)));
    }
    return out;
  }

  function render() {
    const body = !data ? [el('p', { class: 'muted', role: 'status', text: t('events.loading') })]
      : data.error ? [el('p', { class: 'message error', role: 'alert', text: data.error })]
        : data.entries.length ? lines() : [el('p', { class: 'muted', text: t('eventLog.empty') })];
    dialog.replaceChildren(...[
      el('div', { class: 'event-photo-head' },
        el('h2', { id: 'event-log-heading', text: t('eventLog.heading') }),
        el('button', { type: 'button', class: 'shell-close preview-close-x', 'aria-label': t('shell.close'), text: '✕', onclick: () => dialog.close() })),
      data && data.started ? el('p', { class: 'event-log-start', text: t('eventLog.startedBy', { name: data.started.name, day: day(data.started.at), time: time(data.started.at) }) }) : null,
      el('div', { class: 'event-log-body', tabindex: '0', role: 'region', 'aria-labelledby': 'event-log-heading' }, ...body),
      data && data.keepDays ? el('p', { class: 'hint', text: t('eventLog.keep', { n: data.keepDays }) }) : null,
    ].filter(Boolean));
  }

  async function open(eventId) {
    if (!dialog) {
      dialog = el('dialog', { class: 'event-log-view', 'aria-labelledby': 'event-log-heading' });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
      document.body.append(dialog);
      document.addEventListener('i18n:change', () => { if (dialog.open) render(); });
    }
    data = null;
    asked += 1;
    const mine = asked;
    render();
    if (!dialog.open) dialog.showModal();
    const res = await api(`/api/events/${eventId}/log`).catch(() => null);
    if (mine !== asked) return;
    data = res && res.ok ? res.body : { error: (res && res.body && res.body.error) || t('common.networkError') };
    render();
  }

  window.EVENT_LOG = { open };
})();
