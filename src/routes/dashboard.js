const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { getDashboard } = require('../services/dashboardService');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'staff'));

router.get('/', asyncHandler(async (req, res) => {
  res.json(getDashboard());
}));

module.exports = router;
