# Bridge to Sanctuary Voice — worship-app side (stage 8)

Optional, two-way bridge that connects a worship event to a Sanctuary Voice (SV) event so a
congregation can read live translations, and so SV can translate the church's songs for its own
participants. **The app runs fully without it** — an event with no bridge, and both switches off,
behaves exactly as it does today (CLAUDE.md rule 4). Translation logic lives behind `lib/bridge/`;
worship-app never holds translation or AI keys.

The **authoritative wire protocol** (REST paths, socket namespace, message names and payloads) is
owned by Sanctuary Voice, in the SV repo's `docs/BRIDGE.md`. This page describes only the
worship-app side. Do not rename or reshape the wire here.

## How it connects

- SV generates a short-lived **connection code** in its admin Live tab ("Conectează worship-app"),
  separate from the public participant code.
- The operator/leader enters it on the **operator console** (the bridge panel, bottom right). The
  worship server exchanges it **server-to-server** for a **bridge token** scoped to the
  `{worship event ↔ SV event}` pair (~12 h, revocable from either side).
- Phones and projector screens never talk to SV — only the two servers do (REST for the handshake,
  one Socket.IO connection for the live stream).
- The bridge token is a client credential worship-app must present back to SV, so it is stored
  **server-side only** (`bridge_connections.bridge_token`) and never sent to any browser or API
  response; `token_fingerprint` is a non-secret log id.

## Two switches, both default OFF

On the connection panel, once connected. Both switches are available to every event role (owner,
presenter, leader, operator) — there is no consent gate:

- **"Afișează traducerea pe proiector"** (`dir_in`) — enables the projector source
  **"Traducere · <limbă>"**, one per SV target language. It is shown only when the operator/leader
  picks it explicitly; the projector never switches to it on its own. Final text is shown large,
  in-progress (partial) text lighter. If the bridge drops, the projector carries on.
- **"Trimite cântările spre traducere"** (`dir_out`) — sends song sections to SV.

Note: the lyrics sent for translation may be copyrighted; the church is responsible for having the
rights to send them. (Documentation only — not a gate in the app.)

## What flows over the socket

Worship-app opens a server-side `socket.io-client` to `<svBaseUrl>/bridge` with the token in the
handshake, and reconnects with backoff. Nothing else changes if it drops.

- **SV → worship** (read-only, `dir_in`): `bridge.ready`, `translation.partial`,
  `translation.final`. The latest text per language is kept in memory (not persisted — a fast
  stream) and merged onto the projector frame for the picked language.
- **worship → SV** (`dir_out`): `song.current` on every MAIN-position change to a song
  section — `{ title, label, text (chords stripped), hash, lang }` — and `song.clear` when the main
  position leaves songs. Throttled to one message per position change. On connect and on any
  setlist change, `setlist.sections` sends all shared song sections ahead so SV can pre-translate
  (instant display, lower cost).
  `song.current` has two **optional** fields, `nextLabel` and `nextHash`: set when the next MAIN
  position is a section of the same song (the next step of its arrangement, with text), so SV can
  have it ready; omitted otherwise. The hash is the same `lyricsHash` as everywhere else.
- **worship → SV, `screen.language`** `{ lang }`: the language a screen here shows as translation,
  or `{ lang: null }` when none does. SV translates the songs only into the languages someone
  follows (its connected listeners, plus this one), so without it a translation screen gets lyrics
  only when a listener follows the same language. See "The translation screen's language" below.

The section **hash** is `lib/songs.lyricsHash` (sha256 of the chord-stripped, whitespace-collapsed
lyrics), so it is stable across transposition and identical for `song.current` and
`setlist.sections`; SV caches translations per hash.

## Server-to-server REST (worship-app calls these)

Base URL: `PUBLIC` SV, default `https://sanctuaryvoice.com`; staging `https://dev.sanctuaryvoice.com`.

