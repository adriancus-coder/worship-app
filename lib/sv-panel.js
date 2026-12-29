'use strict';

// WORSHIP-TRANSLATE-PANEL: Sanctuary Voice's live translation run from the operator screen.
//
// Sanctuary Voice decides who sees the panel (an Owner or Operator there, in the same church,
// matched by the church-account `sub`); this app only asks, through the church pairing, each
// time the operator screen loads (lib/bridge operatorPanel), and frames the panel SV answers
// with. The panel is SV's own Live code: the microphone, the room and the state live there.
//
// Here: what the operator screen gets (panelFor) and which SV addresses a page may frame
// (frameSources, for the Content-Security-Policy's frame-src).

const { BridgeError } = require('./bridge/client');

// Hosts under a public suffix where a "*.<domain>" would mean other people's sites too.
const SHARED_SUFFIXES = ['onrender.com', 'herokuapp.com', 'vercel.app', 'netlify.app', 'github.io'];

// "https://sanctuaryvoice.com" -> ["https://sanctuaryvoice.com", "https://*.sanctuaryvoice.com"]:
// SV's team pages may live on a sub-domain of the paired address (TEAM_ORIGIN).
function sourcesOf(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch (err) {
    return [];
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
  const host = url.hostname;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return [`${url.protocol}//localhost:*`, `${url.protocol}//127.0.0.1:*`];
  const out = [url.origin];
  const labels = host.split('.');
  if (labels.length >= 2 && !/^\d+$/.test(labels[labels.length - 1]) && !SHARED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`))) {
    out.push(`${url.protocol}//*.${labels.slice(-2).join('.')}`);
  }
  return out;
}

function createSvPanel({ db, bridge, logger = console }) {
  const selectSub = db.prepare('SELECT account_sub FROM users WHERE id = ? AND admin_id = ?').pluck();
  const selectKey = db.prepare('SELECT account_key FROM admins WHERE id = ?').pluck();
  const selectBases = db.prepare("SELECT DISTINCT sv_base_url FROM bridge_pairings WHERE status = 'paired'").pluck();

  // The SV addresses a page of this app may frame: every paired SV (cached ten seconds).
  let cached = { at: 0, list: [] };
  function frameSources() {
    const now = Date.now();
    if (now - cached.at > 10 * 1000) {
      const list = new Set();
      for (const base of selectBases.all()) for (const source of sourcesOf(base)) list.add(source);
      cached = { at: now, list: [...list] };
    }
    return cached.list;
  }
  // A new pairing frames at once.
  function forget() { cached = { at: 0, list: [] }; }

  // What the operator screen shows for this person:
  //   { state: 'ready', url, svOrigin, role }  the panel (SV said Owner / Operator)
  //   { state: 'hidden' }                      nothing (SV said no, or SV cannot know who this is)
  //   { state: 'not_paired' }                  a short note: the church is not paired
  //   { state: 'unreachable' }                 a short note: SV did not answer
  async function panelFor({ user, adminId, origin, lang, theme }) {
    // An owner looking at the app as another role sees what that role sees.
    if (user.viewAs) return { state: 'hidden' };
    const sub = selectSub.get(user.id, adminId);
    const churchKey = selectKey.get(adminId);
    // Signed in without the church account (or a church without a key): SV cannot tell who this is.
    if (!sub || !churchKey) return { state: 'hidden' };
    try {
      const answer = await bridge.operatorPanel(adminId, { sub, churchKey, origin });
      if (!answer.allowed) return { state: 'hidden' };
      const url = new URL(answer.url);
      url.searchParams.set('lang', lang === 'en' ? 'en' : 'ro');
      url.searchParams.set('theme', theme === 'light' ? 'light' : 'dark');
      forget();
      return { state: 'ready', url: url.toString(), svOrigin: answer.svOrigin, role: answer.role };
    } catch (err) {
      if (err instanceof BridgeError && (err.code === 'not_paired' || err.code === 'unpaired')) return { state: 'not_paired' };
      logger.warn(`sv-panel: SV did not answer for church #${adminId}: ${err && err.code ? err.code : 'error'}`);
      return { state: 'unreachable' };
    }
  }

  return { panelFor, frameSources, forget };
}

module.exports = { createSvPanel, sourcesOf };
