'use strict';

// The live speech translation on the projector ("Traducere · <limbă>"), as text that flows: four
// rows at one fixed size, from a quarter of the screen down, filled from the top down, word after word. A
// word that is on the screen keeps its place; when the rows are full the text glides up by one
// row. Sanctuary Voice sends the whole paragraph again with every new word (up to several
// hundred characters), so fitting it like lyrics re-sized and re-broke all of it every time.
//
// Paragraphs run on in one stream: Sanctuary Voice closes a long paragraph at a sentence end
// and carries its last words over into the next one, and those words must not jump.
// Words often arrive several at once: they are let in one by one (wordDelay), the quicker the
// more of them wait, and a row stays at least HOLD_MS (HURRY_MS when far behind). Nothing is
// skipped.
//
// createStream(), wrapRows(), wordDelay() and holdFor() are pure (tested in
// scripts/test-lib.js); create() is the DOM view used by projector-render.js.

(function (root) {
  const isNode = typeof module === 'object' && module.exports;
  const ROWS = 4;
  const LINE_HEIGHT = 1.35; // .projector-captions line-height (styles.css)
  const SIZE_H = 0.105; // of the container height ...
  const SIZE_W = 0.06; // ... but never more than this share of its width (about 28 letters a row)
  const TOP = 0.25; // where the rows begin, of the container height (higher when they would not fit)
  const INSET = 0.03; // of the row width, at the start edge: rows end unevenly, so this centres the block
  const SPREAD_MS = 2000; // the words that wait are let in over about this long,
  const WORD_MIN_MS = 70; // one word every so often at the quickest
  const WORD_MAX_MS = 300; // and at the slowest (speech brings one about every 400 ms)
  const HOLD_MS = 1200; // a row stays at least this long before the text moves again
  const HURRY_MS = 650; // while more than HURRY_WORDS words wait (the glide takes 600 ms)
  const HURRY_WORDS = 20;
  const KEEP_CHARS = 2000; // text that has moved out is dropped from this length on

  const clean = (lines) => (Array.isArray(lines) ? lines : [lines]).join(' ').replace(/\s+/g, ' ').trim();
  const join = (a, b) => (a && b ? `${a} ${b}` : a || b);

  // The running text: finished paragraphs + the one in progress; `top` is the offset
  // of the first letter still on the screen, `end` the offset up to which words were let in.
  function createStream() {
    let done = '';
    let lastId = null; // the last finished paragraph
    let open = null; // { id, text } in progress
    let text = '';
    const stream = {
      top: 0,
      end: 0,
      get text() { return text; },
      visible: (end = stream.end) => text.slice(stream.top, end),
      waiting: () => (text.slice(stream.end).match(/\S+/g) || []).length,
      // `end` after the next word (a few letters in text written without spaces).
      next() {
        const word = /^\s*(\S+)/.exec(text.slice(stream.end));
        if (!word) return stream.end;
        return stream.end + word[0].length - (word[1].length > 30 ? word[1].length - 4 : 0);
      },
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
        stream.end = Math.min(stream.end, text.length);
        if (stream.top > stream.end) stream.top = text.lastIndexOf(' ') + 1;
        stream.end = Math.max(stream.end, stream.top);
        return true;
      },
      // The screen moved on by `chars`.
      advance(chars) {
        stream.top += chars;
        const drop = Math.min(stream.top, done.length);
        if (drop < KEEP_CHARS) return;
        done = done.slice(drop).trimStart();
        const next = join(done, open ? open.text : '');
        const gone = text.length - next.length;
        stream.top = Math.max(0, stream.top - gone);
        stream.end = Math.max(stream.top, stream.end - gone);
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

  // How long until the next word, and how long the rows stay, when `waiting` words wait.
  const wordDelay = (waiting) => Math.min(WORD_MAX_MS, Math.max(WORD_MIN_MS, SPREAD_MS / Math.max(1, waiting)));
  const holdFor = (waiting) => (waiting > HURRY_WORDS ? HURRY_MS : HOLD_MS);

  // Lyrics translated by Sanctuary Voice come over the same way, a whole section at a time;
  // they keep the lyrics look. The id prefix is SV's (src/server/bridge/hub.ts #emitSong).
  const isSong = (frame) => /^song-/.test(String((frame && frame.entryId) || ''));

  const LOGIC = { ROWS, HOLD_MS, HURRY_MS, createStream, wrapRows, wordDelay, holdFor, isSong };
  if (isNode) {
    module.exports = LOGIC;
    return;
  }

  // --- the DOM view -----------------------------------------------------------------------

  const pen = document.createElement('canvas').getContext('2d');

  // The text in `box` (.projector-text.projector-captions). push(frame) takes the words,
  // layout({ width, height, margin }) sizes it for the screen.
  function create(box) {
    const stream = createStream();
    const el = (className, parent) => { const node = document.createElement('div'); node.className = className; if (parent) parent.append(node); return node; };
    const glide = el('captions-glide', box); // moves up a row: the row going out + the rows
    const out = el('caption-row caption-out', glide);
    const inner = el('captions-rows', glide);
    let maxW = 0;
    let started = false;
    let movedAt = 0;
    let timer = null;

    function rowsTo(end) {
      const style = getComputedStyle(box);
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return wrapRows(stream.visible(end), (s) => pen.measureText(s).width, maxW);
    }

    // Each word is a span, kept while it stays on the screen, so only a new word fades in.
    function paint(rows) {
      while (inner.children.length > rows.length) inner.lastChild.remove();
      rows.forEach((row, i) => {
        const node = inner.children[i] || el('caption-row', inner);
        const words = row.text.match(/\S+\s*/g) || [];
        while (node.children.length > words.length) node.lastChild.remove();
        words.forEach((word, k) => {
          let span = node.children[k];
          if (!span) { span = document.createElement('span'); span.className = 'caption-word'; node.append(span); }
          if (span.textContent !== word) span.textContent = word;
        });
      });
    }

    // Lets the words in up to `end`; what no longer fits goes out at the top.
    function show(end, smooth) {
      const rows = rowsTo(end);
      stream.end = end;
      const over = rows.length - ROWS;
      if (over > 0) {
        stream.advance(rows.slice(0, over).reduce((n, r) => n + r.length, 0));
        movedAt = Date.now();
        for (let i = 0; i < over && inner.firstChild; i += 1) inner.firstChild.remove();
        out.textContent = rows[over - 1].text;
        glide.classList.remove('moving');
        if (smooth) {
          void glide.offsetWidth; // restart the movement
          glide.classList.add('moving');
        }
      }
      paint(rows.slice(-ROWS));
    }

    // The next word, when it is time.
    function step() {
      timer = null;
      if (!box.isConnected) return; // another frame took the screen
      const waiting = stream.waiting();
      if (!waiting) return;
      const next = stream.next();
      const wait = movedAt + holdFor(waiting) - Date.now();
      if (wait > 0 && rowsTo(next).length > ROWS) { timer = setTimeout(step, wait); return; }
      show(next, true);
      timer = setTimeout(step, wordDelay(waiting));
    }

    function render() {
      if (!maxW) return;
      if (!started && stream.text) {
        // The first text on this screen may be a paragraph well under way: begin at its end.
        started = true;
        show(stream.text.length, false);
        return;
      }
      if (!timer) step();
    }

    return {
      push(frame) { if (stream.push({ id: frame.entryId, lines: frame.lines, partial: frame.partial })) render(); },
      layout({ width, height, margin }) {
        const size = Math.max(6, Math.min(height * SIZE_H, width * SIZE_W));
        box.style.fontSize = `${size.toFixed(2)}px`;
        box.style.height = `${(size * LINE_HEIGHT * ROWS).toFixed(2)}px`;
        const top = Math.min(height * TOP, height * (1 - margin / 100) - size * LINE_HEIGHT * ROWS);
        box.style.marginTop = `${Math.max(0, top - height * margin / 100).toFixed(2)}px`; // inside the safe margin
        const row = width * (1 - 2 * margin / 100);
        box.style.paddingInlineStart = `${(row * INSET).toFixed(2)}px`;
        maxW = row * (1 - INSET) - 1;
        if (started) show(stream.end, false);
        render();
      },
    };
  }

  root.CAPTIONS = { ...LOGIC, create };
})(typeof window !== 'undefined' ? window : this);
