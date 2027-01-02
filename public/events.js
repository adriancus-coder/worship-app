'use strict';

// Evenimente (/events), one list: the event that comes next (or is live) on its card, the ones
// after it, then the past ones. Long lists start short, with "Arată toate (N)";
// ?when=past opens with every past event.

(function () {
  const { api, el, canEditEvents: canEdit, formatDate, dateBlock } = window.PAGE;
  const { t } = window.I18N;
  const $ = (id) => document.getElementById(id);
  const UPCOMING_SHOWN = 6;
  const PAST_SHOWN = 3;
  const newButton = $('new-event');

  const state = { me: null, upcoming: null, past: null, allUpcoming: false, allPast: false, requestId: 0 };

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
    return canEdit(state.me) ? `/events/${event.id}/edit` : `/events/${event.id}`;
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

  function fill(list, more, events, shown, all, today) {
    const short = !all && events.length > shown;
    list.replaceChildren(...(short ? events.slice(0, shown) : events).map((event) => row(event, today)));
    more.hidden = !short;
    more.textContent = t('events.showAll', { n: events.length });
  }

  function render() {
    if (!state.upcoming) return;
    const { events, today } = state.upcoming;
    const past = state.past ? state.past.events : [];
    const next = events.find((event) => event.status === 'live') || events[0] || null;
    const later = events.filter((event) => event !== next);
    setStatus('');
    $('events-next').replaceChildren(next ? nextCard(next, today) : emptyCard());
    $('events-upcoming').hidden = !later.length;
    fill($('events'), $('events-more'), later, UPCOMING_SHOWN, state.allUpcoming, today);
    $('events-past').hidden = !past.length;
    fill($('past'), $('past-more'), past, PAST_SHOWN, state.allPast, today);
  }

  async function load() {
    const id = ++state.requestId;
    try {
      const [upcoming, past] = await Promise.all([api('/api/events?when=upcoming'), api('/api/events?when=past')]);
      if (id !== state.requestId) return;
      const failed = [upcoming, past].find((res) => !res.ok);
      if (failed) {
        setStatus(failed.body.error || t('common.networkError'));
        return;
      }
      state.upcoming = upcoming.body;
      state.past = past.body;
      render();
    } catch (err) {
      if (id === state.requestId) setStatus(t('common.networkError'));
    }
  }

  // "Arată toate": the rest of the list; the focus goes on to the first row that appears.
  function showAll(key, list, shown) {
    state[key] = true;
    render();
    const first = list.children[shown];
    if (first) first.querySelector('a').focus();
  }
  $('events-more').addEventListener('click', () => showAll('allUpcoming', $('events'), UPCOMING_SHOWN));
  $('past-more').addEventListener('click', () => showAll('allPast', $('past'), PAST_SHOWN));

  // "+ Eveniment nou": the form (public/event-new.js); the event is created only after it.
  newButton.addEventListener('click', () => window.EVENT_NEW.open());

  document.addEventListener('i18n:change', render);
  // "Planifică" (public/events-plan.js) made events: the list again, with how many.
  document.addEventListener('events:planned', async (event) => {
    await load();
    const note = $('plan-done');
    note.textContent = t('plan.done', { n: event.detail.created });
    note.hidden = false;
  });

  // --- start ------------------------------------------------------------------

  (async () => {
    state.me = (await api('/api/auth/me')).body;
    const editor = canEdit(state.me);
    newButton.hidden = !editor;
    const url = new URL(window.location.href);
    const wantsPast = url.searchParams.get('when') === 'past';
    state.allPast = wantsPast;
    await load();
    if (wantsPast) $('events-past').scrollIntoView({ block: 'start' });
    // "+ Eveniment nou" from the home page: the same one tap.
    if (url.searchParams.has('new')) {
      url.searchParams.delete('new');
      window.history.replaceState(null, '', url);
      if (editor) newButton.click();
    }
  })().catch(() => setStatus(t('common.networkError')));
})();
