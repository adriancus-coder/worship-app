'use strict';

const express = require('express');
const asyncRoute = require('../lib/async-route');
const { createEventStore } = require('../lib/events');
const { seesAllEvents } = require('../lib/roles');
const { toWebp } = require('../lib/guides');
const { createEventPhotoStore } = require('../lib/event-photos');
const { createEventLog } = require('../lib/event-log');

// "Trimite poza" (lib/event-photos.js): a photo of the song list for the operator.
//   GET  /api/events/:id/photos            { photos, canSettle }; event roles: all; others: their own
//   POST /api/events/:id/photos            { image: data URL, note? } - anyone in the team; not on a
//                                          finished event
//   GET  /api/events/:id/photos/:pid/image the picture, to whoever sees the photo
//   PUT  /api/events/:id/photos/:pid       { done: boolean } - the event roles
function createEventPhotosRouter({ db, auth, config, logger, live, storage, notifications }) {
  const router = express.Router();
  const log = createEventLog(db, logger); // "Registru": who did what
  const events = createEventStore(db);
  const photos = createEventPhotoStore(db, config.DATA_DIR);
  const body = express.json({ limit: '8mb' }); // one photo, resized in the browser
  const isEditor = (req) => seesAllEvents(req.user); // the 'events' or the 'live' right
  const idOf = (value) => (/^\d{1,15}$/.test(value) ? Number(value) : null);
  const notFound = (req, res) => { res.status(404).json({ error: req.t('errors.notFound') }); return null; };

  router.use('/api/events/:id/photos', auth.requireUser, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  function load(req, res) {
    const id = idOf(req.params.id);
    return (id && events.get(req.adminId, id, { teamOnly: !isEditor(req), t: req.t })) || notFound(req, res);
  }

  function loadPhoto(req, res) {
    const found = load(req, res);
    if (!found) return null;
    const pid = idOf(req.params.pid);
    const photo = pid && photos.get(req.adminId, found.event.id, pid);
    if (!photo || (!isEditor(req) && photo.sentBy !== req.user.id)) return notFound(req, res);
    return photo;
  }

  const payload = (req, eventId) => ({ photos: photos.list(req.adminId, eventId, { forUser: isEditor(req) ? null : req.user.id }), canSettle: isEditor(req) });

  router.get('/api/events/:id/photos', (req, res) => {
    const found = load(req, res);
    if (found) res.json(payload(req, found.event.id));
  });

  router.get('/api/events/:id/photos/:pid/image', (req, res) => {
    const photo = loadPhoto(req, res);
    if (!photo) return;
    res.set('Cache-Control', 'private, max-age=604800');
    res.type('image/webp');
    res.sendFile(photos.fileOf(req.adminId, photo.eventId, photo.id), (err) => { if (err && !res.headersSent) notFound(req, res); });
  });

  router.post('/api/events/:id/photos', (req, res, next) => {
    body(req, res, (err) => { send(req, res, err).catch(next); });
  });

  async function send(req, res, err) {
    if (err && err.type === 'entity.too.large') return res.status(400).json({ error: req.t('errors.guideImageTooLarge', { max: '8 MB' }) });
    if (err) throw err;
    const found = load(req, res);
    if (!found) return undefined;
    if (found.event.isTemplate || found.event.status === 'finished') return res.status(409).json({ code: 'eventFinished', error: req.t('errors.photoEventClosed') });
    if (photos.full(req.adminId, found.event.id, req.user.id)) return res.status(429).json({ code: 'photoLimit', error: req.t('errors.photoLimit') });
    const m = /^data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)$/.exec(String((req.body || {}).image || ''));
    let webp;
    try {
      if (!m) throw new Error('not an image');
      webp = await toWebp(Buffer.from(m[1], 'base64'));
    } catch (e) {
      return res.status(400).json({ error: req.t('errors.guideImageInvalid') });
    }
    const room = storage.room();
    if (webp.length > room) return res.status(507).json({ error: req.t('errors.diskFull', { free: `${Math.floor(room / (1024 * 1024))} MB`, pct: config.DISK_MIN_FREE_PCT }) });
    const photo = photos.add(req.adminId, found.event.id, req.user.id, webp, req.body.note);
    storage.refreshSoon();
    log.add(req.adminId, photo.eventId, req.user.id, 'photoSent');
    logger.info(`Photo #${photo.id} (${webp.length} bytes) sent to the operator for event #${photo.eventId} by user #${req.user.id} (admin #${req.adminId})`);
    notifications.onEventPhoto(req.adminId, found.event, photo).catch((e) => logger.error('photo notification failed', e));
    live.noticeAll(req.adminId, photo.eventId, { type: 'photo', by: req.user.name, byUserId: req.user.id }); // an open console shows it at once
    return res.status(201).json({ photo, ...payload(req, photo.eventId) });
  }

  router.put('/api/events/:id/photos/:pid', asyncRoute(async (req, res) => {
    if (!isEditor(req)) return res.status(403).json({ error: req.t('errors.forbidden') });
    const photo = loadPhoto(req, res);
    if (!photo) return;
    const done = (req.body || {}).done;
    if (typeof done !== 'boolean') return res.status(400).json({ error: req.t('errors.badRequest') });
    photos.settle(req.adminId, photo.eventId, photo.id, req.user.id, done);
    log.add(req.adminId, photo.eventId, req.user.id, done ? 'photoDone' : 'photoReopened');
    logger.info(`Photo #${photo.id} of event #${photo.eventId} ${done ? 'settled' : 'opened again'} by user #${req.user.id} (admin #${req.adminId})`);
    live.noticeAll(req.adminId, photo.eventId, { type: 'photo', byUserId: req.user.id });
    res.json(payload(req, photo.eventId));
  }));

  return router;
}

module.exports = { createEventPhotosRouter };
