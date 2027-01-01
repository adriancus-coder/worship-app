'use strict';

// Per-admin settings (admin_settings table) with defaults for missing keys.

const DEFAULTS = {
  // Decides "upcoming" vs "past" events.
  timezone: 'Europe/Oslo',
  // Chord notation for users without their own preference: 'letters' or 'solfege'.
  chord_notation_default: 'letters',
  // Colour theme for users without their own choice: 'dark', 'light' or 'auto'.
  theme_default: 'dark',
  // The shade of the colours ("Nuanță") for users without their own choice: 'navy', 'black' or 'warm'.
  palette_default: 'navy',
  // "Ziua și ora obișnuită a slujbei": the defaults of "+ Eveniment nou" (0 = Sunday).
  service_weekday: '0',
  service_time: '10:00',
  // The projector's corner clock: what a new event starts with, and the idle screen.
  clock_show: '1',
  clock_position: 'bottom-right',
  clock_scale: '1.8',
  // '24' or '12': every clock (the projector's and the live pages').
  time_format: '24',
  // "Gama pe proiector": the song's key on the first screen of each song: what a new event
  // starts with (shown or not, corner, size).
  key_show: '0',
  key_position: 'top-left',
  key_scale: '1',
  // "Acorduri pe proiector": the lyrics on the screen with their chords above the words.
  chords_show: '0',
  // "Margine de siguranță proiector", % of each edge kept free (overscan); a screen may override.
  safe_margin: '5',
  // The source language of the church's songs, sent to Sanctuary Voice with each section for
  // translation (bridge, worship -> SV). ISO code, Romanian by default.
  bridge_source_lang: 'ro',
  // "Trimite automat cântările la traducere": with a church pairing, an event that goes live
  // connects itself to the live SV event and turns dir_out on (lib/bridge autoConnect).
  // 'on' | 'off'; off = the bridge is connected by hand only, as before.
  bridge_auto: 'off',
  // "Arată participanților următorul program": the name, date and time of the coming events on
  // Sanctuary Voice's public participant page (lib/bridge/programs.js). 'on' | 'off' | '' (never
  // turned on).
  sv_programs: '',
  // The screen that "Deschide ecranul proiectorului" opens: its id, '' = not decided yet
  // (lib/screens.js windowScreen).
  window_screen: '',
};
const BRIDGE_LANG_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i;
const SAFE_MARGIN = { min: 0, max: 12, fallback: 5 };

// 0-12 (integer) or null when not a valid margin.
function parseSafeMargin(value) {
  const n = typeof value === 'string' && /^\d{1,2}$/.test(value.trim()) ? Number(value) : value;
  return Number.isInteger(n) && n >= SAFE_MARGIN.min && n <= SAFE_MARGIN.max ? n : null;
}

const { normalize: normalizeClock, normalizeKey, TIME_FORMATS } = require('./clock');
const NOTATIONS = ['letters', 'solfege'];
const THEME_DEFAULTS = ['dark', 'light', 'auto'];
const PALETTE_DEFAULTS = ['navy', 'black', 'warm'];

function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch (err) {
    return false;
  }
}

