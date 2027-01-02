'use strict';

// Team accounts of an admin, managed by its owner: create (with a temporary password shown
// once), rename, change role, deactivate / reactivate, reset the password. Every query is
// scoped to the admin; emails are unique across all admins.

const crypto = require('crypto');

const { rolesOf, pageFor } = require('./roles');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 10;
const TEMP_PASSWORD_LENGTH = 12;
// Readable: no 0/O, 1/l/I.
const TEMP_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// A random temporary password (crypto.randomInt: no modulo bias).
function temporaryPassword() {
  let out = '';
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) out += TEMP_ALPHABET[crypto.randomInt(TEMP_ALPHABET.length)];
  return out;
}

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

function validateName(value, t) {
  const name = clean(value);
  if (!name || name.length > MAX_NAME_LENGTH) return { error: t('errors.teamNameInvalid', { max: MAX_NAME_LENGTH }) };
  return { value: name };
}

function validateEmail(value, t) {
  const email = clean(value).toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email)) return { error: t('errors.emailInvalid') };
  return { value: email };
}

function createTeamStore(db) {
  const columns = `id, name, email, role, team_role, duties, role_from_account, active, must_change_password, last_login_at, created_at, deactivated_at, phone`;
  const listRows = db.prepare(`SELECT ${columns} FROM users WHERE admin_id = ?
    ORDER BY CASE WHEN role = 'owner' THEN 0 WHEN team_role = 'leader' OR (team_role IS NULL AND role = 'leader') THEN 1
      WHEN team_role = 'operator' OR (team_role IS NULL AND role IN ('presenter', 'operator')) THEN 2 ELSE 3 END, name COLLATE NOCASE, id`);
  const selectOne = db.prepare(`SELECT ${columns} FROM users WHERE id = ? AND admin_id = ?`);
  const emailTaken = db.prepare('SELECT 1 FROM users WHERE email = ?').pluck();
  const insert = db.prepare(`INSERT INTO users
    (admin_id, email, name, password_hash, role, team_role, duties, active, must_change_password, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`);
  const updateName = db.prepare('UPDATE users SET name = ? WHERE id = ? AND admin_id = ?');
  const updateEmail = db.prepare('UPDATE users SET email = ? WHERE id = ? AND admin_id = ?');
  // Only a deactivated account, never the owner; its rows go with it (ON DELETE CASCADE /
  // SET NULL: positions, assignments, unavailability, proposals, notifications, sessions…).
  const deleteInactive = db.prepare("DELETE FROM users WHERE id = ? AND admin_id = ? AND active = 0 AND role <> 'owner'");

  const updateRole = db.prepare('UPDATE users SET role = ?, team_role = ?, duties = ? WHERE id = ? AND admin_id = ?');
  const setActive = db.prepare('UPDATE users SET active = ?, deactivated_at = ? WHERE id = ? AND admin_id = ?');
  const setPassword = db.prepare('UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ? AND admin_id = ?');
  const deleteSessions = db.prepare('DELETE FROM sessions WHERE user_id = ? AND admin_id = ?');

  // role: owner / leader / operator / member, duties: its ticks (lib/roles.js); page: what an
  // event opens on
  const roleFields = (row) => {
    const { teamRole, duties } = rolesOf(row);
    return { role: teamRole, duties, page: row.role, roleFromAccount: Boolean(row.role_from_account) };
  };
  const toMember = (row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    ...roleFields(row),
    active: Boolean(row.active),
    mustChangePassword: Boolean(row.must_change_password),
    lastLoginAt: row.last_login_at,
    phone: row.phone || null,
    createdAt: row.created_at,
    deactivatedAt: row.deactivated_at,
  });

  function list(adminId) {
    return listRows.all(adminId).map(toMember);
  }

  function get(adminId, id) {
    const row = selectOne.get(id, adminId);
    return row ? toMember(row) : null;
  }

  function isEmailTaken(email) {
    return emailTaken.get(email) !== undefined;
  }

  // Returns the new user's id. passwordHash: of the temporary password.
  function create(adminId, createdBy, { name, email, role, duties }, passwordHash) {
    return Number(insert.run(adminId, email, name, passwordHash, pageFor(role, duties), role, duties.join(','), createdBy, Date.now()).lastInsertRowid);
  }

  function rename(adminId, id, name) {
    updateName.run(name, id, adminId);
  }

  function changeEmail(adminId, id, email) {
    updateEmail.run(email, id, adminId);
  }

  // -> true when deleted (a deactivated, non-owner account of this admin)
  function remove(adminId, id) {
    return deleteInactive.run(id, adminId).changes === 1;
  }

  // The page an event opens on stays the person's choice while the ticks allow it.
  function changeRole(adminId, id, role, duties) {
    const member = get(adminId, id);
    updateRole.run(pageFor(role, duties, member && member.page), role, duties.join(','), id, adminId);
  }

  // Deactivated users cannot log in; their sessions are deleted.
  const deactivate = db.transaction((adminId, id) => {
    setActive.run(0, Date.now(), id, adminId);
    deleteSessions.run(id, adminId);
  });

  function reactivate(adminId, id) {
    setActive.run(1, null, id, adminId);
  }

  // mustChange: 1 for a temporary password (owner reset), 0 when the user chose it.
  function setUserPassword(adminId, id, passwordHash, mustChange) {
    setPassword.run(passwordHash, mustChange ? 1 : 0, id, adminId);
  }

  function endSessions(adminId, id) {
    deleteSessions.run(id, adminId);
  }

  return { list, get, isEmailTaken, create, rename, changeEmail, remove, changeRole, deactivate, reactivate, setUserPassword, endSessions };
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  TEMP_PASSWORD_LENGTH,
  TEMP_ALPHABET,
  temporaryPassword,
  validateName,
  validateEmail,
  createTeamStore,
};
