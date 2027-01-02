'use strict';

// Event page: /events/:id. Until the event starts, who has the 'events' right edits it right
// here (Adrian, 2 Jan 2027: no separate "Pregătește"); once it is live or over the page reads
// only, and "⋯ → Editează programul" opens the same page editing (/events/:id/edit).
// The setlist lives in `state.items`; the list and the detail pane are re-rendered from it.
// Changes are saved explicitly. Unsaved changes are protected three ways: beforeunload
// (desktop), an in-app dialog on internal links (iPhone/iPad Safari and Edge never show the
// beforeunload prompt) and a local draft backup restored on the next visit.

(function () {
  const { api, el, can, seesAll, liveEntryRole, canEdit: canEditLibrary, canEditEvents: canEdit, setTitle, formatDate, backLink, keepFrom } = window.PAGE;
  const { t } = window.I18N;

  const [, , eventId, editSegment] = window.location.pathname.split('/');
  const $ = (id) => document.getElementById(id);
  const status = $('status');
  const itemsList = $('items');
  const detail = $('detail');
  const detailHome = $('detail-home');
  const saveButton = $('save-button');
  const saveState = $('save-state');
  const actionMessage = $('action-message');
  const wide = window.matchMedia('(min-width: 900px)');

  const state = {
    me: null,
    editing: false,
    event: null,
    today: null,
    items: [], // { key, type, songId, title, body, reference, url, durationMin, song, songDeleted }
    saved: '', // JSON of the last saved items, for the "unsaved changes" check
    selected: -1,
    saving: false,
    lastSaveError: null,
    songCache: new Map(), // songCacheKey(item) -> song with sections (or 'loading' / 'error')
    media: null, // the media library (videos), loaded for editors
  };
  let nextKey = 1;

  // --- helpers ----------------------------------------------------------------

  // A song edited for this event only (during the service) is shown, ordered and arranged by
  // its own text, not the library's.
  const songCacheKey = (item) => (item.lyricsEdited ? `item:${item.id}` : item.songId);
  async function loadSong(item) {
    const res = await api(`/api/songs/${item.songId}`);
    if (!res.ok) return 'error';
    const song = res.body.song;
    if (!item.lyricsEdited) return song;
    const own = await api(`/api/events/${state.event.id}/items/${item.id}/${canEdit(state.me) ? 'lyrics' : 'song'}`);
    if (!own.ok) return 'error';
    return { ...song, sections: canEdit(state.me) ? own.body.sections : own.body.song.sections };
  }

  // Custom arrangement to save, or null for the default. Codes that no longer resolve
  // (the song was edited) are dropped so the save is not rejected.
  function arrangementPayload(item) {
    if (item.arrangementIsDefault !== false) return null;
    if (item.songDeleted || !item.songId) return item.arrangement || null;
    const codes = Array.isArray(item.arrangementCodes)
      ? item.arrangementCodes
      : (item.arrangementResolved || []).map((r) => r.code);
    return codes.join(' ') || null;
  }

  function payload(items) {
    return items.map((item) => {
      const { type, songId, mediaId, title, body, reference, url, durationMin } = item;
      const out = {
        id: item.id || null, // saved items keep their id (live mode follows items by id)
        type,
        songId: type === 'song' ? songId : null,
        mediaId: type === 'video' && mediaId ? mediaId : null,
        title: title || '',
        body: body || '',
        reference: reference || '',
        url: url || '',
        who: item.who || '', // "Cine" (sermon / prayer / other)
        durationMin: durationMin === '' || durationMin === null || durationMin === undefined ? null : Number(durationMin),
      };
      // The item's own background (null = inherit, 'none', a media id); videos have none.
      if (type !== 'video') out.background = item.background || null;
      out.teamNote = item.teamNote || ''; // "Notă pentru echipă", on any item
      // Per-event song options (only song items may carry them).
      if (type === 'song') {
        Object.assign(out, {
          transpose: Number(item.transpose) || 0,
          arrangement: arrangementPayload(item),
          referenceUrl: item.referenceUrl || '',
          chords: item.chords !== false, // "Cu acorduri" / "Fără acorduri"
        });
      }
      return out;
    });
  }

  function isDirty() {
    return state.editing && JSON.stringify(payload(state.items)) !== state.saved;
  }

  function fromServer(item) {
    const out = { ...item, key: nextKey++ };
    if (item.type === 'song' && Array.isArray(item.arrangementResolved) && item.songId) {
      out.arrangementCodes = item.arrangementResolved.map((r) => r.code);
    }
    return out;
  }

  function itemTitle(item) {
    if (item.type === 'song') return item.title || t('setlist.songDeleted');
    if (item.type === 'verse') return item.reference || item.title || t('setlist.types.verse');
    return item.title || item.who || (item.body ? item.body.split('\n')[0].slice(0, 80) : '') || t('setlist.untitled'); // the person stands as the title
  }

  function itemSubline(item) {
    const parts = [];
    if (item.type === 'song') {
      if (item.songDeleted) parts.push(t('setlist.songDeleted'));
      else if (item.song) {
        const key = songKeySubline(item);
        if (key && Number(item.transpose)) parts.push(key);
      }
      if (item.song && (item.song.audioMediaId || item.song.audioUrl)) parts.push(t('library.audioTag')); // a backing track
      if (window.CHORDS.SHOWN && item.chords === false) parts.push(t('options.chordsOff').toLowerCase()); // the team sees lyrics only
      if (item.who) parts.push(item.who); // "Cine cântă" (or the Sunday school's mark)
    } else if (item.type === 'verse' && item.body) {
      parts.push(item.body.split('\n')[0].slice(0, 60));
    } else if (item.type === 'video' && item.media) {
      parts.push(t('setlist.mediaFromLibrary'));
    } else if (item.type === 'video' && item.url) {
      try { parts.push(new URL(item.url).hostname); } catch (err) { parts.push(item.url); }
    } else if (item.who && item.title) {
      parts.push(item.who); // "Cine" under the title (alone, it is the title)
    }
    if (item.durationMin) parts.push(t('setlist.minutes', { n: item.durationMin }));
    return parts.join(' · ');
  }

  // The key the song starts in at this event (its own, transposed here), in front of the title.
  function startKey(item) {
    if (item.type !== 'song') return null;
    if (item.song && item.song.key) return window.CHORDS.keyAfter(item.song.key, Number(item.transpose) || 0);
    return item.displayKey || null;
  }
  const keyParts = (item) => (startKey(item) ? window.PAGE.keyMark(startKey(item)) : []);
  // An option changed: the row's key and small line again, in place.
  function refreshRow(row, item) {
    if (!row) return;
    const key = row.querySelector('.item-key');
    if (key) { key.hidden = !startKey(item); key.replaceChildren(...keyParts(item)); }
    const sub = row.querySelector('.item-sub');
    if (sub) sub.textContent = itemSubline(item);
  }

  function countText(n) {
    if (n === 0) return t('events.itemCountZero');
    return n === 1 ? t('events.itemCountOne') : t('events.itemCount', { n });
  }

  function lastSungText(lastSung) {
    if (!lastSung || !state.today) return t('setlist.neverSung');
    const days = Math.round((Date.parse(`${state.today}T00:00:00Z`) - Date.parse(`${lastSung}T00:00:00Z`)) / 86400000);
    const weeks = Math.floor(days / 7);
    if (weeks <= 0) return t('setlist.lastSungThisWeek');
    if (weeks === 1) return t('setlist.lastSungOneWeek');
    return t(weeks >= 20 ? 'setlist.lastSungManyWeeks' : 'setlist.lastSungWeeks', { n: weeks });
  }

  // --- header -------------------------------------------------------------------

  function renderHeader() {
    const ev = state.event;
    setTitle('setlist.pageTitle', { name: ev.name });
    const when = [formatDate(ev.eventDate, state.today && state.today.slice(0, 4)), ev.startTime].filter(Boolean).join(' · ');
    // An event named after its day ("Duminica") says the day twice: the date line is the
    // title then ("Duminică, 18 octombrie · 15:00") and the name is left out.
    const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const namedAfterDay = plain(ev.name) === plain(when.split(',')[0]);
    $('event-name').textContent = namedAfterDay ? when : ev.name;
    $('event-when').textContent = when;
    $('event-when').hidden = namedAfterDay;
    const pill = $('event-status');
    pill.className = `pill pill-${ev.status}`;
    pill.textContent = t(`events.status.${ev.status}`);
    pill.hidden = ev.status === 'planned'; // the usual state says nothing
    const minutes = state.items.reduce((sum, it) => sum + (Number(it.durationMin) || 0), 0);
    const count = countText(state.items.length);
    $('event-counts').textContent = minutes ? t('setlist.summary', { count, minutes }) : count;
    renderNotes(ev);

    const back = backLink();
    $('back-link').href = back.href;
    $('back-text').textContent = back.text;
    $('back-link').title = back.text.replace(/^\W+/, '');
    window.PAGE.linkBack($('back-link'));
    renderActions();
    renderSchoolAdd();
    $('details-button').hidden = !state.editing;
    $('edit-link').hidden = state.editing || !canEdit(state.me);
    $('edit-link').href = keepFrom(`/events/${ev.id}/edit`);
    // "Retrage din live": a live event back to planned without ending it (event roles)
    $('withdraw-button').hidden = !(ev.status === 'live' && can(state.me, 'screens')); // ending is the operator's (and the owner's)
    renderToolsMenu();
  }

  function renderNotes(ev) {
    const lines = window.EVENT_ABOUT.noteLines(ev.notes);
    $('event-notes').hidden = !lines.length;
    $('event-notes').replaceChildren(...lines);
    placeAbout();
  }

  // "Despre eveniment" (the team's answers, the notes) never stands above the Program. Wide:
  // in the details column while no item is open; phones: at the end of the Program.
  // The live pages open the notes from a button (event-about.js).
  function placeAbout() {
    const about = $('event-about');
    const home = wide.matches ? detailHome : document.querySelector('.setlist-scroll');
    if (about.parentElement !== home) { if (wide.matches) home.prepend(about); else home.append(about); }
    const empty = $('event-notes').hidden && $('team-summary').hidden;
    about.hidden = empty || (wide.matches && state.selected >= 0);
  }

  // The secondary tools are the "⋯" menu next to the actions, so the header stays one bar.
  const toolsBox = $('event-tools');
  const moreButton = $('event-more');
  function openTools(open) {
    toolsBox.classList.toggle('open', open);
    moreButton.setAttribute('aria-expanded', String(open));
    if (open) toolsBox.querySelector('button:not([hidden]):not([disabled])')?.focus();
  }
  function renderToolsMenu() {
    const any = [...toolsBox.children].some((b) => !b.hidden);
    moreButton.hidden = !any;
    if (!any) openTools(false);
  }
  moreButton.addEventListener('click', () => openTools(!toolsBox.classList.contains('open')));
  toolsBox.addEventListener('click', (event) => { if (event.target.closest('button')) openTools(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toolsBox.classList.contains('open')) {
      openTools(false);
      moreButton.focus();
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (toolsBox.classList.contains('open') && !toolsBox.contains(event.target) && !moreButton.contains(event.target)) openTools(false);
  });

  // The event's actions: one row, exactly one primary, chosen by the moment.
  //   event roles  live -> "Intră live"; planned -> "Începe programul" for who starts, "Live"
  //                for the others (the programme itself is edited on the page).
  //                The operator's live page is the console.
  //   members      live -> "Urmărește live"; before, nothing (the programme is the page).
  // The live page of each event role (the same mapping as the home card, public/app.js):
  // live page (owner, presenter), big lyrics (leader), console (operator).
  const LIVE_ENTRY = {
    owner: { path: '/live', key: 'home.enterLive' },
    presenter: { path: '/live', key: 'home.enterLive' },
    leader: { path: '/live?view=lyrics', key: 'home.bigLyrics' },
    operator: { path: '/operator', key: 'home.console' },
  };

  function renderActions() {
    const ev = state.event;
    // the rights decide what shows: 'events' edits, 'live' starts / enters; the role the order
    const editor = seesAll(state.me);
    const role = state.me && state.me.user.role;
    const entry = LIVE_ENTRY[liveEntryRole(state.me)] || null;
    const livePage = entry ? keepFrom(`/events/${ev.id}${entry.path}`) : null;
    const follow = { key: 'follow.link', icon: 'follow', href: keepFrom(`/events/${ev.id}/follow`) };
    const actions = [];
    if (!editor) {
      if (ev.status === 'live') actions.push(follow);
    } else {
      // the leader's compact Program (the live page's compact view), straight from here
      const compact = role === 'leader' ? { key: 'live.compactPage', icon: 'list', href: keepFrom(`/events/${ev.id}/live?view=compact`) } : null;
      const soon = state.today && [state.today, dayAfter(state.today)].includes(ev.eventDate);
      if (ev.status === 'live') {
        actions.push(entry ? { key: entry.key, icon: 'play', href: livePage } : follow);
        // The leader lands in the big lyrics; the full live page stays a secondary way in.
        if (role === 'leader') actions.push(compact, { key: 'live.fullPage', icon: 'follow', href: keepFrom(`/events/${ev.id}/live?view=full`) });
      } else {
        // Only the 'screens' right starts (the operator, the owner); the leader and the
        // presenter just enter their live page.
        // "Pornește live" starts the event from here and opens the live page: one step (the
        // live page has nothing to set before the start)
        // "Începe programul" for those who start (the 'screens' right): today / tomorrow it
        // starts the event right here; earlier it opens the live page, where they start it.
        const starter = can(state.me, 'screens');
        const starts = soon && starter;
        const live = !entry ? null : { key: starter ? 'home.startLive' : 'live.link', icon: 'play', href: livePage, run: starts ? () => startLive(livePage) : null, id: starts ? 'event-start' : null };
        actions.push(live, compact);
      }
    }
    const list = actions.filter(Boolean);
    // In the editor "Salvează" (the save bar) is the primary action, unless the moment says
    // live: then the row keeps its "Intră / Pornește live".
    const primary = !state.editing || ['home.enterLive', 'home.startLive'].includes(list[0] && list[0].key);
    // a link to the page (the href stays: open in a new tab, the keyboard); "Pornește live"
    // runs its action instead of following it
    $('event-actions').replaceChildren(...list.map((a, i) => el('a', {
      class: i === 0 && primary ? 'button primary-action' : 'button secondary',
      href: a.href,
      id: a.id || null,
      'data-icon': a.icon,
      text: t(a.key),
      onclick: a.run ? (event) => { if (event.button === 0 && !event.metaKey && !event.ctrlKey) { event.preventDefault(); a.run(); } } : null,
    })));
    $('event-actions').hidden = !list.length;
  }

  // --- "▶ Pornește live" from this page (like the home card, public/app.js) ----------------
  // POST /api/events/:id/start, then the live page; another event live -> a confirmation
  // that ends it first.
  let startTarget = null;
  async function startLive(livePage, endOther = false) {
    const button = $('event-start');
    if (button) button.disabled = true;
    $('action-message').textContent = '';
    if (isDirty()) await save(); // the programme goes live as it stands on the page
    if (isDirty()) { // the save bar says why it was not saved
      if ($('event-start')) $('event-start').disabled = false;
      return;
    }
    try {
      const res = await api(`/api/events/${state.event.id}/start`, { method: 'POST', body: endOther ? { endOther: true } : {} });
      if (res.ok) {
        window.location.assign(livePage);
        return;
      }
      if (res.body.code === 'anotherLive' && !endOther) {
        startTarget = livePage;
        const name = (res.body.live && res.body.live.name) || '';
        $('switch-heading').textContent = t('home.switchHeading', { name });
        $('switch-text').textContent = t('home.switchText', { name, next: state.event.name });
        $('switch-message').textContent = '';
        $('switch-dialog').showModal();
        return;
      }
      ($('switch-dialog').open ? $('switch-message') : $('action-message')).textContent = res.body.error || t('common.networkError');
    } catch (err) {
      $('action-message').textContent = t('common.networkError');
    } finally {
      if ($('event-start')) $('event-start').disabled = false;
    }
  }
  $('switch-yes').addEventListener('click', () => { $('switch-dialog').close(); startLive(startTarget, true); });
  $('switch-cancel').addEventListener('click', () => $('switch-dialog').close());

  function dayAfter(date) {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  // The save pill: shown while there are unsaved changes, while saving, on an error, and
  // for a moment with "Salvat."; hidden otherwise, so the Program has the whole screen.
  let savedTimer = null;
  function renderSaveBar() {
    const bar = $('save-bar');
    const deleteButton = $('delete-button');
    if (deleteButton.hidden !== !state.editing) {
      deleteButton.hidden = !state.editing;
      renderToolsMenu();
    }
    const dirty = state.editing && isDirty();
    const shown = state.editing && (dirty || state.saving || Boolean(state.lastSaveError) || state.justSaved);
    bar.hidden = !shown;
    document.body.classList.toggle('save-bar-shown', shown);
    if (!shown) return;
    bar.classList.toggle('dirty', dirty);
    saveButton.disabled = !dirty || state.saving;
    saveButton.textContent = state.saving ? t('setlist.saving') : t('setlist.save');
    saveState.className = `save-state${state.lastSaveError ? ' error' : ''}`;
    saveState.textContent = state.lastSaveError
      || (dirty ? t('setlist.unsaved') : (state.justSaved ? t('setlist.saved') : ''));
    clearTimeout(savedTimer);
    if (state.justSaved && !dirty && !state.saving && !state.lastSaveError) savedTimer = setTimeout(() => { state.justSaved = false; renderSaveBar(); }, 2500);
  }

  // --- setlist ------------------------------------------------------------------

  function toolButton(action, index, symbol, label, disabled) {
    return el('button', {
      type: 'button',
      class: 'secondary icon-button',
      'data-action': action,
      'data-index': index,
      'aria-label': label,
      disabled,
      onclick: () => onTool(action, index),
    }, el('span', { 'aria-hidden': 'true', text: symbol }));
  }

  // The grip (≡): drag it up or down to move the item (public/drag-list.js); with the
  // keyboard, the arrows move it one place.
  function gripButton(index, title, count) {
    const grip = el('button', {
      type: 'button',
      class: 'secondary icon-button item-grip',
      'data-action': 'grip',
      'data-index': index,
      'aria-label': t('setlist.grip', { title }),
      disabled: count < 2,
      onkeydown: (event) => {
        if (event.key === 'ArrowUp') { event.preventDefault(); move(index, index - 1, 'grip'); }
        else if (event.key === 'ArrowDown') { event.preventDefault(); move(index, index + 1, 'grip'); }
      },
    }, el('span', { 'aria-hidden': 'true', text: '≡' }));
    window.DRAG_LIST.bind(grip, { list: itemsList, index: () => index, onDrop: (from, to) => move(from, to, null) });
    return grip;
  }

  function renderItems() {
    const count = state.items.length;
    $('setlist-empty').hidden = count > 0;
    $('reorder-hint').hidden = !state.editing || count < 2 || state.items.some((it) => it.type === 'song' && it.songId); // with a song the press hint says it
    itemsList.replaceChildren(...state.items.map((item, i) => {
      const title = itemTitle(item);
      const selected = i === state.selected;
      const main = el('button', {
        type: 'button',
        class: 'item-main',
        'aria-expanded': String(selected),
        'aria-controls': 'detail',
        'data-index': i,
        onkeydown: (event) => onItemKey(event, i),
      },
      el('span', { class: 'item-number', 'aria-hidden': 'true', text: String(i + 1) }),
      el('span', { class: 'item-text' },
        el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
        item.type === 'song' ? el('span', { class: 'item-key', hidden: !startKey(item) }, ...keyParts(item)) : null,
        el('span', { class: `item-title${item.songDeleted ? ' deleted' : ''}`, text: title }),
        itemSubline(item) ? el('span', { class: 'item-sub', text: itemSubline(item) }) : null));
      // Short tap selects (the details); a long press arranges a song (public/press.js).
      window.PRESS.bind(main, {
        tap: () => select(selected ? -1 : i),
        hold: state.editing && item.type === 'song' && item.songId ? () => arrangeAt(i) : null,
      });
      const tools = state.editing
        ? el('span', { class: 'item-tools' },
          gripButton(i, title, count),
          toolButton('remove', i, '✕', t('setlist.remove', { title }), false))
        : (schoolMode() && item.who === SCHOOL_WHO && item.id
          ? el('span', { class: 'item-tools' }, toolButton('school-remove', i, '✕', t('setlist.schoolRemove', { title }), false))
          : null);
      return el('li', { class: `setlist-item${selected ? ' selected' : ''}` }, el('div', { class: 'item-row' }, main, tools));
    }));
    placeDetail();
    showPressHint();
  }

  // "Apasă scurt pentru a selecta · Ține apăsat pentru a aranja", once per device, while
  // editing a Program that has a song.
  function showPressHint() {
    if (!state.editing || $('press-hint-editor') || !state.items.some((it) => it.type === 'song' && it.songId)) return;
    const node = window.PRESS.hint('editor', 'press.hintEditor');
    if (node) $('items').before(node); // inside the pane: it scrolls away with the list
  }

  // Long press on a song: select it (its details) and open the arrange sheet.
  function arrangeAt(index) {
    if (state.selected !== index) select(index);
    openArrange(state.items[index]);
  }

  // Narrow screens: the detail opens under the selected item. Wide: in the side pane.
  function placeDetail() {
    placeAbout();
    const li = state.selected >= 0 ? itemsList.children[state.selected] : null;
    if (!wide.matches && li) li.append(detail);
    else if (detail.parentElement !== detailHome) detailHome.append(detail);
  }

  // The console's projector-only songs, under the Program: the team never sees them; ✕
  // takes one out (DELETE items/:id/projector) while the event is not over.
  function renderProjectorItems() {
    const list = state.projectorItems || [];
    $('projector-items').hidden = !list.length;
    if (!list.length) return;
    const canRemove = state.event && state.event.status !== 'finished' && (can(state.me, 'events') || can(state.me, 'live'));
    $('projector-list').replaceChildren(...list.map((item) => {
      const title = item.title || (item.song && item.song.title) || item.reference || t('setlist.untitled');
      return el('li', { class: 'setlist-item projector-only', 'data-item': String(item.id) }, el('div', { class: 'item-row' },
        el('span', { class: 'item-main' },
          el('span', { class: 'item-head' },
            el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
            el('span', { class: 'pill projector-pill', text: t('operator.tags.projectorOnly') })),
          el('span', { class: 'item-title', text: title }),
          item.displayKey ? el('span', { class: 'item-sub', text: t('options.songKeyShort', { key: window.NOTATION.chord(item.displayKey) }) }) : null),
        canRemove ? el('span', { class: 'item-tools' },
          // into the team's Program (the editor's own list would clash with unsaved changes: viewing only)
          !state.editing ? el('button', {
            type: 'button', class: 'secondary', 'data-action': 'projector-share', 'data-icon': 'plus', text: t('setlist.projectorShare'), 'aria-label': t('setlist.projectorShareLabel', { title }),
            onclick: async () => {
              const res = await api(`/api/events/${state.event.id}/items/${item.id}/share`, { method: 'POST' }).catch(() => null);
              if (!res || !res.ok) { showAction((res && res.body && res.body.error) || t('common.networkError')); return; }
              applyEvent(res.body, true);
              showAction(t('setlist.projectorShared', { title }));
            },
          }) : null,
          el('button', {
          type: 'button', class: 'secondary icon-button', 'data-action': 'projector-remove', 'aria-label': t('setlist.projectorRemove', { title }),
          onclick: async () => {
            const res = await api(`/api/events/${state.event.id}/items/${item.id}/projector`, { method: 'DELETE' }).catch(() => null);
            if (!res || !res.ok) { showAction((res && res.body && res.body.error) || t('common.networkError')); return; }
            state.projectorItems = res.body.projectorItems || [];
            renderProjectorItems();
            showAction(t('setlist.projectorRemoved', { title }));
          },
        }, el('span', { 'aria-hidden': 'true', text: '✕' }))) : null));
    }));
  }

  function renderAll() {
    renderHeader();
    renderQuickDetails();
    renderItems();
    renderProjectorItems();
    renderDetail();
    renderSaveBar();
    renderTeam();
    renderProposals();
    renderBridge();
    renderProjectorPrep();
  }

  // "Proiector": before the start the projector can already be prepared (clock, background,
  // screens, video) on the console (owner, operator); the start keeps it (lib/live.js
  // PREPARE_COMMANDS). The 'screens' right, planned or live events.
  function renderProjectorPrep() {
    const ev = state.event;
    const show = Boolean(ev && ev.status !== 'finished' && can(state.me, 'screens'));
    $('projector-card').hidden = !show;
    setTabAvailable('projector', show);
    if (!show) return;
    const consoleRole = can(state.me, 'screens');
    const link = $('projector-prep-link');
    link.href = consoleRole ? `/events/${ev.id}/operator` : `/events/${ev.id}/live?view=full`;
    link.textContent = t(ev.status === 'live' ? 'setlist.projectorOpenLive' : 'setlist.projectorPrepare');
    $('projector-prep-text').textContent = t(ev.status === 'live' ? 'setlist.projectorLiveText' : 'setlist.projectorPrepText');
  }

  // The bridge to Sanctuary Voice (stage 8): the same shared panel as the live page and the
  // operator console, for the owner and the 'screens' right (the operator) only: the
  // translation is theirs; a leader / presenter / member never sees it. Mounted once; the panel reads its own state from /api/events/:id/bridge. No projector here,
  // so no translation source buttons — those live on the live pages.
  const bridgeBox = { ui: null, mounted: false };
  function renderBridge() {
    const ev = state.event;
    const show = Boolean(ev && can(state.me, 'screens'));
    $('bridge-card').hidden = !show;
    setTabAvailable('bridge', show);
    if (!show || bridgeBox.mounted) return;
    bridgeBox.mounted = true;
    bridgeBox.ui = window.BRIDGE_PANEL.create($('bridge-card'), { api, eventId: ev.id });
    bridgeBox.ui.load();
  }

  // Song proposals (public/proposals-ui.js): members propose from the event page; the event
  // roles decide in the editor ("Propuneri (n)"); the open count badges the header.
  const proposalsBox = { ui: null, mode: null };
  function renderProposals() {
    const ev = state.event;
    const editor = seesAll(state.me);
    const guest = Boolean(state.me && state.me.user.role === 'guest'); // a guest proposes nothing (lib/guest.js)
    const wanted = editor ? (state.editing && ev.status !== 'finished' ? 'roles' : 'badge') : (guest ? 'none' : 'member');
    setTabAvailable('proposals', wanted === 'member' || wanted === 'roles');
    if (proposalsBox.mode === wanted) return;
    proposalsBox.mode = wanted;
    $('proposals').replaceChildren();
    if (wanted === 'member') proposalsBox.ui = window.PROPOSALS_UI.member($('proposals'), { eventId: ev.id });
    else if (wanted === 'roles') proposalsBox.ui = window.PROPOSALS_UI.roles($('proposals'), { eventId: ev.id, live: () => state.event.status === 'live', onCount: (n) => { renderProposalsBadge(n); $('tab-proposals-count').textContent = n ? String(n) : ''; } });
    else if (wanted === 'badge') api(`/api/events/${ev.id}/proposals`).then((res) => { if (res.ok) renderProposalsBadge(res.body.openCount); }).catch(() => {});
  }
  // A proposal added in the editor: the server has the new item; the editor takes it (as a
  // whole when nothing is unsaved, else appended to the unsaved list so a save keeps it).
  document.addEventListener('proposals:changed', async (event) => {
    if (!event.detail || event.detail.from !== 'roles' || !state.event) return;
    const res = await api(`/api/events/${state.event.id}`).catch(() => null);
    if (!res || !res.ok) return;
    if (!isDirty()) return applyEvent(res.body, true);
    const known = new Set(state.items.map((it) => it.id).filter(Boolean));
    for (const item of res.body.items) if (!known.has(item.id)) state.items.push(fromServer(item));
    renderItems();
    renderSaveBar();
  });

  function renderProposalsBadge(n) {
    const badge = $('proposals-badge');
    badge.hidden = !n;
    badge.textContent = n ? t('proposals.badge', { n }) : '';
    if (n && !state.editing) { badge.classList.add('linkish'); badge.onclick = () => { window.location.assign(keepFrom(`/events/${state.event.id}/edit`)); }; }
  }

  // --- the team (public/team-card.js): the Echipa tab - assigning (owner, leader editing) or
  // the card (everyone else) ---
  const team = { card: null, mode: null, summary: null };
  function renderTeam() {
    const ev = state.event;
    const wanted = (can(state.me, 'schedule') && (state.editing || !canEdit(state.me)) ? 'edit' : 'view'); // a scheduler without the events right assigns on the event page
    setTabAvailable('team', Boolean(wanted));
    if (!wanted) {
      $('team-card').replaceChildren();
      $('team-edit').replaceChildren();
      return;
    }
    if (team.card && team.mode === wanted) return;
    team.mode = wanted;
    const container = wanted === 'edit' ? $('team-edit') : $('team-card');
    (wanted === 'edit' ? $('team-card') : $('team-edit')).replaceChildren();
    team.card = window.TEAM_CARD.create(container, {
      eventId: ev.id, mode: wanted,
      onSummary: (summary) => {
        team.summary = summary;
        $('tab-team-count').textContent = summary.total ? String(summary.total) : '';
        renderTeamSummary();
      },
    });
    team.card.load().catch(() => {});
  }

  // "5 confirmați · 1 nu pot" in "Despre eveniment" (event roles): tap -> the list.
  function renderTeamSummary() {
    const box = $('team-summary');
    const editor = seesAll(state.me);
    const declined = Boolean(team.summary && team.summary.declined);
    $('tab-team-count').classList.toggle('has-declined', declined); // seen from the Program too
    box.hidden = !editor || !team.summary || !team.summary.total;
    if (!box.hidden) {
      box.textContent = window.TEAM_CARD.summaryShort(team.summary); // "Pe poziții: …": not the invitation's answers
      box.className = `team-summary${declined ? ' has-declined' : ''}`;
    }
    placeAbout();
  }
  $('team-summary').addEventListener('click', () => showEditorTab('team'));

  // The event's tabs: Program (the setlist only) | Echipa | Propuneri | Proiector | Traducere.
  // A tab shows when its panel is available to this person; the bar when there are two or more.
  const TABS = [
    { name: 'program', tab: 'tab-program', panel: 'editor-program' },
    { name: 'team', tab: 'tab-team', panel: 'team-panel' },
    { name: 'proposals', tab: 'tab-proposals', panel: 'proposals-panel' },
    { name: 'projector', tab: 'tab-projector', panel: 'projector-panel' },
    { name: 'bridge', tab: 'tab-bridge', panel: 'bridge-panel' },
  ];
  const tabState = { current: 'program', available: new Set(['program']) };
  window.PAGE.setupTabs(TABS.map((x) => $(x.tab)), (index) => showEditorTab(TABS[index].name, true));
  function showEditorTab(name, fromTabs) {
    const wanted = tabState.available.has(name) ? name : 'program';
    tabState.current = wanted;
    for (const x of TABS) {
      $(x.panel).hidden = x.name !== wanted;
      if (!fromTabs || x.name !== wanted) {
        $(x.tab).setAttribute('aria-selected', String(x.name === wanted));
        $(x.tab).tabIndex = x.name === wanted ? 0 : -1;
      }
    }
    // phones: the tab row scrolls sideways; keep the selected tab in view
    const selected = $(TABS.find((x) => x.name === wanted).tab);
    if (!$('editor-tabs').hidden && selected.scrollIntoView) selected.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function setTabAvailable(name, on) {
    if (on) tabState.available.add(name);
    else tabState.available.delete(name);
    const x = TABS.find((tab) => tab.name === name);
    $(x.tab).hidden = !on;
    $('editor-tabs').hidden = tabState.available.size < 2;
    if (!on && tabState.current === name) showEditorTab('program');
  }

  function changed() {
    state.justSaved = false;
    state.lastSaveError = null;
    renderHeader();
    renderSaveBar();
    scheduleDraft();
  }

  function select(index, focusDetail) {
    state.selected = index;
    renderItems();
    renderDetail();
    if (focusDetail) {
      const first = detail.querySelector('input, textarea, select, a');
      if (first) first.focus();
    }
  }

  function focusItem(index, action) {
    const target = action && itemsList.querySelector(`[data-action="${action}"][data-index="${index}"]`);
    if (target && !target.disabled) target.focus();
    else itemsList.querySelector(`.item-main[data-index="${index}"]`)?.focus();
  }

  function move(from, to, action) {
    if (to < 0 || to >= state.items.length) return;
    const [item] = state.items.splice(from, 1);
    state.items.splice(to, 0, item);
    if (state.selected === from) state.selected = to;
    else if (state.selected === to) state.selected = from;
    renderItems();
    renderDetail();
    changed();
    focusItem(to, action);
  }

  function onTool(action, index) {
    if (action === 'school-remove') { removeSchoolSong(state.items[index]); return; }
    if (action === 'remove') {
      state.items.splice(index, 1);
      if (state.selected === index) state.selected = -1;
      else if (state.selected > index) state.selected -= 1;
      renderItems();
      renderDetail();
      changed();
      if (state.items.length) focusItem(Math.min(index, state.items.length - 1), 'remove');
      else $('add-bar').querySelector('button').focus();
    }
  }

  function onItemKey(event, index) {
    if (!state.editing || !event.altKey) return;
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      move(index, index - 1, null);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      move(index, index + 1, null);
    }
  }

  function addItem(type) {
    state.items.push({ key: nextKey++, type, songId: null, title: '', body: '', reference: '', url: '', who: '', durationMin: null, song: null, songDeleted: false });
    changed();
    select(state.items.length - 1, true);
  }

  // --- detail pane ----------------------------------------------------------------

  function field(id, label, control, hint) {
    return el('div', { class: 'field' },
      el('label', { for: id, text: label }),
      control,
      hint ? el('span', { class: 'hint', id: `${id}-hint`, text: hint }) : null);
  }

  function bind(item, key, control, after) {
    control.addEventListener('input', () => {
      item[key] = control.value;
      changed();
      // Keep the list line in step without rebuilding the form being typed in.
      const row = itemsList.children[state.selected];
      if (row) {
        row.querySelector('.item-title').textContent = itemTitle(item);
        const sub = row.querySelector('.item-sub');
        if (sub) sub.textContent = itemSubline(item);
      }
      const heading = detail.querySelector('.detail-head h3');
      if (heading) heading.textContent = itemTitle(item);
      if (after) after();
    });
    return control;
  }

  function input(item, key, id, attrs = {}) {
    return bind(item, key, el('input', { id, value: item[key] ?? '', ...attrs }));
  }

  function textarea(item, key, id, rows) {
    return bind(item, key, el('textarea', { id, rows: String(rows), maxlength: '5000', value: item[key] || '' }));
  }

  function durationField(item) {
    return field('it-duration', t('setlist.durationLabel'),
      input(item, 'durationMin', 'it-duration', { type: 'number', min: '0', max: '600', step: '1', inputmode: 'numeric' }));
  }

  function readOnlyText(label, value) {
    return value ? el('div', { class: 'ro-field' }, el('span', { class: 'ro-label', text: label }), el('p', { class: 'lyrics', text: value })) : null;
  }

  // --- song options (key, arrangement, note, reference) -----------------------------

  const { keyAfter, transposeContent } = window.CHORDS;
  const { sectionCodes, sectionLabels, codeIndex, defaultArrangement } = window.SECTIONS;

  function offsetText(n) {
    return n > 0 ? `+${n}` : String(n);
  }

  // A song without a key can still be transposed: show the semitone offset instead.
  function semitoneText(transpose) {
    return t(Math.abs(transpose) === 1 ? 'options.keyNoKeyOne' : 'options.keyNoKey', { offset: offsetText(transpose) });
  }

  function songKeySubline(item) {
    if (!item.song) return null;
    const transpose = Number(item.transpose) || 0;
    if (!item.song.key) return transpose ? semitoneText(transpose) : null;
    const key = keyAfter(item.song.key, transpose);
    const shown = window.NOTATION.chord(key);
    return transpose ? t('options.songKeyShifted', { key: shown, offset: offsetText(transpose) }) : t('options.songKeyShort', { key: shown });
  }

  function arrangementCodes(item, song) {
    return Array.isArray(item.arrangementCodes) ? item.arrangementCodes : defaultArrangement(song);
  }

  // Re-render the detail after an option change, keeping focus on the control used.
  function optionChanged(item) {
    const focusedId = document.activeElement && document.activeElement.id;
    changed();
    const row = itemsList.children[state.selected];
    refreshRow(row, item);
    renderDetail();
    const again = focusedId && $(focusedId);
    if (again && !again.disabled) again.focus();
  }

  function keyBlock(item, song) {
    const transpose = Number(item.transpose) || 0;
    const display = song.song_key
      ? (transpose
        ? t('options.keyDisplay', { key: window.NOTATION.chord(keyAfter(song.song_key, transpose)), original: window.NOTATION.chord(song.song_key), offset: offsetText(transpose) })
        : t('options.keyOriginalOnly', { key: window.NOTATION.chord(song.song_key) }))
      : (transpose ? semitoneText(transpose) : t('options.keyNoKeyNone'));
    const setTranspose = (value) => {
      item.transpose = value;
      optionChanged(item);
    };
    const chordsOn = item.chords !== false;
    if (!state.editing) {
      return el('div', { class: 'option-block' },
        el('span', { class: 'ro-label', text: t('options.keyLabel') }),
        el('p', { class: 'key-display', text: display }),
        chordsOn ? null : el('p', { class: 'muted key-chords-note', text: t('options.chordsOff') }));
    }
    // The library song's original key, set from here (public/arrange-sheet.js keyBox, the
    // key-only PUT: sections untouched). No key yet: "Tonul original: [selector] · Setează"
    // replaces "Fără transpunere"; with a key: "Original: Sol · Schimbă" above the −/+ row.
    const keySaved = (saved) => {
      if (item.lyricsEdited) state.songCache.delete(songCacheKey(item));
      else state.songCache.set(item.songId, saved);
      item.song = { ...(item.song || {}), key: saved.song_key };
      optionChangedNoDirty(item);
    };
    const original = window.ARRANGE_SHEET.keyBox(song, true, keySaved, song.song_key
      ? { label: 'arrange.keyOriginalLabel', id: 'opt-original-key' }
      : { label: 'options.keyOriginalLabel', id: 'opt-original-key', open: true });
    // "Ton  −  Fa · tonul original  +" on ONE row; under it, small: "Original: Fa · Schimbă"
    // and "Tonul original" (back to it); then the check "Cu acorduri" / "Fără acorduri"
    // (unchecked: the team sees this song's lyrics only at this event).
    const hasRow = Boolean(song.song_key || transpose);
    const setChords = (on) => {
      item.chords = on;
      optionChanged(item);
    };
    return el('div', { class: 'option-block key-block', role: 'group', 'aria-labelledby': 'opt-key-label' },
      el('div', { class: 'key-line' },
        el('span', { class: 'ro-label', id: 'opt-key-label', text: t('options.keyLabel') }),
        hasRow ? el('div', { class: 'key-row' },
          el('button', { type: 'button', class: 'secondary icon-button', id: 'opt-key-down', 'aria-label': t('options.keyDown'), disabled: transpose <= -11, onclick: () => setTranspose(transpose - 1) }, el('span', { 'aria-hidden': 'true', text: '−' })),
          el('output', { class: 'key-display', id: 'opt-key-display', 'aria-live': 'polite', text: display }),
          el('button', { type: 'button', class: 'secondary icon-button', id: 'opt-key-up', 'aria-label': t('options.keyUp'), disabled: transpose >= 11, onclick: () => setTranspose(transpose + 1) }, el('span', { 'aria-hidden': 'true', text: '+' }))) : null),
      el('div', { class: 'key-meta' },
        original,
        hasRow && transpose !== 0 ? el('button', { type: 'button', class: 'link-button', id: 'opt-key-reset', onclick: () => setTranspose(0), text: t('options.keyReset') }) : null),
      el('label', { class: 'chords-check' },
        el('input', { type: 'checkbox', id: 'opt-chords', checked: chordsOn, onchange: (event) => setChords(event.target.checked) }),
        el('span', { text: t(chordsOn ? 'options.chordsOn' : 'options.chordsOff') })));
  }

  // The library song changed (its key), not the event: re-render the row and the detail,
  // keeping focus, without marking the editor dirty.
  function optionChangedNoDirty(item) {
    const focusedId = document.activeElement && document.activeElement.id;
    const row = itemsList.children[state.selected];
    refreshRow(row, item);
    renderDetail();
    const again = focusedId && $(focusedId);
    if (again && !again.disabled) again.focus();
  }

  // The arrange sheet (public/arrange-sheet.js): Aplică sets the key and the order here and
  // marks the editor dirty; saving stays with "Salvează".
  function openArrange(item) {
    window.ARRANGE_SHEET.openForItem(item, {
      eventId: state.event.id,
      onApply: ({ codes, transpose, isDefault }) => {
        item.transpose = transpose;
        item.arrangementCodes = codes;
        item.arrangementIsDefault = isDefault;
        item.arrangementWarnings = [];
        state.songCache.delete(songCacheKey(item)); // the sheet may have set the song's original key
        optionChanged(item);
      },
    });
  }

  // The order as a compact read-only summary (code + label + first lyric line); editing it
  // happens in the arrange sheet ("Aranjează cântarea").
  function arrangementBlock(item, song) {
    const codes = arrangementCodes(item, song);
    const canonical = sectionCodes(song.sections);
    const labels = sectionLabels(song.sections, t);
    const isDefault = item.arrangementIsDefault !== false;
    const rows = codes.map((code) => {
      const index = canonical.indexOf(code);
      const line = index >= 0 ? window.SECTIONS.firstLyricLine(song.sections[index].content) : '';
      return el('li', { class: 'order-summary-row', title: line || null },
        el('span', { class: 'step-head' }, el('span', { class: 'step-code', text: code }), el('span', { class: 'step-label', text: labels[index] || code })),
        line ? el('span', { class: 'step-line', text: line }) : null);
    });
    return el('div', { class: 'option-block' },
      el('span', { class: 'ro-label', text: `${t('options.arrangementLabel')} · ${t(isDefault ? 'options.arrangementIsDefault' : 'options.arrangementIsCustom')}` }),
      (item.arrangementWarnings || []).length
        ? el('p', { class: 'message error', text: t('options.arrangementWarning', { codes: item.arrangementWarnings.join(', ') }) })
        : null,
      codes.length ? el('ol', { class: 'order-summary', 'aria-label': t('options.arrangementLabel') }, rows) : el('p', { class: 'muted', text: t('options.arrangementEmpty') }),
      state.editing ? el('button', {
        type: 'button', class: 'secondary arrange-big', id: 'opt-arrange', 'data-icon': 'edit',
        'aria-label': t('arrange.buttonLabel', { title: itemTitle(item) }), onclick: () => openArrange(item),
      }, t('arrange.editorButton')) : null);
  }

  // The song as on the home card (public/programme-big.js): from a section of the preview
  // (saved as it stands here) "⤢ Versuri mari" opens there, with its own place; swipes step on
  // into the next song, whose row then opens here.
  const programmeBig = window.PROGRAMME_BIG.create({
    api, eventId: () => state.event.id,
    items: () => state.items.filter((it) => it.type === 'song' && it.songId && !it.songDeleted),
    onItemChange: (itemId) => { const index = state.items.findIndex((it) => it.id === itemId); if (index >= 0 && index !== state.selected) select(index); },
  });

  // Sections in arrangement order (first appearance), chords transposed, labels from the whole song.
  // With nothing unsaved a tap on a section opens "⤢ Versuri mari" there (like the home card).
  function previewBlock(item, song) {
    const codes = arrangementCodes(item, song);
    const seen = new Set();
    const indexes = [];
    for (const code of codes.length ? codes : sectionCodes(song.sections)) {
      const index = codeIndex(code, song.sections);
      if (index >= 0 && !seen.has(index)) {
        seen.add(index);
        indexes.push(index);
      }
    }
    const labels = sectionLabels(song.sections, t);
    const key = keyAfter(song.song_key, item.transpose);
    const sections = indexes.map((i) => ({ ...song.sections[i], content: transposeContent(song.sections[i].content, item.transpose, key) }));
    const tappable = Boolean(item.id) && !isDirty();
    return el('div', { class: `detail-sections${tappable ? ' is-tappable' : ''}`, onclick: tappable ? (event) => {
      if (isDirty()) return;
      const section = event.target.closest('.song-section');
      if (!section) return;
      const at = [...section.parentNode.children].filter((n) => n.classList.contains('song-section')).indexOf(section);
      if (at >= 0) programmeBig.open(item, song.sections[indexes[at]].id);
    } : null },
      el('div', { class: 'preview-head' }, tappable ? el('p', { class: 'hint now-song-hint', text: t('home.sectionHint') }) : el('span', { class: 'ro-label', text: t('options.previewHeading') }),
        el('span', { class: 'preview-tools-row' }, window.TEXT_ONLY.button({ t, el, id: 'text-only' }), window.NOTATION.createSwitch())),
      // lyrics only: the device's "Doar text", or the item set to "Fără acorduri" for the team
      window.SONG_RENDER.sectionsView(sections, { textOnly: item.chords === false || window.TEXT_ONLY.get(), headingLevel: 4, labels: indexes.map((i) => labels[i]) }));
  }

  function songDetail(item) {
    const parts = [];
    if (item.songDeleted || !item.songId) {
      parts.push(el('p', { class: 'message error', text: t('setlist.songDeletedHint') }));
      if (state.editing) parts.push(durationField(item));
      return parts;
    }
    const cacheKey = songCacheKey(item);
    const cached = state.songCache.get(cacheKey);
    if (!cached) {
      state.songCache.set(cacheKey, 'loading');
      loadSong(item).then((song) => {
        state.songCache.set(cacheKey, song);
        if (state.items[state.selected] === item) renderDetail();
      }).catch(() => state.songCache.set(cacheKey, 'error'));
    }
    if (!cached || cached === 'loading') return [el('p', { class: 'muted', text: t('events.loading') })];
    if (cached === 'error') return [el('p', { class: 'message error', text: t('common.networkError') })];

    const song = cached;
    // Viewing, the words come first: the key stands in the row, so it is said here only when it
    // was moved for this event; the order only when it is this event's own.
    if (state.editing || Number(item.transpose) || (window.CHORDS.SHOWN && item.chords === false)) parts.push(keyBlock(item, song));
    if (state.editing || item.arrangementIsDefault === false || (item.arrangementWarnings || []).length) parts.push(arrangementBlock(item, song));
    if (state.editing) {
      loadPeople();
      parts.push(
        // "Cine cântă": free text, the team's names offered (the datalist, loadPeople)
        field('it-who', t('setlist.whoSingsLabel'), input(item, 'who', 'it-who', { type: 'text', maxlength: '100', autocomplete: 'off', list: 'who-people', placeholder: t('setlist.whoSingsPlaceholder') })),
        teamNoteField(item),
        field('it-reference-url', t('options.referenceUrlLabel'), input(item, 'referenceUrl', 'it-reference-url', { type: 'url', maxlength: '500', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' })),
        durationField(item));
    } else {
      if (item.who) parts.push(readOnlyText(t('setlist.whoSingsLabel'), item.who));
      if (item.teamNote) parts.push(el('p', { class: 'team-note', text: item.teamNote }));
    }
    // The song page returns here (this event, or its editor), keeping ?from.
    const returnTo = keepFrom(`/events/${state.event.id}${editSegment ? '/edit' : ''}`);
    const links = el('p', { class: 'form-actions' },
      !state.editing && item.referenceUrl ? el('a', { class: 'button secondary', href: item.referenceUrl, target: '_blank', rel: 'noopener noreferrer', text: t('options.listenReference') }) : null,
      el('a', { class: 'button secondary', href: `/songs/${item.songId}?back=${encodeURIComponent(returnTo)}`, text: t('setlist.openSong') }));
    parts.push(...(state.editing ? [links, previewBlock(item, song)] : [previewBlock(item, song), links]));
    return parts;
  }

  // The team's names for "Cine cântă" / "Cine" (a <datalist>, once per page; the directory
  // is readable by every role).
  let peopleLoaded = false;
  function loadPeople() {
    if (peopleLoaded) return;
    peopleLoaded = true;
    api('/api/team/directory').then((res) => {
      if (!res.ok) return;
      document.body.append(el('datalist', { id: 'who-people' }, ...res.body.users.map((u) => el('option', { value: u.name }))));
    }).catch(() => {});
  }

  // "Notă pentru echipă" on any item: for the live and phone pages, never the projector.
  const teamNoteField = (item) => field('it-team-note', t('options.teamNoteLabel'), bind(item, 'teamNote', el('textarea', { id: 'it-team-note', rows: '2', maxlength: '500', value: item.teamNote || '' })));

  function editFields(item) {
    loadPeople();
    const TITLE_TYPES = ['sermon', 'prayer', 'other']; // a title (+ text) on the projector
    const typeSelect = TITLE_TYPES.includes(item.type)
      ? field('it-type', t('setlist.typeLabel'), bind(item, 'type', (() => {
        const s = el('select', { id: 'it-type' },
          TITLE_TYPES.map((type) => el('option', { value: type, text: t(`setlist.types.${type}`) })));
        s.value = item.type;
        return s;
      })(), () => {
        const row = itemsList.children[state.selected];
        const badges = [row && row.querySelector('.item-main .type-badge'), detail.querySelector('.detail-head .type-badge')];
        for (const badge of badges.filter(Boolean)) {
          badge.className = `type-badge type-${item.type}`;
          badge.textContent = t(`setlist.types.${item.type}`);
        }
      }))
      : null;
    switch (item.type) {
      case 'verse':
        return [
          field('it-reference', t('setlist.referenceLabel'), input(item, 'reference', 'it-reference', { type: 'text', maxlength: '100', 'aria-describedby': 'it-reference-hint' }), t('setlist.referenceHint')),
          field('it-body', t('setlist.verseTextLabel'), textarea(item, 'body', 'it-body', 5)),
          teamNoteField(item),
          durationField(item),
        ];
      case 'video':
        return [
          field('it-title', t('setlist.titleLabel'), input(item, 'title', 'it-title', { type: 'text', maxlength: '200' })),
          ...videoSourceFields(item),
          teamNoteField(item),
          durationField(item),
        ];
      case 'prayer': // the person is the item
        return [typeSelect, field('it-who', t('setlist.whoLabel'), input(item, 'who', 'it-who', { type: 'text', maxlength: '100', autocomplete: 'off', list: 'who-people' })), teamNoteField(item)];
      case 'sermon': // the title and the preacher
        return [
          typeSelect,
          field('it-title', t('setlist.titleLabel'), input(item, 'title', 'it-title', { type: 'text', maxlength: '200' })),
          field('it-who', t('setlist.whoLabel'), input(item, 'who', 'it-who', { type: 'text', maxlength: '100', autocomplete: 'off', list: 'who-people' })),
          teamNoteField(item),
        ];
      default:
        return [
          typeSelect,
          field('it-title', t('setlist.titleLabel'), input(item, 'title', 'it-title', { type: 'text', maxlength: '200' })),
          field('it-who', t('setlist.whoLabel'), input(item, 'who', 'it-who', { type: 'text', maxlength: '100', autocomplete: 'off', list: 'who-people' })),
          field('it-body', t('setlist.bodyLabel'), textarea(item, 'body', 'it-body', 4)),
          teamNoteField(item),
          durationField(item),
        ];
    }
  }

  // A video item plays a media library entry, or a link that can be saved into the library.
  function videoSourceFields(item) {
    const library = state.media || [];
    const select = el('select', {
      id: 'it-media',
      onchange: () => {
        const chosen = library.find((m) => String(m.id) === select.value);
        item.mediaId = chosen ? chosen.id : null;
        item.media = chosen ? { id: chosen.id, title: chosen.title, kind: chosen.kind } : null;
        if (chosen && !item.title) item.title = chosen.title;
        changed();
        renderAll();
      },
    }, el('option', { value: '', text: t('setlist.mediaNone') }),
    library.map((m) => el('option', { value: String(m.id), text: m.title })));
    select.value = item.mediaId ? String(item.mediaId) : '';
    const parts = [field('it-media', t('setlist.mediaLabel'), select, library.length ? null : t('setlist.mediaEmptyHint'))];
    if (!item.mediaId) {
      const message = el('p', { class: 'message', role: 'status' });
      parts.push(field('it-url', t('setlist.urlLabel'), input(item, 'url', 'it-url', { type: 'url', maxlength: '500', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false' }), t('setlist.videoUrlHint')));
      // Saving into the media library: owner and leader (the operator keeps the link).
      if (canEditLibrary(state.me)) parts.push(el('div', { class: 'field' },
        el('button', {
          type: 'button',
          class: 'secondary',
          text: t('setlist.mediaSaveUrl'),
          onclick: async () => {
            const res = await api('/api/media/url', { method: 'POST', body: { title: item.title || item.url, url: item.url } });
            if (!res.ok) {
              message.className = 'message error';
              message.textContent = res.body.error || t('common.networkError');
              return;
            }
            state.media = [...library, res.body.media];
            item.mediaId = res.body.media.id;
            item.media = { id: res.body.media.id, title: res.body.media.title, kind: res.body.media.kind };
            item.url = '';
            changed();
            renderAll();
          },
        }),
        message));
    }
    return parts;
  }

  function viewFields(item) {
    const duration = item.durationMin ? el('p', { class: 'muted', text: t('setlist.minutes', { n: item.durationMin }) }) : null;
    const note = item.teamNote ? el('p', { class: 'team-note', text: item.teamNote }) : null;
    switch (item.type) {
      case 'verse':
        return [readOnlyText(t('setlist.referenceLabel'), item.reference), readOnlyText(t('setlist.verseTextLabel'), item.body), note, duration];
      case 'video':
        if (item.media) return [readOnlyText(t('setlist.mediaLabel'), item.media.title), note, duration];
        return [item.url ? el('p', null, el('a', { class: 'button secondary video-link', href: item.url, target: '_blank', rel: 'noopener noreferrer', text: item.url })) : null, note, duration];
      default:
        return [item.who && item.title ? readOnlyText(t('setlist.whoLabel'), item.who) : null, item.body ? readOnlyText(t('setlist.bodyLabel'), item.body) : null, note, duration];
    }
  }

  function renderDetail() {
    const item = state.items[state.selected];
    if (!item) {
      detail.replaceChildren(el('p', { class: 'muted detail-empty', text: state.items.length ? t('setlist.selectHint') : '' }));
      detail.classList.add('is-empty');
      placeDetail();
      return;
    }
    detail.classList.remove('is-empty');
    detail.replaceChildren(
      el('div', { class: 'detail-head' },
        el('span', { class: `type-badge type-${item.type}`, text: t(`setlist.types.${item.type}`) }),
        el('h3', { text: itemTitle(item) })),
      ...(item.type === 'song' ? songDetail(item) : (state.editing ? editFields(item) : viewFields(item))).filter(Boolean),
      state.editing && item.type !== 'video' ? backgroundField(item) : null,
    );
    placeDetail();
  }

  // The item's own background; "Implicit (…)" names what applies without one (the song's
  // default, else the church default for the type).
  function backgroundField(item) {
    const song = item.type === 'song' ? state.songCache.get(songCacheKey(item)) : null;
    const songChoice = song && typeof song === 'object' ? song.background || null : null;
    const picker = window.BG_PICKER.field({
      id: 'it-background', label: t('background.itemLabel'), value: item.background || null, inherit: '…',
      onChange: (choice) => {
        item.background = choice;
        changed();
      },
    });
    window.BG_PICKER.inheritedName(item.type, songChoice).then((name) => picker.setInherit(name));
    return picker.node;
  }

  // --- saving, delete --------------------------------------

  async function save() {
    state.saving = true;
    state.lastSaveError = null;
    renderSaveBar();
    try {
      const res = await api(`/api/events/${state.event.id}/items`, { method: 'PUT', body: { items: payload(state.items) } });
      if (res.ok) {
        applyEvent(res.body, true);
        state.justSaved = true;
        removeDraft();
        for (const id of usedPhotos) sentPhotos.settle(id);
        usedPhotos.clear();
      } else {
        state.lastSaveError = res.body.error || t('common.networkError');
      }
    } catch (err) {
      state.lastSaveError = t('common.networkError');
    } finally {
      state.saving = false;
      renderSaveBar();
      renderHeader();
    }
  }

  // --- "Detalii": name, date, time, notes and "Program de la" on one card (editor). Name /
  // date / time / notes save on change. "Program de la" replaces the Program: Copie a
  // evenimentului (a past event's items, new ids) or Gol; when the Program was edited (or
  // would be emptied) a confirmation comes first. Nothing is selected until a choice is made.

  const quick = { past: null, copyId: null, source: null, opened: false };

  function quickSay(text, kind) {
    $('quick-message').className = `message${kind ? ` ${kind}` : ''}`;
    $('quick-message').textContent = text || '';
  }

  function renderQuickDetails() {
    const ev = state.event;
    // The card is the form behind "Detalii" (and open after "+ Eveniment nou"): never a summary
    // row repeating the header above.
    const shown = state.editing && quick.opened;
    $('quick-details').hidden = !shown;
    if (!shown) return;
    const year = state.today ? state.today.slice(0, 4) : '';
    $('quick-summary').textContent = [t('setlist.quickDetails'), ev.name, formatDate(ev.eventDate, year), ev.startTime].filter(Boolean).join(' · ');
    for (const [id, value] of [['q-name', ev.name], ['q-date', ev.eventDate], ['q-time', ev.startTime || ''], ['q-notes', ev.notes || '']]) {
      if (document.activeElement !== $(id)) $(id).value = value;
    }
    const past = (quick.past || []).filter((e) => e.id !== ev.id);
    const source = quick.source;
    for (const button of document.querySelectorAll('#quick-details [data-source]')) {
      button.setAttribute('aria-pressed', String(button.dataset.source === source));
    }
    $('q-copy-field').hidden = source !== 'copy';
    $('q-copy').replaceChildren(el('option', { value: '', text: t(past.length ? 'setlist.pickEvent' : 'events.noEvents') }),
      ...past.map((e) => el('option', { value: String(e.id), text: `${formatDate(e.eventDate, year)} — ${e.name}` })));
    $('q-copy').value = quick.copyId && past.some((e) => e.id === quick.copyId) ? String(quick.copyId) : '';
    $('q-copy').disabled = !past.length;
    $('q-source-hint').textContent = source ? t(`setlist.fromHint.${source}`) : '';
  }

  async function saveQuickMeta() {
    const ev = state.event;
    const body = { name: $('q-name').value, eventDate: $('q-date').value, startTime: $('q-time').value, notes: $('q-notes').value };
    if (body.name === ev.name && body.eventDate === ev.eventDate && body.startTime === (ev.startTime || '') && body.notes === (ev.notes || '')) return;
    try {
      const res = await api(`/api/events/${ev.id}`, { method: 'PUT', body });
      if (!res.ok) return quickSay(res.body.error || t('common.networkError'), 'error');
      state.event = res.body.event;
      quickSay(t('setlist.quickSaved'), 'success');
      renderHeader();
      renderQuickDetails();
    } catch (err) {
      quickSay(t('common.networkError'), 'error');
    }
  }
  for (const id of ['q-name', 'q-date', 'q-time', 'q-notes']) $(id).addEventListener('change', saveQuickMeta);

  // The Program's new starting point: confirm when something would be lost, then apply.
  const replace = { run: null };
  function confirmReplace(kind, run) {
    replace.run = run;
    $('replace-heading').textContent = t(`setlist.${kind}Heading`);
    $('replace-text').textContent = t(`setlist.${kind}Text`);
    $('replace-yes').textContent = t(`setlist.${kind}Yes`);
    $('replace-yes').className = kind === 'clear' ? 'danger' : '';
    $('replace-dialog').showModal();
  }
  $('replace-yes').addEventListener('click', () => {
    $('replace-dialog').close();
    if (replace.run) replace.run();
    replace.run = null;
  });

  async function applySource(url, body, doneText) {
    try {
      const res = await api(`/api/events/${state.event.id}/${url}`, { method: 'POST', body });
      if (!res.ok) {
        quickSay(res.body.error || t('common.networkError'), 'error');
        return renderQuickDetails();
      }
      applyEvent(res.body, false);
      quickSay(doneText, 'success');
    } catch (err) {
      quickSay(t('common.networkError'), 'error');
    }
  }

  for (const button of document.querySelectorAll('#quick-details [data-source]')) {
    button.addEventListener('click', () => {
      const source = button.dataset.source;
      if (source === quick.source) return;
      if (source === 'empty') {
        // "Gol" acts at once (after a confirmation while there is anything to lose).
        const go = () => { quick.source = 'empty'; applySource('clear', {}, t('setlist.cleared')); };
        if (state.items.length || isDirty()) confirmReplace('clear', go);
        else go();
        return;
      }
      quick.source = source;
      renderQuickDetails();
      $('q-copy').focus();
    });
  }

  $('q-copy').addEventListener('change', () => {
    const fromEventId = Number($('q-copy').value);
    if (!fromEventId) return renderQuickDetails();
    const from = (quick.past || []).find((e) => e.id === fromEventId);
    const go = () => {
      quick.copyId = fromEventId;
      applySource('apply-copy', { fromEventId }, t('setlist.copyApplied', { name: from ? from.name : '' }));
    };
    if (isDirty()) confirmReplace('replace', go);
    else go();
  });

  async function loadQuickSources() {
    const past = await api('/api/events?when=past');
    quick.past = past.ok ? past.body.events : [];
    renderQuickDetails();
  }

  // "Detalii" in the header (or the ⋯ menu): the card opens and gets the focus.
  function openQuickDetails() {
    const box = $('quick-details');
    if (!state.editing) return;
    quick.opened = true;
    renderQuickDetails();
    box.open = true;
    box.scrollIntoView({ block: 'start', behavior: 'smooth' });
    $('q-name').focus({ preventScroll: true });
  }

  // Editing starts with the page (a planned event, or /edit), or when a live event goes back to
  // planned; what only an editor needs is loaded once.
  let editorReady = false;
  function setEditing(on) {
    state.editing = on;
    $('add-bar').hidden = !on;
    placePhotoButton();
    if (!on || editorReady) return;
    editorReady = true;
    loadIdeaThemes().catch(() => {});
    api('/api/events/quick-defaults').then((res) => { aiOn = Boolean(res.ok && res.body.ai); }).catch(() => {});
    loadQuickSources().catch(() => {});
    api('/api/media').then((res) => { // backgrounds are not played as videos
      state.media = res.ok ? res.body.media.filter((m) => m.category === 'video') : [];
      if (state.selected >= 0 && state.items[state.selected].type === 'video') renderDetail();
    }).catch(() => {});
  }

  // Back on the page (another app, a locked phone): the event as it is now, unless something is
  // being changed here. A page left open would otherwise save an old programme over a newer one.
  document.addEventListener('visibilitychange', async () => {
    const busy = () => document.hidden || !state.event || state.saving || isDirty() || Boolean(document.querySelector('dialog[open]')) || Boolean(document.activeElement && document.activeElement.closest('input, textarea, select'));
    if (busy()) return;
    const res = await api(`/api/events/${eventId}`).catch(() => null);
    if (!res || !res.ok || busy()) return;
    if (res.body.event.updatedAt !== state.event.updatedAt || res.body.event.status !== state.event.status) applyEvent(res.body, true);
  });

  // Server data -> state (keeps the selection by position after a save).
  function applyEvent(body, keepSelection) {
    state.event = body.event;
    state.today = body.today;
    setEditing(canEdit(state.me) && (editSegment === 'edit' || state.event.status === 'planned'));
    state.items = body.items.map(fromServer);
    state.projectorItems = body.projectorItems || []; // the console's "Doar pe proiector" (event roles)
    state.saved = JSON.stringify(payload(state.items));
    if (!keepSelection || state.selected >= state.items.length) state.selected = -1;
    renderAll();
  }

  function showAction(text, link) {
    actionMessage.replaceChildren(text, link ? ' ' : '', link || '');
  }

  function wireDialog(dialog) {
    dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dialog.close()));
  }
  wireDialog($('replace-dialog'));

  $('details-button').addEventListener('click', openQuickDetails);
  // Closed again: the card goes (the header already shows the name, date and time).
  $('quick-details').addEventListener('toggle', () => {
    if ($('quick-details').open) return;
    quick.opened = false;
    renderQuickDetails();
  });

  $('withdraw-button').addEventListener('click', async () => {
    if (!window.confirm(t('live.withdrawConfirm'))) return;
    const res = await api(`/api/events/${state.event.id}/withdraw`, { method: 'POST' }).catch(() => ({ ok: false, body: {} }));
    if (!res.ok) return showAction(res.body.error || t('common.networkError'));
    const fresh = await api(`/api/events/${state.event.id}`).catch(() => null);
    if (fresh && fresh.ok && !isDirty()) applyEvent(fresh.body, true);
    else if (fresh && fresh.ok) { state.event = fresh.body.event; renderAll(); }
    showAction(t('live.withdrawn'));
  });

  $('delete-button').addEventListener('click', () => {
    $('delete-text').textContent = t('setlist.deleteConfirm', { name: state.event.name });
    $('delete-message').textContent = '';
    $('delete-dialog').showModal();
  });

  $('confirm-delete').addEventListener('click', async () => {
    try {
      const res = await api(`/api/events/${state.event.id}`, { method: 'DELETE' });
      if (res.ok) {
        state.saved = JSON.stringify(payload(state.items)); // nothing left to warn about
        state.items = [];
        state.editing = false;
        window.location.assign('/events');
        return;
      }
      $('delete-message').textContent = res.body.error || t('common.networkError');
    } catch (err) {
      $('delete-message').textContent = t('common.networkError');
    }
  });

  saveButton.addEventListener('click', save);

  // Ctrl/Cmd+S saves while editing.
  document.addEventListener('keydown', (event) => {
    if (state.editing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      if (isDirty() && !state.saving) save();
    }
  });

  // --- unsaved-changes guard ----------------------------------------------------------

  const DRAFT_DELAY_MS = 500;
  const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
  const leaveDialog = $('leave-dialog');
  let draftTimer = null;
  let pendingDraft = null;
  let pendingHref = null;
  let leaving = false; // true once we navigate away on purpose

  function draftKey() {
    return `wa_setlist_draft:${state.me.user.id}:${state.event.id}`;
  }

  // localStorage can be unavailable (private mode) or full: the guard then just does less.
  function storage(fn) {
    try {
      return fn(window.localStorage);
    } catch (err) {
      return null;
    }
  }

  function removeDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (state.event && state.me) storage((s) => s.removeItem(draftKey()));
  }

  function writeDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (!state.editing || !state.event) return;
    if (!isDirty()) {
      removeDraft();
      return;
    }
    const items = state.items.map(({ key, ...rest }) => rest);
    storage((s) => s.setItem(draftKey(), JSON.stringify({ savedAt: Date.now(), eventUpdatedAt: state.event.updatedAt, items })));
  }

  function scheduleDraft() {
    if (!state.editing) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, DRAFT_DELAY_MS);
  }

  // Leaving by swipe/back on iOS may not wait for the debounce: write it now.
  function flushDraft() {
    if (draftTimer) writeDraft();
  }
  window.addEventListener('pagehide', flushDraft);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushDraft();
  });

  // A backup is offered when it is newer than the last save of the event and at most
  // 7 days old; anything else is dropped.
  function checkDraft() {
    const draft = storage((s) => JSON.parse(s.getItem(draftKey()) || 'null'));
    if (!draft) return;
    const valid = Array.isArray(draft.items) && Number.isFinite(draft.savedAt)
      && Date.now() - draft.savedAt <= DRAFT_MAX_AGE_MS && draft.savedAt > state.event.updatedAt;
    if (!valid) {
      removeDraft();
      return;
    }
    pendingDraft = draft;
    renderDraftBanner();
  }

  function renderDraftBanner() {
    $('draft-banner').hidden = !pendingDraft;
    if (!pendingDraft) return;
    const locale = window.I18N.lang === 'en' ? 'en-GB' : 'ro-RO';
    const time = new Date(pendingDraft.savedAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
    $('draft-time').textContent = t('setlist.draftTime', { time });
  }

  $('draft-restore').addEventListener('click', () => {
    state.items = pendingDraft.items.map(fromServer);
    state.selected = -1;
    pendingDraft = null;
    renderDraftBanner();
    renderAll();
    changed();
    itemsList.querySelector('.item-main')?.focus();
  });

  $('draft-discard').addEventListener('click', () => {
    pendingDraft = null;
    removeDraft();
    renderDraftBanner();
  });

  function leaveTo(href) {
    leaving = true;
    window.location.assign(href);
  }

  // Internal links (nav, back, song links...) ask first while there are unsaved changes.
  document.addEventListener('click', (event) => {
    if (!isDirty() || event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest('a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download')) return;
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    if (url.pathname === window.location.pathname && url.search === window.location.search) return;
    event.preventDefault();
    pendingHref = url.href;
    $('leave-message').textContent = '';
    leaveDialog.showModal();
    $('leave-stay').focus();
  }, true);

  $('leave-save').addEventListener('click', async () => {
    $('leave-save').disabled = true;
    await save();
    $('leave-save').disabled = false;
    if (!isDirty() && !state.lastSaveError) leaveTo(pendingHref);
    else $('leave-message').textContent = state.lastSaveError || t('common.networkError');
  });

  $('leave-discard').addEventListener('click', () => {
    removeDraft();
    leaveTo(pendingHref);
  });

  // Desktop browsers still get the native prompt (reloads, closing the tab, typed URLs).
  window.addEventListener('beforeunload', (event) => {
    if (leaving || !isDirty()) return;
    flushDraft();
    event.preventDefault();
    event.returnValue = '';
  });

  // --- song picker ------------------------------------------------------------------

  // "+ Cântare": the shared search (public/song-search.js). A library song: "Adaugă"; a song
  // from resursecrestine.ro: "Previzualizare" and "Importă și adaugă" (a song already in the
  // library is added as it is, never imported twice).
  // The dialog stays open after "Adaugă" (several songs in a row): the added song's row says
  // "✓ Adăugată", the header counts ("3 adăugate"), the field is cleared and focused, the
  // Program list behind updates live. Închide / ✕ / Escape close it.
  // --- the Sunday school adds its songs (the 'school' right, viewing; routes/events.js) ---
  // The same picker, on the school library only; each song goes to the server at once,
  // marked "Școala duminicală"; the school may take such a song out again.
  const SCHOOL_WHO = 'Școala duminicală';
  const schoolMode = () => Boolean(state.me && !state.editing && !canEdit(state.me) && can(state.me, 'school') && state.event && state.event.status !== 'finished');
  function renderSchoolAdd() {
    $('school-add').hidden = !schoolMode();
  }
  async function addSchoolSong(song) {
    const res = await api(`/api/events/${eventId}/items/school`, { method: 'POST', body: { songId: song.id } });
    if (!res.ok) return { error: res.body.error || t('common.networkError') };
    picked.ids.add(song.id);
    picked.count += 1;
    renderPickedCount();
    applyEvent(res.body, true);
    return { done: t('setlist.pickAdded') };
  }
  async function removeSchoolSong(item) {
    const res = await api(`/api/events/${eventId}/items/${item.id}/school`, { method: 'DELETE' });
    if (!res.ok) { showAction(res.body.error || t('common.networkError')); return; }
    applyEvent(res.body, false);
    showAction(t('setlist.schoolRemoved', { title: item.title }));
  }
  $('school-add-button').addEventListener('click', () => {
    songSearch.setCollection('school');
    picked.ids = new Set(state.items.filter((it) => it.songId).map((it) => it.songId));
    songDialog.showModal();
    songSearch.focus();
  });

  const songDialog = $('song-dialog');
  const picked = { ids: new Set(), count: 0, last: -1 };

  function renderPickedCount() {
    const box = $('song-dialog-count');
    box.textContent = picked.count ? t(picked.count === 1 ? 'setlist.pickAddedCountOne' : 'setlist.pickAddedCount', { n: picked.count }) : '';
    box.hidden = !picked.count;
  }

  // "Doar pe proiector" from the picker (any moment, live or not): a projector-only item after
  // the team's Program (POST items/append, scope projector); the editor's own list is untouched
  // (unsaved changes stay), only the "Doar pe proiector" section follows.
  const pickedProjector = new Set();
  async function addProjectorSong(song) {
    const res = await api(`/api/events/${eventId}/items/append`, { method: 'POST', body: { songId: song.id, scope: 'projector' } }).catch(() => null);
    if (!res || !res.ok) return { error: (res && res.body && res.body.error) || t('common.networkError') };
    pickedProjector.add(song.id);
    state.projectorItems = res.body.projectorItems || [];
    renderProjectorItems();
    songSearch.render();
    return { done: t('setlist.pickProjectorDone') };
  }

  function newSongItem(song, { transpose = 0, teamNote = '' } = {}) {
    return {
      key: nextKey++, type: 'song', songId: song.id, title: song.title, body: '', reference: '', url: '',
      durationMin: null, song: { id: song.id, title: song.title, key: song.song_key, sectionCount: song.section_count }, songDeleted: false,
      transpose, arrangementIsDefault: true, arrangementCodes: null, arrangementWarnings: [], teamNote, referenceUrl: '',
    };
  }

  function addSong(song) {
    if (schoolMode()) return addSchoolSong(song);
    if (pickForPhoto) { pickForPhoto(song); return undefined; }
    state.items.push(newSongItem(song));
    picked.ids.add(song.id);
    picked.count += 1;
    picked.last = state.items.length - 1;
    renderPickedCount();
    changed();
    renderItems();
    renderDetail();
    songSearch.clear();
  }

  // "Poză" (public/event-photo.js) looks a song up with the same picker: the chosen song
  // goes back to its list instead of into the programme.
  let pickForPhoto = null;
  function pickSongForPhoto(query) {
    return new Promise((resolve) => {
      let chosen = null;
      pickForPhoto = (song) => { chosen = song; songDialog.close(); };
      picked.ids.clear();
      picked.count = 0;
      picked.last = -1;
      renderPickedCount();
      songSearch.reset(query);
      songDialog.showModal();
      songSearch.focus();
      songDialog.addEventListener('close', () => { pickForPhoto = null; resolve(chosen); }, { once: true });
    });
  }

  // The checked songs of the photo into the programme: at the end, or in place of its songs
  // (the verses, prayers and the rest keep their places; more songs follow the last one).
  function applyPhotoSongs(rows, replace, sentPhotoId) {
    if (sentPhotoId) usedPhotos.add(sentPhotoId); // settled once the programme is saved
    const added = rows.map((row) => newSongItem(row.song, row));
    if (replace) {
      const last = state.items.reduce((at, item, i) => (item.type === 'song' ? i : at), -1);
      const queue = [...added];
      state.items = state.items.flatMap((item, i) => {
        if (item.type !== 'song') return [item];
        return i === last ? queue.splice(0) : queue.splice(0, 1);
      });
    } else state.items.push(...added);
    changed();
    renderItems();
    focusItem(state.items.indexOf(added[0]), null);
    showAction(t(added.length === 1 ? 'songPhoto.doneOne' : 'songPhoto.done', { n: added.length }));
  }

  let aiOn = false; // the server reads photos (quick-defaults)
  const usedPhotos = new Set();
  const canPutPhoto = () => state.editing && aiOn;
  const songPhoto = window.EVENT_PHOTO.create({
    eventId, canPut: canPutPhoto, songIds: currentSongIds, pickSong: pickSongForPhoto, apply: applyPhotoSongs,
    onSent: () => { showAction(t('songPhoto.sent')); document.dispatchEvent(new CustomEvent('photos:changed')); },
  });

  // "Trimite poza": anyone in the team, until the event is over. In the add bar for who edits
  // here; for the others under the Program, with their own photos. The event roles see the
  // photos that came in above the Program.
  const isGuest = () => Boolean(state.me && state.me.user.role === 'guest');
  function placePhotoButton() {
    const on = state.event.status !== 'finished' && !isGuest();
    const button = $('photo-button');
    const slot = $('photo-slot');
    if (state.editing) $('add-more').before(button);
    else slot.prepend(button);
    button.dataset.i18n = state.editing ? 'songPhoto.button' : 'songPhoto.slotButton';
    button.textContent = t(button.dataset.i18n);
    songPhoto.show(on);
    slot.hidden = state.editing || isGuest();
  }
  let sentPhotos = null;
  async function startPhotos() {
    if (isGuest()) return;
    sentPhotos = window.EVENT_PHOTOS.create($(seesAll(state.me) ? 'photos-in' : 'photos-mine'), {
      eventId, canUse: canPutPhoto, onUse: songPhoto.readSent,
      say: (text, undo) => showAction(text, undo ? el('button', { type: 'button', class: 'secondary', 'data-icon': 'undo', text: t('eventPhotos.undo'), onclick: () => { showAction(''); undo(); } }) : null),
    });
    await sentPhotos.load();
    // ?photo=ID: the notification "a trimis poza cu lista"
    const params = new URLSearchParams(window.location.search);
    if (!params.has('photo')) return;
    sentPhotos.open(Number(params.get('photo')));
    params.delete('photo');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }

  const songSearch = window.SONG_SEARCH.create($('song-search'), {
    mode: 'pick',
    prefix: 'pick-',
    withHistory: true,
    songHint: (song) => lastSungText(song.lastSung),
    onLoaded: (body) => { if (body.today) state.today = body.today; },
    localActions: (song) => [
      // "Adaugă" (the Program) primary, then "Doar pe proiector" (secondary); not for the school
      {
        label: t('setlist.pickAdd'), icon: 'plus', primary: true, done: picked.ids.has(song.id) ? t('setlist.pickAdded') : null,
        ariaLabel: t('setlist.pickAddLabel', { title: song.title }), run: addSong,
      },
      schoolMode() || pickForPhoto ? null : {
        label: t('setlist.pickProjector'), icon: 'projector', done: pickedProjector.has(song.id) ? t('setlist.pickProjectorDone') : null,
        ariaLabel: t('setlist.pickProjectorLabel', { title: song.title }), run: addProjectorSong,
      },
    ].filter(Boolean),
    onlineActions: (item) => [
      {
        label: t('setlist.pickImportAdd'), icon: 'import', doneLabel: t('setlist.pickAdded'),
        ariaLabel: t('setlist.pickAddLabel', { title: item.title }),
        run: async (songId) => {
          const res = await api(`/api/songs/${songId}`);
          if (!res.ok) return { error: res.body.error || t('common.networkError') };
          const song = res.body.song;
          addSong({ id: song.id, title: song.title, song_key: song.song_key, section_count: song.sections.length });
          return { done: t('setlist.pickAdded') };
        },
      },
      schoolMode() || pickForPhoto ? null : {
        label: t('setlist.pickImportProjector'), icon: 'projector', doneLabel: t('setlist.pickProjectorDone'),
        ariaLabel: t('setlist.pickProjectorLabel', { title: item.title }),
        run: async (songId) => {
          const res = await api(`/api/songs/${songId}`);
          if (!res.ok) return { error: res.body.error || t('common.networkError') };
          return addProjectorSong({ id: res.body.song.id, title: res.body.song.title });
        },
      },
    ].filter(Boolean),
  });
  songSearch.setOnline(true); // the editor is for the event roles, who may import (the school's picker turns it off)

  for (const close of [$('song-dialog-close'), $('song-dialog-x')]) close.addEventListener('click', () => songDialog.close());
  // Closed: the last added song is the selected one.
  songDialog.addEventListener('close', () => {
    if (picked.last >= 0 && picked.last < state.items.length) focusItem(picked.last, null);
  });

  // "+ Altele": the other item types, in a menu under the button (the pane scrolls to show it)
  const addMore = $('add-more');
  const addMoreButton = $('add-more-button');
  const addMoreList = $('add-more-list');
  // The menu hangs under the bar at the end of the pane: the pane gets room under the bar
  // while the menu is open (an absolute box adds none itself), so the whole menu scrolls into
  // view above the save bar; closed, the room goes.
  function openAddMore(open) {
    addMoreList.hidden = !open;
    addMoreButton.setAttribute('aria-expanded', String(open));
    const pane = addMore.closest('.setlist-scroll');
    if (pane) { pane.style.paddingBottom = ''; pane.style.scrollPaddingBottom = ''; }
    if (open) {
      if (pane) {
        // the save pill floats over the pane's bottom: the menu stops above it
        const bar = $('save-bar');
        const paneBottom = pane.getBoundingClientRect().bottom;
        const covered = bar && !bar.hidden ? Math.max(0, paneBottom - bar.getBoundingClientRect().top + 8) : 0;
        const below = addMoreList.getBoundingClientRect().bottom - (paneBottom - covered);
        if (below > 0) pane.style.paddingBottom = `${Math.ceil(parseFloat(getComputedStyle(pane).paddingBottom) || 0) + Math.ceil(below) + 8}px`;
        if (covered) pane.style.scrollPaddingBottom = `${Math.ceil(covered)}px`;
      }
      addMoreList.scrollIntoView({ block: 'nearest' });
      addMoreList.querySelector('button').focus();
    }
  }
  addMoreButton.addEventListener('click', () => openAddMore(addMoreList.hidden));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !addMoreList.hidden) {
      openAddMore(false);
      addMoreButton.focus();
    }
  });
  document.addEventListener('pointerdown', (event) => {
    if (!addMoreList.hidden && !addMore.contains(event.target)) openAddMore(false);
  });

  // --- random song ideas (lib/suggest.js) ---------------------------------------------

  function currentSongIds() {
    return state.items.filter((it) => it.type === 'song' && it.songId).map((it) => it.songId);
  }

  // the theme chosen in "Idei de cântări" ("Oricare" = every song); "10 la întâmplare" uses it too
  const ideasTheme = $('ideas-theme');
  let themesLoaded = false;
  async function loadIdeaThemes() {
    if (themesLoaded) return;
    themesLoaded = true;
    const res = await api('/api/songs/themes').catch(() => null);
    const themes = res && res.ok ? res.body.themes : [];
    const keep = ideasTheme.value;
    ideasTheme.replaceChildren(el('option', { value: '', text: t('setlist.ideasAnyTheme') }),
      ...themes.map((x) => el('option', { value: x.name, text: `${x.name} (${x.count})` })));
    ideasTheme.value = themes.some((x) => x.name === keep) ? keep : '';
    $('ideas-theme-field').hidden = !themes.length;
  }

  async function fetchIdeas() {
    const qs = new URLSearchParams({ exclude: currentSongIds().join(',') });
    if (ideasTheme.value) qs.set('theme', ideasTheme.value);
    const res = await api(`/api/events/${state.event.id}/suggestions?${qs}`).catch(() => null);
    return res && res.ok ? res.body : null;
  }

  // "+ Altele → 10 cântări la întâmplare": the songs go into the programme (saved with it).
  async function addRandom() {
    const body = await fetchIdeas();
    if (!body) return showAction(t('common.networkError'));
    for (const song of body.songs) addSong(song);
    picked.ids.clear();
    showAction(t(body.songs.length ? (ideasTheme.value ? 'setlist.randomAddedTheme' : 'setlist.randomAdded') : (ideasTheme.value ? 'setlist.ideasEmptyTheme' : 'setlist.ideasEmpty'), { n: body.songs.length, theme: ideasTheme.value }));
    if (!ideas.hidden && ideas.open) loadIdeas();
  }

  const ideas = $('ideas');
  const ideasList = $('ideas-list');
  const ideasStatus = $('ideas-status');
  let ideasLoaded = false;

  function ideaRow(song) {
    const row = el('li', { class: 'ideas-row', 'data-song-id': song.id },
      el('span', { class: 'ideas-title' }, song.title, song.song_key ? el('span', { class: 'muted ideas-key', text: ` · ${t('library.key', { key: window.NOTATION.chord(song.song_key) })}` }) : null),
      el('button', { type: 'button', class: 'secondary ideas-add', 'data-icon': 'plus', text: t('setlist.ideasAdd'), 'aria-label': t('setlist.pickAddLabel', { title: song.title }),
        onclick: () => { addSong(song); picked.ids.clear(); row.remove(); if (!ideasList.children.length) ideasStatus.textContent = t('setlist.ideasAllAdded'); } }));
    return row;
  }

  async function loadIdeas() {
    ideasStatus.textContent = t('setlist.ideasLoading');
    ideasList.replaceChildren();
    const body = await fetchIdeas();
    ideasLoaded = true;
    if (!body) { ideasStatus.textContent = t('common.networkError'); return; }
    ideasStatus.textContent = body.songs.length ? '' : t(ideasTheme.value ? 'setlist.ideasEmptyTheme' : 'setlist.ideasEmpty', { theme: ideasTheme.value });
    ideasList.replaceChildren(...body.songs.map(ideaRow));
  }

  // Shown from the "Altele" menu; closed, it goes away (the pane stays "+ Cântare · Altele").
  function showIdeas() {
    ideas.hidden = false;
    ideas.open = true;
    ideas.scrollIntoView({ block: 'nearest' });
    ideas.querySelector('summary').focus();
  }
  ideas.addEventListener('toggle', () => {
    if (ideas.open) { loadIdeaThemes(); if (!ideasLoaded) loadIdeas(); } else ideas.hidden = true;
  });
  ideasTheme.addEventListener('change', loadIdeas);
  $('ideas-more').addEventListener('click', loadIdeas);

  $('add-bar').addEventListener('click', (event) => {
    const button = event.target.closest('[data-add]');
    if (!button) return;
    if (!addMoreList.hidden) openAddMore(false);
    if (button.dataset.add === 'random') {
      addRandom();
    } else if (button.dataset.add === 'ideas') {
      showIdeas();
    } else if (button.dataset.add === 'song') {
      picked.ids.clear();
      picked.count = 0;
      pickedProjector.clear(); // the "Pe proiector" marks start afresh with the dialog
      picked.last = -1;
      renderPickedCount();
      songSearch.reset();
      songDialog.showModal();
      songSearch.focus();
    } else {
      addItem(button.dataset.add);
    }
  });

  // --- start ------------------------------------------------------------------------

  wide.addEventListener('change', placeDetail);

  // "Doar text" switched (here or in the big lyrics): the song's sections re-render in place.
  document.addEventListener('textonly:change', () => { if (state.event && state.selected >= 0) renderDetail(); });

  // Chord notation switched (here or on another switch): re-render in place.
  document.addEventListener('notation:change', () => {
    if (!state.event) return;
    // The switch in the preview is re-created: keep the keyboard focus on it.
    const focused = document.activeElement && document.activeElement.closest('.notation-switch') ? document.activeElement.dataset.value : null;
    renderAll();
    const again = focused && document.querySelector(`#detail .notation-switch [data-value="${focused}"]`);
    if (again) again.focus();
  });

  document.addEventListener('i18n:change', () => {
    if (!state.event) return;
    actionMessage.replaceChildren();
    renderAll();
    renderDraftBanner();
    const focusedId = document.activeElement && document.activeElement.id;
    if (focusedId) $(focusedId)?.focus();
  });

  (async () => {
    const [meRes, eventRes] = await Promise.all([api('/api/auth/me'), api(`/api/events/${eventId}`)]);
    state.me = meRes.body;
    if (!eventRes.ok) {
      status.removeAttribute('data-i18n');
      status.textContent = eventRes.status === 404 ? t('setlist.notFound') : (eventRes.body.error || t('common.networkError'));
      return;
    }
    if (!canEdit(state.me)) songSearch.setOnline(false); // the school's picker: the library only
    ideas.hidden = true; // until "Idei de cântări" in the "Altele" menu
    applyEvent(eventRes.body, false);
    startPhotos();
    // ?tab=team (a notification about the team): that tab first, when the person has it
    const wantedTab = new URLSearchParams(window.location.search).get('tab');
    if (wantedTab && TABS.some((x) => x.name === wantedTab) && tabState.available.has(wantedTab)) showEditorTab(wantedTab, false);
    if (state.editing) {
      // Just created with "+ Eveniment nou": the "Detalii" row is open.
      const params = new URLSearchParams(window.location.search);
      if (params.has('new')) {
        quick.opened = true;
        renderQuickDetails();
        $('quick-details').open = true;
        params.delete('new');
        const query = params.toString();
        window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
      }
    }
    status.hidden = true;
    $('event').hidden = false;
    if (state.editing) checkDraft();
  })().catch(() => {
    status.removeAttribute('data-i18n');
    status.textContent = t('common.networkError');
  });
})();
