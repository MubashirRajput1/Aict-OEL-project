require('dotenv').config();

const bcrypt = require('bcryptjs');
const { db } = require('./index');
require('./migrate');

const force = process.argv.includes('--force');
const today = new Date();

const isoDate = (offsetDays) => {
  const date = new Date(today);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
};

const isoDateTime = (offsetDays, hour = 10) => {
  const date = new Date(today);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  date.setUTCHours(hour, 15, 0, 0);
  return date.toISOString().slice(0, 19).replace('T', ' ');
};

const existingUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
if (existingUsers > 0 && !force) {
  console.log('Database already contains users. Run `npm run seed -- --force` to reset and reseed demo data.');
  process.exit(0);
}

if (force) {
  db.exec(`
    DELETE FROM audit_logs;
    DELETE FROM batches;
    DELETE FROM first_aid_kits;
    DELETE FROM items;
    DELETE FROM users;
  `);
}

const users = [
  { name: 'Dr. Maya Chen', email: 'admin@medpulse.edu', role: 'admin', password: 'Admin@123' },
  { name: 'Jordan Lee', email: 'staff@medpulse.edu', role: 'staff', password: 'Staff@123' },
  { name: 'Alex Rivera', email: 'viewer@medpulse.edu', role: 'viewer', password: 'View@123' },
];

const insertUser = db.prepare(`
  INSERT INTO users (name, email, role, password_hash)
  VALUES (?, ?, ?, ?)
`);
const userIds = {};
users.forEach((user) => {
  const result = insertUser.run(user.name, user.email, user.role, bcrypt.hashSync(user.password, 10));
  userIds[user.role] = result.lastInsertRowid;
});

const itemRows = [
  ['EMP-EPI-002', 'EpiPen Auto-Injector 0.3mg', 'Emergency', 'kit', 4, 'Anaphylaxis emergency medication. Clinic access only.', 'Emergency Cabinet A'],
  ['EMP-BLK-001', 'Emergency Thermal Blanket', 'Emergency', 'each', 10, 'Compact foil blanket for shock and exposure response.', 'Emergency Cabinet A'],
  ['EMP-CPR-001', 'CPR Face Shield with One-Way Valve', 'Emergency', 'each', 20, 'Barrier device for rescue breathing during CPR.', 'First-Aid Stations'],
  ['OTC-IBU-200', 'Ibuprofen 200mg Tablets', 'OTC Meds', 'tablet', 100, 'OTC pain and fever relief. 20-count bottle.', 'Pharmacy Shelf B'],
  ['OTC-PCM-500', 'Acetaminophen 500mg Caplets', 'OTC Meds', 'caplet', 120, 'OTC pain and fever relief. 24-count bottle.', 'Pharmacy Shelf B'],
  ['OTC-LOR-010', 'Loratadine 10mg Antihistamine', 'OTC Meds', 'tablet', 40, 'Seasonal allergy support. 30-count bottle.', 'Pharmacy Shelf C'],
  ['WND-GAUZE-4', 'Sterile Gauze Pads 4x4', 'Wound Care', 'pad', 80, 'Individually wrapped sterile dressing pads.', 'Supply Cabinet 2'],
  ['WND-BAND-ASS', 'Adhesive Bandages Assorted', 'Wound Care', 'each', 100, 'Mixed-size fabric bandages for minor cuts.', 'Supply Cabinet 2'],
  ['WND-BURN-GEL', 'Burn Gel 3.5% Cooling Tube', 'Wound Care', 'tube', 15, 'Topical burn relief for minor thermal burns.', 'Supply Cabinet 3'],
  ['WND-WIPE-ANT', 'Antiseptic Wipes Travel Pack', 'Wound Care', 'wipe', 200, 'Pre-moistened antiseptic towelettes.', 'Supply Cabinet 3'],
  ['PPE-NIT-100', 'Nitrile Gloves Box (100)', 'PPE', 'box', 12, 'Powder-free nitrile examination gloves.', 'PPE Station'],
  ['PPE-MSK-50', 'Procedure Masks ASTM Level 3', 'PPE', 'mask', 100, 'Fluid-resistant masks for clinic and event staff.', 'PPE Station'],
  ['PPE-SAN-250', 'Hand Sanitizer 250ml', 'PPE', 'bottle', 20, '70% alcohol sanitizer with pump top.', 'Sanitizer Wall'],
  ['DIA-THM-001', 'Digital Thermometer', 'Diagnostics', 'each', 8, 'Fast-read oral/axillary thermometer with batteries.', 'Diagnostics Drawer'],
  ['DIA-BP-001', 'Automatic BP Cuff Adult', 'Diagnostics', 'each', 4, 'Upper-arm blood pressure monitor.', 'Diagnostics Drawer'],
];

