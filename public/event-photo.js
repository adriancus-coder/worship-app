'use strict';

// ✨ "Din poză" in the event editor's add bar (only when the server has AI): a photo of the song
// list somebody wrote by hand -> the songs found in the library, in that order, each in the key
// written next to it. The photo is read by the AI (POST /api/events/songs/photo); the dialog
// shows what it read and the song found for it, to check. A song it is not sure of says so; one
// that is not in the library is looked up with the usual search (also on resursecrestine.ro).
// Only "Pune N cântări în program" changes the programme, and "Salvează" keeps it.
//
//   EVENT_PHOTO.create({ songIds(), pickSong(query) -> Promise<song | null>, apply(rows, replace) })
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

  function create({ songIds, pickSong, apply }) {
    const dialog = $('photo-dialog');
    const file = $('photo-file');
    const button = $('photo-button');
    const list = $('photo-list');
    const status = $('photo-status');
    const message = $('photo-message');
    const state = { rows: null, replace: false, reading: 0 };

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
      return el('li', { class: `plan-photo-row photo-row${on || !row.song ? '' : ' off'}` }, el('div', { class: 'photo-found' }, main, search), ...notes, guesses);
    }

    function render() {
      const rows = state.rows || [];
      const n = rows.filter(included).length;
      $('photo-review').hidden = !rows.length;
      $('photo-mode').hidden = !rows.length || !songIds().length;
      for (const b of $('photo-mode').querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String((b.dataset.mode === 'replace') === state.replace));
      list.replaceChildren(...rows.map(rowNode));
      const add = $('photo-add');
      add.hidden = !rows.length;
      add.disabled = !n;
      add.textContent = t(n === 1 ? 'songPhoto.addOne' : 'songPhoto.add', { n });
      $('photo-again').hidden = state.rows === null;
    }

    async function read() {
      const chosen = (file.files || [])[0];
      file.value = ''; // the same photo can be chosen again
      if (!chosen) return;
      const turn = ++state.reading; // closed or another photo meanwhile: this answer is dropped
      Object.assign(state, { rows: null, replace: false });
      message.textContent = '';
      status.textContent = t('songPhoto.reading');
      render();
      if (!dialog.open) dialog.showModal();
      let res;
      try {
        res = await api('/api/events/songs/photo', { method: 'POST', body: { image: await window.PHOTO.shrink(chosen) } });
      } catch (err) {
        res = { ok: false, body: { error: t(err && err.message === 'image' ? 'plan.photoUnreadable' : 'common.networkError') } };
      }
      if (turn !== state.reading) return;
      status.textContent = '';
      state.rows = res.ok ? res.body.songs.map((s) => ({ ...s, song: s.options[0] || null, include: null })) : [];
      if (!res.ok) message.textContent = (res.body && res.body.error) || t('common.networkError');
      else if (!state.rows.length) message.textContent = t('songPhoto.none');
      render();
    }

    function add() {
      const rows = state.rows.filter(included).map((row) => {
        const key = writtenKey(row, row.song);
        const n = transposeTo(row.song.song_key, key);
        return { song: row.song, transpose: n || 0, teamNote: key && n === null ? t('songPhoto.keyNote', { key: shown(key) }) : '' };
      });
      if (!rows.length) return;
      const { replace } = state;
      dialog.close();
      apply(rows, replace);
    }

    button.addEventListener('click', () => file.click());
    $('photo-again').addEventListener('click', () => file.click());
    file.addEventListener('change', read);
    for (const b of $('photo-mode').querySelectorAll('[data-mode]')) {
      b.addEventListener('click', () => { state.replace = b.dataset.mode === 'replace'; render(); });
    }
    $('photo-add').addEventListener('click', add);
    $('photo-cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { state.reading += 1; });
    document.addEventListener('i18n:change', () => { if (dialog.open) render(); });
    document.addEventListener('notation:change', () => { if (dialog.open) render(); });

    return { show(on) { button.hidden = !on; } };
  }

  window.EVENT_PHOTO = { create, transposeTo };
})();
