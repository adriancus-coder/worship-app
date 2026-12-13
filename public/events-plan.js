'use strict';

// "Planifică" on Evenimente (the 'events' right): many events at once. A month calendar (‹ ›
// between months, weeks from Monday): tap days to choose them (the chosen ones filled and
// checked; days already holding an event carry a dot; past days are off); tap a weekday name
// ("DU") to choose / clear every such day of the month. A name, a time (from a list, the
// usual service time preset), the starting programme (ten random songs from any / one
// theme, a copy of a past event, empty; the same as "+ Eveniment nou", public/event-new.js)
// and a note apply to every day; "Creează N evenimente" makes them all (POST
// /api/events/plan) and the list reloads.
// ✨ "Din poză" (only when the server has AI): a photo of the church's service planner is read
// by the AI (POST /api/events/plan/photo) and its services replace the calendar as a list to
// check: each one with its own name, date, time and note (who preaches, ...), and a toggle to
// leave it out. Nothing is created before "Creează N evenimente" (POST /api/events/plan, items).

(function () {
  const { api, el, canEditEvents } = window.PAGE;
  const { t } = window.I18N;
  const $ = (id) => document.getElementById(id);
  const LOCALES = { ro: 'ro-RO', en: 'en-GB' };
  const state = { today: null, month: null, chosen: new Set(), busy: new Map(), programme: 'random', photo: null, ai: false };
  const renderProgramme = () => window.EVENT_NEW.renderProgrammeChoice($('plan-programme'), state.programme, $('plan-theme-field'), $('plan-copy-field'));

  const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const locale = () => LOCALES[window.I18N.lang] || LOCALES.ro;
  const fmt = (date, options) => new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options }).format(date);

  async function open() {
    $('plan-message').textContent = '';
    const [upcoming, defaults, past, themes] = await Promise.all([
      api('/api/events?when=upcoming'), api('/api/events/quick-defaults'), api('/api/events?when=past'), api('/api/songs/themes'),
    ]).catch(() => [{ ok: false }]);
    if (!upcoming.ok) return;
    state.today = upcoming.body.today;
    window.EVENT_NEW.fillTimes($('plan-time'), defaults.ok ? defaults.body.startTime || '' : '');
    window.EVENT_NEW.fillProgrammeLists($('plan-theme'), $('plan-copy'), { themes: themes.ok ? themes.body.themes : [], past: past.ok ? past.body.events : [], today: state.today });
    state.programme = 'random';
    renderProgramme();
    state.ai = Boolean(defaults.ok && defaults.body.ai);
    state.photo = null;
    $('plan-photo-status').textContent = t('plan.photoHint');
    state.busy = new Map();
    for (const ev of upcoming.body.events) state.busy.set(ev.eventDate, [...(state.busy.get(ev.eventDate) || []), ev.name]);
    const [y, m] = state.today.split('-').map(Number);
    state.month = { y, m: m - 1 }; // each time from this month
    $('plan-name').placeholder = t('plan.namePlaceholder');
    render();
    $('plan-dialog').showModal();
  }

  function render() {
    const photo = Boolean(state.photo);
    $('plan-photo-start').hidden = !state.ai || photo;
    $('plan-photo').hidden = !photo;
    $('plan-calendar').hidden = photo;
    $('plan-notes-field').hidden = photo; // each service has its own note
    if (photo) return renderPhoto();
    const { y, m } = state.month;
    const first = new Date(Date.UTC(y, m, 1));
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const lead = (first.getUTCDay() + 6) % 7; // Monday first
    const monthName = fmt(first, { month: 'long', year: 'numeric' });
    $('plan-month').textContent = monthName.charAt(0).toLocaleUpperCase() + monthName.slice(1);
    // the previous month only while it still has days from today on
    const [ty, tm] = state.today.split('-').map(Number);
    $('plan-prev').disabled = y < ty || (y === ty && m <= tm - 1);
    const weekdays = [...Array(7)].map((_, i) => {
      const day = new Date(Date.UTC(2024, 0, 1 + i)); // 2024-01-01 was a Monday
      const dates = [...Array(days)].map((__, d) => iso(y, m, d + 1)).filter((date) => new Date(`${date}T12:00:00Z`).getUTCDay() === day.getUTCDay() && date >= state.today);
      return el('button', {
        type: 'button', class: 'plan-wd', 'data-weekday': String(i), disabled: dates.length ? null : 'disabled',
        'aria-label': t('plan.allWeekday', { day: fmt(day, { weekday: 'long' }) }),
        text: fmt(day, { weekday: 'short' }).replace(/\.$/, '').slice(0, 2),
        onclick: () => {
          const all = dates.every((date) => state.chosen.has(date));
          for (const date of dates) (all ? state.chosen.delete(date) : state.chosen.add(date));
          render();
        },
      });
    });
    const cells = [...Array(lead)].map(() => el('span', { 'aria-hidden': 'true' }));
    for (let d = 1; d <= days; d++) {
      const date = iso(y, m, d);
      const busy = state.busy.get(date);
      const label = `${fmt(new Date(`${date}T12:00:00Z`), { weekday: 'long', day: 'numeric', month: 'long' })}${busy ? ` · ${t('plan.hasEvent', { names: busy.join(', ') })}` : ''}`;
      cells.push(el('button', {
        type: 'button', class: `plan-day${date === state.today ? ' today' : ''}`, 'data-date': date,
        'aria-pressed': String(state.chosen.has(date)), 'aria-label': label, title: busy ? busy.join(', ') : null,
        disabled: date < state.today ? 'disabled' : null,
        onclick: () => { (state.chosen.has(date) ? state.chosen.delete(date) : state.chosen.add(date)); render(); },
      }, el('span', { text: String(d) }), busy ? el('span', { class: 'plan-dot', 'aria-hidden': 'true' }) : null));
    }
    $('plan-grid').replaceChildren(...weekdays, ...cells);
    const n = state.chosen.size;
    $('plan-count').textContent = n ? t('plan.chosen', { n, dates: [...state.chosen].sort().map((date) => fmt(new Date(`${date}T12:00:00Z`), { day: 'numeric', month: 'short' })).join(', ') }) : t('plan.noneChosen');
    renderCount();
  }

  const dayLabel = (date) => {
    const label = fmt(new Date(`${date}T12:00:00Z`), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return label.charAt(0).toLocaleUpperCase() + label.slice(1);
  };

  // The services read from the photo: each a row to check and correct before creating.
  function renderPhoto() {
    const rows = state.photo.map((item, i) => {
      const toggle = el('button', {
        type: 'button', class: 'secondary plan-photo-include', 'aria-pressed': String(item.include),
        'aria-label': t('plan.photoInclude', { date: dayLabel(item.eventDate) }),
        text: dayLabel(item.eventDate),
        onclick: () => { item.include = !item.include; renderPhoto(); },
      });
      const input = (attrs, key) => el('input', { ...attrs, value: item[key] || '', oninput: (e) => { item[key] = e.target.value.trim(); if (key === 'eventDate') renderCount(); } });
      const notes = el('textarea', { rows: '4', maxlength: '2000', oninput: (e) => { item.notes = e.target.value; } });
      notes.value = item.notes || '';
      const existing = state.busy.get(item.eventDate) || item.existing || [];
      return el('li', { class: `plan-photo-row${item.include ? '' : ' off'}`, 'data-index': String(i) },
        toggle,
        el('div', { class: 'field-row' },
          el('label', { class: 'field' }, el('span', { text: t('plan.nameLabel') }), input({ type: 'text', maxlength: '120', autocomplete: 'off', placeholder: t('plan.namePlaceholder'), class: 'plan-photo-name' }, 'name')),
          el('label', { class: 'field' }, el('span', { text: t('plan.dateLabel') }), input({ type: 'date', min: state.today, class: 'plan-photo-date' }, 'eventDate')),
          el('label', { class: 'field' }, el('span', { text: t('plan.timeLabel') }), input({ type: 'time', class: 'plan-photo-time' }, 'startTime'))),
        el('label', { class: 'field' }, el('span', { text: t('plan.photoNotesLabel') }), notes),
        existing.length ? el('p', { class: 'hint plan-photo-existing', text: t('plan.hasEvent', { names: existing.join(', ') }) }) : null);
    });
    $('plan-photo-list').replaceChildren(...(rows.length ? rows : [el('li', { class: 'muted', text: t('plan.photoNone') })]));
    renderCount();
  }

  function renderCount() {
    const n = state.photo ? state.photo.filter((item) => item.include).length : state.chosen.size;
    $('plan-create').textContent = n === 1 ? t('plan.createOne') : t('plan.create', { n });
    $('plan-create').disabled = !n;
  }

  // A photo -> a JPEG data URL at most 2400 px (the server resizes again): the planner's
  // small text stays readable.
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.9));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
      img.src = url;
    });
  }

  async function readPhoto() {
    const file = ($('plan-photo-file').files || [])[0];
    $('plan-photo-file').value = '';
    if (!file) return;
    const button = $('plan-photo-pick');
    $('plan-message').textContent = '';
    button.disabled = true;
    $('plan-photo-status').textContent = t('plan.photoReading');
    let res;
    try {
      res = await api('/api/events/plan/photo', { method: 'POST', body: { image: await shrink(file) } });
    } catch (err) {
      res = { ok: false, body: { error: err && err.message === 'image' ? t('plan.photoUnreadable') : t('common.networkError') } };
    }
    button.disabled = false;
    $('plan-photo-status').textContent = t('plan.photoHint');
    if (!res.ok) { $('plan-message').textContent = (res.body && res.body.error) || t('common.networkError'); return; }
    // a service already planned that day starts left out (the person can still add it)
    state.photo = res.body.events.map((item) => ({ ...item, include: !(state.busy.get(item.eventDate) || item.existing || []).length }));
    if (!state.photo.length) { $('plan-message').textContent = t('plan.photoNone'); state.photo = null; return; }
    render();
  }

  function move(delta) {
    const m = state.month.m + delta;
    state.month = { y: state.month.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 };
    render();
  }

  async function create(event) {
    event.preventDefault();
    const items = state.photo ? state.photo.filter((item) => item.include) : null;
    if (items ? !items.length : !state.chosen.size) return;
    const button = $('plan-create');
    button.disabled = true;
    if (state.programme === 'copy' && !$('plan-copy').value) { $('plan-message').textContent = t('newEvent.copyMissing'); button.disabled = false; $('plan-copy').focus(); return; }
    const programme = {
      programme: state.programme, themes: state.programme === 'random' ? window.EVENT_NEW.chosenThemes($('plan-theme')) : [], fromEventId: state.programme === 'copy' ? Number($('plan-copy').value) : undefined,
    };
    const body = items
      ? { items: items.map(({ eventDate, name, startTime, notes }) => ({ eventDate, name, startTime, notes: String(notes || '').trim() })), ...programme }
      : { dates: [...state.chosen].sort(), name: $('plan-name').value.trim(), startTime: $('plan-time').value, notes: $('plan-notes').value.trim(), ...programme };
    const res = await api('/api/events/plan', { method: 'POST', body }).catch(() => ({ ok: false, body: {} }));
    button.disabled = false;
    if (!res.ok) {
      $('plan-message').textContent = res.body.error || t('common.networkError');
      return;
    }
    state.chosen.clear();
    state.photo = null;
    $('plan-name').value = '';
    $('plan-notes').value = '';
    $('plan-dialog').close();
    document.dispatchEvent(new CustomEvent('events:planned', { detail: { created: res.body.created } }));
  }

  $('plan-prev').addEventListener('click', () => move(-1));
  $('plan-next').addEventListener('click', () => move(1));
  for (const button of document.querySelectorAll('#plan-programme [data-programme]')) {
    button.addEventListener('click', () => { state.programme = button.dataset.programme; renderProgramme(); });
  }
  $('plan-photo-pick').addEventListener('click', () => $('plan-photo-file').click());
  $('plan-photo-file').addEventListener('change', () => { readPhoto(); });
  $('plan-photo-back').addEventListener('click', () => { state.photo = null; $('plan-message').textContent = ''; render(); });
  $('plan-form').addEventListener('submit', create);
  $('plan-cancel').addEventListener('click', () => $('plan-dialog').close());
  $('plan-events').addEventListener('click', open);
  document.addEventListener('i18n:change', () => { if ($('plan-dialog').open) render(); });

  api('/api/auth/me').then((res) => { $('plan-events').hidden = !(res.ok && canEditEvents(res.body)); }).catch(() => {});
})();
