'use strict';

// Renders a projector frame (lib/projector.js) into a container: the /screen page (whole
// viewport) and the leader's small live preview use the same code, so the preview shows
// exactly what the screens show.
//
// Text is white on black, centred, and auto-fitted: the largest font size (between a
// minimum and a maximum, relative to the container height) at which every line fits inside
// the safe margins (frame.safeMargin, % of each edge; 5 by default: "Margine de siguranță
// proiector", against projectors that crop the edges). The logo and the corner clock keep the
// same margin; backgrounds and video are not inset. A preview (guide: true) draws a faint
// dashed rectangle at the margin. Song line breaks are kept; long lines wrap. Content fades
// in (150 ms); black appears at once.
//
// Backgrounds (frame.background, lib/backgrounds.js) sit on their own layer under the text:
// an image (cover-fit) or a silent looping video, dimmed and blurred as set per background,
// with a stronger text shadow when enabled. New lyrics on the same background never touch
// that layer; another background cross-fades (300 ms, none with reduced motion). Loaded
// backgrounds are kept (by media id) so they still show offline; one that cannot load
// leaves the screen black behind the text. frame.nextBackground is loaded ahead.
//
// A screen fixed on the translation (frame.kind 'translation' with flow: true, socket/screens.js)
// shows FLOWING text instead of a fitted block: a readable size from frame.textSize ('s' | 'm'
// | 'l', relative to the container height), lines wrapping at the safe margin, the newest text
// at the bottom and older text moving up and out; finished entries in full white, the one in
// progress lighter and updated in place (no re-fade); re-flowed on resize like everything else.
//
// The live speech translation as the projector source (kind 'translation' without flow) shows as
// flowing text: four steady rows (public/captions.js). Translated lyrics keep the fitted look.
//
// The corner clock (frame.clock, public/clock.js) is its own layer over the text: HH:MM in
// the church timezone, in the corner and at the size the frame says, ticking locally at
// every minute (no server traffic). Sized as in Sanctuary Voice on a full screen; a preview
// scales it with its width against a 1920 px screen, so it shows the same picture.

