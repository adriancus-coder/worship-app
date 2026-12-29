'use strict';

// "⤢ Versuri mari": a full-screen lyrics view for whoever leads (the leader live page and
// the operator console). The current section's lyrics, large (auto-fitted like the
// projector); "Toată cântarea" (a tap on the text, or the tool on wide screens) shows the whole song in its
// event order instead, readable and scrolling, and a tap on a section there goes to that
// section (commands.goTo) and back to the large view, as on the home card. Otherwise with the chords ABOVE the lines in the reader's notation ("Doar text" hides
// them), the section label on top and the next section's first line small at the bottom.
// The bottom bar sends the SAME live commands as the page (prev / next / "■ Sfârșit"): the
// projector and the team follow per mode; the view follows live updates too (if the other
// person moves, this moves). Swipe left / right = next / prev; keys ← → Space E B as on the
// page, F / Escape / ✕ close; the bottom bar starts with "✕ Ieși" and the top bar (Doar text ·
// A− · A+ · ✕) never fades: a way out is always visible. A− / A+ scale the fitted size
// (saved). Wake lock while open.
//
//   const big = BIG_LYRICS.create({ api, eventId, position, commands, connection, drivesProjector })
//     position()          -> { itemId, step, ended } this page drives (null: nothing)
//     commands            { prev(), next(), end(), toggleBlack() } (the page's own)
//     connection()        -> the page's connection state; drivesProjector() -> true when the
//                            position is the projector's (the console in split mode)
//     commands.goTo({ itemId, step })  optional: where a tap in "Toată cântarea" sends this
//                            page (the live position, the projector's, or the person's place)
//   big.open()            // from the current step, the button or key F
//   big.update(snap, items)   // on every render: follows live; closed views ignore it
//   big.isOpen()
//
// The team (the follow page) and the home card (public/app.js) open the SAME view members-style:
//   BIG_LYRICS.create({ ..., member: { nav, backToLive } })
//     no live commands: in follow mode it just follows; commands.prev / next move only this
//     person's place (swipe, ← →); nav() -> { free, show, away, canPrev, canNext } decides the bottom
//     bar: "← Înapoi" / "Înainte →" when show (free mode, or detached), plus "Revino la live"
//     when away; keys E / B / Space do nothing.
//   standalone: true      a page with its own place (the home card's programme): no live
//                         snapshot, no status line; position() is that place, the view
//                         behaves as live.
//   chords: false         never with chords, and no "Doar text" (the follow page).
//   loadSong(item)        the page's own song loader (its cache, offline too).

