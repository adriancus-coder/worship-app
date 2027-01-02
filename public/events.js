'use strict';

// Evenimente (/events): "Viitoare" (the event that comes next, or is live, on its card, then the
// ones after it) or "Trecute", one or the other (Adrian, 2 Jan 2027). ?when=past opens Trecute.

(function () {
  const { api, el, canEditEvents: canEdit, formatDate, dateBlock, setupTabs } = window.PAGE;
  const { t } = window.I18N;
  const $ = (id) => document.getElementById(id);
  const WHEN = ['upcoming', 'past'];
  const newButton = $('new-event');

  const state = { me: null, when: 'upcoming', data: null, requestId: 0 };

  function setStatus(text) {
    $('status').removeAttribute('data-i18n');
    $('status').textContent = text;
    $('status').hidden = !text;
  }

  function countText(n) {
    if (n === 0) return t('events.itemCountZero');
    return n === 1 ? t('events.itemCountOne') : t('events.itemCount', { n });
  }

  function eventHref(event) {
    return `/events/${event.id}`; // edited right there until it starts (public/event.js)
  }

  // "Planificat" is the usual state of a coming event, "Încheiat" of a past one: only live is said
  const statusPill = (event) => (event.status === 'live' ? el('span', { class: 'pill pill-live', text: t('events.status.live') }) : null);

  function row(event, today) {
    const block = dateBlock(event.eventDate);
    const meta = [event.startTime, countText(event.itemCount)].filter(Boolean).join(' · ');
    return el('li', null,
      el('a', { class: 'event-card', href: eventHref(event) },
        el('span', { class: 'date-block', 'aria-hidden': 'true' },
          el('span', { class: 'date-weekday', text: block.weekday }),
          el('span', { class: 'date-day', text: block.day }),
          el('span', { class: 'date-month', text: block.month })),
        el('span', { class: 'event-text' },
          el('span', { class: 'event-name', text: event.name }),
          // The date block is visual only; screen readers get the full date here.
          el('span', { class: 'sr-only', text: formatDate(event.eventDate, today.slice(0, 4)) }),
          el('span', { class: 'event-meta', text: meta })),
        statusPill(event),
        el('span', { class: 'group-go', 'aria-hidden': 'true' })));
  }

  // The card: when, how soon, the name, how much is in the programme. The whole card opens it.
  function nextCard(event, today) {
    const days = Math.round((Date.parse(event.eventDate) - Date.parse(today)) / 86400000);
    const soon = event.status === 'live' ? null : days === 0 ? t('home.today') : days === 1 ? t('home.tomorrow') : days > 1 ? t('home.inDays', { n: days }) : null;
    return el('a', { class: 'next-card event-card-next', href: eventHref(event) },
      el('span', { class: 'next-card-top' },
        el('span', { class: 'next-card-when', text: [formatDate(event.eventDate, today.slice(0, 4)), event.startTime].filter(Boolean).join(' · ') }),
        soon ? el('span', { class: 'next-card-soon', text: soon }) : statusPill(event)),
      el('span', { class: 'next-card-name', text: event.name }),
      el('span', { class: 'next-card-foot' },
        el('span', { text: countText(event.itemCount) }),
        el('span', { class: 'group-go', 'aria-hidden': 'true' })));
  }

  // Nothing planned: the same card says so; who may create one has the button on it.
  const emptyCard = () => el('div', { class: 'next-card is-empty' },
    el('span', { class: 'next-card-name', text: t('events.emptyUpcoming') }),
    canEdit(state.me) ? el('button', { type: 'button', class: 'secondary', 'data-icon': 'plus', text: t('events.newEvent'), onclick: () => window.EVENT_NEW.open() }) : null);

  function render() {
    if (!state.data) return;
    const { events, today } = state.data;
    const upcoming = state.when === 'upcoming';
    const next = upcoming ? events.find((event) => event.status === 'live') || events[0] || null : null;
    const rows = events.filter((event) => event !== next);
    setStatus(upcoming || rows.length ? '' : t('events.emptyPast'));
    $('events-next').hidden = !upcoming;
    $('events-next').replaceChildren(...(upcoming ? [next ? nextCard(next, today) : emptyCard()] : []));
    $('events').hidden = !rows.length;
    $('events').replaceChildren(...rows.map((event) => row(event, today)));
  }

  async function load() {
    const id = ++state.requestId;
    const url = new URL(window.location.href);
    if (state.when === 'upcoming') url.searchParams.delete('when');
    else url.searchParams.set('when', state.when);
    window.history.replaceState(null, '', url);
    try {
      const { ok, body } = await api(`/api/events?when=${state.when}`);
      if (id !== state.requestId) return;
      if (!ok) {
        setStatus(body.error || t('common.networkError'));
        return;
      }
      state.data = body;
      render();
    } catch (err) {
      if (id === state.requestId) setStatus(t('common.networkError'));
    }
  }

  const tabs = setupTabs(WHEN.map((when) => $(`tab-${when}`)), (index) => {
    state.when = WHEN[index];
    state.data = null;
    $('events-next').hidden = true;
    $('events').hidden = true;
    setStatus(t('events.loading'));
    load();
  });

  // "+ Eveniment nou": the form (public/event-new.js); the event is created only after it.
  newButton.addEventListener('click', () => window.EVENT_NEW.open());

  document.addEventListener('i18n:change', render);
  // "Planifică" (public/events-plan.js) made events: the list again, with how many.
  document.addEventListener('events:planned', async (event) => {
    if (state.when !== 'upcoming') tabs.select(0, false);
    else await load();
    const note = $('plan-done');
    note.textContent = t('plan.done', { n: event.detail.created });
    note.hidden = false;
  });

  // --- start ------------------------------------------------------------------

  (async () => {
    state.me = (await api('/api/auth/me')).body;
    const editor = canEdit(state.me);
    newButton.hidden = !editor;
    const asked = new URLSearchParams(window.location.search).get('when');
    tabs.select(Math.max(0, WHEN.indexOf(asked)), false);
    // "+ Eveniment nou" from the home page: the same one tap.
    const url = new URL(window.location.href);
    if (url.searchParams.has('new')) {
      url.searchParams.delete('new');
      window.history.replaceState(null, '', url);
      if (editor) newButton.click();
    }
  })().catch(() => setStatus(t('common.networkError')));
})();
