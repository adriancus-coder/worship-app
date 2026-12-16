-- migrate: foreign_keys off
-- The role "guest" (Oaspete): below every other role, no rights. A person who comes in with
-- the church account for the first time gets it (lib/account/members.js) until a church
-- owner gives them a role. No existing user changes. The CHECK on users.role cannot change
-- in place: the table is rebuilt with every column it has today (migrations 027, 029, 045,
-- 070 added phone, custom_role_id, account_sub) and its indexes.
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'presenter', 'leader', 'operator', 'member', 'guest')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  locale TEXT CHECK (locale IN ('ro', 'en')),
  chord_notation TEXT CHECK (chord_notation IN ('letters', 'solfege')),
  must_change_password INTEGER NOT NULL DEFAULT 0,
  deactivated_at INTEGER,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_login_at INTEGER,
  theme TEXT CHECK (theme IN ('dark', 'light', 'auto')),
  phone TEXT,
  custom_role_id INTEGER REFERENCES custom_roles(id) ON DELETE SET NULL,
  account_sub TEXT
);
INSERT INTO users_new (id, admin_id, email, name, password_hash, role, active, created_at, locale, chord_notation,
    must_change_password, deactivated_at, created_by, last_login_at, theme, phone, custom_role_id, account_sub)
  SELECT id, admin_id, email, name, password_hash, role, active, created_at, locale, chord_notation,
    must_change_password, deactivated_at, created_by, last_login_at, theme, phone, custom_role_id, account_sub FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX idx_users_admin ON users(admin_id);
CREATE UNIQUE INDEX idx_users_account_sub ON users(account_sub) WHERE account_sub IS NOT NULL;