| Method & path | Auth | Purpose |
| --- | --- | --- |
| `POST /api/bridge/exchange` | the code | code → bridge token, SV event id, target languages, expiry |
| `POST /api/bridge/revoke` | token | disconnect |
| `GET  /api/bridge/status` | token | liveness |

## worship-app endpoints (the UI calls these)

Event-scoped, all event roles (owner, presenter, leader, operator); a member sees nothing. None
ever returns the token.

| Method & path | Purpose |
| --- | --- |
| `GET  /api/events/:id/bridge` | connection status + switches |
| `POST /api/events/:id/bridge/connect` | `{ code, svBaseUrl? }` → exchange + connect |
| `POST /api/events/:id/bridge/switches` | `{ dirIn, dirOut }` |
| `POST /api/events/:id/bridge/refresh` | re-check liveness at SV |
| `POST /api/events/:id/bridge/disconnect` | revoke + forget |

## Code map

- `lib/bridge/client.js` — REST handshake + the SV socket (fetch and socket.io-client injected).
- `lib/bridge/store.js` — `bridge_connections` and the switches.
- `lib/bridge/sections.js` — the current song section and the setlist's sections (+ hashing).
- `lib/bridge/index.js` — the hub: connect/disconnect, switches, the SV → worship translation
  cache, the worship → SV emitters, resume-after-restart.
- `routes/bridge.js` — the event-scoped HTTP endpoints.
- `public/bridge-panel.js` — the shared UI (event page, live page, operator console): connect,
  switches, revoke, translation sources.
- Migrations `037_bridge.sql` (connections) and `038_bridge_translation.sql` (`live_state.translation_lang`).

## Local mode

The bridge is a cloud feature (it reaches SV over HTTPS). It degrades gracefully: with no bridge or
offline, the live path (setlist, positions, projector control) runs entirely on this server +
SQLite, exactly as CLAUDE.md rule 8 requires. Nothing in the live path depends on SV.

## Church pairing (one-time), then one-tap connections

Pair the church with SV **once**; afterwards any event connects with a single tap, no code typed.
The typed connection code stays as a fallback ("Conectează cu cod": a church not paired, or a
guest SV event). SV's side (the pairing code in its admin, the four calls below) lives in the SV
repo, whose `docs/BRIDGE.md` stays authoritative for the wire.

### Flow

1. **Pair once** (worship-app owner, Settings → "Sanctuary Voice"): SV's admin shows a one-time
   **pairing code** (Live → "Împerechează worship-app"). The owner types it in worship-app, which
   exchanges it server-to-server for a long-lived **pairing token** scoped to `{worship church
   (admin) ↔ SV organisation}`. Stored server-side only (`bridge_pairings`, migration 042, one row
   per admin), never sent to a browser; `token_fingerprint` for logs. Revocable from either side:
   after SV revokes it, SV answers 401 `unpaired`, worship-app marks the pairing `unpaired_remote`
   and the owner pairs again.
2. **Connect an event** (any event role, the connection panel): no code. worship-app lists SV's
   events that may take a bridge ("Conectează la Serviciu duminică · 10:00 (live)"): the live one
   (or the only one) is the primary action, the others secondary; "Reîncarcă" reloads the list.
   The pick exchanges the pairing token for the per-event **bridge token** exactly as today
   (`/api/bridge/connect` answers the body of `/api/bridge/exchange`), so everything after the
   handshake (switches, socket, translation sources, `song.current`, `setlist.sections`) is
   unchanged.
3. **Unpair** (owner, Settings): revokes the pairing at SV (best effort) and forgets it; event
   bridges already open keep working until their own token expires or is revoked.

### Wire (SV side)

