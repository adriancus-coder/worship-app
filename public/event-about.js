'use strict';

// "Despre eveniment": the event's notes (the room, the sermon, the cleaning…). They stand
// open only on the event page; the pages where people work (Pregătește, live, the console,
// Urmărește live) have a small button next to the event's name that opens them in a dialog.
// The button (#about-button, in each page's HTML) shows only when the event has notes.
//
//   EVENT_ABOUT.noteLines(notes)   -> the notes as <p> nodes, "Label: value" lines in two columns
//   EVENT_ABOUT.show(event)        -> the button for this event (hidden without notes)

(function () {
  const { el, formatDate } = window.PAGE;
  const { t } = window.I18N;
  let current = null;
  let dialog = null;

  // The notes as the planner writes them, one "Curățenie: Grupa 2" per line: the label quiet,
  // the value plain; any other line is a line of text.
  function noteLines(notes) {
    return String(notes || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
      const pair = /^([^:]{1,32}):\s+(\S.*)$/.exec(line);
      return pair
        ? el('p', { class: 'note-line' }, el('span', { class: 'note-label', text: pair[1] }), el('span', { class: 'sr-only', text: ': ' }), el('span', { class: 'note-value', text: pair[2] }))
        : el('p', { class: 'note-text', text: line });
    });
  }

  function open() {
    if (!current) return;
    if (!dialog) {
      dialog = el('dialog', { class: 'info-dialog about-dialog', id: 'about-dialog', 'aria-labelledby': 'about-dialog-heading' });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
      document.body.append(dialog);
    }
    dialog.replaceChildren(
      el('h2', { id: 'about-dialog-heading', text: current.name }),
      el('p', { class: 'about-when', text: [formatDate(current.eventDate), current.startTime].filter(Boolean).join(' · ') }),
      el('div', { class: 'event-notes' }, ...noteLines(current.notes)),
      el('div', { class: 'form-actions' }, el('button', { type: 'button', class: 'secondary', id: 'about-close', 'data-icon': 'check', text: t('info.ok'), onclick: () => dialog.close() })));
    if (!dialog.open) dialog.showModal();
  }

  function show(event) {
    const button = document.getElementById('about-button');
    current = event;
    button.hidden = !event || !String(event.notes || '').trim();
    button.title = t('setlist.aboutHeading');
    if (button.dataset.ready) return;
    button.dataset.ready = '1';
    button.addEventListener('click', open);
  }

  window.EVENT_ABOUT = { noteLines, show };
})();
