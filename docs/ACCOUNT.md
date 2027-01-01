# Sign-in with the church account (cont.sanctuaryvoice.com)

The worship app can let its people (team, leaders, owners) sign in with the church's one
account at https://cont.sanctuaryvoice.com, the same way Sanctuary Voice does. The account
service is an OpenID Connect provider (repo `adriancus-coder/sanctuary-account`, its
`docs/INTEGRATION.md`); this app is one of its clients, with the app id `worship`.

Projector screens (their pairing codes and static links), the public pages (answer links,
emergency help, the follow page) and the bridge to Sanctuary Voice do not use a person's
session and are not touched by any of this.

## What happens

- **Off by default.** It exists only when `ACCOUNT_ISSUER`, `ACCOUNT_CLIENT_ID` and
  `ACCOUNT_CLIENT_SECRET` are all set. Only some of them: the server refuses to start and
  says which ones are missing. While they are unset the app signs in exactly as before.
- **Sign-in page.** With the settings, `/login` offers "Intră cu contul bisericii" first
  (`/auth/login`): authorization code flow with PKCE (S256), `state`, `nonce`, scopes
  `openid profile email access`, done by `openid-client` (discovery, code exchange, ID-token
  checks, refresh, end-session) and `jose` (back-channel logout token). No protocol code by
  hand. Today's sign-in (password, Face ID / amprentă, "Ai uitat parola?") stays below it
  while `LOCAL_SIGNIN` is on (the default).
- **Who comes in** (`lib/account/members.js`). The token's `sub` is stored on the person
  (`users.account_sub`). The first time, the person is found by **verified** email and linked
  once (their role stays); after that only by `sub` (an email change at the account service
  follows here). Roles, positions and rights stay in this app.
- **New people are created on their first sign-in** (ACCOUNT-AUTOCREATE). The owner adds
  people only at cont.sanctuaryvoice.com: someone whose token lists this app for a church
  this app knows (its church key) and has no user here yet is created in that church
  (the first listed key known here) as a **Guest** (`guest`, ROLE-GUEST; no custom role, no
  rights), with the name and email from the token, linked by `sub`, and logged. Every
  owner of that church gets an in-app notification "… a intrat în echipă" (kind `joined`,
  owners only; no push, no email) whose link (`/team?guest=<id>`) shows that person among
  the Guests at the top of Echipa, with "Dă rolul Membru" ready.
  Nobody ever gets owner rights this way, and an existing user's role never changes.
- **The Guest role** (`guest`, migration 071, `lib/guest.js`). Below every other role, no
  rights, not configurable in Echipa → Roluri. A Guest sees the events, their setlists, the
  songs (lyrics, keys, chords), their own schedule and follows live; changes only their own
  settings (language, theme, notation, profile, password / passkeys, notifications, push)
  and answers their own invitations / unavailable days. Everything else is refused **on the
  server**: `requireUser` lets a guest call only those writes, and no team directory,
  everyone's unavailability, positions, guides or song proposals; every 403 a guest gets
  says `{ code: 'guest' }` with "Ești oaspete: … Cere unui administrator al bisericii un
  rol." The live socket refuses their commands (no live right). The pages hide the
  controls, Echipa / Ghiduri / Propuneri are gone, and every page shows the line "Ești
  oaspete; cere unui administrator al bisericii un rol." The owner gives a role in Echipa
  (Oaspeți at the top: "Dă rolul Membru" in one click, or "Alt rol") and may put someone
  back to Guest. People already in the team keep their roles.
- **The browser that comes back without our cookie** (LOGIN-FIRST-TRY). On iPhone / iPad the
  app on the home screen opens cont.* in a Safari view with its own cookies, and
  `/auth/callback` arrives there. `/login` in that app starts with `/auth/login?app=1`; the
  server then finishes the sign-in, gives the Safari view no session and shows "close this
  window" (`/auth/app-done`). The app keeps asking with its own pending cookie
  (`POST /auth/app-claim`) and gets the session once. There is no code to type (Adrian's
  choice). Because someone could send the address of a sign-in they started to another
  person, the app's sign-in always asks the person to sign in anew (`prompt=login`, and the
  ID token's `auth_time` is checked, since the address can be edited): a link opened while
  signed in gives nothing away. A person who follows such a link AND signs in on the account
  page would still give that other device their session; the last page offers to sign out,
  which ends it. In every other case (cookie expired after an hour, server
  restarted meanwhile) the callback starts the sign-in once more by itself
  (`/auth/login?again=1`), which asks nothing because the account session exists; a second
  miss says that the browser keeps no cookies.
