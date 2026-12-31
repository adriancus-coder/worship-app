'use strict';

// Colour theme: 'dark' | 'light' | 'auto' (follows the device). The effective theme of a
// signed-in user is their own choice, else the church default (admin setting
// theme_default). The server renders <html data-theme-pref data-theme> so the first paint
// is right (public/theme.js resolves 'auto' in <head> and follows device changes live).
// Signed-out pages (login, setup) use the wa_theme cookie, else 'auto'.

const { parseCookies } = require('./auth');
const { createAdminSettings } = require('./admin-settings');

const THEMES = ['dark', 'light', 'auto'];
const THEME_COOKIE = 'wa_theme';
const THEME_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
// The page background of each theme (= --background in public/styles.css; test-lib checks
// they match): the browser / status bar colour and the manifest colours. 'auto' starts dark.
const BROWSER_COLORS = { dark: '#15193a', light: '#f7f7fc' };
// "Nuanță": the shade of the colours, next to the theme and chosen the same way (own, else the
// church default palette_default). 'navy' is the plain tokens of
// public/styles.css, the others are its [data-palette] blocks.
const PALETTES = ['navy', 'black', 'warm'];
const PALETTE_COOKIE = 'wa_palette';
const PALETTE_COLORS = { navy: BROWSER_COLORS, black: { dark: '#1f1e22', light: '#f8f7f6' }, warm: { dark: '#23201c', light: '#faf8f4' } };

const isTheme = (value) => THEMES.includes(value);
const isPalette = (value) => PALETTES.includes(value);

function setCookie(res, name, value, config) {
  res.cookie(name, value, {
    httpOnly: false,
    sameSite: 'lax',
    secure: config.IS_PRODUCTION,
    maxAge: THEME_COOKIE_MAX_AGE_MS,
    path: '/',
  });
}

const setThemeCookie = (res, theme, config) => setCookie(res, THEME_COOKIE, theme, config);
const setPaletteCookie = (res, palette, config) => setCookie(res, PALETTE_COOKIE, palette, config);

function themeCookie(req) {
  const value = parseCookies(req.headers.cookie)[THEME_COOKIE];
  return isTheme(value) ? value : null;
}

function paletteCookie(req) {
  const value = parseCookies(req.headers.cookie)[PALETTE_COOKIE];
  return isPalette(value) ? value : null;
}

// The dark / light colour the server can promise for a preference ('auto' -> dark).
const browserColor = (pref, palette = 'navy') => (PALETTE_COLORS[palette] || BROWSER_COLORS)[pref === 'light' ? 'light' : 'dark'];
// iOS home-screen status bar: light text over the page in the dark theme, the system's
// dark text on a light bar otherwise.
const statusBarStyle = (pref) => (pref === 'dark' ? 'black-translucent' : 'default');

// (req) -> the theme preference to render: the session's effective theme, else the cookie,
// else 'auto'.
function createThemeResolver({ db, auth }) {
  const settings = createAdminSettings(db);
  const effective = (user, adminId) => user.theme || settings.themeDefault(adminId);
  function themeOf(req) {
    const session = auth.getSession(req);
    if (session) return effective(session.user, session.admin.id);
    return themeCookie(req) || 'auto';
  }
  // (req) -> the shade to render, the same way.
  function paletteOf(req) {
    const session = auth.getSession(req);
    if (session) return session.user.palette || settings.paletteDefault(session.admin.id);
    return paletteCookie(req) || 'navy';
  }
  return { themeOf, paletteOf, effective };
}

module.exports = {
  THEMES, THEME_COOKIE, BROWSER_COLORS, PALETTES, isTheme, isPalette, setThemeCookie, themeCookie, setPaletteCookie, paletteCookie, browserColor, statusBarStyle, createThemeResolver,
};
