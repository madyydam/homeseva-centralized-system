/**
 * Verification Suite for Crockery Customer Party Ledger (Tally/ERP Statement, Aging, Exports & Payment Allocation)
 * Run with: node --experimental-strip-types scripts/test-crockery-customer-ledger.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyPaymentToInvoices,
  buildCustomerLedgerStatement,
  buildLedgerCsvContent,
  buildLedgerExportRows,
  buildLedgerWhatsAppText,
  buildPrintableLedgerHtml,
  filterLedgerEntries,
  formatTallyBalance,
  getDateRangeForPreset,
  toDateKey,
} from '../apps/web/src/businesses/horeca-essentials/crockery-rental/customerLedgerLogic.ts';

const initialBusinessProfile = {
  name: 'Someshwar Crockery & Catering Rentals',
  tagline: 'Banquet & Catering Ware',
  phone: '9822000000',
  alt_phone: '',
  email: 'billing@someshwar.in',
  address: 'Pune, Maharashtra',
  gstin: '27CFMPK7012M1Z2',
  upi_id: 'someshwar@upi',
  bank_name: 'Union Bank',
  account_number: '324921010000022',
  ifsc: 'UBIN0932493',
  terms_conditions: '',
  default_prep_days: 1,
  return_buffer_days: 1,
  cleaning_stage_enabled: true,
  late_fee_multiplier: 1,
  min_advance_percent: 30,
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(`        ${err?.message || err}`);
    failed++;
  }
}

const sampleCustomer = {
  id: 'cust-palm',
  name: 'PALM GROVE BEACH HOTELS PVT LTD 7',
  phone: '9822001122',
  address: 'MANGALDAS RD, SANGAMVADI, PUNE',
  gstin: '27AAACP2735J1ZE',
  tag: 'regular',
  created_at: '2026-08-01T10:00:00Z',
};

const makeInvoice = (overrides = {}) => ({
  id: 'inv-1',
  firm: 'someshwar',
  invoice_number: '26-27/SE/001',
  financial_year: '2026-27',
  booking_id: 'direct-1',
  booking_number: '',
  customer_name: sampleCustomer.name,
  customer_phone: sampleCustomer.phone,
  customer_address: sampleCustomer.address,
  customer_gstin: sampleCustomer.gstin,
  delivery_date: '2026-10-01',
  return_date: '2026-10-03',
  rent_days: 3,
  rent_amount: 419761,
  transport_charge: 0,
  damage_amount: 0,
  late_fee: 0,
  discount: 0,
  tax_amount: 75557,
  tax_rate: 18,
  total_amount: 495318,
  advance_paid: 0,
  balance_due: 495318,
  status: 'final',
  issued_at: '2026-10-03T12:00:00Z',
  issued_by: 'Owner',
  lines: [],
  ...overrides,
});

console.log('\n==========================================================');
console.log('🧪 CROCKERY CUSTOMER PARTY LEDGER VERIFICATION');
console.log('==========================================================\n');

test('1. Standalone uploaded bill reconciles exact Debit and Dr closing balance', () => {
  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: [makeInvoice()],
    payments: [],
    bookings: [],
    referenceDate: new Date('2026-12-15T00:00:00Z'),
  });

  assert.equal(st.entries.length, 1);
  assert.equal(st.entries[0].debit, 495318);
  assert.equal(st.entries[0].credit, 0);
  assert.equal(st.entries[0].runningBalance, 495318);
  assert.equal(st.entries[0].balanceType, 'Dr');
  assert.equal(st.summary.allTimeNetBalance, 495318);
  assert.equal(st.summary.unpaidInvoiceCount, 1);
  assert.equal(st.summary.overdueInvoiceCount, 1);
  assert.equal(st.summary.agingTotals['61-90'], 495318);
});

test('2. Explicit Payment + Refund produce chronological running balance without double-counting advance', () => {
  const inv1 = makeInvoice({
    id: 'inv-a',
    invoice_number: '26-27/SE/101',
    booking_id: 'bkg-101',
    booking_number: 'BKG-26-0101',
    total_amount: 20000,
    advance_paid: 5000,
    balance_due: 5000,
    issued_at: '2026-11-10T10:00:00Z',
  });
  const payments = [
    {
      id: 'pay-adv',
      booking_id: 'bkg-101',
      booking_number: 'BKG-26-0101',
      customer_id: sampleCustomer.id,
      customer_name: sampleCustomer.name,
      amount: 5000,
      method: 'UPI',
      reference: 'ADV-BKG-26-0101',
      notes: 'Initial booking advance deposit',
      date: '2026-11-05T09:00:00Z',
      received_by: 'Owner',
      direction: 'received',
    },
    {
      id: 'pay-2',
      booking_id: 'bkg-101',
      booking_number: 'BKG-26-0101',
      customer_id: sampleCustomer.id,
      customer_name: sampleCustomer.name,
      amount: 10000,
      method: 'Bank Transfer',
      reference: 'NEFT-991',
      notes: 'Part settlement',
      date: '2026-11-12T10:00:00Z',
      received_by: 'Owner',
      direction: 'received',
    },
    {
      id: 'pay-ref',
      booking_id: 'bkg-101',
      booking_number: 'BKG-26-0101',
      customer_id: sampleCustomer.id,
      customer_name: sampleCustomer.name,
      amount: 1000,
      method: 'Cash',
      reference: 'REF-1',
      notes: 'Overpayment refund',
      date: '2026-11-15T10:00:00Z',
      received_by: 'Owner',
      direction: 'refund',
    },
  ];

  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: [inv1],
    payments,
    bookings: [],
    referenceDate: new Date('2026-12-15T00:00:00Z'),
  });

  assert.equal(st.entries.length, 4);
  assert.equal(st.entries[0].vchType, 'BOOKING_ADVANCE');
  assert.equal(st.entries[0].runningBalance, -5000);
  assert.equal(st.entries[0].balanceType, 'Cr');
  assert.equal(st.entries[1].vchType, 'SALES_INVOICE');
  assert.equal(st.entries[1].runningBalance, 15000);
  assert.equal(st.entries[2].vchType, 'RECEIPT');
  assert.equal(st.entries[2].runningBalance, 5000);
  assert.equal(st.entries[3].vchType, 'REFUND');
  assert.equal(st.entries[3].runningBalance, 6000);
  assert.equal(st.summary.allTimeNetBalance, 6000);
});

test('3. Period filter calculates Opening Balance b/f prior to fromDate accurately', () => {
  const invOld = makeInvoice({
    id: 'inv-old',
    invoice_number: '26-27/SE/001',
    total_amount: 50000,
    balance_due: 50000,
    issued_at: '2026-10-05T10:00:00Z',
  });
  const invNew = makeInvoice({
    id: 'inv-new',
    invoice_number: '26-27/SE/002',
    total_amount: 30000,
    balance_due: 30000,
    issued_at: '2026-12-05T10:00:00Z',
  });
  const payNew = {
    id: 'pay-new',
    booking_id: '',
    booking_number: 'ON-ACCOUNT',
    customer_id: sampleCustomer.id,
    customer_name: sampleCustomer.name,
    amount: 20000,
    method: 'UPI',
    reference: 'UPI-DEC',
    date: '2026-12-10T10:00:00Z',
    received_by: 'Owner',
    direction: 'received',
  };

  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: [invOld, invNew],
    payments: [payNew],
    bookings: [],
    fromDate: '2026-12-01',
    toDate: '2026-12-31',
    referenceDate: new Date('2026-12-15T00:00:00Z'),
  });

  assert.equal(st.summary.openingBalance, 50000);
  assert.equal(st.summary.openingType, 'Dr');
  assert.equal(st.summary.periodDebit, 30000);
  assert.equal(st.summary.periodCredit, 20000);
  assert.equal(st.summary.closingBalance, 60000);
  assert.equal(st.entries.length, 2);
  assert.equal(st.entries[0].runningBalance, 80000);
  assert.equal(st.entries[1].runningBalance, 60000);
});

test('4. Historical paid invoice with no Payment row generates single Bill Adjustment credit', () => {
  const paidInv = makeInvoice({
    id: 'inv-hist-paid',
    invoice_number: '25-26/SE/099',
    total_amount: 15000,
    advance_paid: 15000,
    balance_due: 0,
    status: 'paid',
    issued_at: '2026-09-01T10:00:00Z',
  });

  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: [paidInv],
    payments: [],
    bookings: [],
    referenceDate: new Date('2026-12-15T00:00:00Z'),
  });

  assert.equal(st.entries.length, 2);
  assert.equal(st.entries[0].debit, 15000);
  assert.equal(st.entries[1].vchType, 'BILL_ADJUSTMENT');
  assert.equal(st.entries[1].credit, 15000);
  assert.equal(st.summary.closingBalance, 0);
  assert.equal(formatTallyBalance(st.summary.closingBalance), '₹0 (Settled)');
});

test('5. FIFO ON-ACCOUNT receipt NEVER double-counts synthetic Bill Adjustment credit', () => {
  const inv1 = makeInvoice({
    id: 'inv-fifo-1',
    invoice_number: 'INV-F1',
    booking_id: '',
    total_amount: 10000,
    balance_due: 10000,
    issued_at: '2026-10-01T06:00:00Z',
  });
  const inv2 = makeInvoice({
    id: 'inv-fifo-2',
    invoice_number: 'INV-F2',
    booking_id: '',
    total_amount: 8000,
    balance_due: 8000,
    issued_at: '2026-11-01T06:00:00Z',
  });

  const payment = {
    id: 'pay-fifo',
    booking_id: '',
    booking_number: 'ON-ACCOUNT',
    customer_id: sampleCustomer.id,
    customer_name: sampleCustomer.name,
    amount: 12000,
    method: 'Bank Transfer',
    reference: 'NEFT-FIFO',
    date: '2026-12-01T06:30:00Z',
    received_by: 'Owner',
    direction: 'received',
  };

  const { nextInvoices, updatedInvoices } = applyPaymentToInvoices([inv1, inv2], payment);
  assert.equal(updatedInvoices.length, 2);
  assert.equal(nextInvoices[0].balance_due, 0);
  assert.equal(nextInvoices[1].balance_due, 6000);

  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: nextInvoices,
    payments: [payment],
    bookings: [],
    referenceDate: new Date('2026-12-15T00:00:00Z'),
  });

  // Must ONLY have Inv1 (+10k), Inv2 (+8k), and On-Account Receipt (-12k) -> Net 6k Dr!
  assert.equal(st.entries.length, 3);
  assert.equal(st.entries.some((e) => e.vchType === 'BILL_ADJUSTMENT'), false);
  assert.equal(st.summary.allTimeBilled, 18000);
  assert.equal(st.summary.allTimeReceived, 12000);
  assert.equal(st.summary.allTimeNetBalance, 6000);
  assert.equal(st.summary.closingBalance, 6000);
});

test('6. invoice_id takes precedence when multiple invoices share the same booking_id', () => {
  const bkgInv1 = makeInvoice({
    id: 'inv-shared-1',
    invoice_number: 'SE/101',
    booking_id: 'bkg-shared',
    booking_number: 'BKG-26-0500',
    total_amount: 10000,
    balance_due: 10000,
  });
  const bkgInv2 = makeInvoice({
    id: 'inv-shared-2',
    invoice_number: 'SE/102',
    booking_id: 'bkg-shared',
    booking_number: 'BKG-26-0500',
    total_amount: 4000,
    balance_due: 4000,
  });

  const res = applyPaymentToInvoices([bkgInv1, bkgInv2], {
    invoice_id: 'inv-shared-2',
    booking_id: 'bkg-shared',
    booking_number: 'BKG-26-0500',
    customer_name: sampleCustomer.name,
    amount: 4000,
    direction: 'received',
  });

  assert.equal(res.updatedInvoices.length, 1);
  assert.equal(res.nextInvoices[0].balance_due, 10000);
  assert.equal(res.nextInvoices[1].balance_due, 0);
  assert.equal(res.nextInvoices[1].status, 'paid');
});

test('7. IST ISO date normalization & fast filterLedgerEntries decoupling work cleanly', () => {
  // 2026-12-15T19:00:00Z is 2026-12-16 00:30 AM IST -> 2026-12-16
  assert.equal(toDateKey('2026-12-15T19:00:00.000Z'), '2026-12-16');
  assert.equal(toDateKey('2026-12-15'), '2026-12-15');

  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: [makeInvoice()],
    payments: [
      {
        id: 'p-f1',
        booking_id: '',
        booking_number: 'ON-ACCOUNT',
        customer_id: sampleCustomer.id,
        customer_name: sampleCustomer.name,
        amount: 5000,
        method: 'UPI',
        reference: 'UPI-XYZ999',
        date: '2026-12-01T06:30:00Z',
        received_by: 'Owner',
        direction: 'received',
      },
    ],
    bookings: [],
  });

  assert.equal(filterLedgerEntries(st.entries, 'receipts', '').length, 1);
  assert.equal(filterLedgerEntries(st.entries, 'invoices', '').length, 1);
  assert.equal(filterLedgerEntries(st.entries, 'all', 'xyz999').length, 1);
  assert.equal(filterLedgerEntries(st.entries, 'refunds', '').length, 0);
});

test('8. Indian FY date preset & export formatters + HTML escaping behave cleanly', () => {
  const fy = getDateRangeForPreset('this_fy', new Date('2026-12-15T00:00:00Z'));
  assert.equal(fy.fromDate, '2026-04-01');
  assert.equal(fy.toDate, '2026-12-15');

  const fyQ1 = getDateRangeForPreset('this_fy', new Date('2027-02-10T00:00:00Z'));
  assert.equal(fyQ1.fromDate, '2026-04-01');

  const xssCustomer = { ...sampleCustomer, name: 'Test <script>alert(1)</script> & Co' };
  const st = buildCustomerLedgerStatement({
    customer: xssCustomer,
    invoices: [makeInvoice({ customer_name: xssCustomer.name })],
    payments: [],
    bookings: [],
  });

  const rows = buildLedgerExportRows(st, xssCustomer, 'All Time');
  assert.equal(rows[0]['Vch Type'], 'Opening');
  assert.equal(rows[rows.length - 1]['Vch Type'], 'Closing');

  const csv = buildLedgerCsvContent(st, xssCustomer, 'All Time');
  assert.ok(csv.startsWith('\uFEFFDate,Particulars'));

  const wa = buildLedgerWhatsAppText(xssCustomer, initialBusinessProfile, st);
  assert.ok(wa.includes('Net Closing Balance'));

  const html = buildPrintableLedgerHtml(xssCustomer, initialBusinessProfile, st, 'All Time');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('9. CustomersView & CrockeryRentalApp wire Ledger button, icon-only Edit Profile & Invoice click-through', () => {
  const customersViewSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomersView.tsx'),
    'utf8'
  );
  const appSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/CrockeryRentalApp.tsx'),
    'utf8'
  );
  const ledgerModalSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomerLedgerModal.tsx'),
    'utf8'
  );
  assert.ok(customersViewSrc.includes('CustomerLedgerModal'));
  assert.ok(customersViewSrc.includes('<span>Ledger</span>'));
  assert.ok(!customersViewSrc.includes('<span>Edit Profile</span>'));
  assert.ok(appSrc.includes('onSelectInvoice={(inv) => {'));
  assert.ok(ledgerModalSrc.includes('noticeTimerRef'));
  assert.ok(ledgerModalSrc.includes('filterLedgerEntries'));
});

test('10. Multi-invoice booking NEVER double-credits or emits bogus BILL_ADJUSTMENT', () => {
  // Newest invoice (inv2) listed first (like PostgreSQL issued_at DESC), sharing booking_id with inv1
  const inv2 = makeInvoice({
    id: 'inv-multi-2',
    invoice_number: 'SE/202',
    booking_id: 'bkg-multi',
    booking_number: 'BKG-26-0900',
    total_amount: 2000,
    balance_due: 0,
    status: 'paid',
    issued_at: '2026-11-20T10:00:00Z',
  });
  const inv1 = makeInvoice({
    id: 'inv-multi-1',
    invoice_number: 'SE/201',
    booking_id: 'bkg-multi',
    booking_number: 'BKG-26-0900',
    total_amount: 10000,
    advance_paid: 5000,
    balance_due: 5000,
    status: 'final',
    issued_at: '2026-11-10T10:00:00Z',
  });
  const payments = [
    {
      id: 'pay-multi-adv',
      booking_id: 'bkg-multi',
      booking_number: 'BKG-26-0900',
      customer_id: sampleCustomer.id,
      customer_name: sampleCustomer.name,
      amount: 5000,
      method: 'UPI',
      reference: 'ADV-900',
      notes: 'Booking advance',
      date: '2026-11-05T10:00:00Z',
      received_by: 'Owner',
      direction: 'received',
    },
    {
      id: 'pay-multi-2',
      booking_id: 'bkg-multi',
      booking_number: 'BKG-26-0900',
      customer_id: sampleCustomer.id,
      customer_name: sampleCustomer.name,
      amount: 2000,
      method: 'Cash',
      reference: 'CASH-902',
      notes: 'Breakage bill settled',
      date: '2026-11-21T10:00:00Z',
      received_by: 'Owner',
      direction: 'received',
    },
  ];

  const st = buildCustomerLedgerStatement({
    customer: sampleCustomer,
    invoices: [inv2, inv1],
    payments,
    bookings: [],
    referenceDate: new Date('2026-12-15T00:00:00Z'),
  });

  // 2 invoices + 2 payments = 4 entries, ZERO synthetic BILL_ADJUSTMENT, Net = 5000 Dr
  assert.equal(st.entries.length, 4);
  assert.equal(st.entries.some((e) => e.vchType === 'BILL_ADJUSTMENT'), false);
  assert.equal(st.summary.allTimeBilled, 12000);
  assert.equal(st.summary.allTimeReceived, 7000);
  assert.equal(st.summary.allTimeNetBalance, 5000);
  assert.equal(st.summary.closingBalance, 5000);
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