(function () {
  const SCALE_KEY = 'wa_big_scale';
  const TEXT_ONLY_KEY = 'wa_text_only'; // the same choice as the song and follow pages
  const SCALE = { min: 0.6, max: 1.6, step: 0.1 };
  const SWIPE_PX = 50;
  const MIN_FONT = 0.02; // of the box height, like the projector
  const MAX_FONT = 0.14;

  function stored(key, fallback) {
    try {
      const v = window.localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (err) {
      return fallback;
    }
  }
  function store(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (err) {
      // no storage: this session only
    }
  }

  // extraStatus() -> text added to the status line (the handover request / answer), refreshed
  // every second while the view is open.
  // onClose(): after the view closed (the leader goes back to the event page); fullPage() with
  // showFullPage() -> true adds a small "Pagina completă" tool (the leader's way to the page).
  function create({ api, eventId, position, commands, connection, drivesProjector = () => false, extraStatus = () => '', member = null, standalone = false, loadSong: pageLoadSong = null, onClose = null, fullPage = null, compactPage = null, showFullPage = () => false, audio = null, chords = true }) {
    const { el } = window.PAGE;
    const { t } = window.I18N;
    const state = { snap: null, items: [], scale: Number(stored(SCALE_KEY, '1')) || 1, textOnly: !chords || !window.CHORDS.SHOWN || stored(TEXT_ONLY_KEY, '0') === '1', songs: new Map(), setlistKey: null, renderId: 0,
      whole: false }; // "Toată cântarea": the whole song instead of the one section
    let dialog = null;
    let wakeLock = null;

    // A song item ready to render (sections transposed, arrangement resolved), once each.
    function loadSong(item) {
      if (pageLoadSong) return pageLoadSong(item); // the page's own cache (works offline too)
      if (!state.songs.has(item.id)) {
        state.songs.set(item.id, api(`/api/events/${eventId}/items/${item.id}/song`)
          .then((res) => (res.ok ? res.body.song : null)).catch(() => null));
      }
      return state.songs.get(item.id);
    }

    function itemTitle(item) {
      if (item.type === 'song') return item.title || t('setlist.songDeleted');
      if (item.type === 'verse') return item.reference || t('setlist.types.verse');
      return item.title || item.who || (item.body ? item.body.split('\n')[0].slice(0, 80) : '') || t(`setlist.types.${item.type}`);
    }

    // --- the dialog -----------------------------------------------------------------

    const parts = {};
    function build() {
      parts.label = el('p', { class: 'big-label' });
      // "Toată cântarea": the tool (wide screens), or a tap on the text itself (everywhere)
      parts.whole = el('button', { type: 'button', class: 'secondary big-tool big-whole', 'data-icon': 'follow', 'aria-pressed': 'false', onclick: () => setWhole(!state.whole) });
      parts.text = el('div', { class: 'big-text' });
      parts.next = el('p', { class: 'big-next' });
      parts.body = el('div', { class: 'big-body' }, parts.text);
      parts.statusText = el('span', { class: 'big-status-text', role: 'status', 'aria-live': 'polite' });
      parts.extra = el('span', { class: 'big-status-extra', role: 'status', 'aria-live': 'polite' });
      parts.clock = el('span');
      parts.status = el('div', { class: 'big-status' }, parts.statusText, parts.extra, parts.clock);
      // The time and the elapsed time (public/live-clock.js), for the position this view drives.
      parts.liveClock = window.LIVE_CLOCK.create(parts.clock, { t });
      parts.textOnly = el('button', { type: 'button', class: 'secondary big-tool text-only-toggle', hidden: !chords, 'aria-pressed': 'false', onclick: () => setTextOnly(!state.textOnly) });
      parts.smaller = el('button', { type: 'button', class: 'secondary big-tool', text: 'A−', onclick: () => setScale(-SCALE.step) });
      parts.larger = el('button', { type: 'button', class: 'secondary big-tool', text: 'A+', onclick: () => setScale(SCALE.step) });
      parts.full = fullPage ? el('button', { type: 'button', class: 'secondary big-tool big-full', 'data-icon': 'more', hidden: true, onclick: () => fullPage() }) : null;
      // "Listă": the page's compact view (the leader's list with keys and ticks)
      parts.list = compactPage ? el('button', { type: 'button', class: 'secondary big-tool big-list', 'data-icon': 'list', hidden: true, onclick: () => compactPage() }) : null;
      // "▶ Negativ": the page's own player for the song on the projector (audio(): the
      // <audio> with a file, or null), played and paused from here
      parts.audio = audio ? el('button', { type: 'button', class: 'secondary big-tool big-audio', 'data-icon': 'play', hidden: true, onclick: () => { const player = audio(); if (!player) return; if (player.paused) player.play().catch(() => {}); else player.pause(); } }, el('span', { class: 'big-audio-text' })) : null;
      parts.close = el('button', { type: 'button', class: 'secondary big-tool big-close', 'data-icon': 'close', onclick: close });
      // "✕ Ieși" first in the bottom bar too: a way out on every device, no hidden gesture.
      parts.exit = el('button', { type: 'button', class: 'secondary big-exit', 'data-icon': 'close', onclick: close });
      parts.prev = el('button', { type: 'button', class: 'secondary', 'data-icon': 'undo', onclick: () => commands.prev() });
      parts.end = member ? null : el('button', { type: 'button', class: 'secondary end-item', 'aria-keyshortcuts': 'E', onclick: () => commands.end() });
      parts.backLive = member ? el('button', { type: 'button', class: 'secondary big-back-live', 'data-icon': 'jump', onclick: () => member.backToLive() }) : null;
      parts.nextButton = el('button', { type: 'button', class: member ? 'secondary' : null, onclick: () => commands.next() });
      parts.nav = el('div', { class: `big-nav${member ? ' big-nav-member' : ''}`, role: 'group', 'aria-label': t(member ? 'follow.navLabel' : 'live.navLabel') }, parts.exit, parts.prev, parts.end, parts.backLive, parts.nextButton);
      dialog = el('dialog', { class: `big-lyrics${member ? ' big-lyrics-member' : ''}`, 'aria-label': t('big.title') },
        el('div', { class: 'big-top' }, parts.label, el('span', { class: 'big-tools' }, parts.textOnly, parts.smaller, parts.larger, parts.audio, parts.whole, parts.list, parts.full, parts.close)),
        parts.body,
        parts.next,
        standalone ? null : parts.status,
        parts.nav);
      dialog.addEventListener('close', () => { releaseWake(); clearInterval(extraTimer); extraTimer = null; if (onClose) onClose(); });
      dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); }); // Escape
      dialog.addEventListener('keydown', onKey);
      // A horizontal swipe on the text: next / prev. A tap on it: the whole song (and, off a
      // section, back to the one section); a finger that moved is not a tap.
      let swipe = null;
      let moved = false;
      parts.body.addEventListener('pointerdown', (event) => {
        moved = false;
        if (event.pointerType === 'mouse') return;
        swipe = { x: event.clientX, y: event.clientY, id: event.pointerId };
      });
      parts.body.addEventListener('pointerup', (event) => {
        if (!swipe || swipe.id !== event.pointerId) return;
        const dx = event.clientX - swipe.x;
        const dy = event.clientY - swipe.y;
        swipe = null;
        moved = Math.abs(dx) >= 10 || Math.abs(dy) >= 10;
        if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? commands.next : commands.prev)();
      });
      parts.body.addEventListener('click', (event) => {
        if (moved || parts.whole.hidden || event.target.closest('.big-whole-section, a, button')) return;
        setWhole(!state.whole);
      });
      parts.body.addEventListener('pointercancel', () => { swipe = null; });
      window.addEventListener('resize', () => { if (isOpen()) fit(); });
      document.body.append(dialog);
    }

    function onKey(event) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === ' ' && event.target.closest('button')) return; // Space clicks the focused button
      const keys = member
        ? { ArrowRight: commands.next, ArrowLeft: commands.prev, f: close }
        : {
          ArrowRight: commands.next, ' ': commands.next, ArrowLeft: commands.prev,
          e: () => { if (!parts.end.disabled) commands.end(); },
          b: commands.toggleBlack,
          f: close,
        };
      const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    }

    function isOpen() {
      return Boolean(dialog && dialog.open);
    }

    let extraTimer = null;
    function renderExtra() {
      const text = extraStatus() || '';
      if (parts.extra.textContent !== text) parts.extra.textContent = text;
      parts.extra.hidden = !text;
    }

    function open() {
      if (!dialog) build();
      if (dialog.open) return;
      dialog.showModal();
      render();
      keepScreenOn();
      (parts.nextButton.hidden || parts.nextButton.disabled ? parts.exit : parts.nextButton).focus();
      clearInterval(extraTimer);
      if (!standalone) extraTimer = setInterval(renderExtra, 1000);
    }

    function close() {
      if (dialog && dialog.open) dialog.close();
    }

    // --- wake lock -------------------------------------------------------------------

    async function keepScreenOn() {
      if (!('wakeLock' in navigator) || !isOpen() || document.visibilityState !== 'visible' || (wakeLock && !wakeLock.released)) return;
      try {
        wakeLock = await navigator.wakeLock.request('screen');
      } catch (err) {
        // refused: the screen may dim
      }
    }
    function releaseWake() {
      if (wakeLock && !wakeLock.released) wakeLock.release().catch(() => {});
      wakeLock = null;
    }
    document.addEventListener('visibilitychange', () => { if (isOpen()) keepScreenOn(); });

    // "Toată cântarea" on / off: the body switches between the one large section and the
    // whole song (every section once, in the event's order), the view re-renders.
    function setWhole(on) {
      if (state.whole === Boolean(on)) return;
      state.whole = Boolean(on);
      render();
    }

    // --- settings ---------------------------------------------------------------------

    function setScale(delta) {
      state.scale = Math.min(SCALE.max, Math.max(SCALE.min, Math.round((state.scale + delta) * 10) / 10));
      store(SCALE_KEY, String(state.scale));
      scaleNext();
      fit();
      parts.smaller.disabled = state.scale <= SCALE.min + 1e-9;
      parts.larger.disabled = state.scale >= SCALE.max - 1e-9;
    }

    // The next line follows A− / A+ (1.5rem at scale 1).
    function scaleNext() {
      // the bottom line grows a little with A+, never much: the first line of what comes next
      // must stay readable in two rows at most
      parts.next.style.fontSize = `${(1.125 * Math.min(1.2, Math.max(0.85, state.scale))).toFixed(3)}rem`;
    }

    function setTextOnly(value) {
      state.textOnly = value;
      store(TEXT_ONLY_KEY, value ? '1' : '0');
      if (window.TEXT_ONLY) window.TEXT_ONLY.set(value); // the page's other views follow
      render();
    }
    document.addEventListener('textonly:change', (event) => { if (chords && event.detail !== state.textOnly) { state.textOnly = event.detail; render(); } });

    // The largest font size at which the text fits the body, then the user's A−/A+ factor.
    // Text-only lyrics follow the projector's rule (public/lyrics-fit.js): no wrapping while
    // the size stays above 60 % of the maximum, else balanced rows with no short tails.
    function fit() {
      const box = parts.text;
      if (dialog.classList.contains('whole')) {
        // the whole song: a reading size scaled by A− / A+; the body scrolls
        box.style.fontSize = `${Math.round(20 * state.scale)}px`;
        dialog.classList.add('scrolls');
        return;
      }
      const cs = getComputedStyle(parts.body);
      const height = parts.body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const width = parts.body.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (!(height > 0) || !(width > 0)) return;
      let lo = Math.max(8, height * MIN_FONT);
      let hi = Math.max(lo, height * MAX_FONT);
      if (box.querySelector('.big-line') && window.LYRICS_FIT) {
        const plan = window.LYRICS_FIT.fitBox(box, { lineSelector: '.big-line', maxW: width, maxH: height, minSize: lo, maxSize: hi, lineHeight: 1.25 });
        if (state.scale !== 1) {
          // A− / A+: the fitted size scaled; at that size the lines wrap to the width (balanced
          // rows, as the fit does) and the text runs down the body, which scrolls — never cut
          // at the right edge
          const size = Math.max(8, plan.size * state.scale);
          window.LYRICS_FIT.fitBox(box, { lineSelector: '.big-line', maxW: width, maxH: Infinity, minSize: size, maxSize: size, minPct: 100, lineHeight: 1.25 });
        }
        dialog.classList.toggle('scrolls', box.scrollHeight > height + 1);
        return;
      }
      // The chord sheet scrolls on its own (overflow-x: auto), so its overflow is measured too.
      const widest = () => Math.max(box.scrollWidth, ...[...box.querySelectorAll('.chord-sheet')].map((sheet) => sheet.scrollWidth));
      const fits = () => widest() <= width && box.scrollHeight <= height;
      box.style.fontSize = `${hi}px`;
      if (!fits()) {
        for (let i = 0; i < 18 && hi - lo > 0.5; i++) {
          const mid = (lo + hi) / 2;
          box.style.fontSize = `${mid}px`;
          if (fits()) lo = mid;
          else hi = mid;
        }
      } else {
        lo = hi;
      }
      box.style.fontSize = `${Math.max(8, lo * state.scale)}px`;
      dialog.classList.toggle('scrolls', box.scrollHeight > height + 1);
    }

    // --- rendering ---------------------------------------------------------------------

    function update(snap, items) {
      state.snap = snap;
      state.items = items || [];
      if (snap && snap.setlistKey !== state.setlistKey) {
        state.setlistKey = snap.setlistKey;
        state.songs.clear();
      }
      if (isOpen()) render();
    }

    // Connection · mode · in split mode where the other one is (the team when this page
    // drives the projector, the projector otherwise).
    function statusLine() {
      const snap = state.snap;
      const value = connection ? connection() : 'connected';
      // The team: the connection and how this phone follows (follow / free / its own place).
      if (member) {
        const nav = member.nav();
        const key = nav.away ? 'big.memberAway' : (nav.free ? 'big.memberFree' : 'big.memberFollow');
        return { value, conn: t(`live.connection.${value}`), text: t(key) };
      }
      const holder = snap.holder ? `${snap.holder.name || t('live.modes.someone')} (${window.PAGE.roleName(snap.holder.role)})` : t('live.modes.nobody');
      const bits = [t('live.modes.holderIs', { name: holder })];
      if (snap.mode === 'split') {
        const projector = drivesProjector();
        const at = projector ? snap.worship : { itemId: snap.projector.itemId, step: snap.projector.step };
        const item = state.items.find((it) => it.id === at.itemId);
        const label = item ? [itemTitle(item), item.arrangementResolved && item.arrangementResolved[at.step] ? item.arrangementResolved[at.step].label : null].filter(Boolean).join(' · ') : '—';
        bits.push(t(projector ? 'live.modes.teamAt' : 'live.modes.projectorAt', { label }));
      }
      return { value, conn: t(`live.connection.${value}`), text: bits.join(' · ') };
    }

    // The "Negativ" tool follows the page's player: shown while the song on the projector
    // has a file, ▶ or ⏸ by its state.
    let watched = null;
    function renderAudioTool() {
      if (!parts.audio) return;
      const player = audio();
      parts.audio.hidden = !player;
      if (watched !== player) {
        if (watched) for (const type of ['play', 'pause', 'ended']) watched.removeEventListener(type, renderAudioTool);
        watched = player;
        if (player) for (const type of ['play', 'pause', 'ended']) player.addEventListener(type, renderAudioTool);
      }
      if (!player) return;
      const playing = !player.paused;
      parts.audio.dataset.icon = playing ? 'pause' : 'play';
      parts.audio.querySelector('.big-audio-text').textContent = t('big.audio');
      parts.audio.setAttribute('aria-label', t(playing ? 'big.audioPause' : 'big.audioPlay'));
    }

    async function render() {
      if (!isOpen() || (!state.snap && !standalone)) return;
      const renderId = ++state.renderId;
      const snap = state.snap;
      const isLive = standalone || snap.status === 'live';
      const pos = position();
      const item = pos && state.items.find((it) => it.id === pos.itemId);
      parts.textOnly.textContent = t('song.textOnly');
      parts.textOnly.setAttribute('aria-pressed', String(state.textOnly));
      parts.close.setAttribute('aria-label', t('big.close'));
      parts.exit.textContent = t('big.exit');
      if (parts.full) {
        parts.full.hidden = !showFullPage();
        parts.full.textContent = t('big.fullPage');
        parts.full.setAttribute('aria-label', t('big.fullPageLabel'));
      }
      if (parts.list) {
        parts.list.hidden = !showFullPage();
        parts.list.textContent = t('big.listPage');
        parts.list.setAttribute('aria-label', t('big.listPageLabel'));
      }
      parts.whole.textContent = t('big.whole');
      parts.whole.setAttribute('aria-label', t('big.wholeLabel'));
      renderAudioTool();
      parts.whole.setAttribute('aria-pressed', String(state.whole));
      parts.smaller.setAttribute('aria-label', t('big.smaller'));
      parts.larger.setAttribute('aria-label', t('big.larger'));
      parts.smaller.disabled = state.scale <= SCALE.min + 1e-9;
      parts.larger.disabled = state.scale >= SCALE.max - 1e-9;
      parts.prev.textContent = t('live.prev');
      if (!standalone) {
        const { value, conn, text } = statusLine();
        parts.statusText.replaceChildren(el('span', { class: 'big-dot', 'data-state': value, 'aria-hidden': 'true' }), `${conn} · ${text}`);
        renderExtra();
        parts.liveClock.update(snap, pos);
      }
      // The team's bar: own navigation only in free mode or while detached; "Revino la live".
      if (member) {
        const nav = member.nav();
        parts.nav.classList.toggle('big-nav-exit-only', !nav.show);
        parts.prev.hidden = parts.nextButton.hidden = !nav.show;
        parts.backLive.hidden = !nav.away;
        parts.backLive.textContent = t('follow.back');
        parts.prev.disabled = !nav.canPrev;
        parts.nextButton.disabled = !nav.canNext;
        parts.nextButton.textContent = t('follow.offline.next');
      }
      if (!item || !isLive) {
        parts.label.textContent = '';
        parts.text.replaceChildren(el('p', { class: 'big-lines', text: t('setlist.empty') }));
        parts.next.textContent = '';
        parts.prev.disabled = parts.nextButton.disabled = true;
        if (parts.end) parts.end.disabled = true;
        return;
      }
      const index = state.items.indexOf(item);
      const steps = item.type === 'song' && item.songId && item.arrangementResolved ? item.arrangementResolved : null;
      parts.whole.hidden = !steps; // only a song has a whole to show
      const whole = Boolean(steps) && state.whole && !pos.ended;
      dialog.classList.toggle('whole', whole);
      const step = steps ? steps[pos.step] : null;
      const following = state.items[index + 1];
      // The label after this step: the next section, else the next item.
      let after = null;
      if (pos.ended) after = following ? { label: itemTitle(following), item: following } : null;
      else if (steps && pos.step + 1 < steps.length) after = { label: steps[pos.step + 1].label, item, step: pos.step + 1 };
      else after = following ? { label: itemTitle(following), item: following } : null;
      if (!member) {
        parts.prev.disabled = index === 0 && pos.step === 0 && !pos.ended;
        parts.nextButton.disabled = !after;
        parts.nextButton.textContent = after ? t('live.next', { label: window.LIVE.nextText(state.items, pos).label }) : t('live.nextEnd');
        window.LIVE.renderEndButton(parts.end, { ended: Boolean(pos.ended), hasItem: true });
      }
      parts.label.textContent = step ? `${itemTitle(item)} · ${step.label}` : itemTitle(item);

      if (pos.ended) {
        // After "Sfârșit": a small "✓ Terminat" pill, then the NEXT item prepared, large.
        parts.text.replaceChildren(await afterEndView(following, renderId));
        if (renderId !== state.renderId) return;
      } else if (!steps) {
        const lines = String(item.body || '').split('\n');
        parts.text.replaceChildren(el('div', { class: 'big-lines' }, lines.map((line) => el('div', { class: 'lyric-line', text: line || ' ' }))));
      } else if (whole) {
        // The whole song: every section once, in the event's order (first appearance), the
        // one on screen marked; a tap on a section goes there (commands.goTo) and back to
        // the large view. Readable size (A− / A+ scale it), the body scrolls.
        const song = await loadSong(item);
        if (renderId !== state.renderId) return;
        if (!song) {
          parts.text.replaceChildren(el('p', { class: 'big-lines', text: t('common.networkError') }));
        } else {
          const order = []; // section indexes, each once, with the step they first appear at
          song.arrangement.forEach((entry, stepIndex) => {
            const sectionIndex = song.sections.findIndex((x) => x.id === entry.sectionId);
            if (sectionIndex >= 0 && !order.some((o) => o.sectionIndex === sectionIndex)) order.push({ sectionIndex, step: stepIndex });
          });
          const labels = window.SECTIONS.sectionLabels(song.sections, t);
          const current = song.arrangement[pos.step] ? song.sections.findIndex((x) => x.id === song.arrangement[pos.step].sectionId) : -1;
          const views = window.SONG_RENDER.sectionsView(order.map((o) => song.sections[o.sectionIndex]), { textOnly: state.textOnly, headingLevel: 3, labels: order.map((o) => labels[o.sectionIndex]) });
          views.forEach((view, i) => {
            view.classList.add('big-whole-section');
            if (order[i].sectionIndex === current) view.classList.add('is-current');
            view.setAttribute('role', 'button');
            view.setAttribute('tabindex', '0');
            view.setAttribute('aria-label', t('big.wholeGoTo', { label: labels[order[i].sectionIndex] }));
            const go = () => {
              state.whole = false;
              if (commands.goTo) commands.goTo({ itemId: item.id, step: order[i].step });
              else render();
            };
            view.addEventListener('click', go);
            view.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); go(); } });
          });
          parts.text.replaceChildren(el('div', { class: 'big-whole-song' }, ...views));
        }
      } else {
        const song = await loadSong(item);
        if (renderId !== state.renderId) return;
        const entry = song && song.arrangement[pos.step];
        const sectionIndex = entry ? song.sections.findIndex((s) => s.id === entry.sectionId) : -1;
        if (sectionIndex < 0) {
          parts.text.replaceChildren(el('p', { class: 'big-lines', text: t('common.networkError') }));
        } else {
          const view = window.SONG_RENDER.sectionsView([song.sections[sectionIndex]], { textOnly: state.textOnly, headingLevel: 3 });
          const section = view[0];
          section.querySelector('.section-label').remove(); // the label is on top already
          // "Doar text": one node per stored line, so the auto-fit can balance wrapped lines
          // (with chords the columns must stay aligned: those lines never wrap).
          const lyrics = section.querySelector('.lyrics');
          if (lyrics) {
            const block = el('div', { class: 'big-lines big-text-lines' }, lyrics.textContent.split('\n').map((line) => el('div', { class: 'big-line', text: line || ' ' })));
            lyrics.replaceWith(block);
          }
          parts.text.replaceChildren(section);
        }
      }
      // The bottom line: what comes next (window.LIVE.nextText), scaled with A− / A+.
      parts.next.textContent = window.LIVE.nextText(state.items, pos).text;
      scaleNext();
      fit();
    }

    // The item is over: "✓ Terminat", then what comes next ready to sing / read: a song's
    // title, key (reader's notation) and first section at ~70 % of the lyrics size (chords per
    // "Doar text"); a verse / announcement's reference or title and text; at the end of the
    // programme "Sfârșitul programului". The projector and the phones keep their own texts.
    async function afterEndView(next, renderId) {
      const pill = el('p', { class: 'big-done' }, el('span', { class: 'pill big-done-pill', 'data-icon': 'check', text: t('live.endItem.done') }));
      const box = el('div', { class: 'big-after' }, pill);
      if (!next) {
        box.append(el('p', { class: 'big-lines big-ended', text: t('live.nextEnd') }));
        return box;
      }
      const head = el('p', { class: 'big-after-title' }, el('span', { class: 'big-after-kicker', text: t('live.upNext') }), ' ', el('strong', { text: itemTitle(next) }));
      box.append(head);
      if (next.type === 'song' && next.songId) {
        if (next.displayKey && window.NOTATION) head.append(' ', el('span', { class: 'key-badge big-after-key', text: t('options.songKeyShort', { key: window.NOTATION.chord(next.displayKey) }) }));
        const song = await loadSong(next);
        if (renderId !== state.renderId) return box;
        const entry = song && song.arrangement[0];
        const sectionIndex = entry ? song.sections.findIndex((s) => s.id === entry.sectionId) : -1;
        if (sectionIndex >= 0) {
          const view = window.SONG_RENDER.sectionsView([song.sections[sectionIndex]], { textOnly: state.textOnly, headingLevel: 3 })[0];
          box.append(el('div', { class: 'big-after-section' }, view));
        }
      } else {
        const lines = String(next.body || '').split('\n').filter((line) => line.trim());
        if (lines.length) box.append(el('div', { class: 'big-after-section big-lines' }, lines.map((line) => el('div', { class: 'lyric-line', text: line }))));
      }
      return box;
    }

    document.addEventListener('notation:change', () => { if (isOpen()) render(); });
    document.addEventListener('i18n:change', () => { if (isOpen()) render(); });

    return { open, close, isOpen, update };
  }

  window.BIG_LYRICS = { create };
})();
