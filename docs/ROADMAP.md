# ROADMAP — worship-app

Decisions agreed with the product owner (Adrian). Stages are built in order;
never implement a later stage early. Mockups: claude.ai design canvas
"Aplicație worship — machete" (shared separately).

## Product decisions

- **Standalone worship app** for churches, no speech recognition or translation in core.
  Translation is an optional two-way bridge to Sanctuary Voice (stage 8, see below).
- **Customer = "admin"** (one church/group). Subscription per admin, paid outside
  the app (website). The app itself never shows prices, buy buttons or payment links.
- **Churches on the platform** (`/platform`, the platform owner only): create (owner +
  temporary password shown once), deactivate / reactivate, a new owner password, the media
  quota, and **permanent deletion in two steps** (migration 023): only a deactivated church,
  its exact name typed, "Programează ștergerea" sets `admins.delete_at` 7 days ahead
  ("Ștergere programată pe <data>", cancellable from the church page or the /platform row;
  reactivating cancels too). A sweep at startup and every 24 h writes a final backup zip
  (the owner-backup format) to `DATA_DIR/deleted/<id>-<date>.zip`, kept 30 days, then
  removes every row of the church in one transaction and its upload folder. The platform's
  own church can never be deactivated or deleted. Every step is logged.
- **PWA first.** App Store / Google Play later, possibly via Capacitor; not planned yet.
- **Accounts:** personal logins (email + password) per user. Owner invites users (by
  email link or a temporary password). "Remember me" for church PCs.
  **Passkeys** (migration 068, `lib/passkeys.js`, `routes/passkeys.js`, no dependency): "Intră cu
  Face ID / amprentă" on the login page (the key is offered in the email field too), added per
  device from Profilul meu; an invitation or a temporary password can be taken with a passkey
  instead of a password (the temporary password is then replaced by one nobody knows). The site
  (rpId / origin) is PUBLIC_BASE_URL, else the request's host; HTTPS is required (localhost
  excepted), so the local mode falls back to passwords on plain http.
- **Roles** (rights → where an event opens for them):
  - *owner* — everything → the home card as always (live page).
  - *presenter* (Prezentator) — event + editor rights (EVENT_ROLES) → the live page.
    Prepares the events and runs the songs for the team.
  - *leader* (Lider) — the SAME rights as the presenter → straight into the big lyrics
    (`/events/:id/live?view=lyrics`: the live page with "⤢ Versuri mari" open; ✕ shows the
    page underneath). Leads the music from the stage.
  - *operator* — event + editor rights + the projector screens (SCREEN_ROLES) → the
    operator console (only owner and operator open the console).
  - *member* — follow → "Vezi programul" before, "Urmărește live" during. (The
    separate "Repetiție" page was removed in November 2026: the programme, the song pages
    and the big lyrics cover it.)
  - *guest* (Oaspete, December 2026, ROLE-GUEST) — below every role, no rights: someone
    who came in with the church account and has no role yet. Reads the events, setlists,
    songs and their own schedule, follows live; no team, guides or proposals. Enforced on the
    server (`lib/guest.js`); see docs/ACCOUNT.md.
  Home card and event page, by role and state (planned / live): owner "Pornește live" /
  "Intră live"; presenter "Live" / "Intră live"; leader "Live" (+
  "Versuri mari") / "Versuri mari"; operator "Începe programul" / "Consolă". Until the start the
  event page itself is the editor (EVENT-DIRECT, 2 Jan 2027: no "Pregătește"); live or over, "⋯ → Editează programul".
  Since November 2026 only the 'screens' right (operator, owner) starts, ends or withdraws an
  event (lib/live.js START_COMMANDS); the leader's projector panel shows only while they hold
  the projector. Member "Vezi programul" / "Urmărește live". "Pornește live" starts the event and
  opens that role's own page. Never show the internal role word in the UI (labels through
  `team.roles.*`). The owner can look at the app as any other role ("Vezi aplicația ca").
