-- Sign-in with the church's one account (cont.sanctuaryvoice.com, lib/account/).
--   admins.account_key    the church key the account service uses for this church (the
--                         same key Sanctuary Voice uses, e.g. maranata-stavanger); its
--                         people may sign in only when their token lists it. Filled from
--                         the church name at start-up when empty (lib/account/keys.js);
--                         the platform owner can change it.
--   users.account_sub     the person at the account service (the ID token's `sub`), set
--                         the first time they sign in there (matched by verified email).
--   sessions.account_*    for a session started through the account service: who (sub),
--                         the provider session (sid, named by back-channel logout), the ID
--                         token (for sign-out) and the rotating refresh token; checked_at
--                         = when the access was last read (lib/account/refresh.js).
ALTER TABLE admins ADD COLUMN account_key TEXT;
CREATE UNIQUE INDEX idx_admins_account_key ON admins(account_key) WHERE account_key IS NOT NULL;

ALTER TABLE users ADD COLUMN account_sub TEXT;
CREATE UNIQUE INDEX idx_users_account_sub ON users(account_sub) WHERE account_sub IS NOT NULL;

ALTER TABLE sessions ADD COLUMN account_sub TEXT;
ALTER TABLE sessions ADD COLUMN account_sid TEXT;
ALTER TABLE sessions ADD COLUMN account_id_token TEXT;
ALTER TABLE sessions ADD COLUMN account_refresh_token TEXT;
ALTER TABLE sessions ADD COLUMN account_checked_at INTEGER;
CREATE INDEX idx_sessions_account_sub ON sessions(account_sub) WHERE account_sub IS NOT NULL;
CREATE INDEX idx_sessions_account_sid ON sessions(account_sid) WHERE account_sid IS NOT NULL;