| Method & path | Auth | Purpose |
| --- | --- | --- |
| `POST /api/bridge/pair-code` | SV owner session | SV's admin generates the one-time pairing code (SV only) |
| `POST /api/bridge/pair` | the pairing code | `{ code, churchName }` → `{ ok, pairingToken, svOrgId, svOrgName, expiresAt: null }` |
| `GET  /api/bridge/events` | `Bearer <pairingToken>` | `{ ok, events: [{ svEventId, name, startsAt, status: 'live' \| 'planned', targetLanguages }] }` |
| `POST /api/bridge/connect` | `Bearer <pairingToken>` | `{ svEventId, worshipEventName }` → exactly the exchange body; 404 `unknown_event` |
| `POST /api/bridge/unpair` | `Bearer <pairingToken>` | `{ ok }` |

### worship-app endpoints

| Method & path | Who | Purpose |
| --- | --- | --- |
| `GET  /api/bridge/pairing` | owner | `{ pairing }` (tokenless: `paired`, `status`, `svOrgName`, `pairedAt`; null when not paired) |
| `POST /api/bridge/pair` | owner | `{ code, svBaseUrl? }` → `{ pairing }` |
| `POST /api/bridge/unpair` | owner | `{ pairing: null }` |
| `GET  /api/events/:id/bridge/sv-events` | event roles | `{ events }` from SV (409 `not_paired` / `unpaired`) |
| `POST /api/events/:id/bridge/connect` | event roles | `{ svEventId }` (paired) **or** `{ code, svBaseUrl? }` |

`GET /api/events/:id/bridge` also carries `pairing`, so the panel knows which form to show.

### Code map

- `lib/bridge/client.js` — `pair`, `listEvents`, `connectPaired`, `unpair` next to `exchange`.
- `lib/bridge/store.js` — `bridge_pairings` (`pairing`, `savePairing`, `markPairing`, `removePairing`).
- `lib/bridge/index.js` — `pair`, `unpair`, `pairingStatus`, `svEvents`, `connectPaired` (the
  same lifecycle as `connect` after the grant).
- `routes/bridge.js` — the owner routes and `sv-events`; `public/settings.js` — the Settings card;
  `public/bridge-panel.js` — the one-tap list and "Conectează cu cod".

## The next program (on SV's participant page)

Optional, **off by default**: the per-admin setting `sv_programs`, the switch **"Arată participanților
următorul program"** on the Settings → Sanctuary Voice card (owner, shown only when paired;
`PUT /api/settings/bridge-programs { on }` → `{ bridgePrograms, sent }`). On, SV's **public**
participant page shows when the church's next event is.

- **Wire**: `POST /api/bridge/programs`, `Bearer <pairingToken>`, `{ programs: [{ name, date, time,
  startsAt, timeZone }] }` → `{ ok, count }`. The whole list each time (the next 10 events, planned or
  live, from today on); it replaces the last one, and an empty list shows nothing. Only these five
  fields: no notes, songs or team.
- **When** (`lib/bridge/programs.js`): a minute tick compares the list with what SV last accepted and
  sends only a difference (and once every 6 hours), so no event route needs a hook. SV offline: tried
  again at the next tick, logged once. Nothing in the live path depends on it.
- Unpairing, from either side, ends it: SV shows only the programs of a valid pairing.

## Automatic connection

Optional, **off by default**: the per-admin setting `bridge_auto` (`'on' | 'off'`,
`lib/admin-settings.js bridgeAuto`), the switch **"Trimite automat cântările la traducere"** on the
Settings → Sanctuary Voice card (owner only, shown only when the church is paired;
`PUT /api/settings/bridge-auto { on }`, `GET /api/settings` carries `bridgeAuto`). With it off the app
behaves exactly as above. The card also shows the address the church is paired with, and the pairing
form keeps its optional address field (a church can pair with a test address).

With it **on** and a valid pairing, when an event goes live (or its live position changes) and it has
no bridge connection, worship-app connects it by itself through the paired path
(`lib/bridge/index.js autoConnect`, called from the live hooks `onLiveStarted` / `onLiveChanged`):

