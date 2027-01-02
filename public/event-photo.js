'use strict';

// "Trimite poza" on the event page: a photo of the song list somebody wrote by hand. The dialog
// offers two ways: "Trimite operatorului" (POST /api/events/:id/photos, anyone in the team) and,
// for who edits the programme here and when the server has AI, "Pune cântările în program":
// the songs found in the library, in that order, each in the key
// written next to it. The photo is read by the AI (POST /api/events/songs/photo); the dialog
// shows what it read and the song found for it, to check. A song it is not sure of says so; one
// that is not in the library is looked up with the usual search (also on resursecrestine.ro).
// "Versuri" on a line opens the song found, to read its words; closing it goes back to the list.
// Only "Pune N cântări în program" changes the programme, and "Salvează" keeps it.
//
//   EVENT_PHOTO.create({ eventId, canPut(), songIds(), pickSong(query) -> Promise<song | null>,
//                        apply(rows, replace, sentPhotoId), onSent() }) -> { show(on), readSent(photo) }
//     readSent: a photo the operator got (public/event-photos.js) read straight into the list
//     rows: [{ song: { id, title, song_key, section_count }, transpose, teamNote }]

(function () {
  const { api, el } = window.PAGE;
  const { t } = window.I18N;
  const { keyAfter } = window.CHORDS;
  const $ = (id) => document.getElementById(id);
  const isMinor = (key) => /m$/.test(key || '');
  const shown = (key) => window.NOTATION.chord(key);

  // The key written on the list for this song: "Mi" alone follows the song's own mode.
  function writtenKey(row, song) {
    if (!row.key) return '';
    const minor = row.mode ? row.mode === 'minor' : Boolean(song && isMinor(song.song_key));
    return keyAfter(row.key + (minor ? 'm' : ''), 0) || '';
  }

  // Semitones from the song's key to the written one, the shortest way; null when that cannot
  // be said (the song has no key, or one is major and the other minor).
  function transposeTo(songKey, key) {
    if (!songKey || !key || isMinor(songKey) !== isMinor(key)) return null;
    for (const n of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) if (keyAfter(songKey, n) === key) return n;
    return null;
  }

  function create({ eventId, canPut, songIds, pickSong, apply, onSent }) {
    const dialog = $('photo-dialog');
    const file = $('photo-file');
    const button = $('photo-button');
    const list = $('photo-list');
    const status = $('photo-status');
    const message = $('photo-message');
    const state = { rows: null, replace: false, reading: 0, image: null, choosing: false, sentId: null };

    const inProgramme = (row) => !state.replace && Boolean(row.song) && songIds().includes(row.song.id);
    // What the person chose, else: every song found that is not in the programme already.
    const included = (row) => Boolean(row.song) && (row.include === null ? !inProgramme(row) : row.include);

    function choose(row, song) {
      row.song = song;
      row.include = null;
      if (!row.options.some((o) => o.id === song.id)) row.options = [song, ...row.options];
      row.sure = true;
    }

    function keyHint(row) {
      const key = writtenKey(row, row.song);
      if (!key) return null;
      const n = transposeTo(row.song.song_key, key);
      if (n === null) return t('songPhoto.keyAsNote', { key: shown(key) });
      return n ? t('songPhoto.keyMoved', { key: shown(key), original: shown(row.song.song_key) }) : t('songPhoto.keySame', { key: shown(key) });
    }

    // The words of the song found, over the list: nothing chosen there changes.
    const peek = $('photo-song-dialog');
    const peekStatus = $('photo-song-status');
    let peeking = 0;
    async function openSong(song, key) {
      const turn = ++peeking;
      $('photo-song-title').textContent = song.title;
      $('photo-song-key').textContent = key || '';
      $('photo-song-words').replaceChildren();
      peekStatus.className = 'muted';
      peekStatus.textContent = t('events.loading');
      peek.showModal();
      const res = await api(`/api/songs/${song.id}`).catch(() => null);
      if (turn !== peeking) return; // closed meanwhile
      if (!res || !res.ok) {
        peekStatus.className = 'message error';
        peekStatus.textContent = (res && res.body && res.body.error) || t('common.networkError');
        return;
      }
      peekStatus.textContent = '';
      $('photo-song-words').replaceChildren(...window.SONG_RENDER.sectionsView(res.body.song.sections, { textOnly: true, headingLevel: 3 }));
    }

    function rowNode(row, i) {
      const on = included(row);
      const search = el('button', {
        type: 'button', class: 'secondary photo-search', 'data-icon': 'search', text: t(row.song ? 'songPhoto.other' : 'songPhoto.find'),
        'aria-label': t(row.song ? 'songPhoto.otherFor' : 'songPhoto.findFor', { title: row.title }),
        onclick: async () => {
          const song = await pickSong(row.title);
          if (song) choose(row, song);
          render();
          list.children[i].querySelector('.photo-search').focus();
        },
      });
      const notes = [];
      if (!row.song) notes.push(el('p', { class: 'photo-warn', text: t('songPhoto.missing') }));
      else {
        if (!row.sure) notes.push(el('p', { class: 'photo-warn', text: t('songPhoto.unsure') }));
        if (inProgramme(row)) notes.push(el('p', { class: 'hint', text: t('songPhoto.already') }));
        const hint = keyHint(row);
        if (hint) notes.push(el('p', { class: 'hint photo-key', text: hint }));
      }
      // one line: the song found (tap: leave it out) and the search; what was written only when
      // it reads differently; the other candidates only while the first one is a guess
      const main = row.song
        ? el('button', {
          type: 'button', class: 'secondary plan-photo-include', 'aria-pressed': String(on), text: `${i + 1}. ${row.song.title}`,
          onclick: () => { row.include = !on; render(); list.children[i].querySelector('.plan-photo-include').focus(); },
        })
        : el('p', { class: 'photo-written', text: `${i + 1}. ${row.title}` });
      if (row.song && row.song.title.toLowerCase() !== row.title.toLowerCase()) notes.unshift(el('p', { class: 'hint', text: t('songPhoto.written', { title: row.title }) }));
      const guesses = !row.sure && row.options.length > 1
        ? el('select', {
          class: 'photo-song', 'aria-label': t('songPhoto.songFor', { title: row.title }),
          onchange: (event) => { row.song = row.options.find((o) => o.id === Number(event.target.value)); row.include = null; render(); list.children[i].querySelector('.photo-song').focus(); },
        }, row.options.map((o) => el('option', { value: String(o.id), text: o.title, selected: o.id === row.song.id })))
        : null;
      const words = row.song ? el('button', {
        type: 'button', class: 'secondary photo-words', 'data-icon': 'list', text: t('songPhoto.words'), 'aria-label': t('songPhoto.wordsFor', { title: row.song.title }),
        onclick: () => openSong(row.song, keyHint(row)),
      }) : null;
      return el('li', { class: `plan-photo-row photo-row${on || !row.song ? '' : ' off'}` }, el('div', { class: 'photo-found' }, main, search),
        el('div', { class: 'photo-facts' }, el('div', { class: 'photo-notes' }, ...notes), words), guesses);
    }

    function render() {
      const rows = state.rows || [];
      const n = rows.filter(included).length;
      $('photo-heading').textContent = t(state.choosing ? 'songPhoto.choiceHeading' : 'songPhoto.heading');
      $('photo-choice').hidden = !state.choosing;
      const put = canPut();
      $('photo-put-box').hidden = !put;
      $('photo-send').classList.toggle('secondary', put); // alone, it is the primary one
      $('photo-review').hidden = !rows.length;
      $('photo-mode').hidden = !rows.length || !songIds().length;
      for (const b of $('photo-mode').querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String((b.dataset.mode === 'replace') === state.replace));
      list.replaceChildren(...rows.map(rowNode));
      const add = $('photo-add');
      add.hidden = !rows.length;
      add.disabled = !n;
      add.textContent = t(n === 1 ? 'songPhoto.addOne' : 'songPhoto.add', { n });
      $('photo-again').hidden = !state.choosing && state.rows === null;
    }

    // A new photo in the dialog: everything of the one before goes. -> this photo's turn (closed
    // or another photo meanwhile: its answers are dropped)
    function begin(statusKey) {
      Object.assign(state, { rows: null, replace: false, image: null, choosing: false, sentId: null });
      message.textContent = '';
      status.textContent = t(statusKey);
      render();
      if (!dialog.open) dialog.showModal();
      return ++state.reading;
    }

    function fail(text) {
      status.textContent = '';
      message.textContent = text;
      state.rows = state.rows || [];
      render();
    }

    // The photo chosen: shown, with what to do with it.
    async function pick() {
      const chosen = (file.files || [])[0];
      file.value = ''; // the same photo can be chosen again
      if (!chosen) return;
      const turn = begin('songPhoto.loading');
      let image;
      try {
        image = await window.PHOTO.shrink(chosen);
      } catch (err) {
        if (turn === state.reading) fail(t('plan.photoUnreadable'));
        return;
      }
      if (turn !== state.reading) return;
      Object.assign(state, { image, choosing: true });
      status.textContent = '';
      $('photo-preview').src = image;
      $('photo-preview').alt = t('songPhoto.previewAlt');
      $('photo-note').value = '';
      render();
      (canPut() ? $('photo-put') : $('photo-send')).focus();
    }

    // A photo already sent to the operator: read right away.
    async function readSent(photo) {
      const turn = begin('songPhoto.loading');
      try {
        const res = await fetch(photo.image);
        if (!res.ok) throw new Error('image');
        const image = await window.PHOTO.shrink(await res.blob());
        if (turn !== state.reading) return;
        Object.assign(state, { image, sentId: photo.id });
        await read();
      } catch (err) {
        if (turn === state.reading) fail(t('common.networkError'));
      }
    }

    async function read() {
      const turn = state.reading;
      state.choosing = false;
      message.textContent = '';
      status.textContent = t('songPhoto.reading');
      render();
      const res = await api('/api/events/songs/photo', { method: 'POST', body: { image: state.image } }).catch(() => null);
      if (turn !== state.reading) return;
      status.textContent = '';
      state.rows = res && res.ok ? res.body.songs.map((s) => ({ ...s, song: s.options[0] || null, include: null })) : [];
      if (!res || !res.ok) {
        message.textContent = (res && res.body && res.body.error) || t('common.networkError');
        state.choosing = state.sentId === null; // it can still go to the operator
      } else if (!state.rows.length) message.textContent = t('songPhoto.none');
      render();
    }

    async function send() {
      const turn = state.reading;
      const buttons = [$('photo-send'), $('photo-put'), $('photo-again')];
      message.textContent = '';
      status.textContent = t('songPhoto.sending');
      for (const b of buttons) b.disabled = true;
      const res = await api(`/api/events/${eventId}/photos`, { method: 'POST', body: { image: state.image, note: $('photo-note').value } }).catch(() => null);
      for (const b of buttons) b.disabled = false;
      if (res && res.ok) onSent();
      if (turn !== state.reading) return;
      status.textContent = '';
      if (res && res.ok) dialog.close();
      else message.textContent = (res && res.body && res.body.error) || t('common.networkError');
    }

    function add() {
      const rows = state.rows.filter(included).map((row) => {
        const key = writtenKey(row, row.song);
        const n = transposeTo(row.song.song_key, key);
        return { song: row.song, transpose: n || 0, teamNote: key && n === null ? t('songPhoto.keyNote', { key: shown(key) }) : '' };
      });
      if (!rows.length) return;
      const { replace, sentId } = state;
      dialog.close();
      apply(rows, replace, sentId);
    }

    button.addEventListener('click', () => file.click());
    $('photo-again').addEventListener('click', () => file.click());
    file.addEventListener('change', pick);
    $('photo-put').addEventListener('click', read);
    $('photo-send').addEventListener('click', send);
    for (const b of $('photo-mode').querySelectorAll('[data-mode]')) {
      b.addEventListener('click', () => { state.replace = b.dataset.mode === 'replace'; render(); });
    }
    $('photo-add').addEventListener('click', add);
    $('photo-cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { state.reading += 1; });
    for (const close of [$('photo-song-close'), $('photo-song-x')]) close.addEventListener('click', () => peek.close());
    peek.addEventListener('close', () => { peeking += 1; });
    document.addEventListener('i18n:change', () => { if (dialog.open) render(); });
    document.addEventListener('notation:change', () => { if (dialog.open) render(); });

    return { show(on) { button.hidden = !on; }, readSent };
  }

  window.EVENT_PHOTO = { create, transposeTo };
})();
