import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const XLSX = require('../apps/web/node_modules/xlsx');

// Test creating an invoice spreadsheet and verifying parser logic
function createSampleInvoiceWorkbook() {
  const wsData = [
    ['HOMESEVA COMMERCIAL TAX INVOICE'],
    ['Invoice No:', 'HS-2026-901', 'Date:', '2026-11-27'],
    ['Customer Name:', 'Rahul Deshmukh Caterers', 'Phone:', '9876543210'],
    ['Delivery Date:', '2026-11-28', 'Return Date:', '2026-11-30'],
    ['GSTIN:', '27AAAAA0000A1Z5'],
    [],
    ['Item Description', 'Quantity', 'Rate', 'Per', 'Days', 'Amount', 'HSN/SAC'],
    ['Melamine Full Dinner Plates', 200, 12, 'Nos', 2, 4800, '997319'],
    ['Portion Curry Bowls', 400, 5, 'Nos', 2, 4000, '997319'],
    ['Stainless Steel Spoons', 300, 3, 'Nos', 2, 1800, '997319'],
    ['Welcome Drink Water Glasses', 150, 6, 'Nos', 2, 1800, '997319'],
    [],
    ['Sub Total', '', '', '', '', 12400],
    ['Transport & Logistics', '', '', '', '', 1500],
    ['Advance Received', '', '', '', '', 5000],
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);
  XLSX.utils.book_append_sheet(wb, ws, 'Invoice');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// Emulate parser
function cleanText(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function parseNum(val, fallback = 0) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'number') return isNaN(val) ? fallback : val;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  const n = parseFloat(cleaned);
  return isNaN(n) ? fallback : n;
}

function parseSpreadsheet(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

  let firm = 'someshwar';
  let invoiceNumber = '';
  let customerName = '';
  let customerPhone = '';
  let transportCharge = 0;
  let advancePaid = 0;

  const lines = [];
  let headerRowIndex = -1;
  let descCol = -1, qtyCol = -1, rateCol = -1, perCol = -1, daysCol = -1, amountCol = -1, hsnCol = -1;

  for (let r = 0; r < rawRows.length; r++) {
    const row = rawRows[r] || [];
    const rowText = row.map(c => cleanText(c)).join(' ').toLowerCase();

    if (rowText.includes('homeseva') || rowText.includes('home seva')) {
      firm = 'homeseva';
    }

    for (let c = 0; c < row.length; c++) {
      const cell = cleanText(row[c]);
      const cellLower = cell.toLowerCase();
      const nextCell = cleanText(row[c + 1]);

      if (cellLower.includes('invoice no')) {
        const parts = cell.split(/[:#-]/);
        invoiceNumber = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
      }
      if (cellLower.includes('customer name') || cellLower.includes('buyer')) {
        const parts = cell.split(/[:]/);
        customerName = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
      }
      if (cellLower.includes('phone') || cellLower.includes('mobile')) {
        const parts = cell.split(/[:]/);
        const val = parts.length > 1 && parts[1]?.trim() ? parts[1].trim() : nextCell;
        customerPhone = val.replace(/\D/g, '').slice(-10);
      }
      if (cellLower.includes('transport')) {
        transportCharge = parseNum(nextCell) || transportCharge;
      }
      if (cellLower.includes('advance')) {
        advancePaid = parseNum(nextCell) || advancePaid;
      }
    }

    const normalizedRow = row.map(c => cleanText(c).toLowerCase());
    const hasDesc = normalizedRow.some(c => c.includes('item') || c.includes('description'));
    const hasQty = normalizedRow.some(c => c.includes('qty') || c.includes('quantity'));

    if (headerRowIndex === -1 && hasDesc && hasQty) {
      headerRowIndex = r;
      normalizedRow.forEach((c, idx) => {
        if (c.includes('item') || c.includes('description')) descCol = idx;
        else if (c.includes('qty') || c.includes('quantity')) qtyCol = idx;
        else if (c.includes('rate') || c.includes('price')) rateCol = idx;
        else if (c.includes('per') || c.includes('unit')) perCol = idx;
        else if (c.includes('day') || c.includes('days')) daysCol = idx;
        else if (c.includes('amount') || c.includes('total')) amountCol = idx;
        else if (c.includes('hsn') || c.includes('sac')) hsnCol = idx;
      });
    }
  }

  if (headerRowIndex !== -1 && descCol !== -1) {
    for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
      const row = rawRows[r] || [];
      const desc = cleanText(row[descCol]);
      if (!desc) continue;
      const descLower = desc.toLowerCase();
      if (descLower.includes('sub total') || descLower.includes('total') || descLower.includes('transport') || descLower.includes('advance')) {
        if (descLower.includes('transport') && amountCol !== -1) transportCharge = parseNum(row[amountCol]) || transportCharge;
        if (descLower.includes('advance') && amountCol !== -1) advancePaid = parseNum(row[amountCol]) || advancePaid;
        continue;
      }

      const qty = parseNum(row[qtyCol], 1);
      const rate = parseNum(row[rateCol], 0);
      const days = parseNum(row[daysCol], 1);
      const amount = parseNum(row[amountCol], qty * rate * days);

      lines.push({
        description: desc,
        quantity: qty,
        rate,
        days,
        amount,
      });
    }
  }

  return {
    firm,
    invoiceNumber,
    customerName,
    customerPhone,
    transportCharge,
    advancePaid,
    lines,
  };
}

console.log('--- Testing Invoice Spreadsheet Parser ---');
const buffer = createSampleInvoiceWorkbook();
const result = parseSpreadsheet(buffer);

console.log('Result:', JSON.stringify(result, null, 2));

assert.equal(result.firm, 'homeseva', 'Firm should be homeseva');
assert.equal(result.invoiceNumber, 'HS-2026-901', 'Invoice number parsed');
assert.equal(result.customerName, 'Rahul Deshmukh Caterers', 'Customer name parsed');
assert.equal(result.customerPhone, '9876543210', 'Phone parsed');
assert.equal(result.lines.length, 4, 'Should extract 4 line items');
assert.equal(result.transportCharge, 1500, 'Transport charge extracted');
assert.equal(result.advancePaid, 5000, 'Advance paid extracted');

console.log('✔ All Invoice Parser Tests Passed Perfectly (0 errors)!');