const insertItem = db.prepare(`
  INSERT INTO items (sku, name, category, unit, min_threshold, description, location)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const itemIds = {};
itemRows.forEach((row) => {
  const [sku, name, category, unit, minThreshold, description, location] = row;
  const result = insertItem.run(sku, name, category, unit, minThreshold, description, location);
  itemIds[sku] = result.lastInsertRowid;
});

// [sku, batchNumber, quantity, expiryOffsetDays, supplier, receivedOffsetDays]
const batchRows = [
  ['EMP-EPI-002', 'EPI-2026-041', 3, 210, 'CampusMed Supply', -120],
  ['EMP-EPI-002', 'EPI-2026-118', 2, 330, 'CampusMed Supply', -18],
  ['EMP-BLK-001', 'BLK-2026-009', 14, 420, 'SafetyFirst Co', -95],
  ['EMP-CPR-001', 'CPR-2026-033', 24, 520, 'SafetyFirst Co', -70],
  ['OTC-IBU-200', 'IBU-2026-071', 45, 260, 'Wellness Direct', -80],
  ['OTC-PCM-500', 'PCM-2026-052', 60, 12, 'Wellness Direct', -110],
  ['OTC-PCM-500', 'PCM-2026-090', 90, 190, 'Wellness Direct', -25],
  ['OTC-LOR-010', 'LOR-2026-018', 38, 300, 'AllergyCare Labs', -60],
  ['WND-GAUZE-4', 'GAU-2026-104', 70, 240, 'MediWrap Industries', -75],
  ['WND-GAUZE-4', 'GAU-2026-121', 35, 410, 'MediWrap Industries', -12],
  ['WND-BAND-ASS', 'BND-2026-066', 130, 500, 'MediWrap Industries', -65],
  ['WND-BURN-GEL', 'BRN-2026-014', 12, 18, 'DermaMed', -50],
  ['WND-BURN-GEL', 'BRN-2026-027', 10, 260, 'DermaMed', -20],
  ['WND-WIPE-ANT', 'WIP-2026-081', 180, 25, 'CleanHands Co', -40],
  ['WND-WIPE-ANT', 'WIP-2026-096', 90, 310, 'CleanHands Co', -8],
  ['PPE-NIT-100', 'NIT-2026-015', 10, 360, 'ProtectAll', -85],
  ['PPE-MSK-50', 'MSK-2025-402', 15, -10, 'ProtectAll', -140],
  ['PPE-MSK-50', 'MSK-2026-019', 95, 390, 'ProtectAll', -35],
  ['PPE-SAN-250', 'SAN-2026-043', 18, 280, 'CleanHands Co', -55],
  ['DIA-THM-001', 'THM-2026-007', 6, 700, 'VitalCheck Devices', -130],
  ['DIA-BP-001', 'BP-2026-002', 3, 650, 'VitalCheck Devices', -115],
];

const insertBatch = db.prepare(`
  INSERT INTO batches (item_id, batch_number, quantity, expiry_date, supplier, received_at, created_by)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);
const batchIds = {};
batchRows.forEach(([sku, batchNumber, quantity, expiryOffset, supplier, receivedOffset]) => {
  const result = insertBatch.run(
    itemIds[sku],
    batchNumber,
    quantity,
    isoDate(expiryOffset),
    supplier,
    isoDateTime(receivedOffset, 9),
    userIds.admin
  );
  batchIds[`${sku}:${batchNumber}`] = result.lastInsertRowid;
});