- **Refused** with the "Fără acces" page (`/auth/no-access?reason=…`): the app not given
  (`no_app`), no verified email (`no_email`), no church key in the token that this app knows
  (`unknown_church`), the email already linked to another account (`taken`), a deactivated
  person or church (`disabled`), the person's church not listed (`no_church`). Each says
  why and offers "Intră cu alt cont".
- **Church key** (`admins.account_key`). The same key Sanctuary Voice uses for the church
  (its address slug), e.g. `maranata-stavanger`. Every church gets one from its name at
  start-up and when it is created ("Maranata Stavanger" → `maranata-stavanger`, made the way
  Sanctuary Voice makes slugs). The platform owner sees it on Platformă → the church →
  Prezentare ("Cheia bisericii") and changes it with "Cheia contului". It must match the key
  at the account service; if Sanctuary Voice's slug for a church differs, set it here.
- **Sessions.** A sign-in through the account service is an ordinary app session (cookie
  `wa_sid`, 30 days like "Ține-mă minte") that also keeps the provider's `sub`, `sid`, the
  ID token and the rotating refresh token (never logged, never in backups: backups drop
  the sessions table).
- **Background refresh** (`lib/account/refresh.js`). Every 5 minutes the server re-reads,
  server to server, the access of sessions older than 45 minutes with their refresh token.
  The browser is never involved, so the live page, the operator view and the projector are
  never interrupted. The account service down: nothing changes, tried again. Access ended
  (signed out there, disabled, church no longer listed): the session ends, but while that
  session is connected to the live view it is kept until the person leaves it.
- **Sign-out.** "Ieși" in the app ends the app session and, for a session from the account
  service, sends the browser to the account service's end-session address (RP-initiated
  logout, with `id_token_hint`), which comes back to the app's home. Signing out elsewhere
  (launcher, another app, all devices, password change, disabled by the owner): the account
  service calls `POST /auth/backchannel-logout`; the app verifies the logout token and ends
  the matching sessions (and their live sockets) at once.
- **Never locked out.** If the account service cannot be reached, the sign-in page says so
  and offers today's sign-in while `LOCAL_SIGNIN` is on. Without the `ACCOUNT_*` settings
  `LOCAL_SIGNIN` is always on. With `LOCAL_SIGNIN=false` (only after everyone signed in with
  the church account once) password, passkey, "Ai uitat parola?" and reset links answer
  403; invitation links still work.

- **Demo churches (DEMO-CHURCH).** The app asks for the scope `roles` too and reads
  `church_info` (sanctuary-account `docs/INTEGRATION.md`, section 4a: church key →
  `{ name, demo_until, live_minutes_per_day }`, exactly the keys of `apps`). A key in `apps`
  that no church here has, and that `church_info` names, is created at the first sign-in of
  one of its people (`lib/account/members.js`): an `admins` row with the claim's name, the
  key as `account_key`, the default settings, the server's media quota, `demo_until` and
  `created_from_account = 1` (migration 072). In such a church only, a new person whom
  `app_roles` names `admin` becomes its owner; everyone else starts as a Guest as before,
  and nobody's role ever changes later. `demo_until` follows `church_info` at every sign-in
  and every background refresh (a longer demo, or none, applies at once). After that day
  (Europe/Oslo) nobody of the church signs in: the account service leaves it out of `apps`
  and logs its people out; here account sign-in shows "Demo încheiat"
  (`/auth/no-access?reason=demo_ended`), password and passkey answer 403 `demoEnded`, and
  open sessions end. Nothing is deleted. Every page shows "Demo până la <data>"; the
  platform page marks demo churches with their last day. `live_minutes_per_day` is
  Sanctuary Voice's (live translation) and not used here. Existing churches have
  `demo_until = NULL` and behave exactly as before.

