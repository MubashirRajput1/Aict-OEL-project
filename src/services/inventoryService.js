const { db } = require('../db');
const { badRequest, notFound } = require('../utils/errors');
const { todayISO, addDaysISO, isValidISODate, daysUntil } = require('../utils/dates');

const ITEM_CATEGORIES = ['Wound Care', 'OTC Meds', 'Emergency', 'PPE', 'Diagnostics', 'Other'];

const stockStatus = (item) => {
  if ((item.expired_quantity || 0) > 0 || (item.active_quantity || 0) <= (item.min_threshold || 0)) {
    return 'critical';
  }
  if (item.nearest_expiry && daysUntil(item.nearest_expiry) <= 30) return 'warning';
  return 'healthy';
};

const decorateItem = (item) => ({
  ...item,
  active_quantity: Number(item.active_quantity || 0),
  expired_quantity: Number(item.expired_quantity || 0),
  batch_count: Number(item.batch_count || 0),
  days_to_expiry: item.nearest_expiry ? daysUntil(item.nearest_expiry) : null,
  stock_status: stockStatus(item),
});

const listItems = ({ search = '', category = '', status = '', includeInactive = false } = {}) => {
  const today = todayISO();
  const conditions = [];
  const params = { today };

  if (!includeInactive) conditions.push('i.is_active = 1');
  if (category) {
    conditions.push('i.category = @category');
    params.category = category;
  }
  if (search) {
    conditions.push('(i.name LIKE @search OR i.sku LIKE @search OR i.description LIKE @search OR i.location LIKE @search)');
    params.search = `%${search}%`;
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db.prepare(`
    SELECT
      i.id,
      i.sku,
      i.name,
      i.category,
      i.unit,
      i.min_threshold,
      i.description,
      i.location,
      i.is_active,
      i.created_at,
      i.updated_at,
      COALESCE(SUM(CASE WHEN b.expiry_date >= @today THEN b.quantity ELSE 0 END), 0) AS active_quantity,
      COALESCE(SUM(CASE WHEN b.expiry_date < @today THEN b.quantity ELSE 0 END), 0) AS expired_quantity,
      COUNT(b.id) AS batch_count,
      MIN(CASE WHEN b.quantity > 0 AND b.expiry_date >= @today THEN b.expiry_date END) AS nearest_expiry
    FROM items i
    LEFT JOIN batches b ON b.item_id = i.id
    ${where}
    GROUP BY i.id
    ORDER BY i.name COLLATE NOCASE
  `).all(params);

  let items = rows.map(decorateItem);
  if (status) items = items.filter((item) => item.stock_status === status);
  return items;
};

const getItem = (id, { includeInactive = false } = {}) => {
  const today = todayISO();
  const item = db.prepare(`
    SELECT
      i.*,
      COALESCE(SUM(CASE WHEN b.expiry_date >= @today THEN b.quantity ELSE 0 END), 0) AS active_quantity,
      COALESCE(SUM(CASE WHEN b.expiry_date < @today THEN b.quantity ELSE 0 END), 0) AS expired_quantity,
      COUNT(b.id) AS batch_count,
      MIN(CASE WHEN b.quantity > 0 AND b.expiry_date >= @today THEN b.expiry_date END) AS nearest_expiry
    FROM items i
    LEFT JOIN batches b ON b.item_id = i.id
    WHERE i.id = @id ${includeInactive ? '' : 'AND i.is_active = 1'}
    GROUP BY i.id
  `).get({ id, today });

  if (!item) throw notFound('Inventory item not found');
  return decorateItem(item);
};

const listBatches = ({ itemId = null, status = '', search = '' } = {}) => {
  const today = todayISO();
  const expiringLimit = addDaysISO(30);
  const conditions = ['i.is_active = 1'];
  const params = { today, expiringLimit };

  if (itemId) {
    conditions.push('b.item_id = @itemId');
    params.itemId = Number(itemId);
  }
  if (search) {
    conditions.push('(i.name LIKE @search OR i.sku LIKE @search OR b.batch_number LIKE @search OR b.supplier LIKE @search)');
    params.search = `%${search}%`;
  }
  if (status === 'expired') conditions.push('b.expiry_date < @today AND b.quantity > 0');
  if (status === 'expiring') conditions.push('b.expiry_date >= @today AND b.expiry_date <= @expiringLimit AND b.quantity > 0');
  if (status === 'active') conditions.push('b.expiry_date >= @today AND b.quantity > 0');

  const rows = db.prepare(`
    SELECT
      b.*,
      i.sku,
      i.name AS item_name,
      i.unit,
      i.category,
      CASE
        WHEN b.expiry_date < @today THEN 'expired'
        WHEN b.expiry_date <= @expiringLimit THEN 'expiring'
        ELSE 'active'
      END AS batch_status,
      CAST(julianday(b.expiry_date) - julianday(@today) AS INTEGER) AS days_to_expiry
    FROM batches b
    JOIN items i ON i.id = b.item_id
    WHERE ${conditions.join(' AND ')}
    ORDER BY b.expiry_date ASC, b.received_at ASC, b.id ASC
  `).all(params);

  return rows;
};

const createItem = ({ sku, name, category, unit, min_threshold = 0, description = '', location = '' }) => {
  const cleanSku = String(sku || '').trim().toUpperCase();
  const cleanName = String(name || '').trim();
  const cleanCategory = String(category || '').trim();
  const cleanUnit = String(unit || '').trim();
  const minThreshold = Number.parseInt(min_threshold, 10);

  if (!cleanSku) throw badRequest('SKU is required');
  if (!cleanName) throw badRequest('Item name is required');
  if (!ITEM_CATEGORIES.includes(cleanCategory)) throw badRequest(`Category must be one of: ${ITEM_CATEGORIES.join(', ')}`);
  if (!cleanUnit) throw badRequest('Unit is required');
  if (!Number.isFinite(minThreshold) || minThreshold < 0) throw badRequest('Minimum threshold must be a non-negative integer');

  try {
    const result = db.prepare(`
      INSERT INTO items (sku, name, category, unit, min_threshold, description, location)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(cleanSku, cleanName, cleanCategory, cleanUnit, minThreshold, description || null, location || null);
    return getItem(result.lastInsertRowid);
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw badRequest('SKU already exists');
    throw error;
  }
};

const updateItem = (id, updates) => {
  const current = getItem(id, { includeInactive: true });
  const fields = [];
  const params = { id };

  const assign = (column, value) => {
    fields.push(`${column} = @${column}`);
    params[column] = value;
  };

  if (updates.sku !== undefined) {
    const sku = String(updates.sku || '').trim().toUpperCase();
    if (!sku) throw badRequest('SKU is required');
    assign('sku', sku);
  }
  if (updates.name !== undefined) {
    const name = String(updates.name || '').trim();
    if (!name) throw badRequest('Item name is required');
    assign('name', name);
  }
  if (updates.category !== undefined) {
    if (!ITEM_CATEGORIES.includes(updates.category)) throw badRequest(`Category must be one of: ${ITEM_CATEGORIES.join(', ')}`);
    assign('category', updates.category);
  }
  if (updates.unit !== undefined) {
    const unit = String(updates.unit || '').trim();
    if (!unit) throw badRequest('Unit is required');
    assign('unit', unit);
  }
  if (updates.min_threshold !== undefined) {
    const minThreshold = Number.parseInt(updates.min_threshold, 10);
    if (!Number.isFinite(minThreshold) || minThreshold < 0) throw badRequest('Minimum threshold must be a non-negative integer');
    assign('min_threshold', minThreshold);
  }
  if (updates.description !== undefined) assign('description', updates.description || null);
  if (updates.location !== undefined) assign('location', updates.location || null);
  if (updates.is_active !== undefined) assign('is_active', updates.is_active ? 1 : 0);

  if (!fields.length) return current;
  fields.push('updated_at = CURRENT_TIMESTAMP');

  try {
    db.prepare(`UPDATE items SET ${fields.join(', ')} WHERE id = @id`).run(params);
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw badRequest('SKU already exists');
    throw error;
  }
  return getItem(id, { includeInactive: true });
};

const deactivateItem = (id) => {
  getItem(id, { includeInactive: true });
  db.prepare('UPDATE items SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(id);
  return getItem(id, { includeInactive: true });
};

const createIntake = ({ item_id, batch_number, quantity, expiry_date, supplier, notes = '' }, userId) => {
  const item = getItem(item_id);
  const cleanBatch = String(batch_number || '').trim().toUpperCase();
  const qty = Number.parseInt(quantity, 10);
  const cleanSupplier = String(supplier || '').trim();

  if (!cleanBatch) throw badRequest('Batch number is required');
  if (!Number.isFinite(qty) || qty <= 0) throw badRequest('Quantity must be a positive integer');
  if (!isValidISODate(expiry_date)) throw badRequest('Expiry date must be a valid YYYY-MM-DD date');
  if (expiry_date < todayISO()) throw badRequest('Cannot intake an already expired batch');
  if (!cleanSupplier) throw badRequest('Supplier is required');

  const insertBatch = db.prepare(`
    INSERT INTO batches (item_id, batch_number, quantity, expiry_date, supplier, created_by)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertAudit = db.prepare(`
    INSERT INTO audit_logs (action_type, item_id, batch_id, quantity_changed, user_id, notes)
    VALUES ('INTAKE', ?, ?, ?, ?, ?)
  `);

  const transaction = db.transaction(() => {
    const result = insertBatch.run(item.id, cleanBatch, qty, expiry_date, cleanSupplier, userId);
    const batchId = result.lastInsertRowid;
    insertAudit.run(item.id, batchId, qty, userId, notes || `Received ${qty} ${item.unit} of ${item.name}`);
    return db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId);
  });

  try {
    return transaction();
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw badRequest('A batch with this number already exists for this item');
    throw error;
  }
};

const checkout = ({ item_id, quantity, notes = '', recipient = '' }, userId) => {
  const item = getItem(item_id);
  const qty = Number.parseInt(quantity, 10);
  if (!Number.isFinite(qty) || qty <= 0) throw badRequest('Quantity must be a positive integer');

  const today = todayISO();
  const batches = db.prepare(`
    SELECT * FROM batches
    WHERE item_id = ? AND quantity > 0 AND expiry_date >= ?
    ORDER BY expiry_date ASC, received_at ASC, id ASC
  `).all(item.id, today);

  const available = batches.reduce((sum, batch) => sum + batch.quantity, 0);
  if (qty > available) {
    throw badRequest(`Insufficient non-expired stock. Available: ${available} ${item.unit}`, { available });
  }

  const updateBatch = db.prepare('UPDATE batches SET quantity = quantity - ? WHERE id = ?');
  const insertAudit = db.prepare(`
    INSERT INTO audit_logs (action_type, item_id, batch_id, quantity_changed, user_id, notes)
    VALUES ('CHECKOUT', ?, ?, ?, ?, ?)
  `);
  const getBatch = db.prepare('SELECT * FROM batches WHERE id = ?');

  const transaction = db.transaction(() => {
    let remaining = qty;
    const consumed = [];

    for (const batch of batches) {
      if (remaining === 0) break;
      const take = Math.min(batch.quantity, remaining);
      updateBatch.run(take, batch.id);
      const noteParts = [notes, recipient && `Recipient: ${recipient}`].filter(Boolean);
      insertAudit.run(item.id, batch.id, -take, userId, noteParts.join(' | ') || `Dispensed ${take} ${item.unit} of ${item.name}`);
      consumed.push({ ...getBatch.get(batch.id), taken: take });
      remaining -= take;
    }

    return {
      item: getItem(item.id),
      requested: qty,
      available_before: available,
      remaining_after: available - qty,
      consumed,
    };
  });

  return transaction();
};

const disposeExpiredBatch = (batchId, { quantity = null, notes = '' } = {}, userId) => {
  const batch = db.prepare(`
    SELECT b.*, i.name AS item_name, i.unit
    FROM batches b
    JOIN items i ON i.id = b.item_id
    WHERE b.id = ?
  `).get(batchId);
  if (!batch) throw notFound('Batch not found');
  if (batch.expiry_date >= todayISO()) throw badRequest('Only expired batches can be disposed through this workflow');

  const qty = quantity === null || quantity === undefined ? batch.quantity : Number.parseInt(quantity, 10);
  if (!Number.isFinite(qty) || qty <= 0) throw badRequest('Quantity must be a positive integer');
  if (qty > batch.quantity) throw badRequest(`Cannot dispose ${qty}; only ${batch.quantity} ${batch.unit} remain`);

  const transaction = db.transaction(() => {
    db.prepare('UPDATE batches SET quantity = quantity - ? WHERE id = ?').run(qty, batch.id);
    db.prepare(`
      INSERT INTO audit_logs (action_type, item_id, batch_id, quantity_changed, user_id, notes)
      VALUES ('EXPIRED_DISPOSAL', ?, ?, ?, ?, ?)
    `).run(batch.item_id, batch.id, -qty, userId, notes || `Disposed expired ${batch.item_name} batch ${batch.batch_number}`);
    return db.prepare('SELECT * FROM batches WHERE id = ?').get(batch.id);
  });

  return transaction();
};

const adjustBatch = (batchId, updates, userId) => {
  const batch = db.prepare(`
    SELECT b.*, i.name AS item_name, i.unit
    FROM batches b
    JOIN items i ON i.id = b.item_id
    WHERE b.id = ?
  `).get(batchId);
  if (!batch) throw notFound('Batch not found');

  const fields = [];
  const params = { id: batch.id };
  let quantityChanged = 0;

  if (updates.batch_number !== undefined) {
    const value = String(updates.batch_number || '').trim().toUpperCase();
    if (!value) throw badRequest('Batch number is required');
    fields.push('batch_number = @batch_number');
    params.batch_number = value;
  }
  if (updates.quantity !== undefined) {
    const value = Number.parseInt(updates.quantity, 10);
    if (!Number.isFinite(value) || value < 0) throw badRequest('Quantity must be a non-negative integer');
    quantityChanged = value - batch.quantity;
    fields.push('quantity = @quantity');
    params.quantity = value;
  }
  if (updates.expiry_date !== undefined) {
    if (!isValidISODate(updates.expiry_date)) throw badRequest('Expiry date must be a valid YYYY-MM-DD date');
    fields.push('expiry_date = @expiry_date');
    params.expiry_date = updates.expiry_date;
  }
  if (updates.supplier !== undefined) {
    const value = String(updates.supplier || '').trim();
    if (!value) throw badRequest('Supplier is required');
    fields.push('supplier = @supplier');
    params.supplier = value;
  }

  if (!fields.length) throw badRequest('No adjustable fields provided');

  const transaction = db.transaction(() => {
    db.prepare(`UPDATE batches SET ${fields.join(', ')} WHERE id = @id`).run(params);
    db.prepare(`
      INSERT INTO audit_logs (action_type, item_id, batch_id, quantity_changed, user_id, notes)
      VALUES ('ADJUSTMENT', ?, ?, ?, ?, ?)
    `).run(batch.item_id, batch.id, quantityChanged, userId, updates.notes || `Adjusted batch ${batch.batch_number} for ${batch.item_name}`);
    return db.prepare('SELECT * FROM batches WHERE id = ?').get(batch.id);
  });

  try {
    return transaction();
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw badRequest('A batch with this number already exists for this item');
    throw error;
  }
};

const auditConditions = ({ start_date, end_date, action_type, user_id, item_id } = {}) => {
  const conditions = [];
  const params = {};

  if (start_date) {
    conditions.push('l."timestamp" >= @startDate');
    params.startDate = isValidISODate(start_date) ? `${start_date} 00:00:00` : String(start_date);
  }
  if (end_date) {
    conditions.push('l."timestamp" <= @endDate');
    params.endDate = isValidISODate(end_date) ? `${end_date} 23:59:59` : String(end_date);
  }
  if (action_type) {
    conditions.push('l.action_type = @actionType');
    params.actionType = action_type;
  }
  if (user_id) {
    conditions.push('l.user_id = @userId');
    params.userId = Number(user_id);
  }
  if (item_id) {
    conditions.push('l.item_id = @itemId');
    params.itemId = Number(item_id);
  }

  return {
    where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
};

const getAuditLogs = ({ limit = 100, offset = 0, max_limit = 500, ...filters } = {}) => {
  const { where, params } = auditConditions(filters);
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), Math.max(Number(max_limit) || 500, 1));
  const safeOffset = Math.max(Number(offset) || 0, 0);

  const rows = db.prepare(`
    SELECT
      l.*,
      u.name AS user_name,
      u.email AS user_email,
      u.role AS user_role,
      i.name AS item_name,
      i.sku,
      i.unit,
      b.batch_number
    FROM audit_logs l
    LEFT JOIN users u ON u.id = l.user_id
    JOIN items i ON i.id = l.item_id
    LEFT JOIN batches b ON b.id = l.batch_id
    ${where}
    ORDER BY l."timestamp" DESC, l.id DESC
    LIMIT @limit OFFSET @offset
  `).all({ ...params, limit: safeLimit, offset: safeOffset });

  const total = db.prepare(`
    SELECT COUNT(*) AS count
    FROM audit_logs l
    ${where}
  `).get(params).count;

  return { rows, total, limit: safeLimit, offset: safeOffset };
};

const getAuditLogSummary = (filters = {}) => {
  const { where, params } = auditConditions(filters);
  return db.prepare(`
    SELECT
      COUNT(*) AS total_movements,
      COALESCE(SUM(CASE WHEN l.action_type = 'CHECKOUT' THEN ABS(l.quantity_changed) ELSE 0 END), 0) AS units_dispensed,
      COALESCE(SUM(CASE WHEN l.action_type = 'INTAKE' THEN l.quantity_changed ELSE 0 END), 0) AS units_received,
      COALESCE(SUM(CASE WHEN l.action_type = 'EXPIRED_DISPOSAL' THEN ABS(l.quantity_changed) ELSE 0 END), 0) AS expired_disposals,
      COALESCE(SUM(CASE WHEN l.action_type = 'ADJUSTMENT' THEN l.quantity_changed ELSE 0 END), 0) AS net_adjustment
    FROM audit_logs l
    ${where}
  `).get(params);
};

module.exports = {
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
  getAuditLogs,
  getAuditLogSummary,
};