1. SV's events are listed (`GET /api/bridge/events`); the one with status `live` is taken, else the
   only one; none, or several without a live one, means nothing happens (logged once per outcome).
2. The event is connected exactly as a one-tap connection (`POST /api/bridge/connect`), then
   `dir_out` is turned on; `dir_in` is not changed.

Never in the live path: the work runs in the background after the live change, with the client's
own timeouts, one attempt per event at a time. A failure or an offline SV changes nothing for the live
engine (CLAUDE.md rule 8) and is tried again at the next live change — not in a loop. A person can
still disconnect, or turn a switch off, on the connection panel: a switch turned off stays off, and a
manual disconnect is respected for that event (no automatic reconnect until the next event; kept in
memory, so a server restart forgets it). The panel says when a connection was made automatically
(`connection.auto` in `GET /api/events/:id/bridge`, in memory as well).

## The translation screen's language (`screen.language`)

`lib/bridge/index.js screenLanguage(adminId, eventId)` decides the value:

1. `null` while the connection's `dir_in` is off (no text comes in, so no screen shows any).
2. A screen **fixed on the translation** (migration 069) that is **connected now**: its
   `fixed_lang`. SV takes a single language: when several connected screens are fixed on the
   translation in different languages, the first one in the screens list (by name) is sent.
3. Else the main projector on the **"Traducere · <limbă>"** source (migration 038) of a live
   event: its `translation_lang`.
4. Else `null`.

It is sent on every connected bridge of the church **when the value changes**: a screen connects
or closes, "Ce arată acest ecran" changes (`socket/screens.js sendCount` calls the bridge's
`onScreensChanged`), the projector source changes (`onLiveChanged`), `dir_in` changes
(`setSwitches`). It is sent **again after every (re)connection**, at `bridge.ready`: a restart of
either side, socket.io's own reconnection, a paired connection and the automatic connection
(`bridge_auto`) all end there. Nothing is sent on a socket that is not connected (socket.io-client
would buffer it and send it stale). Each change is logged once (`bridge: translation screen
language for event #… (admin #…): <lang | none>`), without any song text.

## Translation screens (a screen fixed on the translation)

Every screen shows the main projector source — unless it is **fixed on the translation**: then it
always shows the live translation in one language, in its own window, while the other screens keep
showing the songs. Everything here is additive; a screen with no such setting behaves exactly as
before, and the main projector source is never changed by it (CLAUDE.md rule 2).

- **Setting** (migration 069, per screen): `fixed_source` (`''` = follows the projector, the default
  | `'translation'`), `fixed_lang` (one of the bridge's target languages) and `text_size` (`'s' |
  `'m'` | `'l'`, default `'m'`). On /screens (the roles that manage screens): "Ce arată acest ecran"
  — "Urmează proiectorul" or "Traducere · <limbă>" from the connected bridge's languages, plus the
  text size; with no bridge the choice is kept and shown as waiting. `PUT /api/screens/:id/display
  { source, lang?, textSize? }`; `GET /api/screens` carries `translation: { connected, live, eventId,
  dirIn, languages }` (the live event's connection, else the church's most recent one).
- **Frame** (`socket/screens.js translationFrameFor`): a fixed screen gets its own frame — kind
  `translation` with `flow: true`, `textSize`, `lang`, `lines`, `partial`, `entryId` — whenever the
  live event has a bridge with `dir_in` on and the bridge offers its language, whatever the main
  projector source is. "Pe ce ecrane" is for the song projection only: a fixed screen is left out of
  that exclusion. With no live event, no bridge, `dir_in` off or the language gone it shows the idle
  screen (rules 4 and 8: nothing in the live path depends on it). The text comes from the existing
  `translation.partial` / `translation.final` messages and the languages from `bridge.ready` /
  the connect grant; no wire change. With `bridge_auto` on, the automatic connection also turns
  `dir_in` on when at least one screen of the church is fixed on the translation.