const insertAudit = db.prepare(`
  INSERT INTO audit_logs (action_type, item_id, batch_id, quantity_changed, user_id, notes, "timestamp")
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);

batchRows.forEach(([sku, batchNumber, quantity, , , receivedOffset]) => {
  insertAudit.run(
    'INTAKE',
    itemIds[sku],
    batchIds[`${sku}:${batchNumber}`],
    quantity,
    userIds.admin,
    `Initial stock received for ${batchNumber}`,
    isoDateTime(receivedOffset, 9)
  );
});

const checkoutSeeds = [
  ['OTC-IBU-200', 'IBU-2026-071', -12, -2, 'Student Health visit'],
  ['OTC-PCM-500', 'PCM-2026-052', -8, -1, 'Dormitory first-aid restock'],
  ['WND-GAUZE-4', 'GAU-2026-104', -10, -3, 'Sports clinic dressing'],
  ['WND-BAND-ASS', 'BND-2026-066', -15, -4, 'Residence hall supplies'],
  ['PPE-NIT-100', 'NIT-2026-015', -1, -5, 'Nurse station replenishment'],
  ['PPE-MSK-50', 'MSK-2026-019', -20, -1, 'Event staff PPE issue'],
  ['DIA-THM-001', 'THM-2026-007', -1, -6, 'Diagnostics checkout'],
];

checkoutSeeds.forEach(([sku, batchNumber, qty, offset, notes]) => {
  insertAudit.run(
    'CHECKOUT',
    itemIds[sku],
    batchIds[`${sku}:${batchNumber}`],
    qty,
    userIds.staff,
    notes,
    isoDateTime(offset, 13)
  );
});

insertAudit.run(
  'ADJUSTMENT',
  itemIds['PPE-SAN-250'],
  batchIds['SAN-2026-043'],
  -2,
  userIds.admin,
  'Cycle count correction after sanitizer station audit',
  isoDateTime(-7, 16)
);

const kitRows = [
  ['Main Lobby First-Aid Kit', 'Student Union', 'Lobby Information Desk', 'General cuts, burns, and allergic reactions.', 'Public access during building hours.'],
  ['Library Research Floor Kit', 'Central Library', 'Level 2 Study Commons', 'Study-area minor injuries and eye irritation.', 'Ask at service desk for escorted access after hours.'],
  ['Science Hall Teaching Lab Kit', 'Science Hall', 'Room 214 Prep Closet', 'Lab splash and chemical-adjacent minor injuries.', 'Staff and lab instructors only.'],
  ['Engineering Maker Space Kit', 'Engineering Building', 'Maker Space Entrance', 'Workshop cuts, abrasions, and eye injuries.', 'Maker Space staff supervised.'],
  ['Gymnasium courtside Kit', 'Recreation Center', 'Court 1 Sideline', 'Sports strains, abrasions, and nosebleeds.', 'Athletics staff priority access.'],
  ['North Dormitory Kit', 'North Residence Hall', 'Ground Floor Lounge', 'Resident minor illnesses and injuries.', 'Resident keycard access.'],
  ['South Dormitory Kit', 'South Residence Hall', 'Ground Floor Lounge', 'Resident minor illnesses and injuries.', 'Resident keycard access.'],
  ['Health Center Triage Kit', 'Campus Health Center', 'Triage Room 1', 'Nurse-managed emergency response supplies.', 'Clinical staff only.'],
];

const insertKit = db.prepare(`
  INSERT INTO first_aid_kits (name, building, room, description, access_notes)
  VALUES (?, ?, ?, ?, ?)
`);
kitRows.forEach((row) => insertKit.run(...row));

console.log('MediPulse Campus seeded successfully.');
console.log('Demo logins:');
console.log('  Admin  admin@medpulse.edu / Admin@123');
console.log('  Staff  staff@medpulse.edu / Staff@123');
console.log('  Viewer viewer@medpulse.edu / View@123');
