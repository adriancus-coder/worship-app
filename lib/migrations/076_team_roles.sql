-- TEAM-ROLES: one role per person (owner, leader, operator, member) with ticks ("duties",
-- lib/roles.js), instead of five built-in roles, reshaped rights and custom roles.
--   team_role          the role people see; NULL (a row written without it) = read from role
--   duties             a comma list: songs, live, projector, team, school
--   role_from_account  1 = set at the church account: read-only in Echipa
--   owner_added        1 = became an owner later (from the account). Never the platform's owner
-- users.role stays as the page an event opens on (presenter: live page, leader: big lyrics,
-- operator: console, member: follow) and as the owner mark. custom_roles, role_settings and
-- custom_role_id are no longer read; they stay as they were, for going back.
ALTER TABLE users ADD COLUMN team_role TEXT CHECK (team_role IN ('owner', 'leader', 'operator', 'member'));
ALTER TABLE users ADD COLUMN duties TEXT;
ALTER TABLE users ADD COLUMN role_from_account INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN owner_added INTEGER NOT NULL DEFAULT 0;

-- Everyone keeps what they can do today: their rights (the custom role's, else the reshaped
-- built-in role's, else the built-in defaults) become ticks.
CREATE TEMP TABLE team_rights AS
  SELECT u.id, u.role AS page, ',' || CASE
      WHEN u.role IN ('owner', 'guest') THEN ''
      WHEN r.id IS NOT NULL THEN r.perms
      WHEN s.perms IS NOT NULL THEN s.perms
      WHEN u.role = 'presenter' THEN 'library,events,media,live'
      WHEN u.role = 'leader' THEN 'library,events,media,live,schedule,guides'
      WHEN u.role = 'operator' THEN 'library,events,media,live,screens'
      ELSE '' END || ',' AS perms
  FROM users u
  LEFT JOIN custom_roles r ON r.id = u.custom_role_id AND r.admin_id = u.admin_id
  LEFT JOIN role_settings s ON s.admin_id = u.admin_id AND s.role = u.role;

UPDATE users SET duties = (SELECT trim(
    CASE WHEN t.perms LIKE '%,library,%' AND t.perms LIKE '%,events,%' THEN 'songs,' ELSE '' END ||
    CASE WHEN t.perms LIKE '%,live,%' OR t.perms LIKE '%,screens,%' THEN 'live,' ELSE '' END ||
    CASE WHEN t.perms LIKE '%,screens,%' THEN 'projector,' ELSE '' END ||
    CASE WHEN t.perms LIKE '%,schedule,%' THEN 'team,' ELSE '' END ||
    CASE WHEN t.perms LIKE '%,school,%' AND NOT (t.perms LIKE '%,library,%' AND t.perms LIKE '%,events,%') THEN 'school,' ELSE '' END, ',')
  FROM team_rights t WHERE t.id = users.id);
DROP TABLE team_rights;

UPDATE users SET team_role = CASE
  WHEN role = 'owner' THEN 'owner'
  WHEN duties = '' THEN 'member'
  WHEN role = 'leader' THEN 'leader'
  WHEN role = 'member' AND ',' || duties || ',' LIKE '%,team,%' THEN 'leader'
  ELSE 'operator' END;

-- The page an event opens on: follow without the live tick, never the console without the
-- projector; a member base with the live tick already opened on the live page.
UPDATE users SET role = CASE
  WHEN ',' || duties || ',' NOT LIKE '%,live,%' THEN 'member'
  WHEN role = 'operator' AND ',' || duties || ',' NOT LIKE '%,projector,%' THEN 'presenter'
  WHEN role IN ('member', 'guest') THEN 'presenter'
  ELSE role END
WHERE role <> 'owner';

-- Viewing the app as a role that no longer exists: back to the owner.
UPDATE sessions SET view_as = NULL WHERE view_as = 'presenter' OR view_as LIKE 'custom:%';
