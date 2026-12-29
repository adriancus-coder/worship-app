'use strict';

// Writes every church's active people in the account service's import format, so the owner
// can bring the existing team into https://cont.sanctuaryvoice.com (Administrare → Import,
// or its CLI `npm run cli -- import file.json --apply`) before switching the sign-in over:
//
//   npm run export-accounts                                  # to the screen
//   npm run export-accounts -- --out team.json               # to a file
//   npm run export-accounts -- --church maranata-stavanger --app worship
//
// One entry per active person of an active church:
//   { "email", "name", "app", "church", "churchName", "role", "lang" }
// `app` is this app's client id at the account service (ACCOUNT_CLIENT_ID, else `worship`),
// `church` the church key (admins.account_key, the same as in Sanctuary Voice), `role` the
// person's role here (owner, presenter, leader, operator, member), which the account service
// keeps for reference only: roles, positions and rights stay in this app. `lang` is the
// person's language here (ro / en) when set. Deactivated people and churches are left out.
// Nothing in the database changes, except that a church still without its church key gets
// one from its name, as the server does at start-up.
//
// It opens the same SQLite file as the server (DATA_DIR/worship.db), which is safe while the
// server runs (on Render: the service's Shell).

const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const Database = require('better-sqlite3');
const { createAccountKeys } = require('../lib/account/keys');

const DEFAULT_APP_ID = 'worship';

function exportAccounts(db, { app = DEFAULT_APP_ID, church = null } = {}) {
  createAccountKeys(db).fillMissing(); // an older database: every church gets its key first
  const rows = db.prepare(`SELECT u.email, u.name, u.role, u.locale, a.account_key, a.name AS church_name
    FROM users u JOIN admins a ON a.id = u.admin_id
    WHERE u.active = 1 AND a.active = 1 ORDER BY a.id, u.id`).all();
  return rows
    .filter((r) => church === null || r.account_key === church)
    .map((r) => ({
      email: String(r.email).toLowerCase(),
      name: r.name,
      app,
      church: r.account_key,
      churchName: r.church_name,
      role: r.role,
      ...(r.locale === 'ro' || r.locale === 'en' ? { lang: r.locale } : {}),
    }));
}

function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, app: { type: 'string' }, church: { type: 'string' } } });
  const config = require('../lib/config');
  const file = path.join(config.DATA_DIR, 'worship.db');
  if (!fs.existsSync(file)) {
    console.error(`No database at ${file} (set DATA_DIR).`);
    process.exit(1);
  }
  const db = new Database(file);
  try {
    const app = values.app || (config.ACCOUNT && config.ACCOUNT.clientId) || DEFAULT_APP_ID;
    const entries = exportAccounts(db, { app, church: values.church || null });
    const json = `${JSON.stringify(entries, null, 2)}\n`;
    if (values.out) {
      fs.writeFileSync(values.out, json, { mode: 0o600 });
      console.error(`${entries.length} people written to ${values.out} (app "${app}").`);
    } else {
      process.stdout.write(json);
    }
  } finally {
    db.close();
  }
}

if (require.main === module) main();

module.exports = { exportAccounts, DEFAULT_APP_ID };
