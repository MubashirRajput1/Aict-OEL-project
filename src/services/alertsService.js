const { db } = require('../db');
const { todayISO, addDaysISO, daysUntil } = require('../utils/dates');
const { listItems } = require('./inventoryService');

const getAlerts = () => {
  const today = todayISO();
  const expiringLimit = addDaysISO(30);

  const lowStock = listItems({}).filter((item) => {
    const isLow = item.active_quantity <= item.min_threshold;
    const isOut = item.active_quantity === 0;
    return isLow || isOut;
  });

  const expiringBatches = db.prepare(`
    SELECT
      b.*,
      i.name AS item_name,
      i.sku,
      i.unit,
      i.category,
      CAST(julianday(b.expiry_date) - julianday(@today) AS INTEGER) AS days_to_expiry
    FROM batches b
    JOIN items i ON i.id = b.item_id
    WHERE i.is_active = 1
      AND b.quantity > 0
      AND b.expiry_date >= @today
      AND b.expiry_date <= @expiringLimit
    ORDER BY b.expiry_date ASC, b.id ASC
  `).all({ today, expiringLimit });

  const expiredBatches = db.prepare(`
    SELECT
      b.*,
      i.name AS item_name,
      i.sku,
      i.unit,
      i.category,
      CAST(julianday(b.expiry_date) - julianday(@today) AS INTEGER) AS days_to_expiry
    FROM batches b
    JOIN items i ON i.id = b.item_id
    WHERE i.is_active = 1
      AND b.quantity > 0
      AND b.expiry_date < @today
    ORDER BY b.expiry_date ASC, b.id ASC
  `).all({ today });

  return {
    generated_at: new Date().toISOString(),
    summary: {
      low_stock: lowStock.length,
      expiring_soon: expiringBatches.length,
      expired: expiredBatches.length,
      total: lowStock.length + expiringBatches.length + expiredBatches.length,
    },
    low_stock: lowStock.map((item) => ({
      ...item,
      days_to_expiry: item.nearest_expiry ? daysUntil(item.nearest_expiry) : null,
    })),
    expiring_soon: expiringBatches,
    expired: expiredBatches,
  };
};

module.exports = {
  getAlerts,
};