## Settings on Render (service `worship-app`, Environment)

| Key | Value |
| --- | --- |
| `ACCOUNT_ISSUER` | `https://cont.sanctuaryvoice.com` |
| `ACCOUNT_CLIENT_ID` | `worship` |
| `ACCOUNT_CLIENT_SECRET` | the secret the account admin shows once when the app is saved |
| `PUBLIC_BASE_URL` | `https://worship.sanctuaryvoice.com` (no trailing slash; the addresses below are made from it) |
| `LOCAL_SIGNIN` | leave unset (on); `false` later, once everyone signs in with the church account |

All three `ACCOUNT_*` together, or none. `render.yaml` is not changed; set them in the
dashboard.

## What the owner enters in the account admin (Administrare → Aplicații → Adaugă)

| Field | Value |
| --- | --- |
| Identifier (app id) | `worship` |
| Name | Worship (icon: music) |
| Home address | `https://worship.sanctuaryvoice.com` |
| Redirect addresses | `https://worship.sanctuaryvoice.com/auth/callback` |
| Post-logout address | `https://worship.sanctuaryvoice.com` (the home address, exact, no trailing slash) |
| Back-channel logout address | `https://worship.sanctuaryvoice.com/auth/backchannel-logout` |
| Start sign-in address | `https://worship.sanctuaryvoice.com/auth/login` |
| Given per church | yes |
| Client type | Secret |

## Bringing the existing team over

1. In the worship app's Render Shell: `npm run export-accounts -- --out team.json`
   (or `npm run export-accounts` to print it; `--church <key>` for one church). One entry per
   active person of an active church: `email`, `name`, `app` (`worship`), `church` (the
   church key), `churchName`, `role` (kept there for reference only), `lang` when set.
2. Copy the file to the account admin: Administrare → Import (or the account service's
   `npm run cli -- import team.json --apply`). People are matched by email there; new
   people get the app in their church and are invited from Invitații.
3. Set the three `ACCOUNT_*` settings; people sign in with the church account and are linked
   by their verified email the first time.

## Trying it locally

1. sanctuary-account: `npm run build && DATA_DIR=/tmp/acc OWNER_EMAIL=you@example.org npm start`
   (port 3000), then `npm run cli -- owner-link` to set the owner's sign-in. In Administrare →
   Aplicații add `worship` with home `http://localhost:4000`, redirect
   `http://localhost:4000/auth/callback`, back-channel
   `http://localhost:4000/auth/backchannel-logout`, start `http://localhost:4000/auth/login`,
   per church yes, Secret; give yourself the app in the church key of your local church.
2. worship-app: `PORT=4000 PUBLIC_BASE_URL=http://localhost:4000 ACCOUNT_ISSUER=http://localhost:3000
   ACCOUNT_CLIENT_ID=worship ACCOUNT_CLIENT_SECRET=<shown once> npm start` (plain http to the
   provider is allowed only outside production).

## Tests

`scripts/test-account.js` (part of `npm run check`, marker `ACCOUNT-SIGNIN`) runs the real
server against a real local OpenID Connect provider set up like the account service
(`tests/support/account-provider.js`, `oidc-provider`, dev dependency): sign-in, first
match by email, a new person created as a Guest (ACCOUNT-AUTOCREATE), every action refused to a Guest and what they may still do (ROLE-GUEST), refusals, the owners' notice, church not listed, refresh during a live event, both
sign-outs, settings unset, demo churches (DEMO-CHURCH), provider down, partial settings, `LOCAL_SIGNIN=false`, export.
`scripts/test-lib.js` checks migration 071 (existing users unchanged) and the guest rules;
`tests/browser/guest.test.js` walks the app as a Guest at 360 px and 1280 px and the owner's
one-click role (`GUEST_SHOTS=<dir>` keeps screenshots).
