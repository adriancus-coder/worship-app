'use strict';

// A song title as somebody wrote it by hand ("FI BINECUVANTAT", "Sa nu te miri daca
// incercarea") -> the songs of the library it may be, best first. Forgiving where the search
// (lib/search.js) is exact: a few wrong letters, missing diacritics, a shortened title or the
// first line of the song instead of its title.
//
//   matchSongs(written, songs) -> [{ song, score }]   songs: [{ id, title, text, collection }]
//   isSure(matches)            -> true when the first one can be proposed without a warning

const { normalizeForSearch } = require('./search');

const MAX_MATCHES = 5;
const MIN_SCORE = 0.55;
const SURE_SCORE = 0.8;
const SURE_GAP = 0.05;
const MIN_WORD = 0.65; // two words less alike than this are different words

function distance(a, b) {
  let prev = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

const alike = (a, b) => (a === b ? 1 : 1 - distance(a, b) / Math.max(a.length, b.length));

// How much of the words of `a` is found in `b` (0..1), a long word weighing more.
function cover(a, b) {
  let found = 0;
  let total = 0;
  for (const word of a) {
    const best = Math.max(0, ...b.map((other) => alike(word, other)));
    total += word.length;
    if (best >= MIN_WORD) found += best * word.length;
  }
  return total ? found / total : 0;
}

// Everything written must be in the title; a longer title costs a little.
function titleScore(written, title) {
  const a = written.split(' ');
  const b = title.split(' ');
  const whole = alike(written.replace(/ /g, ''), title.replace(/ /g, '')); // the order counts; "intro" = "intr o"
  return Math.max((cover(a, b) * 0.8 + cover(b, a) * 0.2) * 0.9 + whole * 0.1, whole);
}

// The start of a line, as long as what was written (at least two words: one is no line).
function lineScore(written, lines) {
  const a = written.split(' ');
  if (a.length < 2) return 0;
  return Math.max(0, ...lines.map((line) => alike(written, line.split(' ').slice(0, a.length).join(' ')))) * 0.95;
}

function matchSongs(written, songs) {
  const query = normalizeForSearch(written);
  if (!query) return [];
  return songs.map((song) => {
    const title = normalizeForSearch(song.title);
    const byTitle = title ? titleScore(query, title) : 0;
    const lines = String(song.text || '').split('\n').map(normalizeForSearch).filter(Boolean);
    return { song, score: Math.max(byTitle, byTitle === 1 ? 0 : lineScore(query, lines)) };
  }).filter((m) => m.score >= MIN_SCORE)
    // the same score: the church's library before the Sunday school's
    .sort((a, b) => b.score - a.score || (a.song.collection === 'school') - (b.song.collection === 'school') || a.song.id - b.song.id)
    .slice(0, MAX_MATCHES);
}

function isSure(matches) {
  return matches.length > 0 && matches[0].score >= SURE_SCORE && (matches.length === 1 || matches[0].score - matches[1].score >= SURE_GAP);
}

module.exports = { matchSongs, isSure };
