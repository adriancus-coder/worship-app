'use strict';

// The role "guest" (Oaspete, migration 071): a person who came in with the church account and
// has no role yet. A guest sees the events, their setlists, the songs (lyrics, keys, chords)
// and their own schedule; nothing else, and changes nothing but their own settings.
//
// Enforced on the server for every request of a guest session (lib/auth.js requireUser), on
// top of the rights (a guest has none, lib/roles.js): whatever is not listed here is refused
// with { code: 'guest' } and a clear sentence. The live socket already refuses every command
// to a session without the live right.

// What a guest may still change: their own settings, sign-in, notifications and answers.
const GUEST_WRITES = [
  ['PUT', /^\/api\/me\/(locale|chord-notation|theme|palette|profile)$/],
  ['POST', /^\/api\/me\/password$/],
  ['POST', /^\/api\/auth\/logout$/],
  ['POST', /^\/api\/auth\/passkey\/register(\/options)?$/],
  ['DELETE', /^\/api\/me\/passkeys\/\d{1,15}$/],
  ['POST', /^\/api\/notifications\/read$/],
  ['PUT', /^\/api\/notifications\/prefs$/],
  ['POST', /^\/api\/push\/(subscriptions|test)$/],
  ['DELETE', /^\/api\/push\/subscriptions$/],
  // their own schedule: answering an invitation, their own unavailable days
  ['POST', /^\/api\/events\/\d{1,15}\/assignments\/\d{1,15}\/respond$/],
  ['POST', /^\/api\/events\/\d{1,15}\/attendance\/respond$/],
  ['POST', /^\/api\/me\/unavailability$/],
  ['DELETE', /^\/api\/me\/unavailability\/\d{1,15}$/],
];

// What a guest may not read although every team member may: the team (directory, everyone's
// unavailability, positions), the guides, the song proposals and the
// photos for the operator.
const GUEST_HIDDEN_READS = [
  /^\/api\/team(\/|$)/,
  /^\/api\/unavailability$/,
  /^\/api\/positions(\/|$)/,
  /^\/api\/guides(\/|$)/,
  /^\/api\/events\/\d{1,15}\/proposals(\/|$)/,
  /^\/api\/events\/\d{1,15}\/photos(\/|$)/,
];

// The pages a guest is sent away from (to /app), as the API refuses what they show.
const GUEST_HIDDEN_PAGES = [/^\/team$/, /^\/positions$/, /^\/guides(\/\d{1,15})?$/];

const isGuest = (user) => Boolean(user && user.role === 'guest');

// May a guest make this request? method: 'GET' …, path: without the query string.
function guestMay(method, path) {
  if (method === 'GET' || method === 'HEAD') return !GUEST_HIDDEN_READS.some((re) => re.test(path));
  return GUEST_WRITES.some(([m, re]) => m === method && re.test(path));
}

const guestPageHidden = (path) => GUEST_HIDDEN_PAGES.some((re) => re.test(path));

// Every refusal a guest gets says why (and what to do), not only "Acces interzis": a 403 JSON
// answer to a guest's request (req.user, set by requireUser) carries { code: 'guest' } and the
// guest sentence, whichever guard refused it (a right, the owner, the platform).
function guestRefusals(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode === 403 && isGuest(req.user) && body && typeof body === 'object' && body.code !== 'guest') {
      return json({ ...body, code: 'guest', error: req.t('errors.guest') });
    }
    return json(body);
  };
  next();
}

module.exports = { isGuest, guestMay, guestPageHidden, guestRefusals, GUEST_WRITES, GUEST_HIDDEN_READS };
