'use strict';

// The live speech translation on the projector ("Traducere · <limbă>"), shown as subtitles:
// three rows at one fixed size, each row filled word by word from the start edge. A word that
// is on the screen keeps its place; when the three rows are full the text moves up by exactly
// one row. Sanctuary Voice sends the whole paragraph again with every new word (up to several
// hundred characters), so fitting it like lyrics re-sized and re-broke all of it every time.
//
// Paragraphs run on in one stream: Sanctuary Voice closes a long paragraph at a sentence end
// and carries its last words over into the next one, and those words must not jump.
// When a lot of text arrives at once it is shown one row at a time (HOLD_MS), a little faster
// while many rows wait (HURRY_MS); nothing is skipped.
//
// createStream(), wrapRows() and holdFor() are pure (tested in scripts/test-lib.js); create()
// is the DOM view used by projector-render.js.

(function (root) {
  const isNode = typeof module === 'object' && module.exports;
  const ROWS = 3;
  const LINE_HEIGHT = 1.35; // .projector-captions line-height (styles.css)
  const SIZE_H = 0.09; // of the container height ...
  const SIZE_W = 0.052; // ... but never more than this share of its width (about 33 letters a row)
  const HOLD_MS = 1200; // a row stays at least this long before the text moves again
  const HURRY_MS = 600; // while more than HURRY_ROWS rows wait
  const HURRY_ROWS = 3;
  const KEEP_CHARS = 2000; // text that has moved out is dropped from this length on

  const clean = (lines) => (Array.isArray(lines) ? lines : [lines]).join(' ').replace(/\s+/g, ' ').trim();
  const join = (a, b) => (a && b ? `${a} ${b}` : a || b);

  // The running text: finished paragraphs + the one in progress, and `top`, the offset of the
  // first letter still on the screen.
  function createStream() {
    let done = '';
    let lastId = null; // the last finished paragraph
    let open = null; // { id, text } in progress
    let text = '';
    const stream = {
      top: 0,
      get text() { return text; },
      visible: () => text.slice(stream.top),
      // A frame's text. The same frame comes again with every other change on the screen, and a
      // late partial may follow its final: neither changes anything. -> true when text changed.
      push({ id, lines, partial }) {
        const words = clean(lines);
        if (!words) return false;
        const key = id ? String(id) : `t:${words}`;
        if (key === lastId) return false;
        if (open && open.id !== key) { done = join(done, open.text); open = null; } // its final was missed
        if (partial) open = { id: key, text: words };
        else { done = join(done, words); lastId = key; open = null; }
        const next = join(done, open ? open.text : '');
        // A paragraph just closed before its carried-over words came again: leave them on.
        if (text.startsWith(next)) return false;
        text = next;
        if (stream.top > text.length) stream.top = text.lastIndexOf(' ') + 1;
        return true;
      },
      // The screen moved on by `chars`.
      advance(chars) {
        stream.top += chars;
        const drop = Math.min(stream.top, done.length);
        if (drop < KEEP_CHARS) return;
        done = done.slice(drop).trimStart();
        const next = join(done, open ? open.text : '');
        stream.top = Math.max(0, stream.top - (text.length - next.length));
        text = next;
      },
    };
    return stream;
  }

  // Rows of whole words, each filled before the next one starts, so more text at the end never
  // moves an earlier row. A word wider than a row (or text written without spaces) is cut
  // between letters. -> [{ text, length }], length = the letters used, the space after included.
  function wrapRows(text, measure, maxW) {
    const rows = [];
    let row = '';
    let length = 0;
    const close = () => { rows.push({ text: row.trimEnd(), length }); row = ''; length = 0; };
    for (const word of String(text || '').match(/\S+\s*/g) || []) {
      if (measure((row + word).trimEnd()) <= maxW) { row += word; length += word.length; continue; }
      if (row) close();
      if (measure(word.trimEnd()) <= maxW) { row = word; length = word.length; continue; }
      for (const letter of word) {
        if (row && measure((row + letter).trimEnd()) > maxW) close();
        row += letter;
        length += letter.length;
      }
    }
    if (row) close();
    return rows;
  }

  // How long the current rows stay when `waiting` rows do not fit yet.
  const holdFor = (waiting) => (waiting > HURRY_ROWS ? HURRY_MS : HOLD_MS);

  // Lyrics translated by Sanctuary Voice come over the same way, a whole section at a time;
  // they keep the lyrics look. The id prefix is SV's (src/server/bridge/hub.ts #emitSong).
  const isSong = (frame) => /^song-/.test(String((frame && frame.entryId) || ''));

  const LOGIC = { ROWS, HOLD_MS, HURRY_MS, createStream, wrapRows, holdFor, isSong };
  if (isNode) {
    module.exports = LOGIC;
    return;
  }

  // --- the DOM view -----------------------------------------------------------------------

  const pen = document.createElement('canvas').getContext('2d');

  // The subtitles in `box` (.projector-text.projector-captions). push(frame) takes the text,
  // layout({ width, height, margin }) sizes it for the screen.
  function create(box) {
    const stream = createStream();
    const inner = document.createElement('div');
    inner.className = 'captions-rows';
    box.append(inner);
    let maxW = 0;
    let started = false;
    let movedAt = 0;
    let timer = null;

    function rowsNow() {
      const style = getComputedStyle(box);
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return wrapRows(stream.visible(), (s) => pen.measureText(s).width, maxW);
    }

    function paint(rows) {
      const shown = rows.slice(0, ROWS);
      while (inner.children.length > shown.length) inner.lastChild.remove();
      shown.forEach((row, i) => {
        let node = inner.children[i];
        if (!node) { node = document.createElement('div'); node.className = 'caption-row'; inner.append(node); }
        if (node.textContent !== row.text) node.textContent = row.text;
      });
    }

    function render() {
      if (!maxW) return;
      let rows = rowsNow();
      // The first text on this screen may be a paragraph well under way: begin at its end.
      if (!started && rows.length) {
        started = true;
        if (rows.length > ROWS) {
          stream.advance(rows.slice(0, -ROWS).reduce((n, r) => n + r.length, 0));
          rows = rows.slice(-ROWS);
        }
      }
      paint(rows);
      if (rows.length > ROWS && !timer) {
        timer = setTimeout(move, Math.max(0, movedAt + holdFor(rows.length - ROWS) - Date.now()));
      }
    }

    // Up by one row.
    function move() {
      timer = null;
      if (!box.isConnected) return; // another frame took the screen
      const rows = rowsNow();
      if (rows.length <= ROWS) { paint(rows); return; } // the window got wider meanwhile
      stream.advance(rows[0].length);
      movedAt = Date.now();
      if (inner.firstChild) inner.firstChild.remove();
      inner.classList.remove('moving');
      void inner.offsetWidth; // restart the movement
      inner.classList.add('moving');
      render();
    }

    return {
      push(frame) { if (stream.push({ id: frame.entryId, lines: frame.lines, partial: frame.partial })) render(); },
      layout({ width, height, margin }) {
        const size = Math.max(6, Math.min(height * SIZE_H, width * SIZE_W));
        box.style.fontSize = `${size.toFixed(2)}px`;
        box.style.height = `${(size * LINE_HEIGHT * ROWS).toFixed(2)}px`;
        maxW = width * (1 - 2 * margin / 100) - 1;
        render();
      },
    };
  }

  root.CAPTIONS = { ...LOGIC, create };
})(typeof window !== 'undefined' ? window : this);
