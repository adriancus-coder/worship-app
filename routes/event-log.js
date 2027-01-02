'use strict';

const express = require('express');
const { requireRole } = require('../lib/auth');
const { createEventStore } = require('../lib/events');
const { createEventLog, KEEP_DAYS } = require('../lib/event-log');

// "Registru" (lib/event-log.js): who did what at an event. Only the owner reads it (Adrian,
// 2 Jan 2027).
//   GET /api/events/:id/log   { started: { name, at } | null, entries: [{ id, name, action, detail, at }], keepDays }
//                             newest first
function createEventLogRouter({ db, auth }) {
  const router = express.Router();
  const events = createEventStore(db);
  const log = createEventLog(db);

  router.get('/api/events/:id/log', auth.requireUser, requireRole('owner'), (req, res) => {
    res.set('Cache-Control', 'no-store');
    const id = /^\d{1,15}$/.test(req.params.id) ? Number(req.params.id) : null;
    const found = id && events.get(req.adminId, id);
    if (!found) return res.status(404).json({ error: req.t('errors.eventNotFound') });
    res.json({ started: found.event.status === 'planned' ? null : log.started(req.adminId, id), entries: log.list(req.adminId, id), keepDays: KEEP_DAYS });
  });

  return router;
}

module.exports = { createEventLogRouter };
