'use strict';

// The song editor as a component: a "Detalii" card (title, author, key with its value
// large and a hint while empty), "Lipește toată cântarea" (the whole text at once, split
// into sections by "Recunoaște secțiunile"), the sections (type, label, text with
// chords in brackets or pasted chord-over-lyrics lines, note; move / remove / add) and the
// live preview in the reader's notation. The /songs/new and /songs/:id/edit page
// (public/song-edit.js) and the live "+ Cântare nouă" sheet (public/live-new-song.js) use
// the SAME component, so a song written during the service is edited exactly like one
// written at home. Saving is the caller's (POST / PUT /api/songs).
//
//   const editor = SONG_EDITOR.create(container, { ids, sectionPrefix, headingLevel, extra })
//     editor.setSong(song)      // { title, author, song_key, sections } (or null: empty)
//     editor.payload()          // what /api/songs takes
//     editor.isDirty()          // changed since setSong / reset
//     editor.reset({ title })   // empty, optionally a prefilled title
//     editor.focusTitle(); editor.onChange(cb); editor.fields (title, author, key)
//     editor.showSection(i)     // scrolls to a section (the one on the projector)
//
// "Împarte în două" on a section: its lines become buttons, the one tapped starts the second
// part; both parts keep the type (a label gets "(2)"), the note stays on the first.

