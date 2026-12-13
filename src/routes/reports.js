const express = require('express');
const { db } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { getAuditLogs, getAuditLogSummary } = require('../services/inventoryService');
const { sendAuditPdf } = require('../utils/pdfReport');

const router = express.Router();
router.use(requireAuth, requireRole('admin', 'staff'));

const filtersFromQuery = (query) => ({
  start_date: query.start_date || '',
  end_date: query.end_date || '',
  action_type: query.action_type || '',
  user_id: query.user_id || '',
  item_id: query.item_id || '',
});

router.get('/audit-pdf', asyncHandler(async (req, res) => {
  const filters = filtersFromQuery(req.query);
  const logs = getAuditLogs({ ...filters, limit: 5000, offset: 0, max_limit: 5000 }).rows;
  const summary = getAuditLogSummary(filters);

  const item = filters.item_id
    ? db.prepare('SELECT name, sku FROM items WHERE id = ?').get(Number(filters.item_id))
    : null;
  const user = filters.user_id
    ? db.prepare('SELECT name, email FROM users WHERE id = ?').get(Number(filters.user_id))
    : null;

  await sendAuditPdf({
    res,
    logs,
    summary,
    filters: {
      ...filters,
      item_name: item ? `${item.name} (${item.sku})` : '',
      user_name: user ? `${user.name} (${user.email})` : '',
    },
    generatedAt: new Date(),
  });
}));

module.exports = router;