- **Rendering** (`public/projector-render.js`): flowing text, not fitted like lyrics — a size from
  `text_size` relative to the window height, lines wrapping at the window edge inside the safe
  margin, the newest text at the bottom and older text moving up and out; finished entries in full
  white, the one in progress lighter and updated in place without re-fading; re-flowed on resize,
  so a window on half a display works with no setting. The "Traducere · <limbă>" projector source
  looks different (next point).
- **The projector source** "Traducere · <limbă>" shows the speech as flowing
  text (`public/captions.js`): four rows at one fixed size, from a quarter of the screen down, filled
  word by word from the top down, then gliding up one row at a time. Words that arrive together are let in
  one by one (over about 2 s); a row stays at least 1.2 s, 0.65 s while more than 20 words wait.
  Paragraphs run on into each other, because SV carries the last words of a long paragraph over into
  the next one. Translated lyrics (`entryId` starting with `song-`) keep the fitted lyrics look.
- **Live language** (`public/translation-screens.js`, the console and the live page, the roles that
  manage screens): "Ecrane de traducere", shown only when the church has at least one fixed screen:
  per screen its name, whether it is online, and the bridge's languages as a selection control. One
  tap saves the language on the screen (`fixed_lang`, so it is still set at the next event) and the
  screen clears and continues with the new language from the live edge (nothing older is replayed).
  The languages travel with `projector:watch` / `projector:screens` and are refreshed when the
  bridge connects, is ready, changes a switch or disconnects. A saved language the bridge no longer
  offers: the screen shows the idle screen and the row says so; nothing is switched by itself.
  Changing a language never touches the main projector or the other screens.

## The live translation on the operator console (WORSHIP-TRANSLATE-PANEL)

A person who is an Owner or Operator in Sanctuary Voice, in the same church, runs SV's live
translation from the operator console (`/events/:id/operator`), in the same tab.

- **Who sees it**: `GET /api/sv-panel?lang&theme` (routes/sv-panel.js, lib/sv-panel.js). The server
  takes the person's church-account `sub` (`users.account_sub`) and the church key
  (`admins.account_key`) and asks SV, with the pairing token, `POST /api/bridge/operator-panel
  { sub, churchKey, origin }` (lib/bridge operatorPanel). SV decides. Answers: `ready` (the panel's
  address with a one-time code, and its origin), `hidden` (SV said no, or the person signed in
  without the church account, or an owner viewing as another role), `not_paired` / `unreachable`
  (a short note; SV down is retried every 30 s). No token reaches the browser.
- **The panel** (public/sv-panel.js) is SV's own page in an iframe (`allow="microphone;
  screen-wake-lock; clipboard-write"`), under the console's header, folding (kept on the device).
  The microphone is captured in this tab and sent to the church's room by SV's own code. The CSP
  `frame-src` adds every paired SV's origin and `*.<its domain>` (SV's team host), not on shared
  hosting suffixes.
- **Not by accident**: the console is one page, so every view of it keeps the frame, the microphone
  and the connection. SV's service runs on its server, so a reload or a dropped connection only
  reconnects the microphone. "Încheie" / "Retrage din live" and "← Ieși" ask "Oprești și
  traducerea?" (Da / Nu, las-o pornită; Esc stays) while it runs; a reload gets the browser's own
  question. "Da" asks the panel to stop (postMessage, answered `stopped`).
- **Live status** (LIVE-STATUS): while the translation runs, the panel shows SV's own "Stare live"
  card (microphone, LiveKit, each language, listeners, songs, demo minutes, the last 30 events with
  "Copiază"). It is SV's component in SV's page; nothing of it is built here. The frame grows with
  it through the `height` it already posts.
- **Tests**: scripts/test-sv-panel.js (in `npm run check`); the browser pass with both apps and a
  local LiveKit server is SV's `scripts/browser-worship-panel.ts`.
