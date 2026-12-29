# moved-page: "Ne-am mutat"

A separate branch, with no shared history with `dev` / `main`. **Never merge it into them.**

The Render service `worship-app-dev` is pointed at this branch for a while, so that whoever
still opens the test address sees where the permanent app is. To bring the test app back,
point the service at `dev` again.

- No dependencies and no database: nothing in `DATA_DIR` is opened, read or written, so the
  test data waits untouched. Same `npm ci` / `npm start` / `/api/health` as the app.
- Every page answers 410 with the instructions (RO / EN, phone steps); every API call
  answers 410 `{ code: 'moved' }`. No email, push or reminder leaves from here.
- `public/sw.js` replaces the app's service worker on installed phones: it drops the saved
  offline pages, brings open pages here (never the projector or the operator console), then
  removes itself together with that phone's old push subscription.
- `MOVED_TO` (optional) changes the permanent address; default `https://worship.sanctuaryvoice.com`.

`npm run check` runs the tests.
