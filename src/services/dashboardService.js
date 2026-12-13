const { db } = require('../db');
const { todayISO, addDaysISO } = require('../utils/dates');
const { getAlerts } = require('./alertsService');
const { getAuditLogs } = require('./inventoryService');

const getDashboard = () => {
  const today = todayISO();
  const sevenDaysAgo = addDaysISO(-7);
  const alerts = getAlerts();

  const totals = db.prepare(`
    SELECT
      COUNT(DISTINCT i.id) AS item_count,
      COALESCE(SUM(CASE WHEN b.expiry_date >= @today THEN b.quantity ELSE 0 END), 0) AS active_units,
      COALESCE(SUM(CASE WHEN b.expiry_date < @today THEN b.quantity ELSE 0 END), 0) AS expired_units
    FROM items i
    LEFT JOIN batches b ON b.item_id = i.id
    WHERE i.is_active = 1
  `).get({ today });

  const batchTotals = db.prepare(`
    SELECT
      COUNT(*) AS batch_count,
      COALESCE(SUM(quantity), 0) AS total_units
    FROM batches b
    JOIN items i ON i.id = b.item_id
    WHERE i.is_active = 1
  `).get();

  const activity = db.prepare(`
    SELECT action_type, COUNT(*) AS count, COALESCE(SUM(ABS(quantity_changed)), 0) AS units
    FROM audit_logs
    WHERE "timestamp" >= @since
    GROUP BY action_type
    ORDER BY count DESC
  `).all({ since: `${sevenDaysAgo} 00:00:00` });

  const categoryDistribution = db.prepare(`
    SELECT i.category, COALESCE(SUM(CASE WHEN b.expiry_date >= @today THEN b.quantity ELSE 0 END), 0) AS units
    FROM items i
    LEFT JOIN batches b ON b.item_id = i.id
    WHERE i.is_active = 1
    GROUP BY i.category
    ORDER BY units DESC
  `).all({ today });

  const recentLogs = getAuditLogs({ limit: 8 }).rows;

  return {
    generated_at: new Date().toISOString(),
    totals: {
      items: totals.item_count,
      active_units: totals.active_units,
      expired_units: totals.expired_units,
      batches: batchTotals.batch_count,
      batch_units: batchTotals.total_units,
      low_stock: alerts.summary.low_stock,
      expiring_soon: alerts.summary.expiring_soon,
      expired: alerts.summary.expired,
    },
    activity_last_7_days: activity,
    category_distribution: categoryDistribution,
    alerts_summary: alerts.summary,
    recent_logs: recentLogs,
  };
};

module.exports = {
  getDashboard,
};
