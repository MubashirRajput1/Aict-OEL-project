const express = require('express');
const { db } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler, clampLimit } = require('../utils/http');
const { getAuditLogs } = require('../services/inventoryService');
const { listItems } = require('../services/inventoryService');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'staff'));

const filtersFromQuery = (query) => ({
  start_date: query.start_date || '',
  end_date: query.end_date || '',
  action_type: query.action_type || '',
  user_id: query.user_id || '',
  item_id: query.item_id || '',
  limit: clampLimit(query.limit, 100),
  offset: Math.max(Number(query.offset) || 0, 0),
});

router.get('/', asyncHandler(async (req, res) => {
  const result = getAuditLogs(filtersFromQuery(req.query));
  res.json(result);
}));

router.get('/users', asyncHandler(async (req, res) => {
  const users = db.prepare('SELECT id, name, email, role FROM users ORDER BY name COLLATE NOCASE').all();
  res.json({ users });
}));

router.get('/filters', asyncHandler(async (req, res) => {
  const items = listItems({ includeInactive: req.user.role === 'admin' });
  res.json({ items: items.map((item) => ({ id: item.id, name: item.name, sku: item.sku })) });
}));

module.exports = router;
