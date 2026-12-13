const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');
const { badRequest } = require('../utils/errors');
const {
  ITEM_CATEGORIES,
  listItems,
  getItem,
  listBatches,
  createItem,
  updateItem,
  deactivateItem,
  createIntake,
  checkout,
  disposeExpiredBatch,
  adjustBatch,
} = require('../services/inventoryService');

const router = express.Router();
router.use(requireAuth);

router.get('/categories', (req, res) => {
  res.json({ categories: ITEM_CATEGORIES });
});

router.get('/items', asyncHandler(async (req, res) => {
  const items = listItems({
    search: req.query.search || '',
    category: req.query.category || '',
    status: req.query.status || '',
    includeInactive: req.user.role === 'admin' && req.query.include_inactive === 'true',
  });
  res.json({ items });
}));

router.get('/items/:id', asyncHandler(async (req, res) => {
  const item = getItem(req.params.id, { includeInactive: req.user.role === 'admin' });
  const batches = listBatches({ itemId: item.id });
  res.json({ item, batches });
}));

router.post('/items', requireRole('admin'), asyncHandler(async (req, res) => {
  const item = createItem(req.body || {});
  res.status(201).json({ item });
}));

router.put('/items/:id', requireRole('admin'), asyncHandler(async (req, res) => {
  const item = updateItem(req.params.id, req.body || {});
  res.json({ item });
}));

router.delete('/items/:id', requireRole('admin'), asyncHandler(async (req, res) => {
  const item = deactivateItem(req.params.id);
  res.json({ item });
}));

router.get('/batches', asyncHandler(async (req, res) => {
  const batches = listBatches({
    itemId: req.query.item_id || null,
    status: req.query.status || '',
    search: req.query.search || '',
  });
  res.json({ batches });
}));

router.post('/intake', requireRole('admin', 'staff'), asyncHandler(async (req, res) => {
  const batch = createIntake(req.body || {}, req.user.id);
  res.status(201).json({ batch });
}));

router.post('/checkout', requireRole('admin', 'staff'), asyncHandler(async (req, res) => {
  const result = checkout(req.body || {}, req.user.id);
  res.json(result);
}));

router.post('/batches/:id/dispose', requireRole('admin', 'staff'), asyncHandler(async (req, res) => {
  const batch = disposeExpiredBatch(req.params.id, req.body || {}, req.user.id);
  res.json({ batch });
}));

router.patch('/batches/:id', requireRole('admin'), asyncHandler(async (req, res) => {
  const batch = adjustBatch(req.params.id, req.body || {}, req.user.id);
  res.json({ batch });
}));

router.get('/health', (req, res) => {
  res.json({ ok: true });
});

module.exports = router;