(function () {
  const { el } = window.PAGE;
  const { t } = window.I18N;
  const { chordsOverLyricsToInline, stripChords, keepChords, SHOWN } = window.CHORDS;
  const { SECTION_TYPES, SONG_KEYS, sectionLabels } = window.SECTIONS;

  const emptySection = () => ({ type: 'verse', label: '', content: '', note: '' });

  function create(container, options = {}) {
    const p = options.prefix || 'se';
    const ids = { title: `${p}-title`, author: `${p}-author`, key: `${p}-key`, sections: `${p}-sections-editor`, addSection: `${p}-add-section`, preview: `${p}-preview`, ...(options.ids || {}) };
    const sectionPrefix = options.sectionPrefix || `${p}-section`;
    const h = `h${options.headingLevel || 2}`;
    const state = { sections: [emptySection()], base: '', splitting: null }; // splitting: the section whose lines are offered
    const listeners = [];
    const changed = () => { for (const cb of listeners) cb(); };

    // --- markup ---
    const titleInput = el('input', { type: 'text', id: ids.title, maxlength: '200', required: true, oninput: changed });
    const authorInput = el('input', { type: 'text', id: ids.author, maxlength: '200', oninput: changed });
    const keySelect = el('select', { id: ids.key, onchange: changed });
    // Themes ("tematică"): one field, names separated by commas, with the library's themes
    // as suggestions (GET /api/songs/themes, a datalist).
    const themesList = el('datalist', { id: `${ids.key}-themes-list` });
    const themesInput = el('input', { type: 'text', id: `${ids.key}-themes`, maxlength: '450', autocomplete: 'off', list: themesList.id, oninput: changed });
    const themesHint = el('span', { class: 'hint', id: `${ids.key}-themes-hint` });
    themesInput.setAttribute('aria-describedby', themesHint.id);
    // Which library (migration 060): the church's or the Sunday school's; a choice for those
    // with both rights (song-edit.js sets what is allowed), else fixed.
    const collectionLabel = el('span', { class: 'field-label', id: `${ids.key}-collection-label` });
    const collectionButtons = ['main', 'school'].map((value) => el('button', { type: 'button', 'data-collection': value, 'aria-pressed': String(value === 'main'), onclick: () => setCollection(value) }));
    const collectionGroup = el('div', { class: 'choice-group editor-collection', role: 'group', 'aria-labelledby': collectionLabel.id }, ...collectionButtons);
    const collectionField = el('div', { class: 'field editor-collection-field', hidden: true }, collectionLabel, collectionGroup);
    let collectionValue = 'main';
    let collectionAllowed = ['main', 'school'];
    function setCollection(value) {
      collectionValue = collectionAllowed.includes(value) ? value : collectionAllowed[0];
      for (const button of collectionButtons) {
        button.setAttribute('aria-pressed', String(button.dataset.collection === collectionValue));
        button.hidden = !collectionAllowed.includes(button.dataset.collection);
      }
      collectionField.hidden = collectionAllowed.length < 2;
      changed();
    }
    // "Lipește toată cântarea": the whole text at once, "Recunoaște secțiunile" splits it
    // (SECTIONS.splitPastedSong); the type of each section is then set in its own field.
    // Open on an empty song, folded on one that has sections.
    const pasteArea = el('textarea', { id: `${p}-paste`, class: 'mono', rows: 8, spellcheck: 'false', 'aria-describedby': `${p}-paste-hint` });
    const pasteButton = el('button', { type: 'button', id: `${p}-paste-recognize`, class: 'secondary', 'data-icon': 'sparkle' });
    const pasteHint = el('span', { class: 'hint', id: `${p}-paste-hint` });
    const pasteMessage = el('p', { class: 'message', id: `${p}-paste-message`, role: 'status', 'aria-live': 'polite' });
    const pasteSummary = el('summary');
    const pasteBox = el('details', { class: 'editor-paste', id: `${p}-paste-box` }, pasteSummary,
      el('div', { class: 'field' }, el('label', { for: pasteArea.id }), pasteArea, pasteHint), pasteButton, pasteMessage);
    function recognise() {
      const found = window.SECTIONS.splitPastedSong(pasteArea.value);
      pasteMessage.className = 'message';
      if (!found.length) { pasteMessage.textContent = t('editor.pasteNone'); pasteMessage.classList.add('error'); pasteArea.focus(); return; }
      if (state.sections.some((x) => x.content.trim()) && !window.confirm(t('editor.pasteReplaceConfirm', { n: found.length }))) return;
      state.sections = found;
      pasteArea.value = '';
      pasteBox.open = false;
      renderSections();
      pasteMessage.textContent = t(found.length === 1 ? 'editor.pasteDoneOne' : 'editor.pasteDone', { n: found.length });
      pasteMessage.classList.add('success');
      changed();
      sectionsBox.querySelector(`#${sectionPrefix}-0-type`).focus();
    }
    pasteButton.addEventListener('click', recognise);
    const sectionsBox = el('div', { id: ids.sections, class: 'sections-editor' });
    const addButton = el('button', { type: 'button', id: ids.addSection, class: 'secondary', 'data-icon': 'plus' });
    const preview = el('div', { id: ids.preview });
    const labels = { details: el(h, { id: `${ids.key}-details-heading` }), title: el('label', { for: ids.title }), author: el('label', { for: ids.author }), key: el('label', { for: ids.key }), themes: el('label', { for: themesInput.id }), sections: el(h), preview: el(h, { id: `${ids.preview}-heading` }) };
    // The key row: the current value large in the reader's notation next to the picker, and a
    // hint while it is empty ("Adaugă tonul ca să poți transpune").
    const keyValue = el('output', { class: 'song-key-value editor-key-value', for: ids.key, 'aria-live': 'polite' });
    const keyHint = el('span', { class: 'hint editor-key-hint', id: `${ids.key}-hint` });
    keySelect.setAttribute('aria-describedby', keyHint.id);
    container.classList.add('song-editor');
    container.replaceChildren(
      el('section', { class: 'editor-details', 'aria-labelledby': labels.details.id },
        labels.details,
        el('div', { class: 'field' }, labels.title, titleInput),
        el('div', { class: 'field' }, labels.author, authorInput),
        el('div', { class: 'field editor-key-field' }, labels.key,
          el('div', { class: 'editor-key-row' }, keyValue, keySelect),
          keyHint),
        el('div', { class: 'field' }, labels.themes, themesInput, themesList, themesHint),
        collectionField),
      options.extra || '',
      labels.sections,
      pasteBox,
      sectionsBox,
      addButton,
      el('section', { class: 'editor-preview', 'aria-labelledby': `${ids.preview}-heading` },
        el('div', { class: 'editor-preview-head' }, labels.preview, window.NOTATION.createSwitch()),
        preview));

    function renderKeys() {
      const value = keySelect.value;
      keySelect.replaceChildren(
        el('option', { value: '', text: t('editor.keyNone') }),
        // Shown in the reader's notation (Sol, Lam); the value stays the letter key.
        ...SONG_KEYS.map((key) => el('option', { value: key, text: window.NOTATION.chord(key) })));
      keySelect.value = value;
      renderKeyValue();
    }

    function renderKeyValue() {
      const key = keySelect.value;
      keyValue.textContent = key ? window.NOTATION.chord(key) : t('editor.keyNone');
      keyValue.classList.toggle('song-key-unset-text', !key);
      keyHint.textContent = key ? '' : t('editor.keyHint');
      keyHint.hidden = Boolean(key);
    }
    keySelect.addEventListener('change', renderKeyValue);

    function field(id, labelText, control, hint) {
      return el('div', { class: 'field' },
        el('label', { for: id, text: labelText }),
        control,
        hint ? el('span', { class: 'hint', id: `${id}-hint`, text: hint }) : null);
    }

    const rowsFor = (content) => Math.min(16, Math.max(4, String(content).split('\n').length + 1));

    // Updates the computed labels without rebuilding the form (keeps focus while typing).
    function refreshLabels() {
      const names = sectionLabels(state.sections, t);
      sectionsBox.querySelectorAll('.section-editor').forEach((fieldset, i) => {
        fieldset.querySelector('legend').textContent = names[i];
        fieldset.querySelector('[data-action="up"]').setAttribute('aria-label', t('editor.moveUp', { label: names[i] }));
        fieldset.querySelector('[data-action="down"]').setAttribute('aria-label', t('editor.moveDown', { label: names[i] }));
        fieldset.querySelector('[data-action="remove"]').setAttribute('aria-label', t('editor.removeSection', { label: names[i] }));
        const split = fieldset.querySelector('[data-action="split"]');
        split.setAttribute('aria-label', t('editor.splitLabel', { label: names[i] }));
        split.disabled = !splitLines(state.sections[i].content).starts.length;
      });
    }

    // The lines of a section and the ones a second part can start with (words, not the first).
    function splitLines(content) {
      const lines = chordsOverLyricsToInline(content || '').split('\n');
      const sung = lines.map((line, i) => (stripChords(line).trim() ? i : -1)).filter((i) => i >= 0);
      return { lines, sung, starts: sung.slice(1) };
    }

    function splitAt(index, line) {
      const section = state.sections[index];
      const { lines } = splitLines(section.content);
      let cut = line;
      while (cut > 0 && lines[cut - 1].trim() && !stripChords(lines[cut - 1]).trim()) cut -= 1; // its chord line comes along
      const tidy = (part) => part.join('\n').replace(/^(?:[ \t]*\n)+|\s+$/g, '');
      const label = (section.label || '').trim();
      state.sections.splice(index, 1,
        { ...section, content: tidy(lines.slice(0, cut)) },
        { type: section.type, label: label ? `${label.slice(0, 56)} (2)` : '', content: tidy(lines.slice(cut)), note: '' });
      state.splitting = null;
      renderSections();
      changed();
      const second = sectionsBox.querySelector(`#${sectionPrefix}-${index + 1}-content`);
      second.focus({ preventScroll: true });
      sectionsBox.children[index].scrollIntoView({ block: 'start' });
    }

    // "Cu ce rând începe partea a doua?": one button per line, in place of the text field.
    function splitPicker(section, index) {
      const { lines, sung, starts } = splitLines(section.content);
      const cancel = () => { state.splitting = null; renderSections(); focusTool('split', index); };
      return el('div', { class: 'split-picker', role: 'group', 'aria-labelledby': `${sectionPrefix}-${index}-split-ask`, onkeydown: (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); } } },
        el('p', { class: 'split-ask', id: `${sectionPrefix}-${index}-split-ask`, text: t('editor.splitAsk') }),
        el('p', { class: 'split-first', text: stripChords(lines[sung[0]]) }),
        ...starts.map((i) => el('button', { type: 'button', class: 'secondary split-line', 'data-line': i, text: stripChords(lines[i]), onclick: () => splitAt(index, i) })),
        el('button', { type: 'button', class: 'secondary split-cancel', 'data-icon': 'close', text: t('editor.splitCancel'), onclick: cancel }));
    }

    function toolButton(action, index, symbol, disabled) {
      return el('button', {
        type: 'button', class: 'secondary icon-button', 'data-action': action, 'data-index': index, disabled,
        onclick: () => onTool(action, index),
      }, el('span', { 'aria-hidden': 'true', text: symbol }));
    }

    function renderSections() {
      schedulePreview(); // sections added, removed or moved
      const count = state.sections.length;
      sectionsBox.replaceChildren(...state.sections.map((section, i) => {
        const id = `${sectionPrefix}-${i}`;
        const typeSelect = el('select', {
          id: `${id}-type`,
          onchange: (event) => { section.type = event.target.value; refreshLabels(); changed(); },
        }, SECTION_TYPES.map((type) => el('option', { value: type, text: t(`songs.sectionTypes.${type}`) })));
        typeSelect.value = section.type;
        // Chords hidden in the app: the field has the words alone; the stored chords are put back
        // behind every edit (CHORDS.keepChords, always from the text the section came with).
        let source = section.content;
        const words = SHOWN ? source : stripChords(source);
        const content = el('textarea', {
          id: `${id}-content`, class: SHOWN ? 'mono' : 'lyrics-field', rows: rowsFor(words), spellcheck: 'false', autocapitalize: 'sentences',
          'aria-describedby': `${id}-content-hint`, value: words,
          oninput: (event) => { section.content = SHOWN ? event.target.value : keepChords(source, event.target.value); refreshLabels(); changed(); },
          // Pasted "chord line above lyric line" text becomes inline ChordPro; a label-only
          // first line ("Refren:") that the section type already says is dropped.
          onblur: (event) => {
            const converted = window.SECTIONS.stripLeadingLabel(chordsOverLyricsToInline(event.target.value), section.type);
            if (converted !== event.target.value) {
              event.target.value = SHOWN ? converted : stripChords(converted);
              if (stripChords(converted) !== converted) source = converted; // pasted with chords: those now
              section.content = SHOWN ? converted : keepChords(source, stripChords(converted));
              changed();
            }
          },
        });
        return el('fieldset', { class: 'section-editor' },
          el('legend'),
          el('div', { class: 'section-fields' },
            field(`${id}-type`, t('editor.typeLabel'), typeSelect),
            field(`${id}-label`, t('editor.customLabel'), el('input', {
              type: 'text', id: `${id}-label`, maxlength: '60', value: section.label || '',
              oninput: (event) => { section.label = event.target.value; refreshLabels(); changed(); },
            }))),
          state.splitting === section ? splitPicker(section, i) : field(`${id}-content`, t('editor.contentLabel'), content, t('editor.contentHint')),
          field(`${id}-note`, t('editor.noteLabel'), el('input', {
            type: 'text', id: `${id}-note`, maxlength: '300', value: section.note || '',
            oninput: (event) => { section.note = event.target.value; changed(); },
          })),
          el('div', { class: 'section-tools' },
            el('button', { type: 'button', class: 'secondary section-split', 'data-action': 'split', 'data-index': i, 'data-icon': 'split', text: t('editor.split'), hidden: state.splitting === section, onclick: () => onTool('split', i) }),
            toolButton('up', i, '↑', i === 0),
            toolButton('down', i, '↓', i === count - 1),
            toolButton('remove', i, '✕', count === 1)));
      }));
      refreshLabels();
    }

    function focusTool(action, index) {
      const target = sectionsBox.querySelector(`[data-action="${action}"][data-index="${index}"]`);
      if (target && !target.disabled) target.focus();
      else sectionsBox.querySelector(`#${sectionPrefix}-${index}-type`)?.focus();
    }

    function onTool(action, index) {
      const list = state.sections;
      if (action === 'split') {
        state.splitting = list[index];
        renderSections();
        sectionsBox.querySelector('.split-line').focus();
        return;
      }
      if (action === 'up' && index > 0) {
        [list[index - 1], list[index]] = [list[index], list[index - 1]];
        renderSections();
        focusTool('up', index - 1);
      } else if (action === 'down' && index < list.length - 1) {
        [list[index + 1], list[index]] = [list[index], list[index + 1]];
        renderSections();
        focusTool('down', index + 1);
      } else if (action === 'remove' && list.length > 1) {
        list.splice(index, 1);
        renderSections();
        focusTool('remove', Math.min(index, list.length - 1));
      } else return;
      changed();
    }

    // Live preview of the sections as they will be shown (chords in the reader's notation).
    let previewTimer = null;
    function renderPreview() {
      clearTimeout(previewTimer);
      const sections = state.sections
        .filter((s) => s.content && s.content.trim())
        .map((s) => ({ type: s.type, label: s.label, note: s.note, content: chordsOverLyricsToInline(s.content) }));
      preview.replaceChildren(...(sections.length
        ? window.SONG_RENDER.sectionsView(sections, { headingLevel: (options.headingLevel || 2) + 1 })
        : [el('p', { class: 'muted', text: t('editor.previewEmpty') })]));
    }
    function schedulePreview() {
      clearTimeout(previewTimer);
      previewTimer = setTimeout(renderPreview, 200);
    }
    container.addEventListener('input', schedulePreview);
    container.addEventListener('change', schedulePreview);
    addButton.addEventListener('click', () => {
      state.sections.push(emptySection());
      renderSections();
      sectionsBox.querySelector(`#${sectionPrefix}-${state.sections.length - 1}-type`).focus();
      changed();
    });

    function renderTexts() {
      labels.details.textContent = t('editor.detailsHeading');
      labels.title.textContent = t('editor.titleLabel');
      labels.author.textContent = t('editor.authorLabel');
      labels.key.textContent = t('editor.keyLabel');
      labels.themes.textContent = t('editor.themesLabel');
      themesHint.textContent = t('editor.themesHint');
      collectionLabel.textContent = t('editor.collectionLabel');
      for (const button of collectionButtons) button.textContent = t(button.dataset.collection === 'school' ? 'library.collectionSchool' : 'library.collectionMain');
      labels.sections.textContent = t('editor.sectionsHeading');
      pasteSummary.textContent = t('editor.pasteSummary');
      pasteBox.querySelector('label').textContent = t('editor.pasteLabel');
      pasteArea.placeholder = t('editor.pastePlaceholder');
      pasteHint.textContent = t('editor.pasteHint');
      pasteButton.textContent = t('editor.pasteRecognize');
      labels.preview.textContent = t('editor.previewHeading');
      addButton.textContent = t('editor.addSection');
    }

    function render() {
      renderTexts();
      renderKeys();
      renderSections();
      renderPreview();
    }

    function payload() {
      return {
        title: titleInput.value,
        author: authorInput.value,
        song_key: keySelect.value,
        themes: themesInput.value.split(',').map((x) => x.trim()).filter(Boolean),
        collection: collectionValue,
        sections: state.sections.map((s) => ({ type: s.type, label: s.label, content: chordsOverLyricsToInline(s.content), note: s.note })),
      };
    }
    const snapshot = () => JSON.stringify(payload());

    function setSong(song) {
      const s = song || {};
      state.splitting = null;
      state.sections = s.sections && s.sections.length
        ? s.sections.map((x) => ({ type: x.type || 'verse', label: x.label || '', content: x.content || '', note: x.note || '' }))
        : [emptySection()];
      titleInput.value = s.title || '';
      authorInput.value = s.author || '';
      themesInput.value = (s.themes || []).join(', ');
      collectionValue = collectionAllowed.includes(s.collection) ? s.collection : collectionAllowed[0];
      setCollection(collectionValue);
      renderKeys();
      keySelect.value = s.song_key || '';
      renderKeyValue();
      pasteBox.open = !state.sections.some((x) => x.content.trim()); // open for an empty song
      pasteMessage.textContent = '';
      render();
      state.base = snapshot();
    }

    document.addEventListener('notation:change', () => { renderKeys(); renderPreview(); });
    // the library's themes as suggestions (best effort)
    window.PAGE.api('/api/songs/themes').then((res) => {
      // the library's themes first, then the thematic index (lib/themes.js)
      if (res.ok) themesList.replaceChildren(...[...res.body.themes.map((x) => x.name), ...(res.body.index || [])].filter((name, i, all) => all.indexOf(name) === i).map((name) => el('option', { value: name })));
    }).catch(() => {});
    document.addEventListener('i18n:change', render);
    setSong(null);

    return {
      setSong,
      payload,
      isDirty: () => snapshot() !== state.base,
      // Marks the current content as the saved state (nothing to lose).
      markClean: () => { state.base = snapshot(); },
      reset(prefill = {}) { setSong({ title: prefill.title || '' }); },
      focusTitle: () => titleInput.focus(),
      showSection: (index) => { const box = sectionsBox.children[index]; if (box) box.scrollIntoView({ block: 'start' }); },
      onChange: (cb) => listeners.push(cb),
      render,
      fields: { title: titleInput, author: authorInput, key: keySelect, themes: themesInput },
      // the libraries this user may write into (['main', 'school'], ['school']…); the song's
      // own stays when allowed
      setCollections(list) { collectionAllowed = list.length ? list : ['main']; setCollection(collectionValue); state.base = snapshot(); },
      collection: () => collectionValue,
      // A song is written when it has a title or any text.
      hasText: () => Boolean(titleInput.value.trim() || state.sections.some((s) => s.content.trim())),
    };
  }

  window.SONG_EDITOR = { create };
})();
