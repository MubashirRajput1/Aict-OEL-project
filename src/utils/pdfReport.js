const PDFDocument = require('pdfkit');
const { formatDateTime, formatDate } = require('./dates');

const clean = (value, fallback = '—') => {
  const text = String(value ?? '').trim();
  return text || fallback;
};

const truncate = (value, max = 42) => {
  const text = clean(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const drawHeader = (doc, title, subtitle) => {
  doc.rect(0, 0, doc.page.width, 92).fill('#0F172A');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text('MediPulse Campus', 42, 24);
  doc.font('Helvetica').fontSize(10).fillColor('#A7F3D0').text('Campus Clinic • First-Aid & Medical Inventory Audit', 42, 48);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(14).text(title, 42, 66);
  doc.font('Helvetica').fontSize(9).fillColor('#CBD5E1').text(subtitle, 320, 68, { width: 250, align: 'right' });
  doc.y = 112;
};

const drawSummary = (doc, summary, filters) => {
  const items = [
    ['Movements', summary.total_movements],
    ['Units Dispensed', summary.units_dispensed],
    ['Units Received', summary.units_received],
    ['Expired Disposal', summary.expired_disposals],
    ['Net Adjustment', summary.net_adjustment],
  ];

  const boxWidth = (doc.page.width - 84 - (items.length - 1) * 12) / items.length;
  let x = 42;
  const y = doc.y;

  items.forEach(([label, value]) => {
    doc.roundedRect(x, y, boxWidth, 58, 8).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(label.toUpperCase(), x + 10, y + 9, { width: boxWidth - 20 });
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(16).text(String(value), x + 10, y + 28, { width: boxWidth - 20 });
    x += boxWidth + 12;
  });

  doc.y = y + 72;
  doc.fillColor('#475569').font('Helvetica').fontSize(9);
  const filterText = [
    filters.start_date && `From ${formatDate(filters.start_date)}`,
    filters.end_date && `To ${formatDate(filters.end_date)}`,
    filters.action_type && `Action: ${filters.action_type}`,
    filters.user_name && `Staff: ${filters.user_name}`,
    filters.item_name && `Item: ${filters.item_name}`,
  ].filter(Boolean).join('  •  ');
  doc.text(filterText || 'Filters: All records', 42, doc.y, { width: doc.page.width - 84 });
  doc.moveDown(0.8);
};

const drawTableHeader = (doc, columns, y) => {
  doc.rect(42, y, doc.page.width - 84, 22).fill('#E2E8F0');
  doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
  let x = 48;
  columns.forEach((column) => {
    doc.text(column.label, x, y + 7, { width: column.width - 8, lineBreak: false });
    x += column.width;
  });
  return y + 22;
};

const drawTableRow = (doc, row, columns, y) => {
  let x = 48;
  doc.font('Helvetica').fontSize(8).fillColor('#1E293B');
  columns.forEach((column) => {
    doc.text(truncate(row[column.key], column.truncate || 42), x, y + 6, {
      width: column.width - 10,
      height: 18,
      ellipsis: true,
      lineBreak: false,
    });
    x += column.width;
  });
  return y + 24;
};

const sendAuditPdf = ({ res, logs, summary, filters = {}, generatedAt = new Date() }) => {
  const doc = new PDFDocument({ size: 'LETTER', layout: 'landscape', margin: 42, bufferPages: true });
  const filename = `medpulse-audit-report-${new Date(generatedAt).toISOString().slice(0, 10)}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  drawHeader(
    doc,
    'Inventory Movement Audit Report',
    `Generated ${formatDateTime(generatedAt)}`
  );
  drawSummary(doc, summary, filters);

  const columns = [
    { key: 'timestamp', label: 'DATE / TIME', width: 92, truncate: 20 },
    { key: 'user_name', label: 'STAFF', width: 112, truncate: 24 },
    { key: 'action_type', label: 'ACTION', width: 82, truncate: 18 },
    { key: 'item_name', label: 'ITEM', width: 150, truncate: 34 },
    { key: 'batch_number', label: 'BATCH', width: 82, truncate: 20 },
    { key: 'quantity_changed', label: 'QTY', width: 48, truncate: 10 },
    { key: 'notes', label: 'NOTES', width: doc.page.width - 84 - (92 + 112 + 82 + 150 + 82 + 48), truncate: 80 },
  ];

  let y = doc.y + 8;
  y = drawTableHeader(doc, columns, y);

  logs.forEach((log) => {
    if (y > doc.page.height - 70) {
      doc.addPage();
      drawHeader(doc, 'Inventory Movement Audit Report (continued)', `Generated ${formatDateTime(generatedAt)}`);
      y = doc.y + 8;
      y = drawTableHeader(doc, columns, y);
    }

    const row = {
      timestamp: formatDateTime(log.timestamp),
      user_name: log.user_name || log.user_email || 'System',
      action_type: log.action_type,
      item_name: `${log.item_name} (${log.sku})`,
      batch_number: log.batch_number || '—',
      quantity_changed: log.quantity_changed > 0 ? `+${log.quantity_changed}` : String(log.quantity_changed),
      notes: log.notes || '',
    };
    y = drawTableRow(doc, row, columns, y);
    doc.moveTo(42, y - 2).lineTo(doc.page.width - 42, y - 2).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
  });

  if (!logs.length) {
    doc.fillColor('#64748B').font('Helvetica').fontSize(10).text('No audit records match the selected filters.', 48, y + 16);
  }

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.font('Helvetica').fontSize(8).fillColor('#94A3B8')
      .text(`MediPulse Campus • Confidential campus clinic record • Page ${i + 1} of ${range.count}`, 42, doc.page.height - 32, {
        width: doc.page.width - 84,
        align: 'center',
      });
  }

  doc.end();
};

module.exports = {
  sendAuditPdf,
};
