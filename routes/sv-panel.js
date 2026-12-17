'use strict';

// WORSHIP-TRANSLATE-PANEL: the operator screen asks whether to show Sanctuary Voice's live
// translation panel (lib/sv-panel.js). Sanctuary Voice decides; nothing here returns a token.
//
//   GET /api/sv-panel?lang=ro&theme=dark   -> { state: 'ready', url, svOrigin, role }
//                                             | { state: 'hidden' | 'not_paired' | 'unreachable' }

const express = require('express');
const asyncRoute = require('../lib/async-route');

function createSvPanelRouter({ auth, svPanel }) {
  const router = express.Router();

  router.get('/api/sv-panel', auth.requireUser, asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    // The page's own origin: the only one SV lets frame the panel and talk to it.
    const origin = `${req.protocol}://${req.get('host')}`;
    res.json(await svPanel.panelFor({ user: req.user, adminId: req.adminId, origin, lang: req.query.lang, theme: req.query.theme }));
  }));

  return router;
}

module.exports = { createSvPanelRouter };