function createAdminSettings(db) {
  const select = db.prepare('SELECT value FROM admin_settings WHERE admin_id = ? AND key = ?').pluck();

  function get(adminId, key) {
    const value = select.get(adminId, key);
    return value === undefined || value === null ? DEFAULTS[key] : value;
  }

  // The admin's timezone, falling back to the default if the stored one is not valid.
  function timezone(adminId) {
    const tz = get(adminId, 'timezone');
    return isValidTimezone(tz) ? tz : DEFAULTS.timezone;
  }

  const upsert = db.prepare(`INSERT INTO admin_settings (admin_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT (admin_id, key) DO UPDATE SET value = excluded.value`);

  function set(adminId, key, value) {
    upsert.run(adminId, key, value);
  }

  // The church default chord notation.
  function chordNotationDefault(adminId) {
    const value = get(adminId, 'chord_notation_default');
    return NOTATIONS.includes(value) ? value : DEFAULTS.chord_notation_default;
  }

  // The church default shade of the colours.
  function paletteDefault(adminId) {
    const value = get(adminId, 'palette_default');
    return PALETTE_DEFAULTS.includes(value) ? value : DEFAULTS.palette_default;
  }

  // The church default colour theme.
  function themeDefault(adminId) {
    const value = get(adminId, 'theme_default');
    return THEME_DEFAULTS.includes(value) ? value : DEFAULTS.theme_default;
  }

  // The usual service: { weekday: 0-6 (0 = Sunday), time: 'HH:MM' }.
  function service(adminId) {
    const weekday = Number(get(adminId, 'service_weekday'));
    const time = get(adminId, 'service_time');
    return {
      weekday: Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? weekday : Number(DEFAULTS.service_weekday),
      time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time || '') ? time : DEFAULTS.service_time,
    };
  }

  // The church default clock: { show, position, scale } (public/clock.js).
  function clock(adminId) {
    return normalizeClock({
      show: get(adminId, 'clock_show') === '1',
      position: get(adminId, 'clock_position'),
      scale: Number(get(adminId, 'clock_scale')),
    });
  }

  function setClock(adminId, values) {
    const next = normalizeClock({ ...clock(adminId), ...values });
    set(adminId, 'clock_show', next.show ? '1' : '0');
    set(adminId, 'clock_position', next.position);
    set(adminId, 'clock_scale', String(next.scale));
    return next;
  }

  // The church default safe margin, 0-12 (%).
  function safeMargin(adminId) {
    const n = parseSafeMargin(get(adminId, 'safe_margin'));
    return n === null ? SAFE_MARGIN.fallback : n;
  }

  // '24' | '12', for every clock.
  // "Gama pe proiector": the song's key on the first screen of each song, what a new event
  // starts with: { show, position, scale } (public/clock.js KEY_DEFAULTS).
  function songKey(adminId) {
    return normalizeKey({
      show: get(adminId, 'key_show') === '1',
      position: get(adminId, 'key_position'),
      scale: Number(get(adminId, 'key_scale')),
    });
  }

  // Whether a new event starts with the chords on the projector.
  function chordsShow(adminId) {
    return get(adminId, 'chords_show') === '1';
  }

  function setSongKey(adminId, values) {
    const next = normalizeKey({ ...songKey(adminId), ...values });
    set(adminId, 'key_show', next.show ? '1' : '0');
    set(adminId, 'key_position', next.position);
    set(adminId, 'key_scale', String(next.scale));
    return next;
  }

  function timeFormat(adminId) {
    const value = get(adminId, 'time_format');
    return TIME_FORMATS.includes(value) ? value : DEFAULTS.time_format;
  }

  // The source language sent to Sanctuary Voice with each song section (bridge worship -> SV).
  function bridgeSourceLang(adminId) {
    const value = get(adminId, 'bridge_source_lang');
    return typeof value === 'string' && BRIDGE_LANG_RE.test(value) ? value.toLowerCase() : DEFAULTS.bridge_source_lang;
  }

  // Whether live events connect themselves to Sanctuary Voice (songs to translation).
  function bridgeAuto(adminId) {
    return get(adminId, 'bridge_auto') === 'on';
  }

  // Whether the coming events are shown on Sanctuary Voice's participant page.
  function bridgePrograms(adminId) {
    return get(adminId, 'sv_programs') === 'on';
  }
  // Whether that was ever on (then turning it off also has to reach SV).
  function bridgeProgramsUsed(adminId) {
    return get(adminId, 'sv_programs') !== '';
  }

  return { bridgePrograms, bridgeProgramsUsed, get, set, timezone, chordNotationDefault, themeDefault, paletteDefault, service, clock, setClock, timeFormat, songKey, setSongKey, chordsShow, safeMargin, bridgeSourceLang, bridgeAuto };
}

module.exports = { DEFAULTS, NOTATIONS, THEME_DEFAULTS, PALETTE_DEFAULTS, TIME_FORMATS, isValidTimezone, createAdminSettings, SAFE_MARGIN, parseSafeMargin };
