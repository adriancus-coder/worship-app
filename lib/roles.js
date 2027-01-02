'use strict';

// Roles and ticks (TEAM-ROLES, migration 076). One role per person, the same in every church
// app: owner (everything), leader and operator (what is ticked), member (follows). Set at the
// church account; in Echipa only for a person whose role is not set there.
//
// The ticks are DUTIES. Every guard reads the finer RIGHTS (PERMS) they bring (requirePerm,
// can), never a role list; what stays the owner's alone (team, settings, backups, pairing,
// platform) checks role === 'owner'.
//
// users.role is not the role people see: it is the page an event opens on (PAGES), each
// person's own choice ("Profilul meu"), and the owner mark.

const TEAM_ROLES = ['owner', 'leader', 'operator', 'member'];
const DUTIES = ['songs', 'live', 'projector', 'team', 'school'];
const PERMS = ['library', 'school', 'events', 'media', 'live', 'screens', 'schedule', 'guides'];
//   library   write songs (add, edit, import, export, delete), a song's key and background
//   school    the Sunday school's library (songs with collection 'school'): the same, there only
//   events    create / edit / delete events, setlists; see unshared events; proposals
//   media     the media library (uploads, links, Pexels)
//   live      enter an event and control it live (live pages, additions, song search on
//             resursecrestine.ro); the projector only while control is handed over (lib/live.js)
//   screens   start / end / withdraw an event, the operator console and the screens page, the
//             translation bridge (Sanctuary Voice); holding the projector = split mode
//   schedule  the team for events (assignments, sending the schedule), positions, everyone's
//             unavailability with its reason
//   guides    write the Ghiduri (how-to guides with steps, photos, "Dacă nu merge"); everyone reads
const DUTY_PERMS = {
  songs: ['library', 'events', 'media'],
  live: ['live'],
  projector: ['live', 'screens'],
  team: ['schedule', 'guides'],
  school: ['school'],
};
// What a role starts with; then each person's ticks are their own.
const STARTING_DUTIES = { owner: [], leader: ['songs', 'live', 'team'], operator: ['songs', 'live', 'projector'], member: [] };
// A users row without team_role / duties reads them from its page.
const PAGE_DUTIES = { presenter: ['songs', 'live'], leader: STARTING_DUTIES.leader, operator: STARTING_DUTIES.operator };
const PAGE_ROLE = { owner: 'owner', presenter: 'operator', leader: 'leader', operator: 'operator' };
// The pages a person with the live tick may choose: the live page, the big lyrics, the console
// (only with the projector tick).
const PAGES = ['presenter', 'leader', 'operator'];

const hasDuties = (teamRole) => teamRole === 'leader' || teamRole === 'operator';

// A clean, ordered list for the role: the projector brings live, songs include the school's.
function cleanDuties(teamRole, list) {
  if (!hasDuties(teamRole)) return [];
  const set = new Set((Array.isArray(list) ? list : []).filter((d) => DUTIES.includes(d)));
  if (set.has('projector')) set.add('live');
  if (set.has('songs')) set.delete('school');
  return DUTIES.filter((d) => set.has(d));
}

// { teamRole, duties } of a users row ({ role, team_role, duties }).
function rolesOf(row) {
  const teamRole = row.role === 'owner' ? 'owner' : row.team_role || PAGE_ROLE[row.role] || 'member';
  const list = row.duties === null || row.duties === undefined ? PAGE_DUTIES[row.role] : String(row.duties).split(',');
  return { teamRole, duties: cleanDuties(teamRole, list) };
}

// The rights of a role with its ticks; the owner always every one.
function permsOf(teamRole, duties) {
  if (teamRole === 'owner') return [...PERMS];
  const set = new Set(duties.flatMap((d) => DUTY_PERMS[d] || []));
  return PERMS.filter((p) => set.has(p));
}

// The page an event opens on for this role and ticks, keeping the person's own choice while
// it still fits.
function pageFor(teamRole, duties, current = null) {
  if (teamRole === 'owner') return 'owner';
  if (!duties.includes('live')) return 'member';
  const projector = duties.includes('projector');
  if (PAGES.includes(current) && (current !== 'operator' || projector)) return current;
  if (teamRole === 'leader') return 'leader';
  return projector ? 'operator' : 'presenter';
}

// SQL: the people (users u) with one of these rights; the owners always.
function sqlWithPerms(perms) {
  const duties = DUTIES.filter((d) => DUTY_PERMS[d].some((p) => perms.includes(p)));
  const has = (col) => duties.map((d) => `(',' || ${col} || ',') LIKE '%,${d},%'`).join(' OR ');
  const pages = Object.keys(PAGE_DUTIES).filter((page) => PAGE_DUTIES[page].some((d) => duties.includes(d)));
  return `(u.role = 'owner' OR (u.duties IS NOT NULL AND (${has('u.duties')}))
    OR (u.duties IS NULL AND u.role IN (${pages.map((p) => `'${p}'`).join(', ')})))`;
}

// The role lib/live.js and the live socket work with: 'member' without the live right, the
// owner as the owner, 'operator' with the screens right (holding the projector = split mode),
// else the person's own page (presenter / leader).
function liveRoleOf(role, perms) {
  if (role === 'owner') return 'owner';
  if (!perms.includes('live')) return 'member';
  if (perms.includes('screens')) return 'operator';
  return role === 'leader' ? 'leader' : 'presenter';
}

const can = (user, perm) => Boolean(user && Array.isArray(user.perms) && user.perms.includes(perm));
// Sees every event (unshared ones too), not only the team's shared ones.
const seesAllEvents = (user) => can(user, 'events') || can(user, 'live');

// Use after requireUser: 403 unless the user has one of the rights.
function requirePerm(...perms) {
  return (req, res, next) => {
    if (!perms.some((p) => can(req.user, p))) return res.status(403).json({ error: req.t('errors.forbidden') });
    next();
  };
}

// A role choice from a request: { role, duties? } (no duties: the role's starting ones).
// Never 'owner': the church account gives that. -> { value: { role, duties } } or { error }
function validateTeamRole(role, duties, t) {
  if (role === 'owner' || !TEAM_ROLES.includes(role)) return { error: t('errors.teamRoleInvalid') };
  if (duties === undefined) return { value: { role, duties: [...STARTING_DUTIES[role]] } };
  if (!Array.isArray(duties) || duties.some((d) => !DUTIES.includes(d))) return { error: t('errors.teamRoleInvalid') };
  return { value: { role, duties: cleanDuties(role, duties) } };
}

module.exports = {
  TEAM_ROLES, DUTIES, PERMS, DUTY_PERMS, STARTING_DUTIES, PAGES,
  hasDuties, cleanDuties, rolesOf, permsOf, pageFor, sqlWithPerms, liveRoleOf, can, seesAllEvents, requirePerm, validateTeamRole,
};
