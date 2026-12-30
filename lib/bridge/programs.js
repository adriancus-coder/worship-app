'use strict';

// The church's coming programs on Sanctuary Voice's participant page (docs/BRIDGE.md "The next
// program"). With the sv_programs setting on (Settings → Sanctuary Voice, off by default) and a
// pairing, SV is told the name, date and time of the next events: nothing else of an event ever
// leaves here, because that page is public.
//
// A minute tick compares what SV should show with what it was last sent and sends only a
// difference, so every way an event changes (created, moved, deleted, ended, copied) is covered
// without a hook in each. Never in the live path; an offline SV is tried again at the next tick.

const { todayIn, instantIn } = require('../dates');

const MAX_PROGRAMS = 10;
// Sent again even unchanged: SV may have been restored from an older backup.
const RESEND_MS = 6 * 60 * 60 * 1000;

function createBridgePrograms({ store, client, events, settings, logger, pairingLost, now = Date.now }) {
  // adminId -> { key, at }: the last list SV accepted (key: the pairing and the list)
  const sent = new Map();
  const problem = new Map(); // adminId -> the last failure, logged once
  const busy = new Set();

  function list(adminId) {
    const timeZone = settings.timezone(adminId);
    const at = new Date(now());
    // 'upcoming' also keeps a live event forgotten since an earlier day: not a coming one
    const today = todayIn(timeZone, at);
    return events.list(adminId, { when: 'upcoming', today })
      .filter((e) => e.eventDate >= today)
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || String(a.startTime || '').localeCompare(String(b.startTime || '')))
      .slice(0, MAX_PROGRAMS)
      .map((e) => ({ name: e.name, date: e.eventDate, time: e.startTime || null, startsAt: instantIn(timeZone, e.eventDate, e.startTime || '00:00'), timeZone }));
  }

  // Tells SV when something changed. -> true when SV has the current list.
  async function sync(adminId) {
    const row = store.pairing(adminId);
    if (!row || row.status !== 'paired') { sent.delete(adminId); return false; }
    const on = settings.bridgePrograms(adminId);
    const last = sent.get(adminId);
    // Off and nothing known to be sent: an empty list goes once, in case it was on before a restart.
    const programs = on ? list(adminId) : [];
    const key = `${row.token_fingerprint}:${JSON.stringify(programs)}`;
    if (last && last.key === key && (!on || now() - last.at < RESEND_MS)) return true;
    if (!on && !last && !settings.bridgeProgramsUsed(adminId)) return true; // never turned on: SV is not called
    if (busy.has(adminId)) return false;
    busy.add(adminId);
    try {
      await client.sendPrograms(row.sv_base_url, row.pairing_token, programs);
      sent.set(adminId, { key, at: now() });
      problem.delete(adminId);
      logger.info(`bridge: ${programs.length} coming program(s) sent to SV for church #${adminId}`);
      return true;
    } catch (err) {
      const code = (err && err.code) || (err && err.message) || 'error';
      try { pairingLost(adminId, err); } catch (e) { /* marked when SV says the pairing is gone */ }
      if (problem.get(adminId) !== code) {
        problem.set(adminId, code);
        logger.warn(`bridge: coming programs not sent to SV for church #${adminId}: ${code}; tried again every minute`);
      }
      return false;
    } finally {
      busy.delete(adminId);
    }
  }

  async function tick() {
    for (const adminId of store.pairedAdmins()) await sync(adminId);
  }

  return { sync, tick, list };
}

module.exports = { createBridgePrograms, MAX_PROGRAMS };
