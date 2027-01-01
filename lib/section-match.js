'use strict';

// What became of a song's sections after an edit (a stanza split in two during the service,
// two joined, a line corrected, a new bridge): found from the words, so it works the same for
// the live sheet, the song page and an item going back to the library's text.
//
// Everything that names sections by their number follows from it:
//   the order of the song ("V1 C V2 C" is "V1 V2 C V3 C" once the first stanza is two),
//   the live position (the projector stays on the words it showed).

const { stripChords } = require('./chords');
const { normalizeForSearch } = require('./search');
const { sectionCodes, parseArrangement, defaultArrangement } = require('./sections');

const MIN_SHARE = 0.5; // a piece has at least half of its words from the section it came from

const wordsOf = (content) => normalizeForSearch(stripChords(content || '')).split(/\s+/).filter(Boolean);

function countWords(words) {
  const counts = new Map();
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  return counts;
}

// How many of `words` are in `counts` (each used once).
function shared(words, counts) {
  let n = 0;
  for (const [word, count] of countWords(words)) n += Math.min(count, Math.max(0, counts.get(word) || 0));
  return n;
}

// The longest common run of two lists, in order: [[i, j], ...].
function commonRun(a, b) {
  const len = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) len[i][j] = a[i] === b[j] ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  }
  const out = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { out.push([i, j]); i += 1; j += 1; }
    else if (len[i + 1][j] >= len[i][j + 1]) i += 1;
    else j += 1;
  }
  return out;
}

// For every old section the indexes of the new sections it became, in order: [i] (the same,
// corrected), [i, i + 1] (split), [] (deleted). Two old sections may name the same new one
// (joined). A new section no old one names was added.
function matchSections(oldSections, newSections) {
  const olds = oldSections.map((s) => ({ type: s.type, words: wordsOf(s.content) }));
  const news = newSections.map((s) => ({ type: s.type, words: wordsOf(s.content) }));
  const match = olds.map(() => []);
  const taken = new Set();

  // 1. The same words: first in their order (a chorus written out twice, one of them edited:
  //    the other one is the one that did not change), then wherever they were moved. Such a
  //    section is whole, so a new section repeating some of it is not a piece of it.
  const texts = { old: olds.map((o) => o.words.join(' ')), new: news.map((n) => n.words.join(' ')) };
  const take = (i, j) => { match[i].push(j); taken.add(j); };
  for (const [i, j] of commonRun(texts.old, texts.new)) take(i, j);
  texts.old.forEach((text, i) => {
    const j = match[i].length ? -1 : texts.new.findIndex((other, k) => !taken.has(k) && other === text);
    if (j >= 0) take(i, j);
  });
  const whole = new Set(match.flatMap((m, i) => (m.length ? [i] : [])));

  // 2. Pieces: each remaining new section goes to the old one most of its words come from,
  //    while that one still has those words to give.
  const left = olds.map((o) => countWords(o.words));
  const pairs = [];
  news.forEach((n, j) => {
    if (taken.has(j) || !n.words.length) return;
    olds.forEach((o, i) => {
      if (whole.has(i)) return;
      const count = shared(n.words, left[i]);
      if (count > 0 && count >= n.words.length * MIN_SHARE) pairs.push({ i, j, count, share: count / n.words.length });
    });
  });
  pairs.sort((a, b) => b.share - a.share || b.count - a.count || Math.abs(a.i - a.j) - Math.abs(b.i - b.j));
  for (const { i, j } of pairs) {
    if (taken.has(j) || shared(news[j].words, left[i]) < news[j].words.length * MIN_SHARE) continue;
    match[i].push(j);
    taken.add(j);
    for (const word of news[j].words) left[i].set(word, (left[i].get(word) || 0) - 1);
  }

  // 3. Joined, or grown a lot: most of the old section is inside one new section.
  olds.forEach((o, i) => {
    if (match[i].length || !o.words.length) return;
    let best = null;
    news.forEach((n, j) => {
      const count = shared(o.words, countWords(n.words));
      if (count >= o.words.length * MIN_SHARE && (!best || count > best.count)) best = { j, count };
    });
    if (best) { match[i].push(best.j); taken.add(best.j); }
  });

  // 4. Written anew: what is left on both sides, by type, in order.
  olds.forEach((o, i) => {
    if (match[i].length) return;
    const j = news.findIndex((n, k) => !taken.has(k) && n.type === o.type);
    if (j >= 0) { match[i].push(j); taken.add(j); }
  });
  return match.map((m) => m.sort((a, b) => a - b));
}

// Old section ids -> the id that shows the same words now (the first piece), null when the
// section is gone. For live.setlistChanged / songChanged.
function movedIds(oldSections, newSections, match = matchSections(oldSections, newSections)) {
  return new Map(oldSections.map((s, i) => [s.id, match[i].length ? newSections[match[i][0]].id : null]));
}

// Codes of the old sections -> codes of the new ones: a split section brings all its pieces
// each time it is sung, joined ones are sung once, deleted ones go.
function remapCodes(codes, oldSections, newSections, match = matchSections(oldSections, newSections)) {
  const names = sectionCodes(newSections);
  const out = [];
  let previous = null;
  for (const index of parseArrangement(codes.join(' '), oldSections).indexes) {
    const now = match[index];
    const joined = previous !== null && previous !== index && now.length === 1 && match[previous].length === 1 && match[previous][0] === now[0];
    if (!joined) out.push(...now.map((i) => names[i]));
    previous = index;
  }
  return out;
}

// A stored order ("V1 C V2 C") after the edit, or null when nothing of it is left.
function remapArrangement(stored, oldSections, newSections, match) {
  const { codes } = parseArrangement(stored, oldSections);
  if (!codes.length) return stored; // it named nothing before either
  return remapCodes(codes, oldSections, newSections, match).join(' ') || null;
}

// The order of a song item whose own text changes (edited for the event, or back to the
// library's): { arrangement, presentation } as stored before -> the arrangement to store now.
// null = the song's own order, kept whenever it gives the right one.
function itemArrangement({ arrangement, presentation }, oldSections, newSections, { toDefault = false } = {}) {
  const match = matchSections(oldSections, newSections);
  const fallback = defaultArrangement({ presentation, sections: newSections }).join(' ');
  if (arrangement) {
    const next = remapArrangement(arrangement, oldSections, newSections, match);
    return toDefault && next === fallback ? null : next;
  }
  const own = parseArrangement(presentation, oldSections);
  if (!own.codes.length || own.unknown.length) return null; // sung in the order of the sections
  const next = remapCodes(own.codes, oldSections, newSections, match).join(' ');
  return !next || next === fallback ? null : next;
}

module.exports = { matchSections, movedIds, remapCodes, remapArrangement, itemArrangement };