(function () {
  const MIN_FONT = 0.025; // of the container height
  const MAX_FONT = 0.12;
  const LINE_HEIGHT = 1.22; // .projector-text line-height (styles.css)
  const FADE_MS = 150;
  const BG_FADE_MS = 300;
  const BG_LOAD_MS = 15000; // a background not loaded by then shows as black
  const BG_KEEP = 6; // loaded backgrounds kept for reuse / offline
  const BLUR_REFERENCE_WIDTH = 1920; // blur is given in px of a 1920-wide screen
  const CLOCK_REFERENCE_WIDTH = 1920; // previews size the clock as on a 1920-wide screen
  const CLOCK_REM = 16;
  const reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  const DEFAULT_SAFE_MARGIN = 5;
  const FLOW_SIZE = { s: 0.04, m: 0.055, l: 0.075 }; // of the container height (frame.textSize)
  const FLOW_KEEP = 30; // finished entries kept on a flowing screen (older ones are gone anyway)

  // videoPlaceholder: the small preview shows "▶ title" for a video frame (the screen itself
  // plays it on its own layer, see video-player.js). guide: the dashed safe-margin rectangle.
  function create(container, { resolveLogo = async (url) => url, videoPlaceholder = false, guide = false } = {}) {
    container.classList.add('projector');
    const backdrop = document.createElement('div');
    backdrop.className = 'projector-backdrop';
    const stage = document.createElement('div');
    stage.className = 'projector-stage';
    const clockNode = document.createElement('div');
    clockNode.className = 'display-clock';
    clockNode.setAttribute('aria-hidden', 'true');
    clockNode.hidden = true;
    // The song's key (frame.key: { text, position, scale }, "Gama pe proiector"): its own small
    // layer right above (or below) the lyrics, at the start or the end of their first (last)
    // row, sized like the clock (which never shows on a lyrics frame). The side margins stay
    // free: the lyrics leave it a row of its own height (fit, placeKey).
    const keyNode = document.createElement('div');
    keyNode.className = 'display-clock display-key top-left';
    keyNode.setAttribute('aria-hidden', 'true');
    keyNode.hidden = true;
    const guideNode = document.createElement('div');
    guideNode.className = 'projector-safe-guide';
    guideNode.setAttribute('aria-hidden', 'true');
    guideNode.hidden = !guide;
    container.replaceChildren(backdrop, stage, guideNode, clockNode, keyNode);
    let margin = DEFAULT_SAFE_MARGIN; // % of each edge

    // The margin in px of this container (CSS variables for the stage, the clock and the guide).
    function sizeMargin() {
      const m = margin / 100;
      container.style.setProperty('--safe-x', `${(container.clientWidth * m).toFixed(2)}px`);
      container.style.setProperty('--safe-y', `${(container.clientHeight * m).toFixed(2)}px`);
    }
    function applyMargin(percent) {
      const next = Number.isInteger(percent) && percent >= 0 && percent <= 12 ? percent : DEFAULT_SAFE_MARGIN;
      if (next !== margin) {
        margin = next;
        container.dataset.safeMargin = String(margin);
      }
      sizeMargin();
    }
    container.dataset.safeMargin = String(margin);
    let fitMin = 60; // frame.fitMin (LYRICS_FIT_MIN_PCT)
    let current = null;
    let token = 0;
    const loaded = new Map(); // media id -> { node, ready: Promise<boolean> }
    let shown = null; // { id, layer, bg } on the backdrop
    let bgToken = 0;
    let clock = null; // the frame's clock settings while shown
    let clockTimer = null;
    // The flowing translation (a fixed screen): finished entries and the one in progress, by id.
    const flow = { lang: null, entries: [], partial: null, nodes: new Map() };
    let captions = null; // the flowing speech of the frame on the stage (public/captions.js)

    // --- the corner clock ---

    function tick() {
      clearTimeout(clockTimer);
      clockTimer = null;
      if (!clock) return;
      const now = new Date();
      const text = window.CLOCK.formatTime(now, clock.timeZone, clock.format);
      if (clockNode.textContent !== text) clockNode.textContent = text;
      // The next minute boundary (a little after, so the minute has surely changed).
      clockTimer = setTimeout(tick, 60000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
    }

    // The base size: clamp(1.1rem, 2vw, 1.7rem) on a full-screen container (Sanctuary Voice);
    // a preview scales that of a 1920-wide screen with its own width. Offsets scale the same.
    function sizeClock() {
      const width = container.clientWidth;
      if (!width) return;
      const full = width >= window.innerWidth - 2;
      const ratio = full ? 1 : width / CLOCK_REFERENCE_WIDTH;
      const base = full ? Math.min(1.7 * CLOCK_REM, Math.max(1.1 * CLOCK_REM, 0.02 * window.innerWidth)) : 1.7 * CLOCK_REM;
      container.style.setProperty('--clock-base', `${(base * ratio).toFixed(2)}px`);
      container.style.setProperty('--clock-ratio', ratio.toFixed(4));
    }

    function applyClock(next) {
      const visible = Boolean(next && next.show);
      clock = visible ? next : null;
      clockNode.hidden = !visible;
      if (!visible) {
        clearTimeout(clockTimer);
        clockTimer = null;
        return;
      }
      clockNode.className = `display-clock ${next.position}`;
      container.style.setProperty('--clock-scale', String(next.scale));
      sizeClock();
      tick();
    }
    document.addEventListener('visibilitychange', () => { if (clock && document.visibilityState === 'visible') tick(); });

    function applyKey(key) {
      const text = key && key.text ? String(key.text) : '';
      keyNode.hidden = !text;
      if (!text) return;
      if (keyNode.textContent !== text) keyNode.textContent = text;
      keyNode.className = `display-clock display-key ${key.position || 'top-left'}`;
      container.style.setProperty('--key-scale', String(key.scale || 1));
      sizeClock();
    }

    // The height the key takes from the text box: kept free above or below it.
    function reserveKey() {
      const height = keyNode.hidden ? 0 : keyNode.offsetHeight;
      const below = keyNode.classList.contains('bottom-left') || keyNode.classList.contains('bottom-right');
      stage.style.setProperty('--key-above', `${below ? 0 : height}px`);
      stage.style.setProperty('--key-below', `${below ? height : 0}px`);
      return height;
    }

    // Puts the key over the start ("top-left") or the end of the first row of the text, or under
    // the last one, as the text is laid out now.
    function placeKey() {
      const box = stage.firstElementChild;
      if (keyNode.hidden || !box) return;
      const below = keyNode.classList.contains('bottom-left') || keyNode.classList.contains('bottom-right');
      const atEnd = keyNode.classList.contains('top-right') || keyNode.classList.contains('bottom-right');
      const rows = [...box.querySelectorAll('.fit-row, .projector-line:not(.fit-wrapped)')].filter((row) => row.textContent.trim());
      const row = (below ? rows[rows.length - 1] : rows[0]) || box;
      const range = document.createRange();
      range.selectNodeContents(row);
      const text = range.getBoundingClientRect();
      const line = row.getBoundingClientRect();
      const outer = container.getBoundingClientRect();
      const air = 0.1 * parseFloat(getComputedStyle(row).fontSize); // the empty top of a row: the key sits close to the letters
      const x = (atEnd ? text.right - keyNode.offsetWidth : text.left) - outer.left - container.clientLeft;
      const y = (below ? line.bottom : line.top - keyNode.offsetHeight + air) - outer.top - container.clientTop;
      keyNode.style.left = `${x.toFixed(2)}px`;
      keyNode.style.top = `${y.toFixed(2)}px`;
    }

    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    // Lines with their chords inline ("[G]Ne ridici din [D]noaptea") -> segments, the chord
    // above the syllable it starts on; a line without chords keeps an empty chord row so
    // the lines stay even. No wrapping: fit() shrinks the block instead.
    function chordedBlock(lines, className) {
      const block = el('div', className);
      for (const line of lines) {
        const node = el('div', 'projector-line has-chords');
        const parts = String(line || '').split(/(\[[^\]]*\])/);
        let chord = '';
        let any = false;
        for (const part of parts) {
          if (/^\[[^\]]*\]$/.test(part)) { chord = part.slice(1, -1).trim(); continue; }
          if (!part && !chord) continue;
          const seg = el('span', 'projector-seg');
          seg.append(el('span', 'projector-chord', chord || ' '), el('span', 'projector-syl', part || ' '));
          node.append(seg);
          any = true;
          chord = '';
        }
        if (chord) { const seg = el('span', 'projector-seg'); seg.append(el('span', 'projector-chord', chord), el('span', 'projector-syl', ' ')); node.append(seg); any = true; }
        if (!any) node.append(el('span', 'projector-seg', ' '));
        block.append(node);
      }
      return block;
    }

    function linesBlock(lines, className) {
      const block = el('div', className);
      for (const line of lines) block.append(el('div', 'projector-line', line || ' '));
      return block;
    }

    // The text box inside the safe area (public/lyrics-fit.js): the largest size at which
    // no line wraps; below fitMin % of the maximum, balanced wrapping with no short tails;
    // the song's own line breaks always kept. A box without lines (a title) just shrinks.
    // A flowing box (a translation screen) is not fitted: its size comes from frame.textSize
    // and the lines wrap at the safe edge; the box itself clips what has moved up and out.
    function fit() {
      fitText(reserveKey());
      placeKey();
    }

    function fitText(keyHeight) {
      const box = stage.firstElementChild;
      if (!box || !box.classList.contains('projector-text')) return;
      const height = container.clientHeight;
      const width = container.clientWidth;
      if (!height || !width) return;
      if (box.classList.contains('projector-flow')) {
        box.style.fontSize = `${Math.max(8, height * (FLOW_SIZE[box.dataset.size] || FLOW_SIZE.m)).toFixed(2)}px`;
        box.scrollTop = box.scrollHeight; // the newest text at the bottom, whatever the height
        return;
      }
      if (box.classList.contains('projector-captions')) {
        if (captions) captions.layout({ width, height, margin });
        return;
      }
      const maxW = width * (1 - 2 * margin / 100);
      const maxH = height * (1 - 2 * margin / 100) - keyHeight;
      const minSize = Math.max(6, height * MIN_FONT);
      const maxSize = Math.max(minSize, height * MAX_FONT);
      // Lyrics with their chords (segments: the chord above the syllable): no row wrapping,
      // the size shrinks until the whole block fits.
      if (box.querySelector('.has-chords')) {
        let size = maxSize;
        box.style.fontSize = `${size}px`;
        for (let i = 0; i < 40 && size > minSize && (box.scrollWidth > maxW + 0.5 || box.scrollHeight > maxH + 0.5); i++) {
          size = Math.max(minSize, size * 0.93);
          box.style.fontSize = `${size}px`;
        }
        return;
      }
      if (box.querySelector('.projector-line')) {
        window.LYRICS_FIT.fitBox(box, { lineSelector: '.projector-line', maxW, maxH, minSize, maxSize, minPct: fitMin, lineHeight: LINE_HEIGHT });
        return;
      }
      let lo = minSize;
      let hi = maxSize;
      box.style.fontSize = `${hi}px`;
      if (box.scrollWidth <= maxW && box.scrollHeight <= maxH) return;
      for (let i = 0; i < 18 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        box.style.fontSize = `${mid}px`;
        if (box.scrollWidth <= maxW && box.scrollHeight <= maxH) lo = mid;
        else hi = mid;
      }
      box.style.fontSize = `${lo}px`;
    }

    // --- background layer ---

    // Starts loading a background (once per media id); resolves true when it can be shown.
    function load(bg) {
      const hit = loaded.get(bg.id);
      if (hit && hit.kind === bg.kind) {
        loaded.delete(bg.id); // most recently used last
        loaded.set(bg.id, hit);
        return hit;
      }
      let node;
      let ready;
      if (bg.kind === 'loop') {
        node = el('video', 'projector-bg-media');
        node.muted = true;
        node.defaultMuted = true;
        node.loop = true;
        node.playsInline = true;
        node.autoplay = true;
        node.preload = 'auto';
        node.setAttribute('aria-hidden', 'true');
        ready = new Promise((resolve) => {
          node.addEventListener('loadeddata', () => resolve(true), { once: true });
          node.addEventListener('error', () => resolve(false), { once: true });
          setTimeout(() => resolve(false), BG_LOAD_MS);
        });
        node.src = bg.url;
      } else {
        node = el('img', 'projector-bg-media');
        node.alt = '';
        node.src = bg.url;
        ready = Promise.race([
          node.decode().then(() => true, () => false),
          new Promise((resolve) => setTimeout(() => resolve(false), BG_LOAD_MS)),
        ]);
      }
      const entry = { kind: bg.kind, node, ready };
      ready.then((ok) => { if (!ok && loaded.get(bg.id) === entry) loaded.delete(bg.id); }); // retried next time
      loaded.set(bg.id, entry);
      for (const id of loaded.keys()) {
        if (loaded.size <= BG_KEEP) break;
        if ((shown && shown.id === id) || id === bg.id) continue;
        const old = loaded.get(id);
        if (old.node.tagName === 'VIDEO') old.node.removeAttribute('src');
        loaded.delete(id);
      }
      return entry;
    }

    // Dim, blur (scaled to this container's width) and the text shadow of a shown background.
    function style(layer, bg) {
      const media = layer.firstElementChild;
      const blur = (bg.blur || 0) * ((container.clientWidth || BLUR_REFERENCE_WIDTH) / BLUR_REFERENCE_WIDTH);
      media.style.filter = blur > 0 ? `blur(${blur.toFixed(2)}px)` : '';
      media.style.transform = blur > 0 ? 'scale(1.06)' : ''; // no soft edges from the blur
      layer.lastElementChild.style.opacity = String(Math.min(80, Math.max(0, bg.dim || 0)) / 100);
    }

    function fadeMs(instant) {
      return instant || (reducedMotion && reducedMotion.matches) ? 0 : BG_FADE_MS;
    }

    // Shows a background (null: none) under the text; instant for black.
    async function setBackground(bg, instant) {
      container.classList.toggle('projector-shadowed', Boolean(bg && bg.shadow));
      if (bg && shown && shown.id === bg.id) { // the same background: only its settings
        shown.bg = bg;
        style(shown.layer, bg);
        bgToken += 1; // a background still loading is no longer wanted
        return;
      }
      if (!bg && !shown) {
        bgToken += 1;
        return;
      }
      const mine = ++bgToken;
      let layer = null;
      if (bg) {
        const entry = load(bg);
        const ok = await entry.ready;
        if (mine !== bgToken) return;
        if (ok) {
          layer = el('div', 'projector-bg-layer');
          layer.append(entry.node, el('div', 'projector-dim'));
          style(layer, bg);
        }
      }
      const old = shown;
      shown = layer ? { id: bg.id, layer, bg } : null;
      if (!layer && !old) return;
      const ms = fadeMs(instant);
      if (layer) {
        layer.style.opacity = ms ? '0' : '1';
        backdrop.append(layer);
        if (layer.firstElementChild.tagName === 'VIDEO') layer.firstElementChild.play().catch(() => {});
        if (ms) {
          void layer.offsetWidth;
          layer.style.transition = `opacity ${ms}ms ease-in-out`;
          layer.style.opacity = '1';
        }
      }
      if (old) {
        // The old layer goes once the new one is fully in (or itself has faded out).
        const drop = () => { if (old.layer.parentNode) old.layer.remove(); };
        if (!ms || !container.getClientRects().length) drop(); // hidden: no transition runs
        else {
          const fading = layer || old.layer;
          if (!layer) {
            old.layer.style.transition = `opacity ${ms}ms ease-in-out`;
            old.layer.style.opacity = '0';
          }
          fading.addEventListener('transitionend', drop, { once: true });
          setTimeout(drop, ms + 1000); // no transitionend (hidden tab, replaced meanwhile)
        }
      }
    }

    function textBox(frame) {
      const box = el('div', 'projector-text');
      switch (frame.kind) {
        case 'lyrics':
          box.append(frame.chorded ? chordedBlock(frame.chorded, 'projector-lyrics projector-chorded') : linesBlock(frame.lines, 'projector-lyrics'));
          break;
        case 'translation': {
          if (frame.flow) {
            // A screen fixed on the translation: the flowing box with what has flowed so far in
            // this language (a new box, e.g. after another kind of frame), then updateFlow.
            box.classList.add('projector-flow');
            box.dataset.size = FLOW_SIZE[frame.textSize] ? frame.textSize : 'm';
            if (flow.lang !== frame.lang) resetFlow(frame.lang);
            flow.nodes.clear();
            for (const entry of flow.entries) { const node = flowEntryNode(entry, false); flow.nodes.set(entry.id, node); box.append(node); }
            if (flow.partial) { const node = flowEntryNode(flow.partial, true); flow.nodes.set(flow.partial.id, node); box.append(node); }
            break;
          }
          if (!window.CAPTIONS.isSong(frame)) {
            // The speech: flowing rows. More words come in through updateTranslationLines.
            box.classList.add('projector-captions');
            box.dir = 'auto';
            captions = window.CAPTIONS.create(box);
            captions.push(frame);
            break;
          }
          // Translated lyrics (SV -> worship): the lines of the section, fitted like lyrics.
          box.append(linesBlock(frame.lines && frame.lines.length ? frame.lines : [' '], 'projector-lyrics projector-translation'));
          break;
        }
        case 'verse':
          if (frame.reference) box.append(el('div', 'projector-reference', frame.reference));
          if (frame.text) box.append(linesBlock(frame.text.split('\n'), 'projector-body'));
          break;
        case 'announcement':
          if (frame.title) box.append(el('div', 'projector-heading', frame.title));
          if (frame.body) box.append(linesBlock(frame.body.split('\n'), 'projector-body'));
          break;
        default:
          box.append(el('div', 'projector-title', frame.title || ''));
          if (frame.who) box.append(el('div', 'projector-who', frame.who)); // "Cine": the person, under the title
      }
      return box;
    }

    // The calibration pattern ("Ecran de test"): a 1 px border, dashed markers at 2 / 4 / 6 / 8 /
    // 10 % of each edge with their labels, the current safe margin (solid), a centre cross and,
    // in the middle, the screen's resolution and margin.
    function patternBox(frame) {
      const box = el('div', 'projector-pattern');
      box.append(el('div', 'pattern-border'));
      for (const p of [2, 4, 6, 8, 10]) {
        const rect = el('div', 'pattern-rect');
        rect.style.inset = `${p}%`;
        rect.append(el('span', 'pattern-label pattern-label-tl', `${p} %`), el('span', 'pattern-label pattern-label-br', `${p} %`));
        box.append(rect);
      }
      const safe = el('div', 'pattern-rect pattern-safe');
      safe.style.inset = `${margin}%`;
      box.append(safe, el('div', 'pattern-cross pattern-cross-h'), el('div', 'pattern-cross pattern-cross-v'));
      const labels = frame.labels || {};
      const dpr = window.devicePixelRatio || 1;
      const info = el('div', 'pattern-info');
      info.append(
        el('div', 'pattern-info-name', labels.name || ''),
        el('div', 'pattern-info-line', `${labels.resolution || ''}: ${Math.round(window.innerWidth * dpr)} × ${Math.round(window.innerHeight * dpr)}`),
        el('div', 'pattern-info-line', `${labels.margin || ''}: ${margin} %`),
        el('div', 'pattern-info-hint', labels.hint || ''));
      box.append(info);
      return box;
    }

    // What to put on the stage for a frame; null = black.
    async function content(frame) {
      if (frame.kind === 'pattern') return patternBox(frame);
      if (frame.kind === 'lyrics' || frame.kind === 'verse' || frame.kind === 'announcement' || frame.kind === 'title' || frame.kind === 'translation') {
        return textBox(frame);
      }
      if ((frame.kind === 'logo' || frame.kind === 'idle') && frame.logoUrl) {
        const src = await resolveLogo(frame.logoUrl);
        if (!src) return null;
        const img = el('img', 'projector-logo');
        img.alt = '';
        img.src = src;
        await img.decode().catch(() => {});
        return img;
      }
      if (frame.kind === 'video' && videoPlaceholder && frame.video) {
        const box = el('div', 'projector-text projector-video-placeholder');
        box.append(el('div', 'projector-title', `${frame.video.state === 'paused' ? '❚❚' : '▶'} ${frame.video.media.title || frame.video.media.name || ''}`));
        return box;
      }
      return null; // black, idle without a logo, a video on the screen's own layer, unknown
    }

    // The same picture: the version, a prepared video (its own layer), the background and the
    // clock (their own layers) do not count, except for the preview's video placeholder.
    const picture = (f) => JSON.stringify({ ...f, version: 0, background: undefined, nextBackground: undefined, clock: undefined, key: undefined,
      // A translation frame keeps the same picture as its text streams in (kind + lang, and on
      // a flowing screen the size); the lines are updated in place (no re-fade). Every other
      // kind keeps its lines in the picture.
      lines: f.kind === 'translation' ? undefined : f.lines,
      partial: undefined,
      entryId: undefined,
      song: f.kind === 'translation' && !f.flow ? window.CAPTIONS.isSong(f) : undefined, // lyrics and speech look different
      textSize: f.kind === 'translation' ? undefined : f.textSize, // a flowing box changes its size in place
      video: f.kind === 'video' && videoPlaceholder ? f.video : undefined });
    const sameFrame = (a, b) => a && b && picture(a) === picture(b);

    // Update the translated lines in place, so a streaming translation does not re-fade.
    function updateTranslationLines(frame) {
      if (frame.flow) { updateFlow(frame); return; }
      if (!window.CAPTIONS.isSong(frame)) { if (captions) captions.push(frame); return; }
      const block = stage.querySelector('.projector-translation');
      if (!block) return;
      block.replaceChildren(...(frame.lines && frame.lines.length ? frame.lines : [' ']).map((line) => el('div', 'projector-line', line || ' ')));
      fit();
    }

    // --- the flowing translation (a fixed screen) ---

    function resetFlow(lang) {
      flow.lang = lang;
      flow.entries = [];
      flow.partial = null;
      flow.nodes.clear();
    }

    function flowEntryNode(entry, partial) {
      const node = el('div', `flow-entry${partial ? ' is-partial' : ''}`);
      node.dataset.entry = entry.id;
      for (const line of entry.lines) node.append(el('div', 'projector-line flow-line', line || ' '));
      return node;
    }

    // A flow frame: an empty one (nothing yet, or the language just changed: the server sends
    // no older text) clears the box; a partial is the entry in progress, updated in place; a
    // final is appended once (by its id, else by its text, since the same frame comes again
    // with every other change on the screen) and replaces its own partial. Older entries move
    // up and out of the box; only the last FLOW_KEEP are kept.
    function updateFlow(frame) {
      const box = stage.querySelector('.projector-flow');
      if (!box) return;
      if (frame.lang !== flow.lang) { resetFlow(frame.lang); box.replaceChildren(); }
      if (box.dataset.size !== (FLOW_SIZE[frame.textSize] ? frame.textSize : 'm')) { box.dataset.size = FLOW_SIZE[frame.textSize] ? frame.textSize : 'm'; fit(); }
      const lines = Array.isArray(frame.lines) ? frame.lines : [];
      if (!lines.length) {
        if (flow.entries.length || flow.partial) { resetFlow(frame.lang); box.replaceChildren(); }
        return;
      }
      const id = frame.entryId ? String(frame.entryId) : `t:${lines.join('\n')}`;
      const last = flow.entries[flow.entries.length - 1];
      if (frame.partial) {
        if (last && last.id === id) return; // already finished: a late partial changes nothing
        if (flow.partial && flow.partial.id === id) {
          flow.partial.lines = lines;
          const node = flow.nodes.get(id);
          if (node) node.replaceChildren(...lines.map((line) => el('div', 'projector-line flow-line', line || ' ')));
        } else {
          if (flow.partial) { const old = flow.nodes.get(flow.partial.id); if (old) old.remove(); flow.nodes.delete(flow.partial.id); }
          flow.partial = { id, lines };
          const node = flowEntryNode(flow.partial, true);
          node.classList.add('flow-new');
          flow.nodes.set(id, node);
          box.append(node);
        }
      } else {
        if (last && last.id === id) {
          if (last.lines.join('\n') !== lines.join('\n')) {
            last.lines = lines;
            const node = flow.nodes.get(id);
            if (node) node.replaceChildren(...lines.map((line) => el('div', 'projector-line flow-line', line || ' ')));
          }
        } else {
          const entry = { id, lines };
          flow.entries.push(entry);
          let node = flow.partial && flow.partial.id === id ? flow.nodes.get(id) : null;
          if (node) {
            node.classList.remove('is-partial');
            node.replaceChildren(...lines.map((line) => el('div', 'projector-line flow-line', line || ' ')));
          } else {
            node = flowEntryNode(entry, false);
            node.classList.add('flow-new');
            flow.nodes.set(id, node);
            // the final goes before the entry still in progress, if that is another one
            const pending = flow.partial && flow.partial.id !== id ? flow.nodes.get(flow.partial.id) : null;
            if (pending) box.insertBefore(node, pending); else box.append(node);
          }
          if (flow.partial && flow.partial.id === id) flow.partial = null;
          while (flow.entries.length > FLOW_KEEP) {
            const gone = flow.entries.shift();
            const old = flow.nodes.get(gone.id);
            if (old) old.remove();
            flow.nodes.delete(gone.id);
          }
        }
      }
      box.scrollTop = box.scrollHeight;
    }

    async function show(frame) {
      if (!frame) return;
      applyMargin(frame.safeMargin);
      if (Number.isInteger(frame.fitMin) && frame.fitMin >= 30 && frame.fitMin <= 100 && frame.fitMin !== fitMin) { fitMin = frame.fitMin; if (current && sameFrame(frame, current)) fit(); }
      applyClock(frame.clock || null);
      applyKey(frame.key || null);
      setBackground(frame.background || null, frame.kind === 'black');
      if (frame.nextBackground) load(frame.nextBackground);
      if (sameFrame(frame, current)) {
        const moved = JSON.stringify([frame.key, frame.safeMargin]) !== JSON.stringify([current.key, current.safeMargin]);
        current = frame;
        if (moved) fit(); // the key came, went, moved or grew: the text makes room for it
        if (frame.kind === 'translation') updateTranslationLines(frame);
        return;
      }
      current = frame;
      const mine = ++token;
      const node = await content(frame);
      if (mine !== token) return; // a newer frame arrived meanwhile
      if (!node) {
        stage.classList.remove('visible');
        stage.replaceChildren();
        return;
      }
      stage.classList.remove('visible');
      stage.style.transition = 'none';
      stage.replaceChildren(node);
      if (frame.kind === 'translation' && frame.flow) updateFlow(frame); // the first text of a flowing screen
      fit();
      void stage.offsetWidth; // restart the fade
      stage.style.transition = `opacity ${FADE_MS}ms ease-out`;
      stage.classList.add('visible');
    }

    function resized() {
      sizeMargin();
      if (clock || !keyNode.hidden) sizeClock(); // before the fit: the text leaves room for the key
      fit();
      if (shown) style(shown.layer, shown.bg);
    }
    if ('ResizeObserver' in window) new ResizeObserver(resized).observe(container);
    else window.addEventListener('resize', resized);

    return { show, fit, get frame() { return current; } };
  }

  // A frame shows lyrics / text (the fullscreen hint must never cover it).
  function isContent(frame) {
    return Boolean(frame) && ['lyrics', 'verse', 'announcement', 'title', 'video', 'translation'].includes(frame.kind);
  }

  window.PROJECTOR_RENDER = { create, isContent };
})();
