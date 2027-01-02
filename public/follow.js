'use strict';

// Team phones (/events/:id/follow): the live position of the team. Shows the current
// section's lyrics, large and without chords (the team does not sing from them; the song's key
// stays on top), and what comes next; it sends no commands. Everything one can set is behind
// "Aa" (#options): the big lyrics, the whole song, the text size, whom and how it follows. The
// slide goes with the finger, its neighbours beside it ("the slide under a finger", below). How it follows
// is this phone's own choice ("Urmărește live · Derulează liber", kept on the device; nobody
// sets it for the team):
//   follow  it moves with live. A person who moves away here (swipe, ← / →) sees their own
//           place with a floating "Revino la live"; a tap, or 30 s without touching it,
//           brings them back.
//   free    it never jumps: the person navigates on their own (← / →, the setlist), with a
//           slim "Live: <song> · <section>" bar and "Mergi la live". Switching keeps the
//           person's place in free mode and jumps to live in follow mode.
// Without the server for more than 5 s it keeps the event it holds (every song is loaded
// up front) and offers manual Back / Next until it reconnects.

(function () {
  const { api, el, setTitle } = window.PAGE;
  const { t } = window.I18N;
  const { nextPosition } = window.LIVE;
  const POS = window.POSITIONS;
  const $ = (id) => document.getElementById(id);
  const eventId = Number(window.location.pathname.split('/')[2]);
  const slide = $('slide');
  const track = $('slide-track');
  const options = $('options');
  const SCALE_KEY = 'wa_follow_scale';
  const WAKE_HINT_KEY = 'wa_wake_hint_seen';
  const SCALE = { min: 0.8, max: 1.8, step: 0.1 };
  const MODE_KEY = 'wa_follow_mode'; // this phone's choice: 'follow' (default) | 'free'
  const REATTACH_MS = 30 * 1000;

  // manual: the place while offline; away: the person's own place online (moved away in
  // follow mode, or anywhere in free mode); null = live.
  const state = { event: null, items: [], loadedKey: null, loading: null, songs: new Map(), snap: null, scale: 1, renderId: 0,
    manual: null, away: null, reattach: null,
    mode: 'follow',
    // split mode (the operator runs the projector on its own): whom this phone follows -
    // 'projector' (what the operator shows) or 'worship' (the leader / presenter); kept on the device
    source: null };

  function stored(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function store(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      // Private mode or full storage: the setting just is not remembered.
    }
  }

  state.mode = stored(MODE_KEY) === 'free' ? 'free' : 'follow';
  const savedScale = Number(stored(SCALE_KEY));
  if (savedScale >= SCALE.min && savedScale <= SCALE.max) state.scale = savedScale;

  // --- data -------------------------------------------------------------------------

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
      // Every song now, so the whole event is here if the connection drops (and saved on the
      // device for a reload without the server).
      const key = snap.setlistKey;
      const songs = state.items.filter((item) => item.type === 'song' && item.songId)
        .map(async (item) => [item.id, await loadSong(item)]);
      Promise.all(songs).then((pairs) => {
        if (state.loadedKey !== key) return;
        window.EVENT_CACHE.save({ eventId, setlistKey: key, event: state.event, items: state.items, songs: pairs.filter(([, song]) => song) });
      });
    });
    // Unreachable server: forget the attempt (the next snapshot tries again), keep the data.
    promise.catch(() => { if (state.loading && state.loading.promise === promise) state.loading = null; });
    state.loading = { key: snap.setlistKey, promise };
    return promise;
  }

  function loadSong(item) {
    if (!state.songs.has(item.id)) {
      const promise = api(`/api/events/${eventId}/items/${item.id}/song`)
        .then((res) => (res.ok ? res.body.song : null))
        .catch(() => null);
      state.songs.set(item.id, promise);
      promise.then((song) => { if (!song && state.songs.get(item.id) === promise) state.songs.delete(item.id); }); // retried later
    }
    return state.songs.get(item.id);
  }

  // --- rendering --------------------------------------------------------------------

  function itemTitle(item) {
    if (item.type === 'song') return item.title || t('setlist.songDeleted');
    if (item.type === 'verse') return item.reference || t('setlist.types.verse');
    return item.title || item.who || (item.body ? item.body.split('\n')[0].slice(0, 80) : '') || t(`setlist.types.${item.type}`);
  }

  // "Urmează: …": the same words as the big lyrics' bottom line (window.LIVE.nextText).
  function nextLabel(pos) {
    return window.LIVE.nextText(state.items, pos).text;
  }

  function renderHead() {
    const ev = state.event;
    const status = state.snap.status;
    setTitle('follow.pageTitle', { name: ev.name });
    $('event-name').textContent = ev.name;
    window.EVENT_ABOUT.show(ev);
    $('event-status').className = `pill pill-${status}`;
    $('event-status').textContent = t(`events.status.${status}`);
    slide.style.fontSize = `${state.scale}rem`;
    $('text-smaller').disabled = state.scale <= SCALE.min + 1e-9;
    $('text-larger').disabled = state.scale >= SCALE.max - 1e-9;
  }

  function renderConnection(value) {
    $('connection').dataset.state = value;
    $('connection-text').textContent = t(`live.connection.${value}`);
    $('connection-text').classList.toggle('sr-only', value === 'connected'); // the green dot says it
  }

  function setlistView() {
    return el('ol', { class: 'follow-setlist' }, state.items.map((item) => el('li', null,
      el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
      el('span', { class: 'follow-setlist-title', text: itemTitle(item) }),
      item.type === 'song' && item.displayKey ? el('span', { class: 'muted', text: ` · ${t('options.songKeyShort', { key: window.NOTATION.chord(item.displayKey) })}` }) : null,
      item.type === 'song' && item.who ? el('span', { class: 'muted', text: ` · ${item.who}` }) : null))); // who sings it
  }

  function upNext(pos) {
    return el('p', { class: 'up-next' }, el('strong', { text: nextLabel(pos) }));
  }

  // "Toată cântarea": the whole song in the event's order, read-only (public/arrange-sheet.js).
  $('whole-song').addEventListener('click', () => {
    const item = state.snap && state.items.find((it) => it.id === shownPosition().itemId);
    options.close();
    if (item) window.ARRANGE_SHEET.openForItem(item, { readOnly: true, chords: false, eventId });
  });

  async function renderSlide() {
    const renderId = ++state.renderId;
    const snap = state.snap;
    const status = snap.status;
    $('whole-song').hidden = true;
    $('big-open').hidden = true;
    if (status !== 'live') {
      $('position').textContent = '';
      if (status === 'finished') {
        slide.replaceChildren(el('p', { class: 'live-note', text: t('live.finished') }));
      } else {
        slide.replaceChildren(
          el('p', { class: 'live-note', text: t('live.notStarted') }),
          el('h2', { class: 'follow-setlist-heading', text: t('live.setlistHeading') }),
          state.items.length ? setlistView() : el('p', { class: 'muted', text: t('setlist.empty') }));
      }
      return;
    }
    const pos = shownPosition();
    const item = state.items.find((it) => it.id === pos.itemId);
    if (!item) {
      $('position').textContent = '';
      slide.replaceChildren(el('p', { class: 'muted', text: t('setlist.empty') }));
      return;
    }
    const isSong = item.type === 'song' && Boolean(item.songId);
    $('whole-song').hidden = !isSong;
    $('big-open').hidden = !isSong || (pos === livePos() && Boolean(pos.ended));
    $('position').textContent = t('follow.position', { type: t(`setlist.types.${item.type}`), n: state.items.indexOf(item) + 1, total: state.items.length });
    const nodes = await slideNodes(pos);
    if (renderId !== state.renderId) return; // a newer state arrived meanwhile
    slide.replaceChildren(...nodes);
  }

  // What the slide shows at a position (also its neighbours', while a finger drags it).
  async function slideNodes(pos) {
    const item = state.items.find((it) => it.id === pos.itemId);
    const head = el('header', { class: 'slide-head' },
      el('div', { class: 'slide-title' },
        el('h1', { text: itemTitle(item) }),
        item.type === 'song' && item.displayKey ? el('span', { class: 'key-badge key-start' }, ...window.PAGE.keyMark(item.displayKey, 'rehearse.key')) : null),
      // "Notă pentru echipă" (any item): for the team, never on the projector
      item.teamNote ? el('div', { class: 'team-note', role: 'note' }, el('span', { class: 'ro-label', text: t('rehearse.teamNote') }), el('p', { text: item.teamNote })) : null);

    // "■ Sfârșit" on the live position (followed, not while scrolling on one's own): the item
    // is over; what comes next.
    if (pos === livePos() && pos.ended) {
      return [head, el('p', { class: 'live-note item-ended', text: t(item.type === 'song' ? 'follow.songEnded' : 'follow.itemEnded') }), upNext(pos)];
    }

    if (item.type !== 'song' || !item.songId) {
      const body = [];
      if (item.type === 'song') body.push(el('p', { class: 'muted', text: t('setlist.songDeletedHint') }));
      if (item.type === 'video' && item.url) body.push(el('p', { class: 'muted video-url', text: item.url }));
      if (item.body) body.push(el('p', { class: 'lyrics slide-body', text: item.body }));
      return [head, ...body, upNext(pos)];
    }

    const song = await loadSong(item);
    const entry = song && song.arrangement[pos.step];
    const sectionIndex = entry ? song.sections.findIndex((s) => s.id === entry.sectionId) : -1;
    if (sectionIndex < 0) return [head, el('p', { class: 'message error', text: t('common.networkError') }), upNext(pos)];
    const labels = window.SECTIONS.sectionLabels(song.sections, t);
    return [head,
      el('div', { class: 'slide-sections follow-section' },
        window.SONG_RENDER.sectionsView([song.sections[sectionIndex]], { textOnly: true, headingLevel: 2, labels: [labels[sectionIndex]] })),
      upNext(pos)];
  }

  // --- whom this phone follows (split mode) ------------------------------------------------
  const SOURCE_KEY = 'wa_follow_source';
  state.source = stored(SOURCE_KEY) === 'worship' ? 'worship' : 'projector';
  const split = () => Boolean(state.snap) && state.snap.status === 'live' && state.snap.mode === 'split';
  // The live position this phone follows. Split + "Proiectorul": the projector's, while it
  // shows an item of the shared setlist; on a projector-only item (the team never sees those)
  // it stays where it was. Otherwise the main position (the leader / presenter).
  const followed = { snap: null, source: null, items: null, pos: null, lastProjector: null };
  function livePos() {
    const snap = state.snap;
    if (followed.snap === snap && followed.source === state.source && followed.items === state.items) return followed.pos;
    let pos = snap.worship;
    if (split() && state.source === 'projector') {
      const p = snap.projector;
      // "waiting" (black until a section of a new song is picked) is stored as ended too, but
      // the song has not begun: the team sees where it waits, not "Sfârșitul cântării".
      if (state.items.some((it) => it.id === p.itemId)) followed.lastProjector = { itemId: p.itemId, step: p.step, ended: p.ended && !p.waiting };
      pos = followed.lastProjector || snap.worship;
    }
    Object.assign(followed, { snap, source: state.source, items: state.items, pos });
    return pos;
  }

  const sourceName = (source) => {
    const holder = state.snap.holder;
    if (source === 'worship') return t('follow.sourceTeam');
    return holder && holder.name ? t('follow.sourceProjector', { name: holder.name }) : t('follow.sourceProjectorNobody');
  };
  function renderSource() {
    $('follow-source-row').hidden = !split();
    // The line under the title says it too, so nobody has to open "Aa" to know.
    $('following').textContent = !live() ? '' : (free() ? t('follow.followingFree') : (split() ? t('follow.following', { who: sourceName(state.source) }) : t('follow.followingLive')));
    if (!split()) return;
    for (const b of $('follow-source').querySelectorAll('[data-source]')) {
      b.setAttribute('aria-pressed', String(b.dataset.source === state.source));
      b.textContent = sourceName(b.dataset.source);
    }
  }
  // this phone's way of following: shown while live; a change keeps the place (free) or
  // goes to live (follow)
  function renderMode() {
    $('follow-mode-row').hidden = !live();
    for (const b of $('follow-mode').querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode));
  }
  for (const b of $('follow-mode').querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      if (state.mode === b.dataset.mode) return;
      state.mode = b.dataset.mode;
      store(MODE_KEY, state.mode);
      if (free()) {
        state.away = state.away || { ...livePos() }; // free now: stay where this phone is
        stopReattach();
      } else {
        state.away = null; // follow again: straight to live
        stopReattach();
      }
      render();
    });
  }
  for (const b of $('follow-source').querySelectorAll('[data-source]')) {
    b.addEventListener('click', () => {
      if (state.source === b.dataset.source) return;
      state.source = b.dataset.source;
      store(SOURCE_KEY, state.source);
      if (!free()) state.away = null; // follow mode: straight to the chosen position
      render();
    });
  }

  const live = () => Boolean(state.snap) && state.snap.status === 'live';
  const free = () => live() && state.mode === 'free';
  // What this phone shows: offline its own place, else the person's place, else live.
  const shownPosition = () => state.manual || state.away || livePos();

  function liveLabel() {
    const pos = livePos();
    const item = state.items.find((it) => it.id === pos.itemId);
    if (!item) return '—';
    const entry = item.type === 'song' && item.arrangementResolved ? item.arrangementResolved[pos.step] : null;
    return entry ? `${itemTitle(item)} · ${entry.label}` : itemTitle(item);
  }

  function renderNav() {
    const manual = Boolean(state.manual);
    const online = live() && !manual;
    $('offline-banner').hidden = !manual;
    // Own navigation: always while live (moving away in follow mode detaches this phone).
    $('manual-nav').hidden = !live();
    if (live()) {
      const layout = POS.layoutOf(state.items);
      const pos = shownPosition();
      $('manual-prev').disabled = POS.samePosition(POS.prevPosition(layout, pos), pos);
      $('manual-next').disabled = POS.samePosition(POS.nextPosition(layout, pos), pos);
    }
    // Free: the live bar and the whole setlist; follow: "Revino la live" while away.
    $('live-bar').hidden = !(online && free());
    if (online && free()) {
      $('live-bar-text').textContent = t('follow.liveBar', { label: liveLabel() });
      const at = shownPosition();
      $('go-live').disabled = POS.samePosition(at, livePos());
    }
    $('back-live').hidden = !(online && !free() && state.away);
    $('jump-nav').hidden = !(live() && (free() || manual));
    if (!$('jump-nav').hidden) {
      const current = shownPosition().itemId;
      $('jump-list').replaceChildren(...state.items.map((item) => el('li', null, el('button', {
        type: 'button',
        class: `jump-item${item.id === current ? ' current' : ''}`,
        'aria-current': item.id === current ? 'true' : null,
        onclick: () => jumpTo({ itemId: item.id, step: 0 }),
      },
      el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
      el('span', { class: 'follow-setlist-title', text: itemTitle(item) }),
      item.id === livePos().itemId ? el('span', { class: 'live-badge', text: t('live.liveBadge') }) : null))));
    }
  }

  function render() {
    if (!state.event || !state.snap) return;
    renderHead();
    renderSource();
    renderMode();
    renderNav();
    renderSlide();
    mountProposals();
    big.update(state.snap, state.items);
  }

  // "⤢ Versuri mari" (public/big-lyrics.js) members-style: the shown position, no live
  // commands; ← / → and swipes move only this phone (as on the page); the bar shows in free
  // mode or while detached, with "Revino la live".
  const big = window.BIG_LYRICS.create({
    api, eventId,
    position: () => (live() ? shownPosition() : null),
    commands: { prev: () => moveLocal(-1), next: () => moveLocal(1), goTo: (pos) => { if (live()) jumpTo(pos); } },
    connection: () => (client ? client.connection : 'connecting'),
    loadSong,
    chords: false,
    member: {
      nav: () => {
        const layout = POS.layoutOf(state.items);
        const pos = shownPosition();
        return {
          free: free(),
          show: free() || Boolean(state.away) || Boolean(state.manual),
          away: Boolean(state.away) && !free() && !state.manual,
          canPrev: !POS.samePosition(POS.prevPosition(layout, pos), pos),
          canNext: !POS.samePosition(POS.nextPosition(layout, pos), pos),
        };
      },
      backToLive,
    },
  });
  $('big-open').addEventListener('click', () => { options.close(); big.open(); });
  // A tap on the current section, or key F, opens it too.
  slide.addEventListener('click', (event) => {
    if (!swiped && event.target.closest('.follow-section') && !$('big-open').hidden) big.open();
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('input, textarea, select') || big.isOpen() || options.open) return;
    if (event.key.toLowerCase() === 'f' && !$('big-open').hidden) { event.preventDefault(); big.open(); }
  });

  // "Propune o cântare" (public/proposals-ui.js): once the page has its event.
  let proposals = null;
  function mountProposals() {
    if (proposals || !state.event || window.EVENT_CACHE.offline()) return;
    proposals = window.PROPOSALS_UI.member($('proposals'), { eventId });
  }

  // --- the person's own place ---------------------------------------------------------

  function stopReattach() {
    clearTimeout(state.reattach);
    state.reattach = null;
  }

  // Follow mode: back to live after 30 s without touching the page.
  function armReattach() {
    stopReattach();
    if (free() || !state.away) return;
    state.reattach = setTimeout(backToLive, REATTACH_MS);
  }

  function backToLive() {
    stopReattach();
    if (free()) state.away = { ...livePos() }; // free: go there, stay free
    else state.away = null;
    render();
  }

  function jumpTo(pos) {
    if (state.manual) state.manual = pos;
    else state.away = pos;
    armReattach();
    render();
    window.scrollTo({ top: 0 });
  }

  function moveLocal(step, speed) {
    if (!live()) return;
    const layout = POS.layoutOf(state.items);
    const from = shownPosition();
    const to = step > 0 ? POS.nextPosition(layout, from) : POS.prevPosition(layout, from);
    if (POS.samePosition(to, from)) return;
    slideFrom(step, trackX(), speed); // before the text changes: it comes in from the side it was on
    jumpTo(to);
  }

  // A new snapshot: the event no longer live (the place is dropped), a changed setlist.
  function followSnapshot(previous, snap) {
    if (snap.status !== 'live') {
      state.away = null;
      stopReattach();
    }
  }

  // The person's place no longer exists (the setlist changed): back to live.
  function checkAway() {
    if (state.away && !state.items.some((it) => it.id === state.away.itemId)) {
      state.away = free() ? { ...livePos() } : null;
      stopReattach();
    }
  }

  // Offline for a while: the team member moves on their own (from where the team was).
  function goOffline(offline) {
    if (offline && state.snap && state.snap.status === 'live' && state.event) {
      state.manual = state.manual || { ...livePos() };
    } else if (!offline) {
      return; // manual mode ends with the first snapshot of the new connection
    }
    render();
  }

  function gone() {
    options.close();
    const exit = document.querySelector('.shell-exit');
    if (exit) document.body.prepend(exit); // still the way out
    $('follow').hidden = true;
    $('status').hidden = false;
    $('status').removeAttribute('data-i18n');
    $('status').textContent = t('setlist.notFound');
  }

  // --- screen wake lock -----------------------------------------------------------------

  let wakeLock = null;
  async function keepScreenOn() {
    if (!('wakeLock' in navigator)) {
      if (stored(WAKE_HINT_KEY) !== '1') $('wake-hint').hidden = false;
      return;
    }
    if (document.visibilityState !== 'visible' || (wakeLock && !wakeLock.released)) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
    } catch (err) {
      // Refused (battery saver, not allowed): the screen may dim; nothing else to do.
    }
  }
  // The browser releases the lock when the page is hidden: take it again on return.
  document.addEventListener('visibilitychange', keepScreenOn);
  $('wake-hint-close').addEventListener('click', () => {
    $('wake-hint').hidden = true;
    store(WAKE_HINT_KEY, '1');
  });

  const stillPage = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  // --- controls ---------------------------------------------------------------------

  function setScale(delta) {
    state.scale = Math.round(Math.min(SCALE.max, Math.max(SCALE.min, state.scale + delta)) * 10) / 10;
    store(SCALE_KEY, String(state.scale));
    render();
  }
  $('options-open').addEventListener('click', () => sheet.open());
  $('options-close').addEventListener('click', () => sheet.leave());
  options.addEventListener('click', (event) => { if (event.target === options) sheet.leave(); }); // beside the sheet
  options.addEventListener('cancel', (event) => { event.preventDefault(); sheet.leave(); }); // Esc
  $('manual-prev').addEventListener('click', () => moveLocal(-1));
  $('manual-next').addEventListener('click', () => moveLocal(1));
  $('back-live').addEventListener('click', backToLive);
  $('go-live').addEventListener('click', backToLive);

  // --- the "Aa" sheet under a finger --------------------------------------------------
  // On phones it comes up from the bottom, goes with a finger on its top part and leaves the
  // same way; on wide screens it fades in from "Aa". `gone` is how much of it is away: 0 open,
  // 1 out of sight. options.close() (something else opens) shuts it at once.
  const sheet = (() => {
    const head = $('options-head');
    const phone = window.matchMedia('(max-width: 599px)');
    let gone = 1;
    let motion = null;
    let grab = null; // { id, y, moves }

    function place(value) {
      gone = value;
      const away = Math.min(1, Math.max(0, value));
      const slides = phone.matches && !stillPage.matches;
      options.style.setProperty('--shown', String(1 - away));
      options.style.opacity = slides ? '' : String(1 - away);
      options.style.transform = !value || stillPage.matches ? '' : (slides ? `translateY(${value * 100}%)` : `translateY(${-12 * away}px)`);
    }
    function halt() {
      const speed = motion ? motion.velocity() : 0;
      if (motion) motion.stop();
      motion = null;
      return speed;
    }
    function go(to, speed = halt()) {
      halt();
      motion = window.SPRING.to({ from: gone, to, velocity: speed, response: 0.3, rest: 0.003,
        onMove: (value) => { if (to && value >= 1) options.close(); else place(value); },
        onRest: () => { motion = null; if (to) options.close(); } });
    }
    options.addEventListener('close', () => { halt(); grab = null; gone = 1; });

    head.addEventListener('pointerdown', (event) => {
      if (!phone.matches || stillPage.matches || grab || event.target.closest('button')) return;
      halt(); // also while it comes or leaves: taken from where it is
      grab = { id: event.pointerId, y: event.clientY - gone * options.offsetHeight, moves: [{ v: event.clientY, at: event.timeStamp }] };
      head.setPointerCapture(event.pointerId);
    });
    head.addEventListener('pointermove', (event) => {
      if (!grab || grab.id !== event.pointerId) return;
      grab.moves = window.SPRING.recent(grab.moves, event.timeStamp);
      grab.moves.push({ v: event.clientY, at: event.timeStamp });
      const height = options.offsetHeight;
      const y = event.clientY - grab.y;
      place((y < 0 ? window.SPRING.rubber(y, 80) : y) / height); // above its place it gives a little
    });
    const release = (event) => {
      if (!grab || grab.id !== event.pointerId) return;
      const speed = event.type === 'pointercancel' ? 0 : window.SPRING.speedOf(grab.moves, event.timeStamp);
      const height = options.offsetHeight;
      grab = null;
      go(event.type !== 'pointercancel' && gone * height + window.SPRING.project(speed) > height / 2 ? 1 : 0, speed / height);
    };
    head.addEventListener('pointerup', release);
    head.addEventListener('pointercancel', release);

    return {
      open() {
        if (!options.open) { place(1); options.showModal(); }
        go(0);
      },
      leave() { if (options.open) go(1); },
    };
  })();

  // --- the slide under a finger -------------------------------------------------------
  // A horizontal drag moves the slide with the finger, the previous / next one beside it
  // (.slide-peek). Let go, and where it would come to rest by itself decides: past SWIPE_PX
  // this phone moves on (a slow drag that far, or a quick flick); short of it, or thrown back,
  // it stays. The place changes at once and the slide goes on from where the finger left it,
  // at the finger's speed (public/spring.js); a finger can stop and take it at any moment.

  const SWIPE_PX = 60;
  const START_PX = 10; // less than this is a tap (or a vertical scroll)
  let press = null; // a finger on the slide: { id, x, y, held, drag: null | { from, left, right, moves } }
  let swiped = false; // the click after a drag is not a tap
  let offset = 0; // how far the track is moved now
  let motion = null; // the spring that brings it back to 0

  const trackX = () => offset;
  function moveTrack(x) {
    offset = x;
    track.style.transform = x ? `translateX(${x}px)` : '';
  }
  // Stops the slide where it is; returns the speed it had.
  function halt() {
    const speed = motion ? motion.velocity() : 0;
    if (motion) motion.stop();
    motion = null;
    return speed;
  }

  function neighbours() {
    const layout = POS.layoutOf(state.items);
    const at = shownPosition();
    const real = (to) => (POS.samePosition(to, at) ? null : to);
    return { left: real(POS.prevPosition(layout, at)), right: real(POS.nextPosition(layout, at)) };
  }

  function dropPeeks() {
    for (const node of track.querySelectorAll('.slide-peek')) node.remove();
  }

  function peek(side, nodes) {
    const old = track.querySelector(`.slide-peek-${side}`);
    if (old) old.remove();
    track.append(el('div', { class: `rehearse-slide slide-peek slide-peek-${side}`, 'aria-hidden': 'true', style: `font-size: ${state.scale}rem` }, nodes));
  }

  function showPeeks({ left, right }) {
    dropPeeks();
    for (const [side, pos] of [['left', left], ['right', right]]) {
      if (pos) slideNodes(pos).then((nodes) => { if (press && press.drag) peek(side, nodes); });
    }
  }

  function glide(speed = 0) {
    halt();
    motion = window.SPRING.to({ from: offset, to: 0, velocity: speed, onMove: moveTrack, onRest: rest });
  }

  function rest() {
    halt();
    moveTrack(0);
    dropPeeks();
  }

  // The place is about to move by `step`: what shows now goes beside the new slide, which
  // starts where its neighbour was (x: how far the track is moved now) and glides in.
  // speed: the finger's; without one (← / →) it keeps the speed it was already moving at.
  function slideFrom(step, x, speed) {
    const before = halt();
    if (big.isOpen()) { rest(); return; }
    if (stillPage.matches) { // less motion: the new text fades in, nothing slides
      rest();
      slide.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
      return;
    }
    const leaving = [...slide.cloneNode(true).childNodes];
    dropPeeks();
    peek(step > 0 ? 'left' : 'right', leaving);
    moveTrack(x + step * track.clientWidth);
    glide(speed === undefined ? before : speed);
  }

  function endPress(event, cancelled) {
    if (!press || press.id !== event.pointerId) return;
    const { drag, held } = press;
    press = null;
    if (!drag) {
      if (held) glide(); // only stopped, not dragged: it goes on
      return;
    }
    const speed = cancelled ? 0 : window.SPRING.speedOf(drag.moves, event.timeStamp);
    const side = offset < 0 ? -1 : 1; // -1: towards the next one
    const goes = (offset + window.SPRING.project(speed)) * side >= SWIPE_PX;
    if (!cancelled && goes && (side < 0 ? drag.right : drag.left)) moveLocal(-side, speed);
    else if (stillPage.matches) rest();
    else glide(speed);
  }

  track.addEventListener('pointerdown', (event) => {
    swiped = false;
    if (event.pointerType === 'mouse' || press || !live()) return;
    const held = Math.abs(offset) > START_PX; // still on its way: the finger stops it there
    if (held) { halt(); swiped = true; track.setPointerCapture(event.pointerId); } // maybe on a neighbour, which goes away
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, held, drag: null };
  });
  track.addEventListener('pointermove', (event) => {
    if (!press || press.id !== event.pointerId) return;
    if (!press.drag) {
      const dx = event.clientX - press.x;
      if (Math.abs(dx) < START_PX || Math.abs(dx) <= Math.abs(event.clientY - press.y)) return;
      halt();
      press.drag = { from: event.clientX - offset, // still gliding: taken from where it is
        ...neighbours(), moves: [] };
      swiped = true;
      track.setPointerCapture(event.pointerId);
      showPeeks(press.drag);
    }
    const { drag } = press;
    drag.moves = window.SPRING.recent(drag.moves, event.timeStamp);
    drag.moves.push({ v: event.clientX, at: event.timeStamp });
    let x = event.clientX - drag.from;
    if (x > 0 ? !drag.left : !drag.right) x = window.SPRING.rubber(x, track.clientWidth); // nothing there
    moveTrack(x);
  });
  track.addEventListener('pointerup', (event) => endPress(event, false));
  track.addEventListener('pointercancel', (event) => endPress(event, true));
  // Any touch on the page while away restarts the 30 s (reading is not idling).
  document.addEventListener('pointerdown', () => { if (state.away && !free()) armReattach(); });
  $('text-smaller').addEventListener('click', () => setScale(-SCALE.step));
  $('text-larger').addEventListener('click', () => setScale(SCALE.step));

  document.addEventListener('notation:change', () => render());

  document.addEventListener('i18n:change', () => {
    if (!state.snap) return;
    renderConnection(client ? client.connection : 'connecting');
    const key = state.loadedKey;
    state.loadedKey = null; // labels come from the server in the page language
    syncSetlist(state.snap).catch(() => { state.loadedKey = key; }).then(render); // offline: old labels
  });

  // --- start ------------------------------------------------------------------------

  // Loaded without the server (the installed app reloaded offline): the event saved on this
  // device, in manual mode at once.
  async function cachedStart() {
    if (!window.EVENT_CACHE.offline()) return null;
    const record = await window.EVENT_CACHE.load(eventId);
    if (!record || !record.snap || !record.event || !record.items) return null;
    state.event = record.event;
    state.items = record.items;
    state.songs = new Map((record.songs || []).map(([id, song]) => [id, Promise.resolve(song)]));
    state.loadedKey = record.setlistKey;
    return record.snap;
  }

  let client = null;
  function start(initialState) {
    client = window.LIVE.connect({
      eventId,
      initialState,
      onState: (snap) => {
        const previous = state.snap;
        state.snap = snap;
        // While the event is live the "new version" toast waits (public/pwa.js).
        document.documentElement.toggleAttribute('data-pwa-hold', snap.status === 'live');
        if (state.manual && snap !== initialState && state.mode === 'free') state.away = state.manual; // keep the place
        state.manual = null; // back online: follow the team again
        followSnapshot(previous, snap);
        if (!initialState || snap !== initialState) window.EVENT_CACHE.save({ eventId, snap });
        syncSetlist(snap).then(() => {
          if (state.snap !== snap || !state.event) return;
          $('status').hidden = true;
          $('follow').hidden = false;
          const exit = document.querySelector('.shell-exit');
          if (exit && !$('follow-head').contains(exit)) $('follow-head').prepend(exit);
          if (snap === initialState) goOffline(true);
          checkAway();
          render();
        }).catch(() => {}); // server unreachable meanwhile: the next snapshot tries again
      },
      onConnection: renderConnection,
      onGone: gone,
      onLongOffline: goOffline,
    });
  }

  cachedStart().then((snap) => {
    if (!snap && window.EVENT_CACHE.offline()) {
      $('status').removeAttribute('data-i18n');
      $('status').textContent = t('offline.text');
    }
    start(snap || undefined);
  }, () => start(undefined));
  renderConnection('connecting');
  keepScreenOn();
})();
