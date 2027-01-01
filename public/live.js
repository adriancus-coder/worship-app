'use strict';

// Leader control (/events/:id/live, the event roles): moves the main (team) position. The
// page never moves on its own: every change is a command, and it renders only the live:state
// snapshots the server broadcasts, except in emergency mode (below).
// The projector has a holder (public/live-modes.js): held by anyone but an operator, it follows
// the main position this page moves; held by the operator, it has its own position (moved
// from the console) and this page shows where it is, with "Sari acolo" to bring the team
// there. "Cere / Predă controlul proiectorului" change hands. "Echipa: Urmărește live ·
// Derulează liber" sets how team phones follow. Additions made from the console show a short
// info toast.
// In split mode the page chooses whom it follows ("Urmăresc: Echipa · Operatorul", kept on
// this device): following the operator, the page shows the projector's position and its
// moves (steps, ← →, "■ Sfârșit", the big lyrics) move the projector; the team stays put.

(function () {
  const { api, el, setTitle } = window.PAGE;
  const { t } = window.I18N;
  const { stepsOf, nextPosition } = window.LIVE;
  const $ = (id) => document.getElementById(id);
  const eventId = Number(window.location.pathname.split('/')[2]);

  // ?view=lyrics opens the big lyrics at once; ?view=full is the full page (the leader's
  // "Pagina Live completă"). For a leader (real or "Vezi ca") every entry lands in the big
  // lyrics, and closing them returns to the event page (public/big-lyrics.js onClose), unless
  // the leader asked for the full page.
  const view = new URLSearchParams(window.location.search).get('view');
  const state = { event: null, items: [], loadedKey: null, loading: null, songs: new Map(), snap: null, seq: 0, client: null, queue: Promise.resolve(), cached: null, pickedKey: null, keyBusy: false, keyMinor: false,
    openLyrics: view === 'lyrics', view, leader: false, pageMode: view === 'full' || view === 'compact',
    expanded: null }; // before the start: the song opened under its row (as on the home card)
  const FOLLOW_KEY = 'wa_live_follow';
  // The compact view (only the Program with keys and ticks), remembered on the device.
  const COMPACT_KEY = 'wa_live_compact';
  const readCompact = () => { try { return localStorage.getItem(COMPACT_KEY) === '1'; } catch { return false; } };
  state.compact = readCompact();
  function setCompact(value) {
    state.compact = Boolean(value);
    try { localStorage.setItem(COMPACT_KEY, state.compact ? '1' : '0'); } catch { /* this page only */ }
    renderView();
    if (state.snap && state.event) renderSetlist(); // the rows' tap differs (compact: the song opens)
  }
  function renderView() {
    document.body.classList.toggle('live-compact', state.compact);
    for (const button of document.querySelectorAll('#live-view [data-view]')) {
      button.setAttribute('aria-pressed', String((button.dataset.view === 'compact') === state.compact));
    }
  }
  for (const button of document.querySelectorAll('#live-view [data-view]')) button.addEventListener('click', () => setCompact(button.dataset.view === 'compact'));
  if (view === 'compact') setCompact(true); // the event page's "Compact"

  renderView();

  // --- the screen stays on while the event is live (the leader's phone) ---------------------
  let wakeLock = null;
  async function keepScreenOn() {
    const wanted = state.snap && state.snap.status === 'live' && document.visibilityState === 'visible';
    if (!('wakeLock' in navigator)) return;
    if (!wanted) {
      if (wakeLock && !wakeLock.released) wakeLock.release().catch(() => {});
      wakeLock = null;
      return;
    }
    if (wakeLock && !wakeLock.released) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (err) {
      // refused (battery saver): the screen may dim; nothing else to do
    }
  }
  document.addEventListener('visibilitychange', keepScreenOn); // the browser drops it when hidden
  const readFollow = () => { try { return localStorage.getItem(FOLLOW_KEY) === 'projector' ? 'projector' : 'team'; } catch { return 'team'; } };
  state.follow = readFollow();
  const eventPage = () => `/events/${eventId}${new URLSearchParams(window.location.search).get('from') === 'home' ? '?from=home' : ''}`;

  // --- data -------------------------------------------------------------------------

  // Reloads the setlist when the snapshot says it changed (setlistKey).
  function syncSetlist(snap) {
    if (state.loadedKey === snap.setlistKey && state.event) return Promise.resolve();
    if (state.loading && state.loading.key === snap.setlistKey) return state.loading.promise;
    const promise = api(`/api/events/${eventId}`).then((res) => {
      if (!res.ok) {
        gone();
        return;
      }
      state.event = res.body.event;
      state.items = res.body.items;
      state.songs.clear();
      state.loadedKey = snap.setlistKey;
      cacheEvent();
    });
    // Unreachable server: forget the attempt (the next snapshot tries again), keep the data.
    promise.catch(() => { if (state.loading && state.loading.promise === promise) state.loading = null; });
    state.loading = { key: snap.setlistKey, promise };
    return promise;
  }

  // A song item ready to render (sections transposed, arrangement resolved), once each.
  function loadSong(item) {
    if (!state.songs.has(item.id)) {
      state.songs.set(item.id, api(`/api/events/${eventId}/items/${item.id}/song`)
        .then((res) => (res.ok ? res.body.song : null))
        .catch(() => null));
    }
    return state.songs.get(item.id);
  }

  // Everything needed to compute projector frames without the server (public/frames.js):
  // the setlist, every song ready to render and the logo, saved in IndexedDB whenever the
  // setlist changes (and when the logo is first known).
  async function cacheEvent() {
    const key = state.loadedKey;
    const items = state.items;
    const songs = await Promise.all(items.filter((it) => it.type === 'song' && it.songId)
      .map(async (it) => [it.id, await loadSong(it)]));
    if (state.loadedKey !== key) return; // a newer setlist is being loaded
    const logoUrl = projector.logoUrl;
    const logo = logoUrl ? { url: logoUrl, dataUrl: await window.EVENT_CACHE.logoData(logoUrl) } : null;
    if (state.loadedKey !== key) return;
    state.cached = { eventId, setlistKey: key, event: state.event, items, songs: songs.filter(([, song]) => song), logo };
    await window.EVENT_CACHE.save(state.cached);
  }

  // --- helpers ----------------------------------------------------------------------

  function itemTitle(item) {
    if (item.type === 'song') return item.title || t('setlist.songDeleted');
    if (item.type === 'verse') return item.reference || t('setlist.types.verse');
    return item.title || item.who || (item.body ? item.body.split('\n')[0].slice(0, 80) : '') || t(`setlist.types.${item.type}`);
  }

  // "Isaia 40 · Refren": where a position is, for the handover choice.
  function positionLabel(pos) {
    const item = state.items.find((it) => it.id === pos.itemId);
    if (!item) return '';
    const steps = item.arrangementResolved;
    return steps && steps[pos.step] && item.type === 'song' ? `${itemTitle(item)} · ${steps[pos.step].label}` : itemTitle(item);
  }

  // This page holds the projector: its moves are what the church sees (the team follows).
  const holdsIt = () => Boolean(state.me && state.snap && state.snap.holder && state.snap.holder.userId === state.me.user.id);
  // Following the projector (split only, never in emergency mode): the projector's position.
  const followsProjector = () => isSplit() && state.follow === 'projector' && !emergency.active;
  const viewPos = () => {
    const snap = state.snap;
    if (!snap) return null;
    return followsProjector() ? { itemId: snap.projector.itemId, step: snap.projector.step, ended: Boolean(snap.projector.ended) } : snap.worship;
  };
  // The list the followed position moves over: the Program, and, following the projector, the
  // projector-only items after it (as the projector's own layout; from the snapshot).
  const viewList = () => (followsProjector() ? [...state.items, ...(state.snap.items || []).filter((it) => it.scope === 'projector')] : state.items);
  // The commands of the followed position. Following someone else's projector is a view only:
  // a move from here (a row, a key, the big view) does nothing.
  const readOnly = () => followsProjector() && !holdsIt();
  const move = (dir, extra) => (readOnly() ? Promise.resolve({ ok: true }) : send(followsProjector() ? `projector.${dir}` : `worship.${dir}`, extra));
  const endItem = () => (readOnly() ? Promise.resolve({ ok: true }) : send('worship.endItem', followsProjector() ? { target: 'projector' } : undefined));

  function current() {
    const snap = state.snap;
    const pos = viewPos();
    // (a projector-only item is in the snapshot, not in the setlist)
    const item = pos && (state.items.find((it) => it.id === pos.itemId) || (followsProjector() && (snap.items || []).find((it) => it.id === pos.itemId)));
    return { pos, item: item || null };
  }

  function showMessage(text, isError) {
    $('live-message').textContent = text || '';
    $('live-message').className = `message${isError ? ' error' : ''}`;
  }

  function errorText(reply) {
    const key = `live.errors.${reply.code}`;
    const text = t(key);
    return text === key ? reply.error || t('live.errors.internal') : text;
  }

  // Commands are sent one after another, each against the newest version.
  function send(type, extra) {
    if (emergency.active) return Promise.resolve(localCommand(type, extra));
    state.queue = state.queue.then(async () => {
      const reply = await state.client.command(type, extra);
      if (reply.ok) showMessage('');
      else showMessage(errorText(reply), true);
      return reply;
    });
    return state.queue;
  }

  // --- rendering --------------------------------------------------------------------

  function renderHead() {
    const ev = state.event;
    const snap = state.snap;
    setTitle('live.pageTitle', { name: ev.name });
    $('live-new-song').disabled = snap.status === 'finished';
    addSearch.render(); // its actions follow the status
    $('event-name').textContent = ev.name;
    window.EVENT_ABOUT.show(ev);
    const status = snap.status;
    $('event-status').className = `pill pill-${status}`;
    $('event-status').textContent = t(`events.status.${status}`);
    $('event-status').hidden = status === 'planned'; // "Începe programul" says it
    // starting / ending: the 'screens' right (the operator, the owner); the others are told
    const starter = Boolean(state.me && window.PAGE.can(state.me, 'screens'));
    $('start-button').hidden = status !== 'planned' || !starter;
    $('end-button').hidden = status !== 'live' || !starter;
    $('operator-starts').hidden = status !== 'planned' || starter;
    renderPresence();
    liveClock.update(snap, viewPos());
  }

  // The time and "Live de hh:mm" / "pe elementul curent de mm:ss" in the status line.
  const liveClock = window.LIVE_CLOCK.create($('live-clock'), { t });

  function renderPresence() {
    const presence = (state.snap && state.snap.presence) || {};
    const parts = ['presenter', 'leader', 'owner', 'operator', 'member'].filter((role) => presence[role])
      .map((role) => t(`live.presenceRoles.${role}`, { n: presence[role] }));
    const total = ['presenter', 'leader', 'owner', 'operator', 'member'].reduce((a, role) => a + (presence[role] || 0), 0);
    // phones show only the number (the roles are for a wider screen)
    $('presence').replaceChildren(t('live.online', { n: total }), el('span', { class: 'presence-roles', text: parts.length ? ` · ${parts.join(' · ')}` : '' }));
  }

  function renderConnection(value) {
    $('connection').dataset.state = value;
    $('connection-text').textContent = t(`live.connection.${value}`);
  }

  // The projector has shown more than 70 % of the item's screens (snapshot.shown, lib/live.js).
  function sung(item) {
    const s = state.snap && state.snap.shown && state.snap.shown[item.id];
    return Boolean(s && s.done);
  }

  // Before the start the Program is read as on the home card (public/programme-big.js): a
  // tap on a song opens it under its row, a tap on a section opens "⤢ Versuri mari" with
  // its own place. Live, a tap sends the team there and the live big view takes over.
  const programme = window.PROGRAMME_BIG.create({
    api, eventId: () => eventId,
    items: () => state.items.filter((it) => it.type === 'song' && it.songId),
    onItemChange: (itemId) => { if (state.expanded !== itemId) { state.expanded = itemId; renderSetlist(); } },
    // live: a tap on a section of the opened song sends the team there (the compact view's
    // preview); before the start the big view opens at that section, as on the home card
    onSection: (it, sectionId) => {
      if (!state.snap || state.snap.status !== 'live') return false;
      const steps = it.arrangementResolved || [];
      const step = steps.findIndex((s) => s.sectionId === sectionId);
      move('goto', { itemId: it.id, step: step < 0 ? 0 : step });
      state.expanded = null;
      renderSetlist();
      return true;
    },
  });
  function toggleSong(item) {
    state.expanded = state.expanded === item.id ? null : item.id;
    if (state.expanded) programme.load(item).then(() => { if (state.expanded === item.id) renderSetlist(); });
    renderSetlist();
  }

  // --- the key from the Program (public/key-popover.js, as on the home card) ----------------
  // A song with a key: the key for this event (the 'events' right; saved like the arrange
  // sheet's transposition). Without one: the library key (the library right).
  const canPickKey = (item) => Boolean(item.type === 'song' && item.songId && state.me && (item.song && item.song.key ? window.PAGE.canEditEvents(state.me) : window.PAGE.canEdit(state.me)));
  function pickKey(item) {
    state.pickedKey = state.pickedKey === item.id ? null : item.id;
    renderSetlist();
  }
  async function keyDone(res) {
    state.keyBusy = false;
    if (res && res.error) { showMessage(res.error, true); renderSetlist(); return; }
    showMessage('');
    state.pickedKey = null;
    state.loadedKey = null;
    state.loading = null; // a library key change leaves the setlist key as it was: reload anyway
    state.songs.clear();
    if (state.snap) syncSetlist(state.snap).then(render).catch(() => {});
  }
  function keyPopover(item) {
    return window.KEY_POPOVER.build({
      title: itemTitle(item), songKey: item.song && item.song.key, transpose: item.transpose || 0, canSetKey: Boolean(state.me && window.PAGE.canEdit(state.me)),
      minor: state.keyMinor, busy: state.keyBusy, arrow: 'left',
      onMinor: () => { state.keyMinor = !state.keyMinor; renderSetlist(); },
      onTranspose: async (semitones) => {
        if (state.keyBusy) return;
        state.keyBusy = true;
        renderSetlist();
        keyDone(await window.ARRANGE_SHEET.saveToEvent(eventId, item.id, { transpose: semitones }));
      },
      onSetKey: async (key) => {
        if (state.keyBusy) return;
        state.keyBusy = true;
        renderSetlist();
        const res = await api(`/api/songs/${item.songId}`, { method: 'PUT', body: { song_key: key } }).catch(() => null);
        keyDone(res && res.ok ? {} : { error: (res && res.body && res.body.error) || t('common.networkError') });
      },
    });
  }

  // --- the Program in another order (the compact view's grips; the 'events' right) --------
  // The shared items' ids in the new order go to the server (positions follow the items);
  // the list shows the new order at once, the snapshot's setlistKey confirms it.
  const reorderable = () => Boolean(state.me && window.PAGE.canEditEvents(state.me));
  function reorder(from, to) {
    if (to < 0 || to >= state.items.length || from === to) return;
    const [item] = state.items.splice(from, 1);
    state.items.splice(to, 0, item);
    renderSetlist();
    const grip = $('setlist').querySelector(`.live-item-grip[data-index="${to}"]`);
    if (grip && document.activeElement && document.activeElement.classList.contains('live-item-grip')) grip.focus();
    api(`/api/events/${eventId}/items/order`, { method: 'POST', body: { ids: state.items.map((it) => it.id) } })
      .then((res) => { if (!res.ok) { showMessage(res.body.error || t('common.networkError'), true); state.loadedKey = null; if (state.snap) syncSetlist(state.snap).then(render).catch(() => {}); } })
      .catch(() => showMessage(t('common.networkError'), true));
  }
  function gripButton(item, index) {
    const grip = el('button', {
      type: 'button', class: 'secondary icon-button live-item-grip', 'data-index': index,
      'aria-label': t('live.gripLabel', { title: itemTitle(item) }), disabled: state.items.length < 2,
      onkeydown: (event) => {
        if (event.key === 'ArrowUp') { event.preventDefault(); reorder(index, index - 1); }
        else if (event.key === 'ArrowDown') { event.preventDefault(); reorder(index, index + 1); }
      },
    }, el('span', { 'aria-hidden': 'true', text: '≡' }));
    if (window.DRAG_LIST) window.DRAG_LIST.bind(grip, { list: $('setlist'), index: () => index, onDrop: reorder });
    return grip;
  }

  function renderSetlist() {
    const { pos } = current();
    const live = state.snap.status === 'live';
    if (live && programme.isOpen()) programme.close(); // the event started: the live view takes over
    $('setlist').replaceChildren(...state.items.map((item, i) => {
      const isCurrent = live && pos.itemId === item.id;
      const canArrange = live && arrangeable(item);
      // a song opens under its row before the start and, in the compact view, live too (a
      // tap on a section then sends the team there)
      const readable = (!live || state.compact) && item.type === 'song' && Boolean(item.songId);
      const open = readable && state.expanded === item.id;
      const goThere = () => move('goto', { itemId: item.id, step: 0 });
      const title = itemTitle(item);
      const done = sung(item);
      // the tick, by hand too: a tap marks the song as sung / not sung (item.mark); the
      // projector's 70 % rule fills it on its own otherwise
      const tick = el('button', {
        type: 'button', class: `item-done-toggle${done ? ' item-done' : ''}`, 'aria-pressed': String(done),
        'aria-label': t(done ? 'live.markUnsung' : 'live.markSung', { title }),
        disabled: state.snap.status === 'finished',
        onclick: () => send('item.mark', { itemId: item.id, done: !done }),
      }, el('span', { class: 'item-done-number', 'aria-hidden': 'true', text: done ? '' : String(i + 1) })); // ticked: the check mark comes with aria-pressed
      const main = el('button', {
        type: 'button',
        class: `live-item${isCurrent ? ' current' : ''}`,
        'aria-current': isCurrent ? 'step' : null,
        'aria-keyshortcuts': canArrange ? 'Shift+Enter' : null,
        'aria-expanded': readable ? String(open) : null,
        'aria-controls': readable ? `now-song-${item.id}` : null,
        disabled: !live && !readable,
      },
      el('span', { class: 'item-number', text: String(i + 1) }),
      // Top row: the type and, at the top right, the status badge; the title below.
      el('span', { class: 'item-text' },
        el('span', { class: 'op-item-top' },
          el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
          isCurrent ? el('span', { class: 'op-markers' }, el('span', { class: 'live-badge', text: t('live.liveBadge') })) : null),
        el('span', { class: 'item-title', text: itemTitle(item) }),
        // the key; a song without one says so (the compact view is the leader's key list)
        item.type === 'song' && item.displayKey ? el('span', { class: `item-sub item-key${canPickKey(item) ? ' is-pickable' : ''}`, 'aria-pressed': canPickKey(item) ? String(state.pickedKey === item.id) : null }, ...window.PAGE.keyMark(item.displayKey)) : null,
        item.type === 'song' && item.songId && !item.displayKey ? el('span', { class: `item-sub item-key item-key-none${canPickKey(item) ? ' is-pickable' : ''}`, 'aria-pressed': canPickKey(item) ? String(state.pickedKey === item.id) : null, text: t('library.noKeyTag') }) : null,
        item.who ? el('span', { class: 'item-sub', text: item.who }) : null));
      // Short tap: the team goes there (before the start: the song opens under the row);
      // long press (or "Aranjează"): the arrange sheet.
      // a tap on the key badge opens the key popover under the row (the editor roles); the rest
      // of the row keeps its tap
      const tapRow = readable ? () => toggleSong(item) : goThere;
      window.PRESS.bind(main, { tap: (event) => (event && event.target && event.target.closest && event.target.closest('.item-key') && canPickKey(item) ? pickKey(item) : tapRow()), hold: canArrange ? () => arrange(item, goThere) : null });
      // the row box keeps the tick and the grip centred on the row itself, whatever opens under it
      return el('li', { class: `${canArrange ? 'has-arrange' : ''}${open ? ' is-open' : ''}${state.pickedKey === item.id ? ' is-picked' : ''}` || null },
        el('div', { class: 'live-row' }, tick, main, canArrange ? arrangeButton(item, () => arrange(item, goThere)) : null, reorderable() ? gripButton(item, i) : null),
        state.pickedKey === item.id ? keyPopover(item) : null,
        open ? programme.box(item, { hint: live ? t('live.previewHintLive') : true }) : null);
    }));
    if (!state.items.length) $('setlist').replaceChildren(el('li', { class: 'muted', text: t('setlist.empty') }));
    $('setlist').append(...projectorOnlyRows());
    showPressHint();
  }

  // Whoever holds the projector, and the owner (who sees everything, so any problem can be
  // sorted from here), gets the projector-only items (put from the console or the live
  // page, never in the team's Program) under the Program, as on the console. A tap shows
  // one on the projector (the owner asks for the projector first when someone else holds
  // it); ✕ takes it off. Only while the event is live; the team's page stays as it is.
  function projectorOnlyRows() {
    const snap = state.snap;
    if (!snap || snap.status !== 'live' || !state.me || !(state.me.user.role === 'owner' || holdsIt())) return [];
    const list = (snap.items || []).filter((it) => it.scope === 'projector');
    if (!list.length) return [];
    const heading = el('li', { class: 'live-group-heading pane-heading', role: 'presentation' },
      el('h3', { id: 'projector-only-heading', text: t('live.projectorOnlyHeading') }),
      el('p', { class: 'hint', text: t('live.projectorOnlyOwnerHint') }));
    return [heading, ...list.map((item) => {
      const onProjector = snap.projector.itemId === item.id;
      const title = itemTitle(item);
      const main = el('button', {
        type: 'button', class: `live-item projector-only${onProjector ? ' current' : ''}`, 'aria-current': onProjector ? 'step' : null,
        onclick: async () => {
          if (!holdsIt()) {
            const reply = await send('projector.request');
            if (!reply.ok) return;
            // asked: the holder decides (the page shows the request); once the projector is
            // here, a second tap shows the song (nothing moves on its own)
            if (reply.handover) { showMessage(t('live.projectorOnlyAsked', { title })); return; }
          }
          // on the projector: this page follows the projector, so the song and its sections
          // are in the middle (the team's position stays where it was)
          const moved = await send('projector.goto', { itemId: item.id, step: 0 });
          if (moved.ok) setFollow('projector');
        },
      },
      el('span', { class: 'item-number', 'aria-hidden': 'true', text: '' }),
      el('span', { class: 'item-text' },
        el('span', { class: 'op-item-top' },
          el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
          el('span', { class: 'op-markers' },
            el('span', { class: 'pill projector-pill', text: t('operator.tags.projectorOnly') }),
            onProjector ? el('span', { class: 'live-badge', text: t('live.liveBadge') }) : null)),
        el('span', { class: 'item-title', text: title }),
        item.type === 'song' && item.displayKey ? el('span', { class: 'item-sub item-key' }, ...window.PAGE.keyMark(item.displayKey)) : null));
      const remove = el('button', {
        type: 'button', class: 'secondary item-remove icon-button', 'aria-label': t('operator.tags.removeLabel', { title }),
        onclick: () => send('operator.removeItem', { itemId: item.id }),
      }, el('span', { 'aria-hidden': 'true', text: '✕' }));
      return el('li', { class: 'projector-only-row' }, el('div', { class: 'live-row' }, main, remove));
    })];
  }

  // The visible way to arrange a song from the Program (the long press is a shortcut).
  function arrangeButton(item, open) {
    return el('button', {
      type: 'button', class: 'secondary item-arrange', 'data-icon': 'edit',
      'aria-label': t('arrange.buttonLabel', { title: itemTitle(item) }), onclick: open,
    }, el('span', { text: t('arrange.button') }));
  }

  function showPressHint() {
    if ($('press-hint-live') || !state.items.some((it) => arrangeable(it)) || state.snap.status !== 'live') return;
    const node = window.PRESS.hint('live', 'press.hintLive');
    if (node) $('setlist').before(node);
  }

  function textOf(item) {
    const parts = [];
    if (item.type === 'video' && item.url) parts.push(el('p', { class: 'muted video-url', text: item.url }));
    if (item.body) parts.push(el('p', { class: 'lyrics slide-body', text: item.body }));
    return parts;
  }

  // The backing track of the song on the projector (like the operator console): the player
  // keeps playing across snapshots, its source changes only with the song; nothing while
  // the event is not live.
  function renderAudio(item) {
    const song = item && item.type === 'song' && item.song ? item.song : null;
    const audioId = song && song.audioMediaId ? `file:${song.audioMediaId}` : song && song.audioUrl ? `url:${song.audioUrl}` : null;
    if (audioId !== state.audioId) {
      state.audioId = audioId;
      const player = $('live-audio-player');
      player.pause();
      player.hidden = !(audioId && audioId.startsWith('file:'));
      if (player.hidden) player.removeAttribute('src'); else player.src = `/api/media/${song.audioMediaId}/file`;
      const link = audioId && audioId.startsWith('url:') ? (song.audioUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/) || [])[1] : null;
      $('live-audio-youtube').replaceChildren(...(link ? [window.SONG_AUDIO.youtubeFrame(link, 'live-audio-frame', t('song.audioYoutube'))] : []));
    }
    $('live-audio').hidden = !audioId;
  }

  async function renderCurrent() {
    const snap = state.snap;
    const box = $('current');
    const { pos, item } = current();
    const status = snap.status;
    renderAudio(status === 'live' ? item : null);
    $('prev-button').hidden = status !== 'live';
    $('next-button').hidden = status !== 'live';
    $('end-item-button').hidden = status !== 'live';
    if (status === 'planned') {
      // the 'screens' right starts it; the others wait for the operator
      box.replaceChildren(el('p', { class: 'live-note', text: t(state.me && window.PAGE.can(state.me, 'screens') ? 'live.notStartedLeader' : 'live.notStartedOperator') }));
      return;
    }
    if (status === 'finished') {
      box.replaceChildren(el('p', { class: 'live-note', text: t('live.finished') }));
      return;
    }
    if (!item) {
      box.replaceChildren(el('p', { class: 'muted', text: t('setlist.empty') }));
      $('prev-button').disabled = true;
      $('next-button').disabled = true;
      $('next-button').textContent = t('live.nextEnd');
      renderEndItem(null);
      return;
    }

    const list = viewList();
    const index = list.indexOf(item);
    renderEndItem(item);
    // following the projector without holding it: a read-only view of what the church sees
    $('prev-button').disabled = (index === 0 && pos.step === 0 && !pos.ended) || readOnly();
    // After "Sfârșit" the next move is the next item's first step.
    const following = list[index + 1];
    const after = pos.ended ? (following ? { itemId: following.id, step: 0 } : null) : nextPosition(list, pos);
    $('next-button').disabled = !after || readOnly();
    $('next-button').textContent = after ? t('live.next', { label: window.LIVE.nextText(list, pos).label }) : t('live.nextEnd');

    const head = el('header', { class: 'current-head' },
      el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
      el('h3', { class: 'current-title' }, arrangeable(item) && state.snap.status === 'live'
        ? el('button', { type: 'button', class: 'title-button', id: 'arrange-current', 'aria-label': t('arrange.buttonLabel', { title: itemTitle(item) }), onclick: () => arrange(item) },
          itemTitle(item), el('span', { class: 'title-button-hint', 'data-icon': 'edit', text: t('arrange.button') }))
        : itemTitle(item)),
      item.type === 'song' && item.displayKey ? el('span', { class: 'key-badge key-start' }, ...window.PAGE.keyMark(item.displayKey, 'rehearse.key')) : null,
      // "✎ Versuri": the song's text edited now (public/live-lyrics-edit.js); a pill while the
      // item carries its own text
      item.lyricsEdited ? el('span', { class: 'pill pill-edited', text: t('lyricsEdit.editedPill') }) : null,
      arrangeable(item) ? el('button', { type: 'button', class: 'secondary edit-lyrics', id: 'edit-lyrics', 'data-icon': 'edit', 'aria-label': t('lyricsEdit.buttonLabel', { title: itemTitle(item) }), text: t('lyricsEdit.button'), onclick: () => lyricsSheet.open(item, viewPos() ? viewPos().step : null) }) : null);

    if (item.type !== 'song' || !item.songId) {
      box.replaceChildren(head, ...(item.type === 'song' ? [el('p', { class: 'muted', text: t('setlist.songDeletedHint') })] : textOf(item)));
      return;
    }

    const arrangement = item.arrangementResolved || [];
    const steps = el('ol', { class: 'step-grid', 'aria-label': t('live.stepsLabel') },
      arrangement.map((entry, step) => {
        const isCurrent = step === pos.step;
        const label = t('live.stepLabel', { n: step + 1, label: entry.label });
        return el('li', null, el('button', {
          type: 'button',
          class: `step${isCurrent ? ' current' : ''}`,
          'aria-current': isCurrent ? 'step' : null,
          'aria-label': entry.firstLine ? `${label}: ${entry.firstLine}` : label,
          title: entry.firstLine || null,
          // The current step opens the big lyrics; any other moves there.
          onclick: () => (isCurrent && !pos.ended && !(holdsIt() && state.snap && state.snap.projector.waiting) ? big.open() : move('goto', { itemId: item.id, step })),
        },
        el('span', { class: 'step-head' },
          el('span', { class: 'step-code', text: entry.code }),
          el('span', { class: 'step-label', text: entry.label })),
        entry.firstLine ? el('span', { class: 'step-line', text: entry.firstLine }) : null,
        isCurrent ? el('span', { class: 'step-badges' }, el('span', { class: 'live-badge', text: t('live.liveBadge') })) : null));
      }));
    box.replaceChildren(head, steps, el('p', { class: 'big-open-row' },
      el('button', { type: 'button', class: 'secondary big-open', id: 'big-open', 'data-icon': 'expand', 'aria-keyshortcuts': 'F', text: t('big.open'), onclick: () => big.open() })));

    const version = snap.version;
    const song = await loadSong(item);
    if (state.snap.version !== version || !song) return;
    const entry = song.arrangement[pos.step];
    const sectionIndex = entry ? song.sections.findIndex((s) => s.id === entry.sectionId) : -1;
    if (sectionIndex < 0) return;
    const labels = window.SECTIONS.sectionLabels(song.sections, t);
    box.append(el('div', { class: 'current-section' },
      window.SONG_RENDER.sectionsView([song.sections[sectionIndex]], { textOnly: window.TEXT_ONLY.get(), headingLevel: 4, labels: [labels[sectionIndex]] })));
  }
  // "Doar text" (public/text-only.js): the same choice as the big lyrics and the song page
  document.querySelector('.current-tools').prepend(window.TEXT_ONLY.button({ t, el, id: 'text-only' }));
  document.addEventListener('textonly:change', () => { if (state.snap) renderCurrent(); });

  // "■ Sfârșit" (worship.endItem, key E): ends the item on screen in place (black); "✓ Terminat"
  // until the next move. The team's position (in split mode the projector is not this page's).
  function renderEndItem(item) {
    window.LIVE.renderEndButton($('end-item-button'), { ended: Boolean(viewPos().ended), hasItem: Boolean(item) });
  }

  function renderInfo() {
    const { pos, item } = current();
    const parts = [];
    if (state.snap.status === 'live' && item) {
      const list = viewList();
      const i = list.indexOf(item);
      const upcoming = list[i + 1];
      if (item.type === 'song' && item.song) {
        if (item.transpose) parts.push(el('p', { class: 'muted', text: t('rehearse.keyOriginal', { key: window.NOTATION.chord(item.song.key) || '—' }) }));
        if (item.arrangementResolved && item.arrangementResolved.length > 1) {
          parts.push(el('ol', { class: 'arr-strip', 'aria-label': t('rehearse.arrangement') },
            item.arrangementResolved.map((a, step) => el('li', { class: step === pos.step ? 'current' : null, title: a.label, text: a.code }))));
        }
      }
      if (item.teamNote) {
        parts.push(el('div', { class: 'team-note', role: 'note' },
          el('span', { class: 'ro-label', text: t('rehearse.teamNote') }), el('p', { text: item.teamNote })));
      }
      if (item.referenceUrl) {
        parts.push(el('p', null, el('a', { class: 'button secondary', href: item.referenceUrl, target: '_blank', rel: 'noopener noreferrer', text: t('options.listenReference') })));
      }
      parts.push(el('p', { class: 'upcoming' },
        el('span', { class: 'ro-label', text: t('live.upNext') }),
        el('span', { text: upcoming ? itemTitle(upcoming) : t('live.nothingAfter') })));
    } else {
      parts.push(el('p', { class: 'muted', text: t('live.infoIdle') }));
    }
    $('info').replaceChildren(...parts);
  }

  // The programme as one strip (public/programme-strip.js): where the service is now.
  function renderStrip() {
    const live = state.snap.status === 'live';
    $('live-strip').hidden = !live;
    if (live) window.PROGRAMME_STRIP.render($('live-strip'), { items: viewList(), currentId: (current().item || {}).id, titleOf: itemTitle, goTo: (item) => move('goto', { itemId: item.id, step: 0 }) });
  }

  function render() {
    if (!state.event || !state.snap) return;
    renderHead();
    renderStrip();
    renderSetlist();
    renderInfo();
    renderCurrent();
    arrangedNote();
    big.update(state.snap, state.items);
    if (bridgePanel) bridgePanel.update(state.snap);
    keepScreenOn();
  }

  // "⤢ Versuri mari" (public/big-lyrics.js): the team's position, the page's own commands.
  const big = window.BIG_LYRICS.create({
    api, eventId,
    position: () => (state.snap && state.snap.status === 'live' ? viewPos() : null),
    commands: { prev: () => move('prev'), next: () => move('next'), end: endItem, toggleBlack: () => toggleSource('black'), goTo: (pos) => move('goto', pos) },
    // "▶ Negativ" in the big view: the page's player, while the song on the projector has a file
    audio: () => (state.audioId && state.audioId.startsWith('file:') ? $('live-audio-player') : null),
    drivesProjector: followsProjector, // the status line then says where the team is
    connection: () => (state.client ? state.client.connection : 'connecting'),
    extraStatus: () => modes.statusText(), // the handover request / answer
    // The leader's way out is the event page; "Pagina completă" reveals this page instead.
    // (Once the leader asked for the full page, ?view=full or "Pagina completă", the view
    // closes onto that page; "← Ieși" there returns to the event.)
    onClose: () => {
      if (state.leader && !state.pageMode) window.location.assign(eventPage());
    },
    fullPage: () => { state.pageMode = true; setCompact(false); big.close(); },
    // "Listă": the page in its compact view (only the Program, with keys and ticks)
    compactPage: () => { state.pageMode = true; setCompact(true); big.close(); },
    showFullPage: () => state.leader,
  });

  // --- arranging a song during live (public/arrange-sheet.js): saved at once ------------

  const arrangeable = (item) => item && item.type === 'song' && item.songId && item.scope !== 'projector';

  function arrange(item, goTo = null) {
    window.ARRANGE_SHEET.openForItem(item, {
      goTo, eventId, editLyrics: () => lyricsSheet.open(item),
      onApply: async (result) => {
        const out = await window.ARRANGE_SHEET.saveToEvent(state.event.id, item.id, result);
        if (out.error) return showMessage(out.error, true);
        showMessage(t('arrange.saved'));
        state.arranged = { itemId: item.id, codes: result.codes.join(' ') };
        render();
      },
    });
  }

  // Once the new order has arrived: where the team is now, if on that song.
  function arrangedNote() {
    const done = state.arranged;
    if (!done || state.snap.status !== 'live') return;
    const item = state.items.find((it) => it.id === done.itemId);
    const steps = item && item.arrangementResolved;
    if (!steps || steps.map((x) => x.code).join(' ') !== done.codes) return; // not yet here
    state.arranged = null;
    const { pos } = current();
    if (pos && pos.itemId === item.id && steps[pos.step]) showMessage(t('arrange.moved', { label: `${steps[pos.step].code} · ${steps[pos.step].label}` }));
  }

  function gone() {
    document.body.prepend(...document.querySelectorAll('.shell-exit')); // still the way out
    $('live').hidden = true;
    $('status').hidden = false;
    $('status').removeAttribute('data-i18n');
    $('status').textContent = t('setlist.notFound');
  }

  // --- projector panel --------------------------------------------------------------

  // The small preview renders exactly the frame the screens get (same render module).
  const preview = window.PROJECTOR_RENDER.create($('projector-preview'), { videoPlaceholder: true, guide: true });
  // Video controls (a module the operator console will reuse in stage 6).
  const videoPanel = window.VIDEO_PANEL.create($('video-panel'), { send, api, t, el, bar: $('video-bar'), onPrepared: () => projectorSettings.close() });
  const projectorSettings = window.PROJECTOR_SETTINGS.mount($('projector-settings'), { button: $('projector-settings-button'), note: $('projector-note'), t, el });
  const projector = { screens: 0, logoUrl: null, frame: null, safeMargin: null };
  // "Pe ce ecrane": which screens show the projection (hidden with fewer than two screens).
  const screenPicker = window.SCREEN_PICKER.create($('screen-picker'), { send, t, el });
  // "Ecrane de traducere" (the screens right): the screens fixed on the translation, their
  // language picked live.
  const translationScreens = window.TRANSLATION_SCREENS.create($('translation-screens'), { t, el, api, canManage: () => Boolean(state.me && window.PAGE.can(state.me, 'screens')) });
  const backgroundButton = window.BG_PICKER.liveButton($('bg-live'), { send });
  // The corner clock (clock.set: show / corner / size; key K toggles it).
  const clockPanel = window.CLOCK_PANEL.create($('clock-panel'), { t, el, onChange: (patch) => send('clock.set', patch) });
  // "Gama pe proiector" (key.set: show / corner / size; key G toggles it).
  const keyPanel = window.CLOCK_PANEL.create($('key-panel'), { t, el, kind: 'key', prefix: 'key', onChange: (patch) => send('key.set', patch) });
  // "Acorduri" on the projector (chords.set; key C).
  const chordsToggle = window.CHORDS_TOGGLE.create($('chords-panel'), { t, el, onChange: (show) => send('chords.set', { show }) });

  function renderProjector() {
    const snap = state.snap;
    const live = Boolean(snap) && snap.status === 'live';
    const source = snap ? snap.projector.source : 'content';
    for (const button of document.querySelectorAll('[data-source]')) {
      button.setAttribute('aria-pressed', String(live && button.dataset.source === source));
      button.disabled = !live;
    }
    $('projector-screens').textContent = projector.screens === 1
      ? t('live.projector.screensOne')
      : t('live.projector.screens', { n: projector.screens });
    modes.update(snap);
    screenPicker.update(emergency.active ? null : snap); // no server: nothing to choose
    backgroundButton.update(snap);
    // Before the start the projector can be prepared (clock, background, screens, video):
    // the start keeps it (lib/live.js PREPARE_COMMANDS); the screens stay idle until then.
    const planned = Boolean(snap) && snap.status === 'planned';
    $('prep-hint').hidden = !planned;
    clockPanel.update({ clock: snap && snap.clock, enabled: (live || planned) && !emergency.active });
    keyPanel.update({ clock: snap && snap.songKey, enabled: (live || planned) && !emergency.active });
    chordsToggle.update({ show: Boolean(snap && snap.chords && snap.chords.show), enabled: (live || planned) && !emergency.active });
    projectorSettings.update(emergency.active ? null : snap);
    // Separate: the operator owns the projector. The whole panel goes (preview, sources,
    // background, clock, video, screens); only "Proiectorul e la … · Sari acolo" and the
    // switches stay, and the step grid takes the width. B / L / K do nothing here then.
    const split = live && snap.mode === 'split';
    // Someone else holds the projector: the panel goes (preview, sources, background, clock,
    // video, screens); only "Proiectorul e la … · Sari acolo" and the switches stay.
    document.body.classList.toggle('split-mode', split && !holdsIt());
    // The projector panel is for whoever holds the projector (and the 'screens' right): a
    // leader / presenter sees it only once the projector was handed to them.
    document.body.classList.toggle('projector-away', !(holdsIt() || (state.me && window.PAGE.can(state.me, 'screens'))));
    $('split-keys-hint').hidden = !(split && !holdsIt());
    // someone else holds the projector: where it is ("Sari acolo") and whom this page follows
    $('cross').hidden = !(split && !holdsIt());
    renderFollow(split && !holdsIt());
    if (split && followsProjector()) {
      // following the operator: where the team is, with "Adu echipa aici"
      const label = positionLabel(snap.worship) || '—';
      $('cross-text').textContent = t('live.modes.teamAt', { label });
      const shared = state.items.some((it) => it.id === snap.projector.itemId);
      const here = snap.worship.itemId === snap.projector.itemId && snap.worship.step === snap.projector.step;
      $('cross-jump').textContent = t('live.modes.bringTeam');
      $('cross-jump').disabled = !shared || here;
    } else if (split) {
      $('cross-jump').textContent = t('live.modes.jump');
      const at = { itemId: snap.projector.itemId, step: snap.projector.step };
      // (shared items from the setlist loaded in the page language; projector-only ones from the snapshot)
      const shared = state.items.find((it) => it.id === at.itemId);
      const item = shared || (snap.items || []).find((it) => it.id === at.itemId);
      const step = item && item.arrangementResolved && item.arrangementResolved[at.step];
      const label = item ? [itemTitle(item), step ? step.label : null].filter(Boolean).join(' · ') : '—';
      $('cross-text').textContent = shared || !item
        ? t('live.modes.projectorAt', { label })
        : `${t('live.modes.projectorAt', { label })} — ${t('live.modes.projectorOnlyNote')}`;
      const here = snap.worship.itemId === at.itemId && snap.worship.step === at.step;
      $('cross-jump').disabled = !shared || here; // the team cannot go to a projector-only item
    }
  }

  // "Urmăresc: Echipa (Lider / Prezentator) · Operatorul (<name>)" - split only.
  function renderFollow(split) {
    $('live-follow-row').hidden = !split;
    if (!split) return;
    const holder = state.snap.holder;
    for (const b of $('live-follow').querySelectorAll('[data-follow]')) {
      b.setAttribute('aria-pressed', String(b.dataset.follow === state.follow));
      b.textContent = b.dataset.follow === 'team'
        ? t('live.follow.team', { leader: window.PAGE.roleName('leader'), presenter: window.PAGE.roleName('presenter') })
        : (holder && holder.name ? t('live.follow.operator', { name: holder.name }) : t('live.follow.operatorNobody'));
    }
  }
  function setFollow(follow) {
    if (state.follow === follow) return;
    state.follow = follow;
    try { localStorage.setItem(FOLLOW_KEY, state.follow); } catch { /* this session only */ }
    render();
    renderProjector();
  }
  for (const b of $('live-follow').querySelectorAll('[data-follow]')) b.addEventListener('click', () => setFollow(b.dataset.follow));

  $('cross-jump').addEventListener('click', () => {
    const snap = state.snap;
    if (snap && snap.mode === 'split') send('worship.goto', { itemId: snap.projector.itemId, step: snap.projector.step });
  });

  const isSplit = () => Boolean(state.snap) && state.snap.status === 'live' && state.snap.mode === 'split';

  function toggleSource(source) {
    if (isSplit() && !holdsIt()) return; // someone else holds the projector
    const currentSource = state.snap && state.snap.projector.source;
    send('projector.source', { source: currentSource === source ? 'content' : source });
  }

  for (const button of document.querySelectorAll('[data-source]')) {
    button.addEventListener('click', () => send('projector.source', { source: button.dataset.source }));
  }

  function watchProjector(socket) {
    socket.emit('projector:watch', {}, (reply) => {
      if (!reply || !reply.ok) return;
      openChannel(reply.adminId);
      showServerFrame(reply.frame);
      projector.screens = reply.screens;
      videoPanel.setScreens(reply.screens);
      screenPicker.setScreens(reply.screenList || []);
      projectorSettings.setScreens(reply.screenList || []);
      translationScreens.set(reply.screenList || [], reply.translation);
      if (reply.videoStatus && reply.videoStatus.length) videoPanel.status(reply.videoStatus);
      renderProjector();
      if (Number.isInteger(reply.safeMargin)) projector.safeMargin = reply.safeMargin;
      if (reply.logoUrl !== projector.logoUrl) {
        projector.logoUrl = reply.logoUrl || null;
        if (state.event) cacheEvent();
      }
    });
  }

  window.PROJECTOR_WINDOW.setup({
    button: $('open-projector'), hint: $('projector-permission'), message: $('projector-message'), api, t,
  });
  // Opening the projector window (a paired screen) is the operator's and the owner's; the
  // leader keeps the preview and the sources (the 'screens' right, lib/roles.js).
  window.SHELL.me.then((me) => {
    if (me && !window.PAGE.can(me, 'screens')) {
      $('open-projector').hidden = true;
      $('projector-permission').hidden = true;
    }
    // The bridge to Sanctuary Voice (stage 8): the same shared panel as the event page and
    // the operator console, plus the "Traducere · <limbă>" projector sources, for the owner
    // and the 'screens' right only (a leader / presenter has no translation).
    if (me && window.PAGE.can(me, 'screens')) {
      bridgePanel = window.BRIDGE_PANEL.create($('bridge-panel'), { api, eventId, sendCommand: send, sourcesContainer: $('live-translation-sources'), onStatus: (on) => projectorSettings.setTranslation(on) });
      bridgePanel.load();
      if (state.snap) bridgePanel.update(state.snap);
    } else {
      $('bridge-panel').hidden = true;
      $('live-translation-sources').hidden = true;
    }
    if (me) modes.setMe(me.user); // the handover flow depends on who this page is
    translationScreens.refresh(); // "Ecrane de traducere" is the screens right's
    state.me = me; // the lyrics sheet: "Salvează în bibliotecă" needs the library right
    state.leader = Boolean(me && me.user.role === 'leader');
    if (state.leader && !['full', 'compact'].includes(state.view)) state.openLyrics = true;
    // "Vedere: Complet | Compact" is the leader's (the phone in hand while singing); the
    // others always get the full page
    const viewRow = document.querySelector('.live-view-row');
    if (viewRow) viewRow.hidden = !state.leader;
    if (!state.leader && state.compact) setCompact(false);
  });

  // The projector's holder and the handover flow; the info toast for additions from the console.
  const modes = window.LIVE_MODES.controls($('mode-controls'), { send, t, el, positionLabel });
  // "✎ Versuri": the song on screen edited now, for this event or for the library. A live
  // event reloads on its own (the setlist key changes); a planned one is reloaded here.
  const lyricsSheet = window.LIVE_LYRICS_EDIT.create({
    api, t, el, eventId,
    canLibrary: () => Boolean(state.me && window.PAGE.can(state.me, 'library')),
    onSaved: (text) => {
      showMessage(text);
      state.loadedKey = null;
      state.songs.clear();
      if (state.snap) syncSetlist(state.snap).then(render).catch(() => {});
    },
  });
  // The column: "Program" | "Adaugă", one at a time (the Program gets the whole column); the
  // choice is kept on the device.
  const LEFT_KEY = 'wa_live_left';
  const leftTabs = [$('live-tab-program'), $('live-tab-add')];
  const leftTabsControl = window.PAGE.setupTabs(leftTabs, (index) => {
    $('setlist').hidden = index !== 0;
    $('live-add').hidden = index !== 1;
    document.querySelector('.live-setlist').classList.toggle('shows-add', index === 1);
    try { localStorage.setItem(LEFT_KEY, index === 1 ? 'add' : 'program'); } catch (err) { /* this page only */ }
  });
  let storedLeft = null;
  try { storedLeft = localStorage.getItem(LEFT_KEY); } catch (err) { /* default */ }
  leftTabsControl.select(storedLeft === 'add' ? 1 : 0, false);
  // "Propuneri (n)" in the add panel (public/proposals-ui.js): the same decisions as the toast;
  // the open ones count on the tab.
  window.PROPOSALS_UI.roles($('proposals'), { eventId, live: () => Boolean(state.snap && state.snap.status === 'live'), position: 'afterCurrent', onCount: (n) => { $('live-add-count').textContent = n ? String(n) : ''; } });
  // The add panel, as on the console: library results "Doar pe proiector" / "În setlist",
  // resursecrestine.ro results imported the same way, "+ Cântare nouă" in a sheet.
  const isLive = () => Boolean(state.snap && state.snap.status === 'live');
  // Live: the engine adds right after the current item. Before the start, "În setlist" puts
  // the song at the end of the Program (POST items/append); "Doar pe proiector" is live only.
  // Before the start both go through POST items/append (at the end; "Doar pe proiector" as a
  // projector-only item after the team's Program); live: the command.
  async function addSong(target, songId) {
    if (!isLive()) {
      const res = await api(`/api/events/${eventId}/items/append`, { method: 'POST', body: { songId, scope: target === 'projector' ? 'projector' : 'shared' } }).catch(() => null);
      if (!res || !res.ok) return { error: (res && res.body && res.body.error) || t('common.networkError') };
      state.loadedKey = null;
      if (state.snap) syncSetlist(state.snap).then(render).catch(() => {});
      return { done: t(target === 'projector' ? 'operator.addedProjectorEnd' : 'operator.addedSetlistEnd') };
    }
    const reply = await send('operator.addItem', { target, item: { type: 'song', songId } });
    if (!reply || !reply.ok) return { error: errorText(reply) };
    return { done: t(target === 'setlist' ? 'operator.addedSetlist' : 'operator.addedProjector') };
  }
  const newSong = window.LIVE_NEW_SONG.create({ api, t, el, eventId, add: addSong });
  $('live-new-song').addEventListener('click', () => newSong.open());
  const addSearch = window.SONG_SEARCH.create($('add-search'), {
    mode: 'pick', prefix: 'add-', headingLevel: 4, emptyQuery: 'none', limit: 8,
    disabled: () => Boolean(state.snap && state.snap.status === 'finished'),
    createAction: (query) => newSong.open({ title: query }),
    localActions: (song) => [
      { label: t('operator.addProjector'), icon: 'projector', ariaLabel: `${t('operator.addProjector')}: ${song.title}`, run: () => addSong('projector', song.id) },
      { label: t('operator.addSetlist'), icon: 'plus', primary: true, ariaLabel: `${t('operator.addSetlist')}: ${song.title}`, run: () => addSong('setlist', song.id) },
    ],
    onlineActions: (item) => [
      { label: t('operator.importProjector'), icon: 'projector', ariaLabel: `${t('operator.importProjector')}: ${item.title}`, run: (songId) => addSong('projector', songId) },
      { label: t('operator.importSetlist'), icon: 'import', ariaLabel: `${t('operator.importSetlist')}: ${item.title}`, run: (songId) => addSong('setlist', songId) },
    ],
  });
  addSearch.setOnline(true); // the event roles may import
  let bridgePanel = null; // created above once the rights are known (the 'screens' right)

  // A song proposal while live: the toast's actions decide it through the API (routes/proposals.js).
  const toast = window.LIVE_MODES.toast($('info-toast'), {
    t, el,
    onProposal: async (action, p) => {
      const url = `/api/events/${eventId}/proposals/${p.id}/${action === 'decline' ? 'decline' : 'add'}`;
      const body = action === 'decline' ? {} : { target: action, position: 'afterCurrent' };
      const res = await api(url, { method: 'POST', body }).catch(() => ({ ok: false, body: {} }));
      if (!res.ok) showMessage(res.body.error || t('common.networkError'), true);
      document.dispatchEvent(new CustomEvent('proposals:changed'));
    },
  });

  // --- emergency mode ---------------------------------------------------------------
  // Without the server for more than 5 s the leader keeps moving the projector: positions and
  // frames are computed here (public/positions.js, public/frames.js) from the cached event
  // and sent to the projector windows of this browser over a BroadcastChannel; screens show
  // them only while their own connection is down. Back online: if nobody moved meanwhile
  // (the server version is unchanged) this page's position is sent to the server; otherwise
  // the server wins.

  const { layoutOf, movePosition, samePosition } = window.POSITIONS;
  const emergency = { active: false, reconnected: false, base: null, dirty: false, channel: null, adminId: null };

  function openChannel(adminId) {
    if (!adminId || emergency.adminId === adminId || !('BroadcastChannel' in window)) return;
    window.EVENT_CACHE.save({ eventId, adminId }); // for a reload without the server
    if (emergency.channel) emergency.channel.close();
    emergency.adminId = adminId;
    emergency.channel = new BroadcastChannel(`wa-projector-${adminId}`);
  }

  function post(message) {
    if (emergency.channel) emergency.channel.postMessage(message);
  }

  function showServerFrame(frame) {
    projector.frame = frame;
    if (!emergency.active) preview.show(frame);
  }

  // Emergency is possible only for a live event whose data is cached.
  const canRunLocally = () => Boolean(emergency.base && emergency.base.status === 'live' && state.cached
    && state.cached.setlistKey === emergency.base.setlistKey);

  function renderEmergency() {
    $('emergency-banner').hidden = !emergency.active;
    $('emergency-detail').textContent = emergency.active
      ? t(canRunLocally() ? 'live.emergency.detail' : 'live.emergency.noCache')
      : '';
  }

  function enterEmergency() {
    if (emergency.active || !state.snap) return;
    emergency.active = true;
    emergency.base = state.snap;
    emergency.dirty = false;
    renderEmergency();
    renderProjector(); // the clock controls wait for the server
    showMessage('');
  }

  // The frame the screens would get from the server for the local state.
  function localFrame() {
    const cache = state.cached;
    const logoUrl = cache.logo ? cache.logo.dataUrl || cache.logo.url : null;
    const last = projector.frame;
    return window.FRAMES.projectorFrame(state.snap, { items: cache.items }, new Map(cache.songs), {
      logoUrl,
      videoMedia: last && last.video ? last.video.media : null, // keeps a prepared video loaded
      backgrounds: state.snap.backgrounds || null, // the event's backgrounds, from the last snapshot
      safeMargin: projector.safeMargin === null ? (last ? last.safeMargin : undefined) : projector.safeMargin,
    });
  }

  function localCommand(type, extra = {}) {
    if (!canRunLocally()) {
      showMessage(t('live.emergency.noCache'), true);
      return { ok: false, code: 'offline' };
    }
    const snap = state.snap;
    const layout = layoutOf(state.cached.items);
    let worship = snap.worship;
    let source = snap.projector.source;
    // The same rules as the server (lib/live.js): "■ Sfârșit" ends the item in place; the
    // move after it clears the flag and puts the content back.
    const moves = { 'worship.next': 'next', 'worship.prev': 'prev', 'worship.goto': 'goto' };
    if (moves[type]) {
      const target = movePosition(layout, worship, moves[type], extra.itemId, extra.step);
      const stays = !target || (samePosition(target, worship) && (!worship.ended || type === 'worship.next'));
      if (!stays) {
        if (worship.ended) source = 'content';
        worship = { itemId: target.itemId, step: target.step, ended: false };
      }
    } else if (type === 'worship.endItem') {
      if (worship.itemId !== null && !worship.ended) worship = { ...worship, ended: true };
    } else if (type === 'projector.source' && window.FRAMES.LEADER_SOURCES.includes(extra.source)) source = extra.source;
    else {
      showMessage(t('live.emergency.unavailable'), true);
      return { ok: false, code: 'offline' };
    }
    showMessage('');
    if (samePosition(worship, snap.worship) && Boolean(worship.ended) === Boolean(snap.worship.ended) && source === snap.projector.source) return { ok: true, local: true };
    // holding the projector: the move is what the church sees too (as the server does)
    const projector = holdsIt() ? { ...snap.projector, itemId: worship.itemId, step: worship.step, ended: worship.ended, source } : { ...snap.projector, source };
    state.snap = { ...snap, worship, projector };
    emergency.dirty = true;
    render();
    renderProjector();
    const frame = localFrame();
    preview.show(frame);
    post({ type: 'frame', eventId, baseVersion: emergency.base.version, frame });
    return { ok: true, local: true };
  }

  // The first snapshot after the connection came back.
  async function reconcile(server) {
    const local = state.snap;
    const { base, dirty } = emergency;
    emergency.active = false;
    emergency.reconnected = false;
    renderEmergency();
    if (projector.frame) preview.show(projector.frame);
    if (!dirty) {
      post({ type: 'resync', eventId });
      return;
    }
    let pushed = false;
    if (server.version === base.version && server.status === 'live') {
      // Nobody moved meanwhile: this page's position goes to the server.
      pushed = true;
      if (!samePosition(local.worship, server.worship) || (server.worship.ended && !local.worship.ended)) {
        pushed = (await send('worship.goto', { itemId: local.worship.itemId, step: local.worship.step })).ok;
      }
      if (pushed && local.worship.ended && !server.worship.ended) pushed = (await send('worship.endItem')).ok;
      if (pushed && local.projector.source !== server.projector.source) {
        pushed = (await send('projector.source', { source: local.projector.source })).ok;
      }
    }
    showMessage(t(pushed ? 'live.emergency.pushed' : 'live.emergency.synced'));
    post({ type: 'resync', eventId });
  }

  // --- controls ---------------------------------------------------------------------

  $('prev-button').addEventListener('click', () => move('prev'));
  $('next-button').addEventListener('click', () => move('next'));
  $('end-item-button').addEventListener('click', endItem);
  $('start-button').addEventListener('click', () => send('event.start'));
  $('end-button').addEventListener('click', () => {
    $('end-dialog').returnValue = '';
    $('end-dialog').showModal();
  });
  $('end-dialog').addEventListener('close', () => {
    const choice = $('end-dialog').returnValue;
    // "Retrage din live": back to planned, this page stays (it shows "Pornește" again)
    if (choice === 'withdraw') send('event.withdraw');
    if (choice !== 'end') return;
    send('event.end').then((reply) => { if (reply && reply.ok) window.location.assign('/app'); });
  });

  document.addEventListener('keydown', (event) => {
    if (!state.snap || state.snap.status !== 'live' || document.querySelector('dialog[open]')) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input, textarea, select')) return;
    // Space on a focused button or link already clicks it.
    if (event.key === ' ' && event.target.closest('button, a')) return;
    if (event.key === 'ArrowRight' || event.key === ' ') {
      event.preventDefault();
      move('next');
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      move('prev');
    } else if (event.key === 'e' || event.key === 'E') {
      if (!$('end-item-button').disabled) endItem(); // end of the item
    } else if (event.key === 'f' || event.key === 'F') {
      big.open(); // full-screen lyrics
    } else if (event.key === 'b' || event.key === 'B') {
      toggleSource('black'); // black <-> content
    } else if (event.key === 'l' || event.key === 'L') {
      toggleSource('logo'); // logo <-> content
    } else if (event.key === 'k' || event.key === 'K') {
      if (!isSplit() || holdsIt()) clockPanel.toggle(); // the corner clock on / off
    } else if (event.key === 'g' || event.key === 'G') {
      if (!isSplit() || holdsIt()) keyPanel.toggle(); // "Gama pe proiector" on / off
    } else if (event.key === 'c' || event.key === 'C') {
      if (!isSplit()) chordsToggle.toggle(); // "Acorduri" on the projector on / off
    }
  });

  document.addEventListener('notation:change', () => {
    if (state.snap && state.event) render();
  });

  document.addEventListener('i18n:change', () => {
    if (!state.snap) return;
    renderConnection(state.client.connection);
    renderEmergency();
    renderProjector();
    videoPanel.render();
    projectorSettings.render();
    modes.render();
    clockPanel.render();
    keyPanel.render();
    chordsToggle.render();
    liveClock.render();
    // Section labels come from the server in the page language: reload.
    const key = state.loadedKey;
    state.loadedKey = null;
    syncSetlist(state.snap).catch(() => { state.loadedKey = key; }).then(render); // offline: old labels
  });

  // --- start ------------------------------------------------------------------------

  $('status').hidden = false;
  // Loaded without the server (the installed app reloaded offline): start from the copy of
  // the event saved on this device; emergency mode takes over after 5 s as usual.
  async function cachedStart() {
    if (!window.EVENT_CACHE.offline()) return null;
    const record = await window.EVENT_CACHE.load(eventId);
    if (!record || !record.snap || !record.event || !record.items) return null;
    state.event = record.event;
    state.items = record.items;
    state.songs = new Map((record.songs || []).map(([id, song]) => [id, Promise.resolve(song)]));
    state.loadedKey = record.setlistKey;
    state.cached = record;
    projector.logoUrl = record.logo ? record.logo.url : null;
    openChannel(record.adminId);
    return record.snap;
  }

  function start(initialState) {
    state.client = window.LIVE.connect({
      eventId,
      initialState,
      onState: (snap) => {
        if (emergency.reconnected) reconcile(snap);
        state.snap = snap;
        // Only a newer snapshot makes this one stale - not a presence update, which replaces
        // state.snap too (else a page joined while someone else is online never renders).
        const seq = ++state.seq;
        // While the event is live the "new version" toast waits (public/pwa.js).
        document.documentElement.toggleAttribute('data-pwa-hold', snap.status === 'live');
        if (!emergency.active) window.EVENT_CACHE.save({ eventId, snap });
        // The role is known before the page shows: a leader never sees the full page flash.
        Promise.all([syncSetlist(snap), window.SHELL.me]).then(() => {
          if (state.seq !== seq || !state.event) return;
          $('status').hidden = true;
          $('live').hidden = false;
          document.querySelector('.live-title').prepend(...document.querySelectorAll('body > .shell-exit')); // one row with the name
          render();
          renderProjector();
          videoPanel.setSetlist(state.items);
          videoPanel.update(state.snap); // with the presence that may have arrived meanwhile
          // ?view=lyrics (the leader's entry point): the big lyrics open over the page at once;
          // before the start, the programme's first song in the read-only big view (its own
          // place), and the live view takes over when the event starts.
          if (state.openLyrics && snap.status === 'live') {
            state.openLyrics = false;
            big.open();
          } else if (state.openLyrics && !state.lyricsShown) {
            state.lyricsShown = true; // once: ✕ returns to the page, the live view later
            programme.openFirst();
          }
        }).catch(() => {}); // server unreachable meanwhile: the next snapshot tries again
      },
      onPresence: (presence) => {
        if (state.snap) state.snap = { ...state.snap, presence };
        if (state.event) renderPresence();
        if (state.snap) modes.update(state.snap); // who can receive the projector
      },
      onConnection: renderConnection,
      onGone: gone,
      onConnect: watchProjector,
      onLongOffline: (offline) => {
        if (offline) enterEmergency();
        else if (emergency.active) emergency.reconnected = true; // reconciled on the next snapshot
      },
    });
    state.client.socket.on('projector:frame', showServerFrame);
    state.client.socket.on('projector:screens', ({ count, screens, translation }) => {
      projector.screens = count;
      videoPanel.setScreens(count);
      if (screens) { screenPicker.setScreens(screens); projectorSettings.setScreens(screens); translationScreens.set(screens, translation); }
      renderProjector();
    });
    state.client.socket.on('projector:video-status', (status) => videoPanel.status(status));
    state.client.socket.on('live:notice', (n) => { toast.show(n); if (n && n.type === 'proposal') document.dispatchEvent(new CustomEvent('proposals:changed')); });
    state.client.socket.on('live:handover', (ev) => { modes.handover(ev); big.update(state.snap, state.items); });
    renderConnection('connecting');
  }

  cachedStart().then((snap) => {
    if (!snap && window.EVENT_CACHE.offline()) {
      $('status').removeAttribute('data-i18n');
      $('status').textContent = t('offline.text');
    }
    start(snap || undefined);
  }, () => start(undefined));
})();