- **Rights and custom roles** (migration 045, `lib/roles.js`): every guard reads RIGHTS, never
  a role list: `library` (songs), `school` (the Sunday school's library only), `events` (events, setlists, proposals), `media`,
  `live` (run live: live pages, additions, resursecrestine search), `screens` (start / end /
  withdraw, console, screens page, the translation bridge, the Proiector group of /settings;
  holding the projector = split mode; needs `live`), `schedule` (assignments, positions, everyone's unavailability). The built-in
  roles have fixed rights (owner: all; presenter: library, events, media, live; leader: +
  schedule; operator: + screens; member: none). The owner creates roles in Echipa → Roluri:
  name, emoji, "Se deschide ca" (presenter / leader / operator / member: the page an event
  opens on = `users.role`) and the rights ticked one by one; a person gets one in Echipa
  (`role: 'custom:<id>'`). Changes apply at once (the session reads the role on every
  request and socket message). Deleting a role makes its people members (never the base's
  built-in rights). The team, settings, backups, pairing and the platform stay the owner's.
  The four built-in roles below the owner are editable too (migration 047 `role_settings`,
  Echipa → Roluri → Editează): a name and emoji of the church's own and their rights; what
  they open on stays. "Revino la implicit" drops the row. The owner role never changes.
  Built-in roles get a fixed emoji (👑 🎙️ ⭐ 💻 🎵); positions have their own (migration 044).
- **Ghiduri** (migration 046, `lib/guides.js`, Mai mult → Ghiduri): how-to guides for the team
  and the volunteers (start the sound, the projector PC, the stream). A guide: title, emoji,
  summary, the positions it is for (none = everyone); numbered steps and "Dacă nu merge"
  problems, each with text and one photo (any image, resized to WebP ≤ 1600 px, under
  `uploads/admin-<id>/guides/`). Everyone reads; the `guides` right writes (owner, leader,
  any custom role that ticks it). Reading has a "Făcut" box per step, kept on the device until
  "Începe din nou". Home links the guides of the position a person serves on at the top event.
  Volunteers = positions (Sunet, Primire, Copii…) plus a custom role (base Membru, the rights
  they need), so they get schedules, notifications and their guides like the musicians.
- **AI for the Ghiduri** (optional, `lib/ai.js`, `ANTHROPIC_API_KEY`; migration 048 counts the
  uses): "✨ Scrie pașii cu AI" in "Ghid nou" drafts the summary, steps and problems from a
  description and up to 5 photos (shown first, stored only on "Creează ghidul"); "✨ Întreabă
  ghidul" answers a volunteer from that guide only (or says it is not covered). Claude API,
  structured JSON output, server-side fallbacks; a monthly cap per church (`AI_MONTHLY_CALLS`),
  30 questions an hour per person. Never in the live path; hidden without a key.
- **UI:** new design, dark stage theme, phone- and tablet-first; Romanian UI by default.
- **Chord notation:** letters (C D E) or Romanian solfège (Do Re Mi), chosen per user with a
  church default; songs are always stored with letters (display only).

## Live model (core rules)

- **Server is the single source of truth.** Clients send commands; the server validates
  (role + live mode), applies, versions the state and broadcasts it to the event room.
  On reconnect a client receives the full state snapshot. Commands carry the version they
  were made against; one made against an older version is refused ("stale") and the page
  gets the current state, so two people moving at once never skip a section.
- **Event rights.** Owner, presenter, leader and operator (EVENT_ROLES, defined once in
  `lib/events.js`) have the same rights over events, always: create, edit, delete, start,
  end, move the live position, projector, sources, video and live mode.
  Members see every event as soon as it exists and send no commands. The same roles (EDITOR_ROLES = EVENT_ROLES) edit
  the library (create, edit, delete, file import / export, the key, backgrounds) and
  media; presenter, leader and operator differ by the page an event opens on (live page /
  big lyrics / console; the console itself is the owner's and the operator's) and by the
  projector screens (SCREEN_ROLES = owner, operator): pairing with a code, renaming,
  revoking and "Deschide ecranul proiectorului" are the operator's; the presenter and the
  leader keep the projector preview and the source buttons. Owner-only stays owner-only:
  settings, team, logo, backup, platform.
- **The projector has a holder** (migration 041): one event-role person controls what the
  church sees. The live mode follows from the holder's role (the internal values stay
  `together` / `split`): an **operator** holds it → *split* (the projector follows the
  console's own position; the leader page's big controls move the team, the console's move
  the projector; each page shows where the other is: "Proiectorul e la …" / "Echipa e la …"
  with "Sari acolo", key W on the console); **anyone else** holds it → *together* (ONE main
  position: the leader page and the console both move it; the projector and the team phones
  follow it; projector-position commands are refused). At the start the holder is a
  connected operator if there is one, else whoever starts. Taking it as an operator copies
  the main position to the projector; back to together the projector shows the main
  position at once.
  - **Requests and hand-overs** (`projector.request`, `projector.handover { toUserId }`,
    `handover.accept / refuse / cancel`): every live page shows "Proiectorul: <name> (<role>)"
    and ONE action. Anyone but the holder has **"Cere controlul proiectorului"**: a request
    kept in the live state (60 s, expiry silent), broadcast as `live:handover`, shown as
    "Cerere trimisă… N s" with "Anulează"; the holder's pages AND every owner's (the owner
    may always answer, on whatever page they have open, never their own request) get a toast
    "<X> cere controlul proiectorului" with Acceptă (Enter) / Refuză and a badge. Accept →
    the requester holds it; refuse → nothing changes ("<X> a refuzat" 5 s). With none of
    them connected (or nobody holding it yet) a request applies at once (`taken`). The holder has **"Predă controlul proiectorului"**: a list
    "Predă lui <name> (<role>)" of the event-role people connected (from the presence; never a
    member). Whoever gets the projector is told for 8 s, under the action and in the big
    lyrics' status line, that what they change shows on the projector in front of the church
    ("<X> a acceptat: ai proiectorul" / "<X> ți-a predat proiectorul" / "ai preluat
    proiectorul"); the others see "<X> are acum proiectorul"; the hints say whose it is and
    what the projector follows. A restart clears pending requests; the end of the event too.
- **Whom a team phone follows** (split only, the follow page): "Urmăresc: Liderul / Prezentatorul ·
  Proiectorul (<operator>)", chosen on each phone and kept there (default: the projector, so a
  church where only the operator drives still gets the lyrics). The projector choice follows
  the projector's position while it is on a shared item and stays put on a projector-only one.
  Together there is one position and no choice.
  The leader / presenter live page has the same choice ("Urmăresc: Echipa · Operatorul", kept on
  the device): following the operator, the page shows the projector's position and its moves
  (steps, ← →, "■ Sfârșit", the big lyrics) move the projector, the team stays put; the card
  says where the team is, with "Adu echipa aici".
- **The projector leaving an operator** (split -> together): the one position continues from
  where the projector was, so the screen never jumps to the new holder's place. The one who got
  it is asked: "Ai proiectorul. Proiecția continuă de unde a rămas: <X>" with *Continui de aici*
  (keeps it) or *Încep de unde eram: <Y>* (back to their own place; the screen follows).
- **The follow page** shows the lyrics large and without chords, the key beside the title; the
  line under the event says whom the phone follows, and every setting is in the "Aa" sheet.
- **How a phone follows** is each person's own choice, on their follow page ("Pe telefonul
  meu: Urmărește live · Derulează liber", kept on the device); nobody sets it for the team
  (the `team.mode` command is still accepted but nothing reads it):
  - *Urmărește live* (follow, the default) — the phone follows the main position. Someone
    who moves away (swipe, ← / →) keeps their place with a floating "Revino la live"; a tap,
    or 30 s without touching the page, returns them.
  - *Derulează liber* (free) — the phone never jumps; the person navigates the whole
    setlist, with a slim "Live: <song> · <section>" bar and "Mergi la live".
  Switching keeps the person's place in free mode and goes to live in follow mode.
- **The projector never changes on its own.** Every source change is an explicit action.
  Projector sources: song, verse, video, logo, translation (bridge), black screen.
- **Tap or hold** (`public/press.js`, one convention for every Program list): a short tap
  runs the primary action, a long press (500 ms, cancelled by a 10 px move; a short buzz
  and a press animation) the secondary one. Desktop equivalents: right-click, the
  context-menu key, Shift+Enter. On the leader page and the console a tap on an item goes
  there (moves the live position, or the projector's in split mode on the console) and a
  long press on a song opens the arrange sheet without moving anything; in the event
  editor a tap selects the item and a long press arranges a song. Other items: a long press
  does nothing. The long press is only a shortcut: every song card keeps a visible
  "Aranjează" (the editor its "Aranjează cântarea"). A dismissible hint explains it once
  per device.
- **"■ Sfârșit"** (`worship.endItem`, event roles, key E): the permanent third button of the
  Înapoi / Următoarea row, enabled whenever an item is on screen. It ends the current item
  in place: the position stays (the team still sees where the service is), an `ended` flag
  is set on it and, while set, the projector is black whatever the source (the logo only
  through the explicit Logo source / key L); it never moves by itself and the last item is
  no special case. The button
  then reads "✓ Terminat" (disabled) and "Următoarea" reads "Următoarea: <next item> →".
  After it, next goes to the next item's first step and prev back to the ended item's last
  step, both putting the content back; goto anywhere clears the flag. One flag per
  position: the leader ends the team's item, the console in split mode the projector's
  (`target: 'projector'`); a team move in split mode leaves the projector alone. Team phones
  show "Sfârșitul cântării · Urmează: …" (free mode and rehearsal unaffected). Versioned,
  broadcast and persisted like every command (migration 021).
- **"⤢ Versuri mari"** (`public/big-lyrics.js`, the leader page and the console): tapping
  the current step, the button next to the step grid or key F opens a full-screen lyrics
  view for whoever leads: the current section large (auto-fitted like the projector, the
  chords above the lines in the reader's notation, "Doar text" honoured), the section label
  on top, the next section's first line small at the bottom, a slim status line
  (connection · mode · in split mode where the other one is). Its bottom bar sends the
  SAME live commands as the page (Înapoi · Următoarea · "■ Sfârșit": projector and team
  follow per mode); swipe left / right = next / prev; keys ← → Space E B as on the page;
  A− / A+ saved; ✕ / Escape / F return to the page at the same position; the view follows
  live updates from other devices. Wake lock while open. Members keep the follow page.
- **Additions during live** (operator console; any event role): the sender chooses where
  the item goes, no approval:
  - "Doar pe proiector" — a projector-only item right after what the projector shows.
    Main-position navigation, team phones, rehearsal, item counts and history never see
    it; the editor's save leaves it in place. Choosing it on the console while together
    switches to split (only the projector can show it).
  - "În setlist" — a shared item right after the current main item; team phones reload
    the setlist at once.
  The other event-role pages get a short, non-blocking info toast ("<name> a adăugat
  <title>", hidden after 5 s, never over a control). Only the event roles receive the full
  item list in their live snapshots.
  - **"+ Cântare nouă"** (`public/live-new-song.js`): a song written during the service, in
    the SAME editor component as /songs/new (`public/song-editor.js`: title, key, author,
    sections with chords-over-lyrics paste, live preview), in a non-modal sheet (bottom on
    phones, a side panel from 900 px) so next / prev and the keys keep working. "Salvează ·
    În setlist" (primary) / "Salvează · Doar pe proiector" create the library song
    (EDITOR_ROLES) and add it in one step like an import; a duplicate title (409) shows the
    existing song with "Adaugă cântarea existentă"; a library search with no result offers
    "Creează „<query>” ca cântare nouă". The text is kept on the device while writing
    (survives a reconnect / reload); closing with text asks first. (Before this, operator additions were proposals the
  leader accepted or refused; migration 014 turned pending ones into projector-only items.)
- **Video:** from the app library (uploaded, size-limited), URL (direct mp4 preferred;
  YouTube/Vimeo allowed). (A file picked on the projector PC, e.g. a USB stick, was removed on
  1 January 2027: Adrian, never used.)
  Selecting only *prepares* it; it plays only on "Pornește pe proiector".

## Projector screen

- Separate page with no controls. Opened from the operator console or the leader's live
  page with "Deschide ecranul proiectorului": new window, moved fullscreen to the second
  display via the Window Management API (Chrome/Edge, one-time permission); fallback =
  drag + F11. The window opens the static link of the screen "Fereastra de proiecție" (one
  per church, reused on every click, never a new row).
- **Every screen has a static link** (`/screen/<link_key>`, migration 039: a random
  12-character key, unique, given to every screen, older ones included): opened on the
  projector PC it shows that screen's output at once, in any browser, at any time, with
  nothing stored in the browser; it stays valid until the screen is revoked (then the page
  shows a pairing code and says the link is no longer valid). The key is the screen's
  credential (socket handshake `auth.key`, header `X-Screen-Key`), next to the token of a
  code pairing. /screens lists the screens first ("Linkul ecranului" per screen: copy /
  email / share), then "Adaugă un ecran" in three ways: with a name (the screen and its
  link, the default), from the operator console, with a 6-digit code on a PC where the link
  cannot be typed (the generic "adresa proiectorului", then the code shown there).
- **"Pe ce ecrane"** (live state `screens`, migration 040; command `projector.screens
  { screenIds: null | [ids] }`, event roles, any mode): which of the church's screens show
  the live event; null = every screen (a new start resets to it). A screen left out shows the
  idle screen (logo / clock, its own margin) until it is put back; the previews on the live
  page and the console keep showing the live frame. Shown on both pages as a selection
  control with one option per screen (name + online dot), only when the church has two or
  more screens; nobody chosen = every screen idle (the hint says so).
- **Preparing the projector before the start** (migration 043): on a planned event the event
  roles may already set the corner clock, the background override, "Pe ce ecrane" and the
  prepared video (+ volume) from the console or the live page ("Pregătire: … se păstrează la
  pornire"); the event page's "Proiector" tab leads there ("Pregătește proiectorul":
  the console for owner / operator, the live page for presenter / leader). The start keeps
  them (`live_state.prepared`), otherwise it starts from the church defaults as before.
  Sources, playback, moves and the holder still wait for the start; screens stay idle.
- **Safe margin** (`safe_margin`, church default 5 %, 0-12; a screen may override it,
  migration 028): text, logo and corner clock (offset = margin + 20 / 24 px) keep away from the
  edges some projectors crop (overscan); backgrounds and video stay full-bleed. Every frame
  carries `safeMargin`; the console and leader previews draw a dashed rectangle at it.
- **Test pattern** ("Ecran de test" per screen on /screens): a 1 px border, dashed markers at
  2 / 4 / 6 / 8 / 10 % with labels, the current margin, a centre cross, the screen's
  resolution. The operator reads the first fully visible percent and presses "Aplică n %";
  the pattern stays until closed or the next live frame. Advice shown on /screens and here:
  when the projector's own menu has "overscan" / "screen fit", turn it off first; the margin
  is for the rest.
- **Corner clock** (`public/clock.js`, migration 022), as in Sanctuary Voice: HH:MM in the
  church timezone in one corner of every frame (content, verse, announcement, logo, black,
  idle), never while a video plays. Part of the live state (`clock.set { show, position,
  scale }`, event roles, versioned and broadcast; key K toggles it): shown or not, the
  corner, the size 70–180 % (default 180 %, bottom right). A new event starts from the church
  defaults (Settings → "Ceasul pe proiector"), which the idle screen shows too. The screens
  and the previews tick it themselves (no server traffic per minute). The time format (24 h,
  or 12 h; Settings) applies to every clock.
- **Time on the live pages** (`public/live-clock.js`): the leader page, the console and the
  big lyrics view show the time and "Live de hh:mm" since the event started in their status
  line; a tap switches to "pe elementul curent de mm:ss" (the item that page drives) and
  back. Ticks every second without re-rendering the page.
- **Emergency mode:** the leader's live page and the projector window on the same PC keep
  working without internet (BroadcastChannel + locally cached event and songs): the main
  position and Black / Logo only (mode switches and additions wait for the server). The
  operator console does not run it yet.
  Team phones keep cached songs and navigate manually. Resync when back online.
  (A phone hotspot is the recommended backup internet.)
- **Translation screens** (migration 069): one screen can be fixed, on purpose, on the live
  translation in one language ("Ce arată acest ecran" on /screens: "Traducere · <limbă>" + the
  text size), in its own window, while the other screens keep showing the songs; its text flows
  (newest at the bottom, wrapping inside the safe margin, re-flowed on resize). During the
  service the operator changes its language from "Ecrane de traducere" (console / live page);
  the choice is saved on the screen. With no bridge, offline or the language gone it shows the
  idle screen; the main projector source is never changed by it. Details: `docs/BRIDGE.md`.
- A full local-server mode is NOT planned now; keep the live path free of external
  services so it stays possible (see CLAUDE.md rule 8).

## Bridge to Sanctuary Voice (optional, two-way)

- **Church pairing (one-time, the usual way):** the owner pairs the church once with its
  Sanctuary Voice organisation (Settings → "Sanctuary Voice", a one-time pairing code from
  SV's admin; migration 042). From then on the connection panel lists SV's events and
  connects with one tap ("Conectează la Serviciu duminică (live)"); "Desparte" forgets it.
- **Connection code (fallback):** Sanctuary Voice generates a short-lived **connection code**
  for its event (separate from the public participant code), entered behind "Conectează cu
  cod". Either way the server gets a **bridge token** scoped to that event pair (server to
  server; expires when the event ends; either side can disconnect). Projector PCs and phones
  never talk to Sanctuary Voice. Details: `docs/BRIDGE.md`.
- The connection panel (one shared component) is available to every event role (owner,
  presenter, leader, operator) on the event page, the leader/presenter live page and the
  operator console; a member never sees it. Two independent switches, both available to
  every event role with no consent gate:
  - **SV → worship:** live translated text becomes a projector source
    ("Traducere · limba X"); shown only when the operator/leader picks it explicitly.
  - **worship → SV:** worship sends the current song + section (title, section label,
    section text in the source language) whenever the **worship position** changes, and
    "no song" when leaving songs. Sanctuary Voice translates with its own pipeline and cache
    and shows the translated lyrics to its participants in their language.
- **Pre-translation:** when the bridge connects (or the setlist changes), worship sends
  the whole setlist's song sections in advance so Sanctuary Voice can translate them
  before they are sung (instant display, lower cost). Content hashes identify sections.
- Worship never holds translation/AI keys; all translation happens in Sanctuary Voice.
- If the bridge drops, both apps continue on their own; the projector never switches
  source automatically.
- Lyrics sent for translation may be copyrighted; the church is responsible for having the
  rights (a documentation note, not an in-app gate).

## Event preparation

- **"Retrage din live"** (`event.withdraw`, event roles; the live page's and the console's end
  dialog next to "Încheie evenimentul", and the event page's tools): a live event goes back
  to *planned* without ending. The screens go idle, nobody holds the projector, the clock /
  background / screens / prepared video stay as preparation; the next start begins at the
  first item. `POST /api/events/:id/withdraw` for pages without a live socket.
- **The event page shows the Program first** (Adrian, 29 Dec 2026): one bar on top (back, the
  name with its date, the actions, "⋯"), the tabs, then the Program. The notes and the team's
  answers are "Despre eveniment": in the details column while no item is open (from 900 px),
  under the Program on phones; only on the event page. Live, the console and
  Urmărește live have a "Despre eveniment" button next to the name (`public/event-about.js`). "Planificat" and the counts of 0 are not shown. An open song
  shows its lyrics first; the key and the order only when they are this event's own.
- **The other screens follow it** (Adrian, 30 Dec 2026): on Acasă the Program is open, folded by
  the person it stays folded on that device (it was closed at first since 24 Nov 2026); the notes
  are only on the event page; live and the console have one row on top; Media opens on its list;
  the explanations in Setări are behind the "i".
- **"Din poză"** (Adrian, 1 Jan 2027: some find the app hard to get used to): the editor's add bar
  reads a photo of a handwritten song list (`lib/ai.js` `readSongList`), finds the songs in the
  library (`lib/song-match.js`) and proposes them in order, in the written key; the person checks,
  looks up what is missing with the usual picker, and adds them at the end or instead of the
  current songs. For the 'events' right; hidden without an AI key; a photo read this way is never stored.
- **"Trimite poza"** (Adrian, 2 Jan 2027; migration 075): the photo is shown first, with two ways:
  "Pune cântările în program" (the reading above; only for who edits the programme here) or
  "Trimite operatorului" (`routes/event-photos.js`, with a short note). Anyone in the team may
  send one (our choice, not confirmed by Adrian yet), until the event is over. The 'screens'
  right is notified (kind `event_photo`); the event roles see it above the Program and on the
  console, put its songs in (settled once the programme is saved) or say "Gata". These photos
  are stored (WebP, in the church's folder) and go with the event or 30 days after it.
- **"Detalii"** (name, date, time, notes, where the Program starts from) is a form opened by the
  "⋯" menu's "Detalii" (and after "+ Eveniment nou"), never a summary row repeating the
  header.
- **The event page's tabs:** "Program" holds only the setlist; "Echipa", "Propuneri",
  "Proiector" and "Traducere" are tabs of their own, each shown only to whoever has that
  panel (a member: Program, Echipa, Propuneri; the event roles editing: all five). The tab
  bar shows when there is more than the Program; Echipa and Propuneri carry their counts.

- Events: name, date, time; copy a previous event's programme. Event templates were
  removed (migration 057 deleted them): not useful in practice.
- "+ Eveniment nou" is one tap (`POST /api/events/quick`): "Serviciu de duminică" at the
  church's usual time, the date of the next usual service (church setting "Ziua și ora
  obișnuită a slujbei", default Sunday 10:00, timezone-aware; the day itself until 2 h after
  the start) and ten random songs (`lib/suggest.js`: not the songs of the last 3 events;
  keyed songs first). "Planifică" does the same for many dates. The editor opens with an
  inline "Detalii" row (name, date, time, notes, "Program de la": a copy / empty).
- Acasă, event roles: "▶ Pornește live" on the next event starts it and opens the live page
  (the console for the operator) in one tap (`POST /api/events/:id/start`); live already:
  "Intră live". Only when another event is live a confirmation offers to end it first.
  Members keep "Repetiție" / "Urmărește live".
- Status: planned → live → finished (history). No publishing step: the team sees an
  event as soon as it exists. "Pornește" works on any planned
  event (one live event per church). Migration 020 turned draft and published into planned.
- "Cântată ultima dată": live or finished events, and planned ones whose date has passed.
- Setlist items of several types: song, verse, video, announcement, sermon/other.
- Per song, per event: key (with automatic chord transposition), section order
  (arrangement — drives "Next" in live mode), note for the team, optional reference link.
- History: "last sung N weeks ago".
- **Team on each event (stage 7, done).** Scheduling is the LEADER's job (leader and owner
  assign; presenter and operator view):
  - *Positions* (`positions`, migration 029): what a church uses — seeded Voce, Chitară,
    Pian/Clape, Bas, Tobe, Operator, Prezentator; owner / leader add, rename, reorder,
    deactivate (Echipa → Poziții). Each person's usual positions
    (`users_positions`) come from Echipa (owner) or "Mai mult → Profilul meu" (name, phone
    optional, positions); they are the picker's first suggestions.
  - *Assignments* (`event_assignments`, migration 030): one row per event, person and
    position, status pending / accepted / declined with a note and `notified_at`. The
    editor's "Echipa" tab (owner, leader) picks people per position; everyone sees the
    "Echipa" card on the event page and "Ești programat: …" with Vin / Nu pot on the home
    card. Summary "5 confirmați · 1 așteaptă · 1 nu poate"; declined rows highlighted. A copy
    of an event or template copies the team as pending; templates keep the "usual team".
  - *Unavailability* (`unavailability`, migration 031): own date ranges ("Profilul meu →
    Indisponibil"); the picker greys the person out on the event date with the reason; the
    owner and the leader see everyone's, other members nothing.
  - *Push* (`push_subscriptions`, migration 032, `lib/push.js`): web push with VAPID and
    aes128gcm in `node:crypto` (no extra package); keys from `npm run vapid` (docs/PUSH.md);
    "Mai mult → Notificări" switches it per device; 404 / 410 endpoints are deleted.
  - *Notifications* (`notifications`, `notification_prefs`, migration 033): kinds assigned,
    reminder (day before at 18:00 church time; a minute tick idempotent per event and person),
    setlist_changed (max one per 10 minutes), declined (owner + leaders), live_started. In-app
    list with an unread badge on "Mai mult", per-kind switches, plus a push when subscribed.
    The page is a list page: the push state in one row (the explanation only while push is
    off here), the list by day with sticky "Azi / Ieri / date" headings, an icon per kind, the
    time on the right; the same news repeated for one event folds into one row ("×4"); "Ce
    primești" folded at the end.
  - *"Trimite programarea"*: notifies every pending person not yet told; re-sending reaches
    only new rows; with email enabled, people without push get an email with the same text.
  - *"Planifică"* (Evenimente, the 'events' right): a month calendar; tap days (or a weekday
    name for every such day of the month), pick a template (its items, team, name, time) or a
    name / time, a note for all; "Creează N evenimente" (`POST /api/events/plan`, max 60, all
    or nothing). Days that already hold an event carry a dot. The note shows on the event cards.
  - *New events* (kind `events_added`, migration 069 `events.announced_at`): the minute tick
    tells the whole active team (not whoever added them all) about events added since the
    last notice, once nothing new came for 2 minutes: one notice per batch ("Eveniment nou:
    X" / "N evenimente noi" naming up to four). Templates, past dates and live events are
    marked without a notice; events that existed before the migration count as announced.
  - *Participation* (`event_attendance`, migration 049, `lib/attendance.js`): "Trimite
    invitația" asks the whole team (every active person, once; then "Reamintește celor fără
    răspuns"); each answers Vin / Poate / Nu pot (+ a note), changeable, on the home card or the
    event's Echipa tab; the owner and the leaders are told each answer (kinds invited,
    attendance). The answers are selection controls (the chosen one filled with the accent and
    checked). The position picker lists first the ones who come; a person who said "Vin" starts
    confirmed on a position.
  - *The answers pop-up* (`public/answer-popup.js`, loaded by the menu on every menu page,
    never on live / follow / projector): what waits for the person's answer (an invitation, a
    sent position; `GET /api/my-invitations`) opens as a dialog, one at a time, with the
    answers right there (+ a note); "Mai târziu" hides one until the next session.
  - *Answer links in the email* (`answer_links`, migration 050, `routes/answer.js`): the
    invitation email (people without push) carries "Vin" / "Poate" / "Nu pot" buttons to
    `/answer/<token>?a=…`, a page that needs no sign-in: the answer from the email is chosen
    and one tap on "Trimite răspunsul" saves it (a link alone never answers: mail scanners
    open links). One link per event and person, replaced by a new email, valid until two days
    after the event.
- **"Ce e nou"** (`lib/whats-new.js`, `routes/whats-new.js`, `public/whats-new.js`,
  loaded by the menu): "Mai mult → Ce e nou" opens the list of the releases (date, title, a
  short list). It never opens by itself (Adrian, 1 January 2027).
  Add an entry on top of `lib/whats-new.js` RELEASES with every deploy worth telling; every
  item says whom it is for (`for`: `'all'`, or rights / roles), and `GET /api/whats-new`
  returns only what is for this person (never an empty release).
- **Lyrics edited during the service** ("✎ Versuri" on the leader live page and the console,
  `public/live-lyrics-edit.js`): the song on screen in the same section editor as the library,
  in a non-modal sheet. "Salvează doar pentru acest eveniment" keeps the text on the item
  (`setlist_items.sections_json`, migration 051: own sections with ids of their own, the
  arrangement still resolves by code; a copy of the event keeps them; the live setlist key
  changes so the projector, the phones and the bridge refresh at once); "Salvează în
  bibliotecă" (the 'library' right) changes the song for good through `PUT /api/songs/:id`
  and clears the item's own text; "Revino la textul din bibliotecă" drops it. A pill marks an
  item with its own text.
- Rehearsal view on phones: event key, arrangement, leader note, lyrics+chords, reference.

## Stages

1. Skeleton: server, SQLite, first-run setup, accounts + login.
2. Song library: songs, sections, chords, search (port normalisation, Romanian elision,
   token-AND title search from Sanctuary Voice), import.
3. Events + setlists (preparation, arrangement, key/transposition, item types).
4. Live control: worship position, leader tablet, team phone view.
5. Projector screen: pairing, open-on-second-display, sources, video, emergency mode.
6. Operator console: full event rights for the operator, live modes together / split,
   direct additions (projector only / setlist), team follow mode.
7. Team (done): user invites, roles, positions, assignments, confirmations, unavailability,
   notifications + push, rehearsal view.
8. Bridge to Sanctuary Voice (done): church pairing once, then one-tap connections (a
   connection code as fallback):
   8a. SV → worship: live translated text as a projector source.
   8b. worship → SV: current song/section + setlist pre-translation for SV participants.
   (Matching work done in the sanctuary-voice-app repo.)
9. Pilot at Maranata, then 1–2 other churches. Before it: move the checked work to
   `main` (the branch rule in `CLAUDE.md`), set the production env on Render
   (`render.yaml`), run `/setup`, check `/api/health` against the deployed commit, and a
   rehearsal Sunday in church (projector PC on its screen link, console, leader tablet,
   team phones, an internet drop).

Later, not planned in detail yet: a local mode (the server on the operator PC, devices on
the church Wi-Fi; rule 8 keeps the live path ready for it), Norwegian UI, the subscription.
