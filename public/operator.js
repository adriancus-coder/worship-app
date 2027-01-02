'use strict';

// Operator console (/events/:id/operator: the event roles), on the projector PC. Full
// controls, like the leader page: start / end and the projector's holder.
//   the operator holds the projector  the console moves the projector (projector.*); it shows
//                                     where the team is, with "Sari acolo" (W) to bring the
//                                     projector there ("Proiectorul e al tău")
//   someone else holds it             the console moves the ONE main position (worship.*):
//                                     projector and team follow ("Proiectorul e la <name>")
// Additions go where the operator chooses: "Doar pe proiector" (a projector-only item) or
// "În setlist" (shared, the team sees it at once). No approval.
// Like every live page it renders only the server's snapshots (which, for these roles,
// carry every item, projector-only ones included).

(function () {
  const { api, el, setTitle } = window.PAGE;
  const { t } = window.I18N;
  const $ = (id) => document.getElementById(id);
  const eventId = Number(window.location.pathname.split('/')[2]);
  const RESULTS_MAX = 8;

  const state = { removing: null, removingTimer: null, sharing: null, sharingTimer: null, snap: null, event: null, client: null, queue: Promise.resolve(), screens: 0, logoUrl: null, audioId: null };

  // --- helpers ----------------------------------------------------------------------

  const items = () => (state.snap && state.snap.items) || [];
  const live = () => Boolean(state.snap) && state.snap.status === 'live';
  const split = () => live() && state.snap.mode === 'split';
  // This console holds the projector: its moves are the projector's; otherwise (someone else
  // holds it) they reach the team only, and the sources are theirs.
  const holdsIt = () => split() && Boolean(state.me && state.snap.holder && state.snap.holder.userId === state.me.user.id);

  // Where the projector is: its own position when separate, else the main one.
  function projectorPos() {
    const snap = state.snap;
    return snap.mode === 'split'
      ? { itemId: snap.projector.itemId, step: snap.projector.step, ended: snap.projector.ended }
      : snap.worship;
  }

  // Moves from this page: the projector when it is the operator's, the main position
  // otherwise. A projector-only item can only be shown on its own: choosing it asks for the
  // projector first (shown at once when nobody connected holds it; else the request is sent).
  async function goto(item, step) {
    if (holdsIt()) return send('projector.goto', { itemId: item.id, step });
    if (item.scope === 'projector') {
      const reply = await send('projector.request');
      return reply.ok && !reply.handover ? send('projector.goto', { itemId: item.id, step }) : reply;
    }
    return send('worship.goto', { itemId: item.id, step });
  }
  const move = (dir) => send(holdsIt() ? `projector.${dir}` : `worship.${dir}`);
  // End of the item: the projector's when this console holds it, else the team's.
  const endItem = () => send('worship.endItem', holdsIt() ? { target: 'projector' } : undefined);

  function itemTitle(item) {
    if (!item) return '';
    if (item.type === 'song') return item.title || t('setlist.songDeleted');
    if (item.type === 'verse') return item.reference || t('setlist.types.verse');
    return item.title || item.who || (item.body ? item.body.split('\n')[0].slice(0, 80) : '') || t(`setlist.types.${item.type}`);
  }

  // The first line of a verse's / an announcement's text (the step buttons show it).
  const bodyLine = (item) => (['verse', 'announcement'].includes(item.type)
    ? (String(item.body || '').split('\n').map((line) => line.trim()).find(Boolean) || '')
    : '');

  const stepsOf = (item) => (item && item.type === 'song' && item.songId && item.arrangementResolved && item.arrangementResolved.length
    ? item.arrangementResolved
    : null);

  function positionLabel(pos) {
    const item = items().find((it) => it.id === pos.itemId);
    if (!item) return '—';
    const steps = stepsOf(item);
    return steps && steps[pos.step] ? `${itemTitle(item)} · ${steps[pos.step].label}` : itemTitle(item);
  }

  // The tag of an operator item.
  const tagOf = (item) => (item.scope === 'projector' ? 'projectorOnly' : null);

  function nextPos(pos) {
    const list = items();
    const i = list.findIndex((it) => it.id === pos.itemId);
    if (i < 0) return null;
    if (pos.ended) return i + 1 < list.length ? { itemId: list[i + 1].id, step: 0 } : null; // after "Sfârșit"
    const steps = stepsOf(list[i]);
    if (steps && pos.step + 1 < steps.length) return { itemId: pos.itemId, step: pos.step + 1 };
    return i + 1 < list.length ? { itemId: list[i + 1].id, step: 0 } : null;
  }

  function message(id, text, kind) {
    $(id).className = `message${kind ? ` ${kind}` : ''}`;
    $(id).textContent = text || '';
  }

  function errorText(reply) {
    const key = `live.errors.${reply.code}`;
    const text = t(key);
    return text === key ? reply.error || t('live.errors.internal') : text;
  }

  // Commands go one after another. A stale version (someone moved meanwhile) is retried once
  // against the new state, except for moves of the main position (a second "next" would skip
  // a section the other page just moved to).
  function send(type, extra) {
    state.queue = state.queue.then(async () => {
      let reply = await state.client.command(type, extra);
      if (!reply.ok && reply.code === 'stale' && !type.startsWith('worship.')) reply = await state.client.command(type, extra);
      message('op-message', reply.ok ? '' : errorText(reply), reply.ok ? null : 'error');
      return reply;
    });
    return state.queue;
  }

  // --- rendering --------------------------------------------------------------------

  // "Proiectorul e al tău" (this console holds it) / "Proiectorul e la <name>" (someone else
  // does) / "Nimeni nu ține proiectorul"; data-mode: split / together / nobody / notLive.
  function renderBanner() {
    const holder = live() && state.snap.holder;
    const mode = !live() ? 'notLive' : (holdsIt() ? 'split' : (holder ? 'together' : 'nobody'));
    const name = holder ? `${holder.name || t('live.modes.someone')} (${window.PAGE.roleName(holder.role)})` : t('live.modes.nobody');
    $('mode-banner').dataset.mode = mode;
    $('mode-title').textContent = t(`operator.banner.${mode}`, { name });
    $('mode-detail').textContent = t(`operator.banner.${mode}Detail`, { name });
  }

  function renderConnection(value) {
    $('connection').dataset.state = value;
    $('connection-text').textContent = t(`live.connection.${value}`);
  }

  function renderHead() {
    setTitle('operator.pageTitle', { name: state.event.name });
    $('event-name').textContent = state.event.name;
    window.EVENT_ABOUT.show(state.event);
    const status = state.snap.status;
    $('start-button').hidden = status !== 'planned';
    $('end-button').hidden = status !== 'live';
    modes.update(state.snap);
    // Separate: where the team is, and "Sari acolo" (the projector goes there, W).
    $('cross').hidden = !split();
    if (split()) {
      $('cross-text').textContent = t('live.modes.teamAt', { label: positionLabel(state.snap.worship) });
      const pos = projectorPos();
      $('cross-jump').disabled = pos.itemId === state.snap.worship.itemId && pos.step === state.snap.worship.step;
    }
    $('op-screens').textContent = state.screens === 1 ? t('live.projector.screensOne') : t('live.projector.screens', { n: state.screens });
    liveClock.update(state.snap, live() ? projectorPos() : null);
  }

  // The time and "Live de hh:mm" / "pe elementul curent de mm:ss" (the item this console drives).
  const liveClock = window.LIVE_CLOCK.create($('live-clock'), { t });

  function renderList() {
    const enabled = live();
    const pos = live() ? projectorPos() : { itemId: null };
    const worship = live() ? state.snap.worship : { itemId: null };
    const list = items();
    $('op-list').replaceChildren(...list.map((item, i) => {
      const tag = tagOf(item);
      const onProjector = item.id === pos.itemId;
      const canArrange = enabled && arrangeable(item);
      const goThere = () => goto(item, 0);
      const main = el('button', {
        type: 'button',
        class: `op-item${onProjector ? ' on-projector' : ''}${item.id === worship.itemId ? ' at-worship' : ''}${item.scope === 'projector' ? ' projector-only' : ''}`,
        'aria-current': onProjector ? 'step' : null,
        'aria-keyshortcuts': canArrange ? 'Shift+Enter' : null,
        disabled: !enabled,
      },
      el('span', { class: 'item-number', text: String(i + 1) }),
      // Top row: the type, and the status badges at the top right (they wrap, never clip);
      // the title below at the full width.
      el('span', { class: 'item-text' },
        el('span', { class: 'op-item-top' },
          el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
          // "DOAR PROIECTOR" is a button: a tap offers "Pune în setlist", the next one puts the
          // song into the team's Program (live: operator.shareItem; before: POST items/:id/share)
          tag === 'projectorOnly' && state.snap.status !== 'finished' ? el('button', {
            type: 'button', class: `op-tag tag-${tag} op-tag-button${state.sharing === item.id ? ' is-asking' : ''}`,
            'aria-label': t(state.sharing === item.id ? 'operator.tags.shareNow' : 'operator.tags.shareLabel', { title: itemTitle(item) }),
            onclick: (event) => {
              event.stopPropagation();
              if (state.sharing !== item.id) {
                state.sharing = item.id;
                clearTimeout(state.sharingTimer);
                state.sharingTimer = setTimeout(() => { if (state.sharing === item.id) { state.sharing = null; render(); } }, 6000);
                render();
                return;
              }
              state.sharing = null;
              if (live()) send('operator.shareItem', { itemId: item.id });
              else api(`/api/events/${eventId}/items/${item.id}/share`, { method: 'POST' }).catch(() => null);
            },
          }, el('span', { text: t(state.sharing === item.id ? 'operator.tags.shareAsk' : 'operator.tags.projectorOnly') })) : null,
          tag && tag !== 'projectorOnly' ? el('span', { class: `op-tag tag-${tag}`, text: t(`operator.tags.${tag}`) }) : null,
          item.type === 'song' && item.song && (item.song.audioMediaId || item.song.audioUrl) ? el('span', { class: 'op-tag tag-audio', text: t('operator.tags.audio') }) : null,
          el('span', { class: 'op-markers' },
            onProjector ? el('span', { class: 'marker projector', text: t('operator.onProjector') }) : null,
            item.id === worship.itemId ? el('span', { class: 'marker worship', text: t('operator.worship') }) : null)),
        item.type === 'song' && item.displayKey ? el('span', { class: 'item-key' }, ...window.PAGE.keyMark(item.displayKey)) : null,
        el('span', { class: 'item-title', text: itemTitle(item) }),
        item.who && item.title ? el('span', { class: 'item-sub', text: item.who }) : null)); // "Cine cântă" / the Sunday school's mark
      // Short tap: go there (projector, or the main position together); long press (or
      // "Aranjează"): the arrange sheet.
      window.PRESS.bind(main, { tap: goThere, hold: canArrange ? () => arrange(item, goThere) : null });
      // the tick, as on the live page: the projector's 70 % rule fills it, a tap sets or clears
      // it by hand (item.mark); it carries the number until ticked. Projector-only items (not
      // in the team's Program) keep a plain number.
      const done = Boolean(state.snap.shown && state.snap.shown[item.id] && state.snap.shown[item.id].done);
      // the tick on every row; a projector-only item's in the accent colour (not the team's)
      const tick = el('button', {
        type: 'button', class: `item-done-toggle${done ? ' item-done' : ''}${item.scope === 'projector' ? ' is-projector' : ''}`, 'aria-pressed': String(done),
        'aria-label': t(done ? 'live.markUnsung' : 'live.markSung', { title: itemTitle(item) }), disabled: !enabled,
        onclick: () => send('item.mark', { itemId: item.id, done: !done }),
      }, el('span', { class: 'item-done-number', 'aria-hidden': 'true', text: done ? '' : String(i + 1) }));
      // ✕ on every row takes the item out (live: operator.removeItem; before the start: DELETE
      // items/:id/console), unless the event is over. A shared item (the team's Program) asks
      // once: the first tap turns the ✕ into "Scoate?", the second removes.
      const canRemove = state.snap.status !== 'finished';
      const asking = state.removing === item.id;
      return el('li', { class: `${canArrange ? 'has-arrange' : ''}${canRemove ? ' has-remove' : ''}`.trim() || null }, tick, main, canArrange ? el('button', {
        type: 'button', class: 'secondary item-arrange', 'data-icon': 'edit', title: t('arrange.button'),
        'aria-label': t('arrange.buttonLabel', { title: itemTitle(item) }), onclick: () => arrange(item, goThere),
      }, el('span', { text: t('arrange.button') })) : null,
      canRemove ? el('button', {
        type: 'button', class: `secondary item-remove${asking ? ' is-asking' : ' icon-button'}`, 'aria-label': t(item.scope === 'projector' ? 'operator.tags.removeLabel' : 'operator.tags.removeSetlistLabel', { title: itemTitle(item) }),
        onclick: () => {
          if (item.scope !== 'projector' && !asking) {
            state.removing = item.id; // ask once
            clearTimeout(state.removingTimer);
            state.removingTimer = setTimeout(() => { if (state.removing === item.id) { state.removing = null; render(); } }, 5000);
            render();
            return;
          }
          state.removing = null;
          if (live()) send('operator.removeItem', { itemId: item.id });
          else api(`/api/events/${eventId}/items/${item.id}/console`, { method: 'DELETE' }).catch(() => null);
        },
      }, asking ? el('span', { text: t('operator.removeAsk') }) : el('span', { 'aria-hidden': 'true', text: '✕' })) : null);
    }));
    if (!list.length) $('op-list').replaceChildren(el('li', { class: 'muted', text: t('setlist.empty') }));
    if (enabled && !$('press-hint-live') && list.some(arrangeable)) {
      const node = window.PRESS.hint('live', 'press.hintLive');
      if (node) $('op-list').before(node);
    }
  }

  // --- arranging a song during live (public/arrange-sheet.js) ---------------------------

  // Shared song items (a projector-only addition is not part of the saved setlist).
  const arrangeable = (item) => item && item.type === 'song' && item.songId; // a projector-only song too

  function arrange(item, goTo = null) {
    window.ARRANGE_SHEET.openForItem(item, {
      goTo, eventId, editLyrics: () => lyricsSheet.open(item),
      onApply: async (result) => {
        const out = await window.ARRANGE_SHEET.saveToEvent(state.event.id, item.id, result);
        if (out.error) return message('op-message', out.error, 'error');
        message('op-message', t('arrange.saved'), 'success');
        state.arranged = { itemId: item.id, codes: result.codes.join(' ') };
        render();
      },
    });
  }

  // Once the new order has arrived: where the live position is now, if on that song.
  function arrangedNote() {
    const done = state.arranged;
    if (!done || !live()) return;
    const item = items().find((it) => it.id === done.itemId);
    const steps = stepsOf(item);
    if (!steps || steps.map((x) => x.code).join(' ') !== done.codes) return; // not yet here
    state.arranged = null;
    const pos = projectorPos();
    if (pos.itemId === item.id && steps[pos.step]) message('op-message', t('arrange.moved', { label: `${steps[pos.step].code} · ${steps[pos.step].label}` }), 'success');
  }

  function renderCenter() {
    const enabled = live();
    const pos = live() ? projectorPos() : { itemId: null, step: 0 };
    const worship = live() ? state.snap.worship : { itemId: null, step: 0 };
    const item = items().find((it) => it.id === pos.itemId);
    $('op-item-type').hidden = !item;
    if (item) {
      $('op-item-type').className = `type-badge type-${item.type}`;
      $('op-item-type').textContent = t(`setlist.types.${item.type}`);
    }
    const titleText = item ? itemTitle(item) : t(live() ? 'setlist.empty' : 'operator.notLiveShort');
    state.currentItem = item || null; // for "✎ Versuri"
    state.currentStep = pos.step;
    $('op-edit-lyrics').hidden = !(item && item.type === 'song' && item.songId && enabled);
    if (item) $('op-edit-lyrics').setAttribute('aria-label', t('lyricsEdit.buttonLabel', { title: titleText }));
    $('op-lyrics-edited').hidden = !(item && item.lyricsEdited);
    // the backing track of the song on the projector: the player keeps playing across
    // snapshots (its src changes only with the song)
    const songRow = item && item.type === 'song' && item.song ? item.song : null;
    const audioId = songRow && songRow.audioMediaId ? `file:${songRow.audioMediaId}` : songRow && songRow.audioUrl ? `url:${songRow.audioUrl}` : null;
    if (audioId !== state.audioId) {
      state.audioId = audioId;
      const player = $('op-audio-player');
      player.pause();
      player.hidden = !(audioId && audioId.startsWith('file:'));
      if (player.hidden) player.removeAttribute('src'); else player.src = `/api/media/${songRow.audioMediaId}/file`;
      const link = audioId && audioId.startsWith('url:') ? (songRow.audioUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/) || [])[1] : null;
      $('op-audio-youtube').replaceChildren(...(link ? [window.SONG_AUDIO.youtubeFrame(link, 'op-audio-frame', t('song.audioYoutube'))] : []));
    }
    $('op-audio').hidden = !audioId;
    const startKey = item && item.type === 'song' ? item.displayKey : null;
    $('op-item-key').hidden = !startKey;
    $('op-item-key').replaceChildren(...(startKey ? window.PAGE.keyMark(startKey, 'rehearse.key') : []));
    $('op-item-note').hidden = !(item && item.teamNote);
    $('op-item-note').replaceChildren(...(item && item.teamNote ? [el('span', { class: 'ro-label', text: t('rehearse.teamNote') }), el('p', { text: item.teamNote })] : []));
    $('op-item-title').replaceChildren(item && arrangeable(item) && enabled
      ? el('button', { type: 'button', class: 'title-button', id: 'op-arrange-current', 'aria-label': t('arrange.buttonLabel', { title: titleText }), onclick: () => arrange(item) },
        titleText, el('span', { class: 'title-button-hint', 'data-icon': 'edit', text: t('arrange.button') }))
      : titleText);
    // A verse / an announcement is one step: its reference / title and the first line of its text.
    const steps = stepsOf(item) || (item ? [{ code: '', label: itemTitle(item), firstLine: bodyLine(item) }] : []);
    $('op-steps').replaceChildren(...steps.map((entry, step) => {
      const here = step === pos.step;
      const worshipHere = worship.itemId === item.id && worship.step === step;
      const label = t('live.stepLabel', { n: step + 1, label: entry.label });
      return el('li', null, el('button', {
        type: 'button',
        class: `op-step${here ? ' projector' : ''}${worshipHere ? ' worship' : ''}`,
        'aria-current': here ? 'step' : null,
        'aria-label': entry.firstLine ? `${label}: ${entry.firstLine}` : label,
        title: entry.firstLine || null,
        disabled: !enabled,
        // The step on the projector opens the big lyrics; any other moves there.
        onclick: () => (here && !pos.ended ? big.open() : goto(item, step)),
      },
      el('span', { class: 'step-head' },
        el('span', { class: 'step-code', text: entry.code }),
        el('span', { class: 'step-label', text: entry.label })),
      entry.firstLine ? el('span', { class: 'step-line', text: entry.firstLine }) : null,
      here || worshipHere ? el('span', { class: 'step-badges' },
        here ? el('span', { class: 'marker projector', text: t('operator.onProjector') }) : null,
        worshipHere ? el('span', { class: 'marker worship', text: t('operator.worshipHere') }) : null) : null));
    }));
    $('op-big-open').hidden = !enabled || !item;
    const list = items();
    const index = list.findIndex((it) => it.id === pos.itemId);
    const after = item ? nextPos(pos) : null;
    $('op-prev').disabled = !enabled || !item || (index === 0 && pos.step === 0 && !pos.ended);
    $('op-next').disabled = !enabled || !after;
    $('op-next').textContent = after ? t('live.next', { label: window.LIVE.nextText(list, pos).label }) : t('live.nextEnd');
    // "■ Sfârșit": ends the item on the projector (the one position together); "✓ Terminat"
    // until the next move.
    window.LIVE.renderEndButton($('op-end-item'), { ended: Boolean(pos.ended), hasItem: enabled && Boolean(item) });
    const synced = live() && pos.itemId === worship.itemId && pos.step === worship.step;
    $('op-sync').hidden = !holdsIt();
    $('op-sync').disabled = !holdsIt() || synced;
  }

  function renderSources() {
    const enabled = live() && (!state.snap.holder || holdsIt()); // someone else holds it: theirs
    const source = live() ? state.snap.projector.source : 'content';
    const video = live() ? state.snap.video : null;
    for (const button of document.querySelectorAll('[data-source]')) {
      button.setAttribute('aria-pressed', String(live() && button.dataset.source === source));
      // Video plays the prepared video (it is chosen behind the "⋯").
      const noVideo = button.dataset.source === 'video' && !(video && video.state !== 'none');
      button.disabled = !enabled || noVideo;
    }
  }

  function render() {
    if (!state.event || !state.snap) return;
    renderBanner();
    renderHead();
    $('op-strip').hidden = !live();
    if (live()) window.PROGRAMME_STRIP.render($('op-strip'), { items: items(), currentId: projectorPos().itemId, titleOf: itemTitle, goTo: (item) => goto(item, 0) });
    renderList();
    renderCenter();
    arrangedNote();
    renderSources();
    screenPicker.update(state.snap);
    backgroundButton.update(state.snap);
    // Before the start the projector can be prepared (lib/live.js PREPARE_COMMANDS).
    const planned = state.snap.status === 'planned';
    $('prep-hint').hidden = !planned;
    clockPanel.update({ clock: state.snap.clock, enabled: live() || planned });
    keyPanel.update({ clock: state.snap.songKey, enabled: live() || planned });
    chordsToggle.update({ show: Boolean(state.snap.chords && state.snap.chords.show), enabled: live() || planned });
    projectorSettings.update(state.snap);
    $('op-new-song').disabled = state.snap.status === 'finished';
    addSearch.render(); // its actions follow live()
    videoPanel.setSetlist(items());
    videoPanel.update(state.snap);
    videoPanel.setLocked(!live() && !planned);
    big.update(state.snap, items());
    bridgePanel.update(state.snap);
  }

  // "⤢ Versuri mari" (public/big-lyrics.js): the position this console drives, its commands.
  const big = window.BIG_LYRICS.create({
    api, eventId,
    position: () => (live() ? projectorPos() : null),
    commands: { prev: () => move('prev'), next: () => move('next'), end: endItem, toggleBlack: () => toggleSource('black'), goTo: ({ itemId, step }) => { const item = items().find((it) => it.id === itemId); if (item) goto(item, step); } },
    connection: () => (state.client ? state.client.connection : 'connecting'),
    drivesProjector: split,
    extraStatus: () => modes.statusText(), // the leader's handover request
  });
  $('op-big-open').addEventListener('click', () => big.open());

  function gone() {
    document.body.prepend(...document.querySelectorAll('.shell-exit')); // still the way out
    $('console').hidden = true;
    $('status').hidden = false;
    $('status').removeAttribute('data-i18n');
    $('status').textContent = t('setlist.notFound');
  }

  // --- projector preview, screens, video --------------------------------------------

  const preview = window.PROJECTOR_RENDER.create($('projector-preview'), { videoPlaceholder: true, guide: true });
  const videoPanel = window.VIDEO_PANEL.create($('video-panel'), {
    send, api, t, el,
    bar: $('video-bar'),
    onPrepared: () => projectorSettings.close(), // its bar is in view
    canAddUrl: false, // adding to the media library: owner / leader, on /media
  });
  window.PROJECTOR_WINDOW.setup({ button: $('open-projector'), hint: $('projector-permission'), message: $('projector-message'), api, t });
  // "Pe ce ecrane": which screens show the projection (hidden with fewer than two screens).
  const screenPicker = window.SCREEN_PICKER.create($('screen-picker'), { send, t, el });
  // "Ecrane de traducere": the screens fixed on the translation, their language picked live.
  const translationScreens = window.TRANSLATION_SCREENS.create($('translation-screens'), { t, el, api, canManage: () => Boolean(state.me && window.PAGE.can(state.me, 'screens')) });
  const projectorSettings = window.PROJECTOR_SETTINGS.mount($('projector-settings'), { button: $('projector-settings-button'), note: $('projector-note'), t, el });
  const modes = window.LIVE_MODES.controls($('mode-controls'), { send, t, el, positionLabel });
  window.SHELL.me.then((me) => { if (me) modes.setMe(me.user); state.me = me; translationScreens.refresh(); }); // the handover flow depends on who this page is
  // "✎ Versuri": the song on screen edited now, for this event or for the library (the
  // snapshot carries the items: the console refreshes on its own after a save).
  const lyricsSheet = window.LIVE_LYRICS_EDIT.create({
    api, t, el, eventId,
    canLibrary: () => Boolean(state.me && window.PAGE.can(state.me, 'library')),
    onSaved: (text) => message('op-message', text, 'success'),
  });
  $('op-edit-lyrics').addEventListener('click', () => { if (state.currentItem) lyricsSheet.open(state.currentItem, state.currentStep); });
  const backgroundButton = window.BG_PICKER.liveButton($('bg-live'), { send });
  // The corner clock (clock.set: show / corner / size; key K toggles it).
  const clockPanel = window.CLOCK_PANEL.create($('clock-panel'), { t, el, onChange: (patch) => send('clock.set', patch) });
  // "Gama pe proiector" (key.set: show / corner / size; key G toggles it).
  const keyPanel = window.CLOCK_PANEL.create($('key-panel'), { t, el, kind: 'key', prefix: 'key', onChange: (patch) => send('key.set', patch) });
  // "Acorduri" on the projector (chords.set: the lyrics with their chords above the words; key C).
  const chordsToggle = window.CHORDS_TOGGLE.create($('chords-panel'), { t, el, onChange: (show) => send('chords.set', { show }) });
  // The left column: "Program" | "Adaugă" (the add panel with the search and the proposals),
  // one at a time so the Program has the whole column; the choice is kept on the device.
  const LEFT_KEY = 'wa_op_left';
  const leftTabs = [$('op-tab-program'), $('op-tab-add')];
  const leftTabsControl = window.PAGE.setupTabs(leftTabs, (index) => {
    $('op-list').hidden = index !== 0;
    $('op-add').hidden = index !== 1;
    document.querySelector('.op-setlist').classList.toggle('shows-add', index === 1);
    try { localStorage.setItem(LEFT_KEY, index === 1 ? 'add' : 'program'); } catch (err) { /* this page only */ }
  });
  let storedLeft = null;
  try { storedLeft = localStorage.getItem(LEFT_KEY); } catch (err) { /* default */ }
  leftTabsControl.select(storedLeft === 'add' ? 1 : 0, false);
  // "Propuneri (n)" under the add panel (public/proposals-ui.js); the open ones count on the tab.
  window.PROPOSALS_UI.roles($('proposals'), { eventId, live: () => Boolean(state.snap && state.snap.status === 'live'), position: 'afterCurrent', onCount: (n) => { $('op-add-count').textContent = n ? String(n) : ''; } });
  // The photos of the song list (public/event-photos.js). Before the start their songs are put in
  // on the event page; during the event the operator reads the photo and adds from here.
  window.EVENT_PHOTOS.create($('photos-in'), {
    eventId, say: (text) => message('op-message', text),
    canUse: () => Boolean(state.snap && state.snap.status === 'planned' && state.me && window.PAGE.canEditEvents(state.me)),
    onUse: (photo) => window.location.assign(`/events/${eventId}?photo=${photo.id}`),
  }).load().catch(() => {});
  // The bridge to Sanctuary Voice (stage 8): connect a code, the two switches, revoke,
  // and the "Traducere · <limbă>" projector sources. Additive; hidden features until connected.
  const bridgePanel = window.BRIDGE_PANEL.create($('bridge-panel'), { api, eventId, sendCommand: send, sourcesContainer: $('op-translation-sources'), onStatus: (on) => projectorSettings.setTranslation(on) });
  bridgePanel.load();

  // A song proposal while live: the toast's actions decide it through the API (routes/proposals.js).
  const toast = window.LIVE_MODES.toast($('info-toast'), {
    t, el,
    onProposal: async (action, p) => {
      const url = `/api/events/${eventId}/proposals/${p.id}/${action === 'decline' ? 'decline' : 'add'}`;
      const body = action === 'decline' ? {} : { target: action, position: 'afterCurrent' };
      const res = await api(url, { method: 'POST', body }).catch(() => ({ ok: false, body: {} }));
      if (!res.ok) message('op-message', res.body.error || t('common.networkError'), 'error');
      document.dispatchEvent(new CustomEvent('proposals:changed'));
    },
  });

  function watchProjector(socket) {
    socket.emit('projector:watch', {}, (reply) => {
      if (!reply || !reply.ok) return;
      preview.show(reply.frame);
      state.screens = reply.screens;
      state.logoUrl = reply.logoUrl || null;
      videoPanel.setScreens(reply.screens);
      screenPicker.setScreens(reply.screenList || []);
      projectorSettings.setScreens(reply.screenList || []);
      translationScreens.set(reply.screenList || [], reply.translation);
      if (reply.videoStatus && reply.videoStatus.length) videoPanel.status(reply.videoStatus);
      if (state.event && state.snap) render();
    });
  }

  // --- controls ---------------------------------------------------------------------

  function toggleSource(source) {
    const current = state.snap && state.snap.projector.source;
    send('projector.source', { source: current === source ? 'content' : source });
  }

  for (const button of document.querySelectorAll('[data-source]')) {
    button.addEventListener('click', () => {
      if (button.dataset.source === 'video') send('video.play');
      else send('projector.source', { source: button.dataset.source });
    });
  }
  $('op-prev').addEventListener('click', () => move('prev'));
  $('op-next').addEventListener('click', () => move('next'));
  $('op-end-item').addEventListener('click', endItem);
  $('op-sync').addEventListener('click', () => send('projector.syncToWorship'));
  $('cross-jump').addEventListener('click', () => send('projector.syncToWorship'));
  $('start-button').addEventListener('click', () => send('event.start'));
  $('end-button').addEventListener('click', () => {
    $('end-dialog').returnValue = '';
    $('end-dialog').showModal();
  });
  $('end-dialog').addEventListener('close', () => {
    const choice = $('end-dialog').returnValue;
    if (choice !== 'withdraw' && choice !== 'end') return;
    // Leaving live with Sanctuary Voice's translation running: "Oprești și traducerea?" first
    // (public/sv-panel.js); Esc there leaves the event live as well.
    const svPanel = window.SV_PANEL;
    const asked = svPanel ? svPanel.askBeforeLeaving() : Promise.resolve('none');
    asked.then((answer) => {
      if (answer === 'cancel') return;
      // "Retrage din live": back to planned, this page stays (it shows "Pornește" again)
      if (choice === 'withdraw') return send('event.withdraw');
      return send('event.end').then((reply) => {
        if (!reply || !reply.ok) return;
        if (svPanel) svPanel.leaving();
        window.location.assign('/app');
      });
    });
  });

  document.addEventListener('keydown', (event) => {
    if (!live() || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest('input, textarea, select, dialog')) return;
    if (event.key === ' ' && event.target.closest('button, a')) return; // Space clicks the focused button
    const keys = {
      ArrowRight: () => move('next'),
      ' ': () => move('next'),
      ArrowLeft: () => move('prev'),
      e: () => { if (!$('op-end-item').disabled) endItem(); },
      f: () => big.open(),
      b: () => toggleSource('black'),
      l: () => toggleSource('logo'),
      k: () => clockPanel.toggle(),
      g: () => keyPanel.toggle(),
      c: () => chordsToggle.toggle(),
      w: () => { if (split()) send('projector.syncToWorship'); },
    };
    const action = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action) return;
    event.preventDefault();
    action();
  });

  // The add panel: the shared song search. Library results: "Doar pe proiector" / "În
  // setlist"; resursecrestine.ro results: "Previzualizare", "Importă · Doar pe proiector",
  // "Importă · În setlist". Searching and importing run in the background: the spinner and
  // any error stay in this panel, the live controls never wait for them.
  // Live: the engine adds right after the current item. Before the start, "În setlist" puts
  // Before the start both go through POST items/append, at the end: "În setlist" after the
  // team's Program, "Doar pe proiector" as a projector-only item after it; live: the command.
  async function addSong(target, songId) {
    if (!live()) {
      const res = await api(`/api/events/${eventId}/items/append`, { method: 'POST', body: { songId, scope: target === 'projector' ? 'projector' : 'shared' } }).catch(() => null);
      if (!res || !res.ok) return { error: (res && res.body && res.body.error) || t('common.networkError') };
      return { done: t(target === 'projector' ? 'operator.addedProjectorEnd' : 'operator.addedSetlistEnd') };
    }
    const reply = await send('operator.addItem', { target, item: { type: 'song', songId } });
    if (!reply || !reply.ok) return { error: errorText(reply) };
    return { done: t(target === 'setlist' ? 'operator.addedSetlist' : 'operator.addedProjector') };
  }
  // "+ Cântare nouă": the song editor in a sheet; saving adds the song like an import.
  const newSong = window.LIVE_NEW_SONG.create({ api, t, el, eventId, add: addSong });
  $('op-new-song').addEventListener('click', () => newSong.open());
  const addSearch = window.SONG_SEARCH.create($('add-search'), {
    mode: 'pick',
    prefix: 'add-',
    headingLevel: 4,
    emptyQuery: 'none',
    limit: RESULTS_MAX,
    disabled: () => Boolean(state.snap && state.snap.status === 'finished'),
    createAction: (query) => newSong.open({ title: query }),
    localActions: (song) => [
      // both at any moment: for the team (the Program) or the projector only
      { label: t('operator.addProjector'), icon: 'projector', ariaLabel: `${t('operator.addProjector')}: ${song.title}`, run: () => addSong('projector', song.id) },
      { label: t('operator.addSetlist'), icon: 'plus', primary: true, ariaLabel: `${t('operator.addSetlist')}: ${song.title}`, run: () => addSong('setlist', song.id) },
    ],
    onlineActions: (item) => [
      { label: t('operator.importProjector'), icon: 'projector', ariaLabel: `${t('operator.importProjector')}: ${item.title}`, run: (songId) => addSong('projector', songId) },
      { label: t('operator.importSetlist'), icon: 'import', ariaLabel: `${t('operator.importSetlist')}: ${item.title}`, run: (songId) => addSong('setlist', songId) },
    ],
  });
  addSearch.setOnline(true); // the console is for the event roles, who may import

  document.addEventListener('i18n:change', () => {
    if (!state.snap) return;
    renderConnection(state.client.connection);
    render();
    videoPanel.render();
    projectorSettings.render();
    clockPanel.render();
    keyPanel.render();
    chordsToggle.render();
    liveClock.render();
    // Section labels come from the server in the connection's language: reconnect.
    state.client.socket.disconnect().connect();
  });

  // --- start ------------------------------------------------------------------------

  // Loaded without the server (the installed app reloaded offline): the last snapshot saved
  // on this device, shown read-only until the connection is back.
  async function cachedSnapshot() {
    const record = await window.EVENT_CACHE.load(eventId);
    if (!record || !record.event || !record.snap) return null;
    state.event = record.event;
    return { ...record.snap, items: record.snap.items || record.items || [] };
  }

  (async () => {
    let initialState;
    let res = null;
    if (!window.EVENT_CACHE.offline()) res = await api(`/api/events/${eventId}`).catch(() => null);
    if (res && res.ok) {
      state.event = res.body.event;
      window.EVENT_CACHE.save({ eventId, event: state.event });
    } else if (res && res.status === 404) {
      return gone();
    } else {
      initialState = await cachedSnapshot();
      if (!initialState) {
        $('status').removeAttribute('data-i18n');
        $('status').textContent = t('offline.text');
        return;
      }
    }
    state.client = window.LIVE.connect({
      eventId,
      initialState,
      onState: (snap) => {
        state.snap = snap;
        // While the event is live the "new version" toast waits (public/pwa.js).
        document.documentElement.toggleAttribute('data-pwa-hold', snap.status === 'live');
        if (snap !== initialState) window.EVENT_CACHE.save({ eventId, snap });
        $('status').hidden = true;
        $('console').hidden = false;
        document.querySelector('.op-title').prepend(...document.querySelectorAll('body > .shell-exit')); // one row with the name
        render();
      },
      onPresence: (presence) => {
        if (!state.snap) return;
        state.snap = { ...state.snap, presence };
        modes.update(state.snap); // who can receive the projector
      },
      onConnection: renderConnection,
      onGone: gone,
      onConnect: watchProjector,
    });
    state.client.socket.on('projector:frame', (frame) => preview.show(frame));
    state.client.socket.on('projector:screens', ({ count, screens, translation }) => {
      state.screens = count;
      videoPanel.setScreens(count);
      if (screens) { screenPicker.setScreens(screens); projectorSettings.setScreens(screens); translationScreens.set(screens, translation); }
      if (state.event) renderHead();
    });
    state.client.socket.on('projector:video-status', (status) => videoPanel.status(status));
    state.client.socket.on('live:notice', (n) => { toast.show(n); if (n && n.type === 'proposal') document.dispatchEvent(new CustomEvent('proposals:changed')); if (n && n.type === 'photo') document.dispatchEvent(new CustomEvent('photos:changed')); });
    state.client.socket.on('live:handover', (ev) => { modes.handover(ev); big.update(state.snap, items()); });
    renderConnection('connecting');
  })().catch(() => {
    $('status').textContent = t('common.networkError');
  });
})();
