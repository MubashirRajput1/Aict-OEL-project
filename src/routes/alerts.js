const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { getAlerts } = require('../services/alertsService');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'staff'));

router.get('/', asyncHandler(async (req, res) => {
  res.json(getAlerts());
}));

router.get('/count', asyncHandler(async (req, res) => {
  const alerts = getAlerts();
  res.json({ count: alerts.summary.total, summary: alerts.summary });
}));

module.exports = router;
