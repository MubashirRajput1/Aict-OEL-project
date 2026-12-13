const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { asyncHandler } = require('../utils/http');

const router = express.Router();
router.use(requireAuth);

router.get('/', asyncHandler(async (req, res) => {
  const kits = db.prepare(`
    SELECT *
    FROM first_aid_kits
    WHERE is_active = 1
    ORDER BY building COLLATE NOCASE, room COLLATE NOCASE, name COLLATE NOCASE
  `).all();
  res.json({ kits });
}));

module.exports = router;
