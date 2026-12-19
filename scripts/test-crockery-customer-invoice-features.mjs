/**
 * Comprehensive Verification Suite for:
 * 1) Crockery Customer Edit & Search invariants
 * 2) Invoice Billing: Product Search, Custom Product Creation, Row Editing, Catalog Swap, Financial Math, Template Display
 * Run with: node --experimental-strip-types scripts/test-crockery-customer-invoice-features.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyBookingLineUpdates,
  applyLineUpdates,
  buildBookingLineFromCatalog,
  buildCustomBookingLine,
  buildCustomInvoiceLine,
  buildLineFromCatalogItem,
  calculateInvoiceFinancials,
  canManagerOrOwnerAccess,
  computeLineAmount,
  computeMergeRateDiff,
  computeRateCardDiff,
  filterCatalogItems,
  filterSavedCustomers,
  findCustomerDuplicateWarning,
  formatCleanInvoiceItemName,
  groupInvoiceTaxByHsn,
  reapplyCustomerRatesToBookingLines,
  reapplyCustomerRatesToLines,
  resolveCustomerRateForItem,
  resolveLineHsnSac,
  swapBookingLineWithCatalog,
  swapLineWithCatalogItem,
  toPersistedInvoiceLines,
  TRANSPORT_SAC_CODE,
} from '../apps/web/src/businesses/horeca-essentials/crockery-rental/invoiceLineLogic.ts';
import {
  parseInvoiceDateString,
  parseInvoiceTextToDraft,
} from '../apps/web/src/businesses/horeca-essentials/crockery-rental/invoiceTextParser.ts';
import {
  formatInvoiceShortDate,
  getFirmConfig,
  getHomesevaShortFy,
  getHomesevaYearLabel,
} from '../apps/web/src/businesses/horeca-essentials/crockery-rental/firms.ts';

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

const sampleCatalog = [
  {
    id: 'item-1',
    name: 'Bone China Dinner Plate',
    category: 'plates',
    pack_size: 25,
    rent_per_day: 12,
    rent_basis: 'per_day',
    replacement_cost: 220,
    total_quantity: 500,
    in_godown: 420,
    out_on_rent: 80,
    in_cleaning: 0,
    written_off: 0,
    active: true,
  },
  {
    id: 'item-2',
    name: 'Copper Chafing Dish 8L',
    category: 'serving',
    pack_size: 2,
    rent_per_day: 450,
    rent_basis: 'per_event',
    replacement_cost: 6500,
    total_quantity: 20,
    in_godown: 15,
    out_on_rent: 5,
    in_cleaning: 0,
    written_off: 0,
    active: true,
  },
  {
    id: 'item-3',
    name: 'Crystal Wine Glass',
    category: 'glassware',
    pack_size: 50,
    rent_per_day: 8,
    rent_basis: 'per_day',
    replacement_cost: 150,
    total_quantity: 300,
    in_godown: 0,
    out_on_rent: 300,
    in_cleaning: 0,
    written_off: 0,
    active: true,
  },
  {
    id: 'item-4',
    name: 'Discontinued Old Tray',
    category: 'serving',
    pack_size: 10,
    rent_per_day: 25,
    rent_basis: 'per_day',
    replacement_cost: 400,
    total_quantity: 10,
    in_godown: 10,
    out_on_rent: 0,
    in_cleaning: 0,
    written_off: 0,
    active: false,
  },
];

const sampleCustomers = [
  {
    id: 'cust-1',
    name: 'Agarwal Caterers',
    phone: '9811223344',
    alt_phone: '9822001122',
    address: 'Baner Road, Pune',
    gstin: '27AAAAA0000A1Z5',
    tag: 'caterer',
    notes: 'Monthly billing',
    created_at: '2026-10-01T10:00:00Z',
  },
  {
    id: 'cust-2',
    name: 'Royal Orchid Banquet',
    phone: '9988776655',
    address: 'Kothrud, Pune',
    tag: 'vip',
    created_at: '2026-11-01T10:00:00Z',
  },
];

console.log('\n==========================================================');
console.log('🧪 CROCKERY CUSTOMER EDIT & BILLING LINE ITEM VERIFICATION');
console.log('==========================================================\n');

console.log('[1/7] Product Catalog Search Filtering...');
test('filterCatalogItems excludes inactive items and matches name case-insensitively', () => {
  const all = filterCatalogItems(sampleCatalog, '');
  assert.equal(all.length, 3);
  const res = filterCatalogItems(sampleCatalog, '  plate ');
  assert.equal(res.length, 1);
  assert.equal(res[0].id, 'item-1');
});

test('filterCatalogItems matches category name cleanly', () => {
  const res = filterCatalogItems(sampleCatalog, 'glassware');
  assert.equal(res.length, 1);
  assert.equal(res[0].id, 'item-3');
});

test('filterCatalogItems returns empty when searching non-existent product', () => {
  const res = filterCatalogItems(sampleCatalog, 'NonExistentGoldSpoon');
  assert.equal(res.length, 0);
});

console.log('\n[2/7] Saved Customer Search Filtering...');
test('filterSavedCustomers matches name, phone, alt_phone, gstin, address', () => {
  assert.equal(filterSavedCustomers(sampleCustomers, 'agarwal').length, 1);
  assert.equal(filterSavedCustomers(sampleCustomers, '982200').length, 1);
  assert.equal(filterSavedCustomers(sampleCustomers, '27AAAAA').length, 1);
  assert.equal(filterSavedCustomers(sampleCustomers, 'kothrud').length, 1);
  assert.equal(filterSavedCustomers(sampleCustomers, 'missing').length, 0);
});

console.log('\n[3/7] Building Catalog & Custom Invoice Lines...');
test('buildLineFromCatalogItem respects per_day vs per_event basis and pack_size', () => {
  const perDayLine = buildLineFromCatalogItem(sampleCatalog[0], 3, 'l1');
  assert.equal(perDayLine.quantity, 25);
  assert.equal(perDayLine.rate, 12);
  assert.equal(perDayLine.days, 3);
  assert.equal(perDayLine.amount, 900);
  assert.equal(perDayLine.isCustom, false);
  assert.equal(perDayLine.catalogItemId, 'item-1');

  const perEventLine = buildLineFromCatalogItem(sampleCatalog[1], 4, 'l2');
  assert.equal(perEventLine.quantity, 2);
  assert.equal(perEventLine.rate, 450);
  assert.equal(perEventLine.days, 1);
  assert.equal(perEventLine.amount, 900);
});

test('buildCustomInvoiceLine creates custom line with HSN, custom unit, and accurate math', () => {
  const custom = buildCustomInvoiceLine(
    {
      description: '  Melamine Buffet Tray (14 inch)  ',
      hsn_sac: '392410',
      quantity: 12,
      rate: 45.5,
      per: 'Set',
      days: 2,
    },
    1,
    'c1'
  );
  assert.equal(custom.description, 'Melamine Buffet Tray (14 inch)');
  assert.equal(custom.hsn_sac, '392410');
  assert.equal(custom.per, 'Set');
  assert.equal(custom.quantity, 12);
  assert.equal(custom.rate, 45.5);
  assert.equal(custom.days, 2);
  assert.equal(custom.amount, 1092);
  assert.equal(custom.isCustom, true);
  assert.equal(custom.catalogItemId, undefined);
});

console.log('\n[4/7] Editing Existing Lines & Swapping with Catalog Products...');
test('applyLineUpdates recalculates amount on qty/rate/days edit and preserves custom flag', () => {
  const line = buildLineFromCatalogItem(sampleCatalog[0], 1, 'l1');
  const updatedRate = applyLineUpdates(line, { rate: 15, quantity: 40, days: 2 });
  assert.equal(updatedRate.amount, 1200);
  assert.equal(updatedRate.isCustom, false);

  const renamed = applyLineUpdates(updatedRate, { description: 'Custom Gold Rim Plate' });
  assert.equal(renamed.particulars, 'Custom Gold Rim Plate');
  assert.equal(renamed.isCustom, true);
});

test('swapLineWithCatalogItem replaces line item from catalog while keeping existing qty', () => {
  const custom = buildCustomInvoiceLine({ description: 'Temp Item', quantity: 50, rate: 5, days: 2 }, 2, 'c1');
  const swapped = swapLineWithCatalogItem(custom, sampleCatalog[2], 2);
  assert.equal(swapped.description, 'Crystal Wine Glass');
  assert.equal(swapped.rate, 8);
  assert.equal(swapped.quantity, 50);
  assert.equal(swapped.days, 2);
  assert.equal(swapped.amount, 800);
  assert.equal(swapped.isCustom, false);
  assert.equal(swapped.catalogItemId, 'item-3');
});

console.log('\n[5/7] Financial Calculations & Edge Cases...');
test('calculateInvoiceFinancials handles GST, round-off, advance, and excessive discount safely', () => {
  const summary = calculateInvoiceFinancials({
    lineItems: [{ amount: 1000 }, { amount: 555 }],
    transportCharge: 200,
    lateFee: 0,
    damageAmount: 100,
    discountAmount: 50,
    taxRate: 18,
    advancePaid: 500,
  });
  // subtotal = 1555 + 200 + 100 - 50 = 1805
  assert.equal(summary.subtotal, 1805);
  // gst = 1805 * 0.18 = 324.9
  assert.equal(summary.gstAmount, 324.9);
  // rawTotal = 2129.9 -> rounded = 2130, roundOff = +0.1
  assert.equal(summary.grandTotal, 2130);
  assert.equal(summary.roundOff, 0.1);
  assert.equal(summary.balanceDue, 1630);

  // Discount larger than subtotal should clamp subtotal cleanly to 0
  const clamped = calculateInvoiceFinancials({
    lineItems: [{ amount: 100 }],
    transportCharge: 0,
    lateFee: 0,
    damageAmount: 0,
    discountAmount: 500,
    taxRate: 18,
    advancePaid: 0,
  });
  assert.equal(clamped.subtotal, 0);
  assert.equal(clamped.gstAmount, 0);
  assert.equal(clamped.grandTotal, 0);
});

test('computeLineAmount handles NaN and negative safely', () => {
  assert.equal(computeLineAmount(Number.NaN, 10, 2), 0);
  assert.equal(computeLineAmount(-5, 10, 2), 0);
  assert.equal(computeLineAmount(10, 12.5, 0), 125); // days clamped to >=1
});

console.log('\n[6/7] Template Product Name Formatting...');
test('formatCleanInvoiceItemName preserves custom parentheses & sizes while stripping legacy suffixes', () => {
  assert.equal(formatCleanInvoiceItemName('Dinner Plate (10 inch)'), 'Dinner Plate (10 inch)');
  assert.equal(formatCleanInvoiceItemName('Soup Bowl (250 ml)'), 'Soup Bowl (250 ml)');
  assert.equal(formatCleanInvoiceItemName('Bone China Plates (100 pcs × ₹10/day)'), 'Bone China Plates');
  assert.equal(formatCleanInvoiceItemName('Portion Bowl 100nos @15per Nos X1day'), 'Portion Bowl');
});

test('toPersistedInvoiceLines strips frontend-only flags cleanly', () => {
  const custom = buildCustomInvoiceLine({ description: 'VIP Gold Bowl', quantity: 10, rate: 25, days: 2 }, 2, 'c9');
  const persisted = toPersistedInvoiceLines([custom]);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].description, 'VIP Gold Bowl');
  assert.equal('isCustom' in persisted[0], false);
  assert.equal('catalogItemId' in persisted[0], false);
});

console.log('\n[7/7] Static Code & Wiring Verification...');
test('InventoryContext exports updateCustomer and sync route validates upsert_customer', () => {
  const ctxSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/InventoryContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('updateCustomer: (customer: Customer) => Promise<{ ok: boolean; error?: string }>;'));
  assert.ok(ctxSrc.includes('const updateCustomer = async (customer: Customer)'));

  const syncSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/sync/route.ts'), 'utf8');
  assert.ok(syncSrc.includes("case 'upsert_customer'"));
  assert.ok(syncSrc.includes('Customer id and name are required'));
});

test('canManagerOrOwnerAccess allows owner and manager roles and denies non-manager roles', () => {
  assert.equal(canManagerOrOwnerAccess('owner'), true);
  assert.equal(canManagerOrOwnerAccess('manager'), true);
  assert.equal(canManagerOrOwnerAccess('General Manager'), true);
  assert.equal(canManagerOrOwnerAccess('general_manager'), true);
  assert.equal(canManagerOrOwnerAccess('Owner'), true);
  assert.equal(canManagerOrOwnerAccess('counter'), false);
  assert.equal(canManagerOrOwnerAccess('godown'), false);
  assert.equal(canManagerOrOwnerAccess('accountant'), false);
  assert.equal(canManagerOrOwnerAccess(''), false);
});

test('CustomersView supports both Add and Edit Customer modals cleanly with Manager & Owner gate', () => {
  const custViewSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomersView.tsx'), 'utf8');
  assert.ok(custViewSrc.includes('canManagerOrOwnerAccess(role)'));
  assert.ok(custViewSrc.includes('updateCustomer'));
  assert.ok(custViewSrc.includes('openEditCustomerModal'));
  assert.ok(custViewSrc.includes('Edit Customer Profile'));
  assert.ok(custViewSrc.includes('Save Changes'));
  assert.ok(!custViewSrc.includes('showAddModal'));
});

test('CreateInvoiceModal has Product Search, Custom Product, Edit Row gated to Manager & Owner, and Saved Customer search', () => {
  const modalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CreateInvoiceModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('canManagerOrOwnerAccess(role)'));
  assert.ok(modalSrc.includes('filterCatalogItems'));
  assert.ok(modalSrc.includes('handleOpenCustomForm'));
  assert.ok(modalSrc.includes('handleAddCustomProduct'));
  assert.ok(modalSrc.includes('editingRowId'));
  assert.ok(modalSrc.includes('handleSwapRowProduct'));
  assert.ok(modalSrc.includes('Quick-fill saved customer'));
  assert.ok(modalSrc.includes('reapplyCustomerRatesToLines'));
  assert.ok(modalSrc.includes('saveRatesToCustomerCard'));
});

console.log('\n[8/8] Customer Rate Card & Price-Free Stock Verification...');
test('resolveCustomerRateForItem applies customer rate when configured and falls back cleanly to 0', () => {
  const customerRates = [
    {
      id: 'cr-1',
      customer_id: 'cust-1',
      item_id: 'item-1',
      rate: 22,
      rent_basis: 'per_day',
      updated_by: 'owner',
      updated_at: '2026-12-02T00:00:00Z',
    },
  ];
  const found = resolveCustomerRateForItem(customerRates, 'cust-1', 'item-1');
  assert.equal(found.rate, 22);
  assert.equal(found.hasCustomerRate, true);

  const missing = resolveCustomerRateForItem(customerRates, 'cust-1', 'item-2');
  assert.equal(missing.rate, 0);
  assert.equal(missing.hasCustomerRate, false);

  const lineFromCatalog = buildLineFromCatalogItem(
    { id: 'item-1', name: 'Dinner Plate', category: 'plates', rent_per_day: 99, rent_basis: 'per_day' },
    2,
    'line-1',
    { customerId: 'cust-1', customerRates }
  );
  assert.equal(lineFromCatalog.rate, 22);
  assert.equal(lineFromCatalog.hasCustomerRate, true);
  assert.equal(lineFromCatalog.days, 2);
  assert.equal(lineFromCatalog.amount, 44);

  const swapped = swapLineWithCatalogItem(
    lineFromCatalog,
    { id: 'item-2', name: 'Soup Bowl', category: 'bowls', rent_per_day: 88, rent_basis: 'per_day' },
    2,
    { customerId: 'cust-1', customerRates }
  );
  assert.equal(swapped.rate, 0);
  assert.equal(swapped.hasCustomerRate, false);
  assert.equal(swapped.amount, 0);
});

test('reapplyCustomerRatesToLines updates catalog rows for switched customer while preserving custom rows', () => {
  const customerRates = [
    { id: 'cr-1', customer_id: 'cust-A', item_id: 'item-1', rate: 18, rent_basis: 'per_day', updated_by: 'owner', updated_at: '' },
    { id: 'cr-2', customer_id: 'cust-B', item_id: 'item-1', rate: 30, rent_basis: 'per_event', updated_by: 'manager', updated_at: '' },
  ];
  const catalogLine = buildLineFromCatalogItem(
    { id: 'item-1', name: 'Dinner Plate', category: 'plates', rent_per_day: 0, rent_basis: 'per_day', pack_size: 10 },
    2,
    'l-cat',
    { customerId: 'cust-A', customerRates }
  );
  const customLine = buildCustomInvoiceLine({ description: 'VIP Gold Bowl', quantity: 5, rate: 50, days: 2 }, 2, 'l-cust');

  const updated = reapplyCustomerRatesToLines(
    [catalogLine, customLine],
    customerRates,
    'cust-B'
  );
  assert.equal(updated[0].rate, 30);
  assert.equal(updated[0].hasCustomerRate, true);
  assert.equal(updated[0].amount, 600);
  assert.equal(updated[1].rate, 50);
  assert.equal(updated[1].isCustom, true);
});

test('Stock Excel & Stock UI remove prices while Customers, Billing, Bookings & Sync wire Customer Rate Cards', () => {
  const importModalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/ImportItemsExcelModal.tsx'), 'utf8');
  assert.ok(!importModalSrc.includes("'Rate':"), 'ImportItemsExcelModal sample sheet must not include Rate column');

  const itemsViewSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/ItemsView.tsx'), 'utf8');
  assert.ok(!itemsViewSrc.includes('Replacement Cost'), 'ItemsView must not include Replacement Cost');
  assert.ok(!itemsViewSrc.includes('Rent Rate'), 'ItemsView must not include Rent Rate');

  const availSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/AvailabilityView.tsx'), 'utf8');
  assert.ok(!availSrc.includes('• Rate:'), 'AvailabilityView must not render item Rate');

  const reportsSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/ReportsView.tsx'), 'utf8');
  assert.ok(!reportsSrc.includes('Replacement Cost'), 'ReportsView CSV must not export Replacement Cost');

  const custViewSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomersView.tsx'), 'utf8');
  assert.ok(custViewSrc.includes('CustomerRateCardModal'), 'CustomersView mounts CustomerRateCardModal');
  assert.ok(custViewSrc.includes('Rate Card'), 'CustomersView shows Rate Card button in Customer Detail Drawer');

  const bookingSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/NewBookingModal.tsx'), 'utf8');
  assert.ok(bookingSrc.includes('resolveCustomerRateForItem'), 'NewBookingModal auto-applies customer rate');

  const syncSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/sync/route.ts'), 'utf8');
  assert.ok(syncSrc.includes("case 'upsert_customer_rates'"), 'sync route handles upsert_customer_rates');
  assert.ok(syncSrc.includes('isManagerOrOwnerAuthorized'), 'sync route gates rate card writes to manager or owner');
});

console.log('\n[9/9] Booking Search, Custom Name/Rate Edit & Rate Card Sync Confirmation Guards...');
test('computeRateCardDiff and computeMergeRateDiff compute exact Added/Modified/Removed entries', () => {
  const catalog = [
    { id: 'item-1', name: 'Dinner Plate', category: 'plates', pack_size: 25, total_quantity: 100, in_godown: 100, out_on_rent: 0, in_cleaning: 0, written_off: 0, rent_per_day: 0, rent_basis: 'per_day', replacement_cost: 0, low_stock_threshold: 10, active: true },
    { id: 'item-2', name: 'Soup Bowl', category: 'bowls', pack_size: 25, total_quantity: 100, in_godown: 100, out_on_rent: 0, in_cleaning: 0, written_off: 0, rent_per_day: 0, rent_basis: 'per_day', replacement_cost: 0, low_stock_threshold: 10, active: true },
    { id: 'item-3', name: 'Coffee Mug', category: 'cups', pack_size: 12, total_quantity: 50, in_godown: 50, out_on_rent: 0, in_cleaning: 0, written_off: 0, rent_per_day: 0, rent_basis: 'per_day', replacement_cost: 0, low_stock_threshold: 10, active: true },
  ];
  const existing = [
    { id: 'cr-1', customer_id: 'cust-1', item_id: 'item-1', rate: 20, rent_basis: 'per_day', updated_by: 'owner', updated_at: '' },
    { id: 'cr-2', customer_id: 'cust-1', item_id: 'item-2', rate: 15, rent_basis: 'per_day', updated_by: 'owner', updated_at: '' },
  ];

  // Replace diff: item-1 unchanged (20), item-2 removed, item-3 added (30)
  const fullDiff = computeRateCardDiff(
    existing,
    'cust-1',
    [
      { itemId: 'item-1', rate: 20 },
      { itemId: 'item-3', rate: 30 },
    ],
    catalog
  );
  assert.equal(fullDiff.unchangedCount, 1);
  assert.equal(fullDiff.added.length, 1);
  assert.equal(fullDiff.added[0].itemName, 'Coffee Mug');
  assert.equal(fullDiff.removed.length, 1);
  assert.equal(fullDiff.removed[0].oldRate, 15);
  assert.equal(fullDiff.modified.length, 0);

  // Merge diff: item-1 modified (20 -> 25), item-3 added (30), item-2 ignored since not in incoming list
  const mergeDiff = computeMergeRateDiff(
    existing,
    'cust-1',
    [
      { itemId: 'item-1', rate: 25 },
      { itemId: 'item-3', rate: 30 },
    ],
    catalog
  );
  assert.equal(mergeDiff.modified.length, 1);
  assert.equal(mergeDiff.modified[0].oldRate, 20);
  assert.equal(mergeDiff.modified[0].newRate, 25);
  assert.equal(mergeDiff.added.length, 1);
  assert.equal(mergeDiff.effectiveRates.length, 2);
});

test('Booking line helpers preserve custom items & manual rate overrides on customer switch', () => {
  const item1 = { id: 'item-1', name: 'Dinner Plate', category: 'plates', pack_size: 25, total_quantity: 100, in_godown: 100, out_on_rent: 0, in_cleaning: 0, written_off: 0, rent_per_day: 0, rent_basis: 'per_day', replacement_cost: 0, low_stock_threshold: 10, active: true };
  const item2 = { id: 'item-2', name: 'Soup Bowl', category: 'bowls', pack_size: 20, total_quantity: 100, in_godown: 100, out_on_rent: 0, in_cleaning: 0, written_off: 0, rent_per_day: 0, rent_basis: 'per_event', replacement_cost: 0, low_stock_threshold: 10, active: true };
  const rates = [
    { id: 'r-a1', customer_id: 'cust-A', item_id: 'item-1', rate: 18, rent_basis: 'per_day', updated_by: 'owner', updated_at: '' },
    { id: 'r-b1', customer_id: 'cust-B', item_id: 'item-1', rate: 28, rent_basis: 'per_day', updated_by: 'owner', updated_at: '' },
    { id: 'r-b2', customer_id: 'cust-B', item_id: 'item-2', rate: 35, rent_basis: 'per_event', updated_by: 'owner', updated_at: '' },
  ];

  const autoLine = buildBookingLineFromCatalog(item1, { customerId: 'cust-A', customerRates: rates });
  assert.equal(autoLine.unitRate, 18);
  assert.equal(autoLine.hasManualRateOverride, false);

  const editedLine = applyBookingLineUpdates(
    buildBookingLineFromCatalog(item2, { customerId: 'cust-A', customerRates: rates }),
    { itemName: 'Gold Trim Soup Bowl', unitRate: 42 }
  );
  assert.equal(editedLine.itemName, 'Gold Trim Soup Bowl');
  assert.equal(editedLine.hasManualRateOverride, true);

  const customLine = buildCustomBookingLine({ itemName: 'VIP Brass Chafing', quantity: 5, unitRate: 500, rentBasis: 'per_event' });
  assert.equal(customLine.isCustom, true);
  assert.ok(customLine.itemId.startsWith('custom-'));

  const afterSwitch = reapplyCustomerRatesToBookingLines([autoLine, editedLine, customLine], rates, 'cust-B');
  assert.equal(afterSwitch[0].unitRate, 28, 'Non-overridden catalog row refreshes on customer switch');
  assert.equal(afterSwitch[1].unitRate, 42, 'Manually overridden row stays protected');
  assert.equal(afterSwitch[2].unitRate, 500, 'Custom item stays untouched');

  const swapped = swapBookingLineWithCatalog(customLine, item2, { customerId: 'cust-B', customerRates: rates });
  assert.equal(swapped.isCustom, false);
  assert.equal(swapped.unitRate, 35);
});

test('findCustomerDuplicateWarning catches duplicate phone or name across other customers', () => {
  const customers = [
    { id: 'c1', name: 'Conrad Hotel', phone: '9876543210', address: 'Pune', tag: 'vip', credit_limit: 0, outstanding_balance: 0, total_bookings: 0, created_at: '' },
    { id: 'c2', name: 'Marriott Pune', phone: '9123456789', address: 'Pune', tag: 'caterer', credit_limit: 0, outstanding_balance: 0, total_bookings: 0, created_at: '' },
  ];
  assert.ok(findCustomerDuplicateWarning(customers, 'c1', 'Conrad Hotel Renamed', '9123456789')?.includes('Marriott Pune'));
  assert.equal(findCustomerDuplicateWarning(customers, 'c1', 'Conrad Hotel Renamed', '9876543210'), null);
});

test('Confirmation guards, Opt-in Rate Sync, Searchable Booking Modal & Nullable Booking Item Schema wired cleanly', () => {
  const rcModalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomerRateCardModal.tsx'), 'utf8');
  assert.ok(rcModalSrc.includes('computeRateCardDiff'));
  assert.ok(rcModalSrc.includes('Confirm & Save Rate Card'));
  assert.ok(rcModalSrc.includes('Discard &amp; Close'));

  const invModalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CreateInvoiceModal.tsx'), 'utf8');
  assert.ok(invModalSrc.includes('useState<boolean>(false)'));
  assert.ok(invModalSrc.includes('computeMergeRateDiff'));
  assert.ok(invModalSrc.includes('confirmOverwriteRates'));

  const bkModalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/NewBookingModal.tsx'), 'utf8');
  assert.ok(bkModalSrc.includes('filterSavedCustomers'));
  assert.ok(bkModalSrc.includes('filterCatalogItems'));
  assert.ok(bkModalSrc.includes('Custom Product'));
  assert.ok(bkModalSrc.includes('Edit Customer Name/Details'));
  assert.ok(bkModalSrc.includes('confirmRateOverwrite'));
  assert.ok(bkModalSrc.includes('confirmZeroRateBooking'));

  const schemaSrc = readFileSync(path.join(repoRoot, 'packages/db/prisma/schema.prisma'), 'utf8');
  assert.ok(schemaSrc.includes('itemId                   String?  @map("item_id")'));
  const sqlSrc = readFileSync(path.join(repoRoot, 'database/02_horeca_crockery.sql'), 'utf8');
  assert.ok(sqlSrc.includes('ALTER COLUMN "item_id" DROP NOT NULL'));
});

console.log('\n[10/10] Print/PDF 1:1 Portal Layout, UI Cleanup & Role Reset Password Verification...');
test('Invoice print templates enforce desktop grid in print & remove Computer Generated note', () => {
  const hsSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/HomesevaInvoiceTemplate.tsx'), 'utf8');
  assert.ok(hsSrc.includes('print:grid-cols-12'));
  assert.ok(hsSrc.includes('print:col-span-7') && hsSrc.includes('print:col-span-5'));
  assert.ok(hsSrc.includes('print:grid-cols-2'));
  assert.ok(hsSrc.includes('print:overflow-visible'));
  assert.ok(!hsSrc.includes('This is a Computer Generated Invoice'));

  const seSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/SomeshwarInvoiceTemplate.tsx'), 'utf8');
  assert.ok(seSrc.includes('print:grid-cols-2'));
  assert.ok(seSrc.includes('print:overflow-visible'));
  assert.ok(seSrc.includes('print:block'));

  const modalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/InvoiceModal.tsx'), 'utf8');
  assert.ok(modalSrc.includes('createPortal'));
  assert.ok(modalSrc.includes('invoice-print-portal'));
  assert.ok(modalSrc.includes('aria-label="Share via WhatsApp"'));
  assert.ok(!modalSrc.includes('>WhatsApp<'));
  assert.ok(!modalSrc.includes('>Print A4<'));
  assert.ok(modalSrc.includes('>Download<'));
});

test('InvoicesView, Header, Sidebar & Reset Password API implement clean UI and self-service reset flow', () => {
  const invViewSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/InvoicesView.tsx'), 'utf8');
  assert.ok(!invViewSrc.includes('Dual-firm billing'));
  assert.ok(invViewSrc.includes('>Upload<'));
  assert.ok(!invViewSrc.includes('>Upload Invoice<'));

  const headerSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/Header.tsx'), 'utf8');
  assert.ok(!headerSrc.includes('Banquet Tableware & Buffet Hire Operations'));

  const appSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/CrockeryRentalApp.tsx'), 'utf8');
  assert.ok(!appSrc.includes('Signed In As'));
  assert.ok(!appSrc.includes('Exit to Portal'));
  assert.ok(appSrc.includes('Reset Password'));
  assert.ok(appSrc.includes('Logout'));
  assert.ok(appSrc.includes('/api/auth/role/reset-password'));

  const resetApiSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/auth/role/reset-password/route.ts'), 'utf8');
  assert.ok(resetApiSrc.includes('getCurrentStaffSession'));
  assert.ok(resetApiSrc.includes('verifyCredential'));
  assert.ok(resetApiSrc.includes('hashCredential'));
  assert.ok(resetApiSrc.includes('member.password_reset'));
});

console.log('\n[11/11] Key-Free 2-Format Invoice Extractor & 1-Page A4 Fit Verification...');
test('parseInvoiceTextToDraft extracts HomeSeva 2024-2025 PDF/OCR text accurately without AI key', () => {
  const homesevaSampleText = `
    Tax Invoice
    Homeseva 2024-2025
    GSTIN/UIN: 27AAJFH4134K1Z8
    Invoice No.
    26-27/CCG/377
    Dated
    03-Dec-26
    Mode/Terms of Payment
    RENT IN DAYS- 02
    Dispatch Doc No.
    DC NO-352
    Dispatched through
    Delivery Date-02/12/26
    Terms of Delivery
    Event Date-02/12/26
    Consignee (Ship to)
    REDCO HOTELS PVT LTD (Courtyard By Marriott Pune)
    Plot No. P-7, Chakan, Pune, 410501
    GSTIN/UIN : 27AAECR0426J1ZG
    Buyer (Bill to)
    REDCO HOTELS PVT LTD (Courtyard By Marriott Pune)
    Plot No. P-7, Chakan, Pune, 410501
    GSTIN/UIN : 27AAECR0426J1ZG
    Sl Particulars HSN/SAC Quantity Rate Days Amount
    1 Heating lamp Double 997319 3 700 2 4200.00
    2 Heating Lamp Single 997319 3 400 2 2400.00
    6 Transport & Logistics Delivery Charges 997319 1 2000 1 2000.00
    CGST 1242.00
    SGST 1242.00
    TOTAL ₹ 16,284.00
  `;
  const parsed = parseInvoiceTextToDraft(homesevaSampleText);
  assert.equal(parsed.firm, 'homeseva');
  assert.equal(parsed.invoice_number, '26-27/CCG/377');
  assert.equal(parsed.issued_at, '2026-12-03');
  assert.equal(parsed.rent_days, 2);
  assert.equal(parsed.dispatch_doc_no, 'DC NO-352');
  assert.equal(parsed.customer_name, 'REDCO HOTELS PVT LTD (Courtyard By Marriott Pune)');
  assert.equal(parsed.customer_gstin, '27AAECR0426J1ZG');
  assert.equal(parsed.lines?.length, 2);
  assert.equal(parsed.lines?.[0]?.description, 'Heating lamp Double');
  assert.equal(parsed.lines?.[0]?.amount, 4200);
  assert.equal(parsed.transport_charge, 2000);
  assert.equal(parseInvoiceDateString('03-Dec-26'), '2026-12-03');
});

test('parseInvoiceTextToDraft extracts Someshwar Enterprises format without AI key', () => {
  const someshwarSampleText = `
    SOMESHWAR ENTERPRISES
    Baramati, Pune-412306
    Gst - 27CFMPK7012M1Z2
    Inv no- 28 /Date: 03-Dec-26
    TO
    CONRAD PUNE
    Mangaldas Road, Pune
    Phone: 8097189037
    GSTIN/UIN : 27AAACP1234A1Z9
    Sr. Description Qty Rate Amount
    1 Red Coffee Mug 50 20 2000
    2 Chole handi 4 300 1200
    GST @ 18%
    Grand Total ₹3,776/-
  `;
  const parsed = parseInvoiceTextToDraft(someshwarSampleText);
  assert.equal(parsed.firm, 'someshwar');
  assert.equal(parsed.invoice_number, '28');
  assert.equal(parsed.issued_at, '2026-12-03');
  assert.equal(parsed.customer_name, 'CONRAD PUNE');
  assert.equal(parsed.customer_phone, '8097189037');
  assert.equal(parsed.customer_gstin, '27AAACP1234A1Z9');
  assert.equal(parsed.lines?.length, 2);
  assert.equal(parsed.lines?.[0]?.days, 2);
  assert.equal(parsed.total_amount, 3776);
});

test('UploadInvoiceModal removes Gemini API key UI & Homeseva template fits 1 A4 page', () => {
  const upSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/UploadInvoiceModal.tsx'), 'utf8');
  assert.ok(!upSrc.includes('Gemini API Key'));
  assert.ok(!upSrc.includes('AI + Excel'));
  assert.ok(!upSrc.includes('Upload bill photo, PDF, or Excel to automatically'));
  assert.ok(upSrc.includes('Smart Invoice Scanner &amp; Auto-Fill'));
  assert.ok(upSrc.includes('Scan &amp; Extract Invoice'));
  assert.ok(upSrc.includes('Cancel'));
  assert.ok(upSrc.includes('tesseract.js'));

  const parseSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/parse-invoice/route.ts'), 'utf8');
  assert.ok(parseSrc.includes('parseInvoiceTextToDraft'));
  assert.ok(parseSrc.includes('pdf-parse'));

  const hsSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/HomesevaInvoiceTemplate.tsx'), 'utf8');
  assert.ok(hsSrc.includes('print:min-h-[96px]'));
  assert.ok(hsSrc.includes('print-keep-together'));
});

console.log('\n[12/12] GST Financial Year Rollover, Enlarged Logo, Download Icon & Performance/Stability Invariants...');
test('getHomesevaYearLabel, getHomesevaShortFy & getFirmConfig roll over accurately on April 1', () => {
  assert.equal(getHomesevaYearLabel(new Date('2026-03-31T12:00:00Z')), '2025-2026');
  assert.equal(getHomesevaShortFy(new Date('2026-03-31T12:00:00Z')), '25-26');
  assert.equal(getHomesevaYearLabel(new Date('2026-04-01T12:00:00Z')), '2026-2027');
  assert.equal(getHomesevaShortFy(new Date('2026-04-01T12:00:00Z')), '26-27');
  assert.equal(getHomesevaYearLabel('2026-12-03'), '2026-2027');
  assert.equal(getHomesevaShortFy('2026-12-03'), '26-27');
  assert.equal(getHomesevaYearLabel(new Date('2027-03-31T12:00:00Z')), '2026-2027');
  assert.equal(getHomesevaYearLabel(new Date('2027-04-01T12:00:00Z')), '2027-2028');
  assert.equal(getHomesevaShortFy(new Date('2027-04-01T12:00:00Z')), '27-28');

  const hs2027 = getFirmConfig('homeseva', '2027-04-15');
  assert.equal(hs2027.name, 'Homeseva 2027-2028');
  assert.equal(hs2027.signatureLabel, 'for Homeseva 2027-2028');
  assert.equal(hs2027.defaultInvoicePrefix, '27-28/CCG/');

  const som = getFirmConfig('someshwar', '2027-04-15');
  assert.equal(som.name, 'Someshwar Enterprises');
});

test('parseInvoiceTextToDraft recognizes HomeSeva invoices from any financial year without GSTIN hint', () => {
  const sample2627 = `
    Tax Invoice
    Homeseva 2026-2027
    Invoice No.
    26-27/CCG/401
    Dated
    15-Apr-26
    Buyer (Bill to)
    TAJ BLUE DIAMOND
    Koregaon Park, Pune
    Sl Particulars HSN/SAC Quantity Rate Days Amount
    1 Chafing Dish 997319 5 400 1 2000.00
    TOTAL ₹ 2,360.00
  `;
  const parsed = parseInvoiceTextToDraft(sample2627);
  assert.equal(parsed.firm, 'homeseva');
  assert.equal(parsed.invoice_number, '26-27/CCG/401');
  assert.equal(parsed.lines?.length, 1);

  const sample2728 = sample2627.replace('Homeseva 2026-2027', 'Homeseva 2027-2028').replace('26-27/CCG/401', '27-28/CCG/002');
  const parsed2 = parseInvoiceTextToDraft(sample2728);
  assert.equal(parsed2.firm, 'homeseva');
  assert.equal(parsed2.invoice_number, '27-28/CCG/002');
});

test('Homeseva template enlarges logo/typography, InvoicesView swaps Share2 for Download, and perf/bug fixes are intact', () => {
  const hsSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/HomesevaInvoiceTemplate.tsx'), 'utf8');
  assert.ok(hsSrc.includes('getFirmConfig'));
  assert.ok(hsSrc.includes('h-28 w-28 sm:h-32 sm:w-32 print:h-28 print:w-28'));
  assert.ok(hsSrc.includes('text-base sm:text-lg print:text-base'));

  const invViewSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/InvoicesView.tsx'), 'utf8');
  assert.ok(!invViewSrc.includes('Share2'));
  assert.ok(invViewSrc.includes('Download'));
  assert.ok(invViewSrc.includes('title="Download PDF"'));

  const invModalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/InvoiceModal.tsx'), 'utf8');
  assert.ok(invModalSrc.includes('autoDownload'));

  const ctxSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/InventoryContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('markAllWashed'));
  assert.ok(ctxSrc.includes('itemsRef'));
  assert.ok(ctxSrc.includes("syncToPostgres('batch_stock_import'"));
  assert.ok(ctxSrc.includes("syncToPostgres('bulk_sync'"));

  const cleanSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CleaningView.tsx'), 'utf8');
  assert.ok(cleanSrc.includes('markAllWashed()'));

  const dispSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/DispatchModal.tsx'), 'utf8');
  assert.ok(dispSrc.includes('counts[bi.item_id]?.total ?? bi.quantity'));

  const upSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/UploadInvoiceModal.tsx'), 'utf8');
  assert.ok(upSrc.includes('ocrText') && !upSrc.includes("formData.append('file', file);\n\n      if (isImage)"));

  const syncLibSrc = readFileSync(path.join(repoRoot, 'apps/web/src/lib/workspaceSync.ts'), 'utf8');
  assert.ok(syncLibSrc.includes('isDestroyed') && syncLibSrc.includes('retryTimer'));

  const authSrc = readFileSync(path.join(repoRoot, 'apps/web/src/lib/authSession.ts'), 'utf8');
  assert.ok(authSrc.includes('cachedCryptoKeyPromise'));

  const resolverSrc = readFileSync(path.join(repoRoot, 'packages/db/src/businessResolver.ts'), 'utf8');
  assert.ok(resolverSrc.includes('businessResolutionCache'));
});

console.log('\n[13/13] Separate Delivery Date & Event Date Across Bookings, Forms, Parser & Both Templates...');
test('formatInvoiceShortDate and parseInvoiceTextToDraft preserve separate delivery_date and event_date', () => {
  assert.equal(formatInvoiceShortDate('2026-12-02'), '02/12/26');
  assert.equal(formatInvoiceShortDate('2026-12-03'), '03/12/26');

  const somWithDates = `
    SOMESHWAR ENTERPRISES
    Delivery Date: 02/12/26 Event Date: 03/12/26
    Inv no- 29 /Date: 03-Dec-26
    TO
    TAJ PUNE
    Sr. Description Qty Rate Amount
    1 Chafing Dish 5 300 1500
    Grand Total ₹1,770/-
  `;
  const parsed = parseInvoiceTextToDraft(somWithDates);
  assert.equal(parsed.firm, 'someshwar');
  assert.equal(parsed.delivery_date, '2026-12-02');
  assert.equal(parsed.event_date, '2026-12-03');
});

test('InventoryContext, CreateInvoiceModal, parse-invoice, BookingsView & both templates separate delivery_date and event_date', () => {
  const ctxSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/InventoryContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('event_date: booking.event_date || booking.delivery_date'));

  const createSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CreateInvoiceModal.tsx'), 'utf8');
  assert.ok(createSrc.includes('setEventDate(b.event_date || b.delivery_date)'));
  assert.ok(createSrc.includes('Delivery Date') && createSrc.includes('Event Date'));
  assert.ok(!createSrc.includes('Delivery / Event Date'));

  const parserRouteSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/parse-invoice/route.ts'), 'utf8');
  assert.ok(parserRouteSrc.includes('event_date: eventDate || deliveryDate'));
  assert.ok(parserRouteSrc.includes('event_date: cleanText(parsed.event_date) || deliveryDateVal'));

  const somSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/SomeshwarInvoiceTemplate.tsx'), 'utf8');
  assert.ok(somSrc.includes('Delivery Date:') && somSrc.includes('Event Date:'));

  const bkgSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/BookingsView.tsx'), 'utf8');
  assert.ok(bkgSrc.includes('Delivery:') && bkgSrc.includes('Event:'));
});

console.log('\n[14/14] Transport HSN/SAC 996511, Grouped GST Tax Table & Double "Only" Fix...');
test('resolveLineHsnSac and groupInvoiceTaxByHsn separate 997319 (Rental) and 996511 (Road Transport)', () => {
  assert.equal(TRANSPORT_SAC_CODE, '996511');
  assert.equal(
    resolveLineHsnSac({ hsn_sac: '997319', type: 'transport', description: 'Transport & Logistics Delivery Charges' }),
    '996511'
  );
  assert.equal(
    resolveLineHsnSac({ hsn_sac: '997319', type: 'rent', description: 'Heating lamp Double' }),
    '997319'
  );

  const grouped = groupInvoiceTaxByHsn(
    [
      { id: '1', description: 'Heating lamp Double', hsn_sac: '997319', quantity: 3, rate: 700, per: 'Nos', days: 2, amount: 4200, type: 'rent' },
      { id: '2', description: 'Heating Lamp Single', hsn_sac: '997319', quantity: 3, rate: 400, per: 'Nos', days: 2, amount: 2400, type: 'rent' },
      { id: '3', description: 'Chole handi', hsn_sac: '997319', quantity: 1, rate: 300, per: 'Nos', days: 2, amount: 600, type: 'rent' },
      { id: '4', description: 'Lagan 18 Inch', hsn_sac: '997319', quantity: 1, rate: 300, per: 'Nos', days: 2, amount: 600, type: 'rent' },
      { id: '5', description: 'Sizzler platter with wooden base', hsn_sac: '997319', quantity: 40, rate: 50, per: 'Nos', days: 2, amount: 4000, type: 'rent' },
      { id: '6', description: 'Transport & Logistics Delivery Charges', hsn_sac: '997319', quantity: 1, rate: 2000, per: 'Trip', days: 1, amount: 2000, type: 'transport' },
    ],
    18
  );
  assert.equal(grouped.length, 2);
  assert.deepEqual(grouped[0], {
    hsnSac: '997319',
    taxableValue: 11800,
    halfTaxRate: 9,
    cgstAmount: 1062,
    sgstAmount: 1062,
    totalTaxAmount: 2124,
  });
  assert.deepEqual(grouped[1], {
    hsnSac: '996511',
    taxableValue: 2000,
    halfTaxRate: 9,
    cgstAmount: 180,
    sgstAmount: 180,
    totalTaxAmount: 360,
  });
});

test('HomesevaInvoiceTemplate, CreateInvoiceModal & InventoryContext wire 996511 and avoid "Only Only"', () => {
  const hsSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/HomesevaInvoiceTemplate.tsx'), 'utf8');
  assert.ok(hsSrc.includes('resolveLineHsnSac'));
  assert.ok(hsSrc.includes('groupInvoiceTaxByHsn'));
  assert.ok(!hsSrc.includes('INR {amountInWords} Only'));
  assert.ok(!hsSrc.includes('INR {taxAmountInWords} Only'));

  const createSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CreateInvoiceModal.tsx'), 'utf8');
  assert.ok(createSrc.includes('TRANSPORT_SAC_CODE'));

  const ctxSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/InventoryContext.tsx'), 'utf8');
  assert.ok(ctxSrc.includes('TRANSPORT_SAC_CODE'));
});

console.log('\n[15/15] Optional Customer Phone & Separate Billing / Shipping Address Verification...');
test('filterSavedCustomers & findCustomerDuplicateWarning handle empty phone and separate shipping_address', () => {
  const customers = [
    {
      id: 'c1',
      name: 'No Phone Banquet',
      phone: '',
      address: 'Kothrud, Pune',
      shipping_address: 'Baner Lawn, Pune',
      tag: 'caterer',
      created_at: '2026-12-01T10:00:00Z',
    },
    {
      id: 'c2',
      name: 'Another Client',
      phone: '',
      address: 'Wakad, Pune',
      tag: 'regular',
      created_at: '2026-12-02T10:00:00Z',
    },
  ];
  assert.equal(filterSavedCustomers(customers, 'baner lawn').length, 1);
  assert.equal(filterSavedCustomers(customers, 'baner lawn')[0].id, 'c1');
  assert.equal(findCustomerDuplicateWarning(customers, 'c1', 'Unique Name', ''), null);
  assert.ok(findCustomerDuplicateWarning(customers, 'c2', 'No Phone Banquet', '')?.includes('No Phone Banquet'));
});

test('Optional customer phone & separate Billing/Shipping addresses are wired across UI, API, and DB schema', () => {
  const custViewSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomersView.tsx'), 'utf8');
  assert.ok(!custViewSrc.includes('Phone number is required.'));
  assert.ok(custViewSrc.includes('Phone (Optional)'));
  assert.ok(custViewSrc.includes('Billing Address'));
  assert.ok(custViewSrc.includes('Shipping / Delivery Address'));
  assert.ok(custViewSrc.includes('shipping_address'));

  const bkModalSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/NewBookingModal.tsx'), 'utf8');
  assert.ok(!bkModalSrc.includes('Customer name and phone number are required.'));
  assert.ok(!bkModalSrc.includes('New customer name and phone number are required.'));
  assert.ok(bkModalSrc.includes('Shipping Address (Optional)'));
  assert.ok(bkModalSrc.includes('currentCustomer.shipping_address'));

  const importSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/ImportCustomersExcelModal.tsx'), 'utf8');
  assert.ok(!importSrc.includes('Phone Number is missing.'));
  assert.ok(importSrc.includes("'Shipping Address'"));

  const createInvSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CreateInvoiceModal.tsx'), 'utf8');
  assert.ok(createInvSrc.includes('Phone Number (Optional)'));
  assert.ok(createInvSrc.includes('Billing Address (Bill To)'));
  assert.ok(createInvSrc.includes('Shipping Address (Ship To / Venue)'));
  assert.ok(createInvSrc.includes('cust.shipping_address'));

  const someshwarSrc = readFileSync(path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/SomeshwarInvoiceTemplate.tsx'), 'utf8');
  assert.ok(someshwarSrc.includes('SHIP TO (CONSIGNEE)'));

  const syncSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/sync/route.ts'), 'utf8');
  assert.ok(!syncSrc.includes('!customer?.id || !trimmedName || !trimmedPhone'));
  assert.ok(syncSrc.includes('shippingAddress: trimmedShippingAddress'));

  const prismaSrc = readFileSync(path.join(repoRoot, 'packages/db/prisma/schema.prisma'), 'utf8');
  assert.ok(prismaSrc.includes('shippingAddress String?  @map("shipping_address")'));

  const sqlSrc = readFileSync(path.join(repoRoot, 'database/02_horeca_crockery.sql'), 'utf8');
  assert.ok(sqlSrc.includes('ADD COLUMN IF NOT EXISTS "shipping_address" TEXT'));
});

test('parseInvoiceTextToDraft preserves distinct shipping address even when buyer and consignee share the same name', () => {
  const sample = `
    Tax Invoice
    Homeseva 2024-2025
    Invoice No.
    26-27/CCG/500
    Dated
    05-Dec-26
    Consignee (Ship to)
    GRAND BANQUETS PVT LTD
    Lawn 4, Baner Highway, Pune 411045
    GSTIN/UIN : 27AAACG1234A1Z5
    Buyer (Bill to)
    GRAND BANQUETS PVT LTD
    HQ Office, FC Road, Pune 411004
    GSTIN/UIN : 27AAACG1234A1Z5
    Sl Particulars HSN/SAC Quantity Rate Days Amount
    1 Dinner Plate 997319 100 10 1 1000.00
    CGST 90.00
    SGST 90.00
    TOTAL ₹ 1,180.00
  `;
  const parsed = parseInvoiceTextToDraft(sample);
  assert.equal(parsed.customer_address, 'HQ Office, FC Road, Pune 411004');
  assert.equal(parsed.consignee_address, 'Lawn 4, Baner Highway, Pune 411045');
});

console.log('\n[16/16] Customer Delete Action & Icon-Only Card Buttons Verification...');

test('CustomersView renders Pencil + Trash2 icon buttons and delete confirmation wired to InventoryContext & sync API', () => {
  const custViewSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CustomersView.tsx'),
    'utf8'
  );
  assert.ok(custViewSrc.includes('Pencil') && custViewSrc.includes('Trash2'));
  assert.ok(!custViewSrc.includes('<span>Edit</span>'));
  assert.ok(custViewSrc.includes('Delete Customer?'));
  assert.ok(custViewSrc.includes('deleteCustomer('));

  const ctxSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/InventoryContext.tsx'),
    'utf8'
  );
  assert.ok(ctxSrc.includes('deleteCustomer: (customerId: string) => Promise<{ ok: boolean; error?: string }>'));
  assert.ok(ctxSrc.includes("syncToPostgres('delete_customer', { id: customerId })"));

  const syncSrc = readFileSync(path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/sync/route.ts'), 'utf8');
  assert.ok(syncSrc.includes("case 'delete_customer':"));
  assert.ok(syncSrc.includes('Cannot delete this customer because they have existing bookings.'));
});

console.log('\n[17/17] Multi-Page Tally CCG Invoice Extraction Verification...');

test('parseInvoiceTextToDraft extracts 3-page Homeseva CCG invoice with wrapped narrations, buyer/consignee, transport & exact GST', () => {
  const tally3PageText = `
    Tax Invoice
    Homeseva 2024-2025
    Office No.1, Grandstand Trinity,
    Mumbai Pune Bypass Rd., Jijai Nagar,
    Near Chandani Chowk, Kothrud, Pune 411038
    GSTIN/UIN: 27AAJFH4134K1Z8
    State Name : Maharashtra, Code : 27
    E-Mail : sales@homeseva.co.in
    Consignee (Ship to)
    Cisco Systems pvt ltd
    05/1, P/17 phase 1, Rajiv Gandhi Infotech park,
    Hinjewadi,Pimpri Chinchwad, P17, Phase 1, Rajiv
    Gandhi Infotech Park, Hinjawadi, Pune,411057
    State Name : Maharashtra, Code : 27
    Buyer (Bill to)
    SODEXO INDIA SERVICES PVT LTD
    1st floor, Gemstar Commercial Complex,
    Ramchandra Lane Extn, Kanchpada, Malad West,
    Mumbai Suburban, Maharashtra, 400064
    GSTIN/UIN : 27AAACR2547Q1ZW
    State Name : Maharashtra, Code : 27
    Invoice No.
    26-27/CCG/410
    Delivery Note
    Reference No. & Date.
    Buyer's Order No.
    Dispatch Doc No.
    Dc No -289
    Dispatched through
    Delivery Date -17/11/2026
    Dated
    8-Dec-26
    Mode/Terms of Payment
    Other References
    Rent in Days -01
    Dated
    Delivery Note Date
    Destination
    Terms of Delivery
    Event Date-18/11/26
    Sl Particulars Amount HSN/SAC Quantity Rate per
    No.
    1 CCG Rental Charges 997319 260.00
    Soup Turin 01nos @260 Per Nos X1day
    2 CCG Rental Charges 997319 960.00
    Soup Bowl and Saucer 120 Nos @8 Per Nos
    X1day
    3 CCG Rental Charges 997319 240.00
    Soup Spoon 120 Nos @2 Per Nos X1day
    4 CCG Rental Charges 997319 600.00
    Heating Lamp 2 Nos @300per Nos X1day
    5 CCG Rental Charges 997319 3,920.00
    Chefing Dish Golden 14nos @280per Nos
    X1day
    6 CCG Rental Charges 997319 480.00
    Bread Basket 06nos @80per Nos X1day
    7 CCG Rental Charges 997319 320.00
    Laddle 16nos @20per Nos X1day
    8 CCG Rental Charges 997319 200.00
    Tong 10nos @20 Per Nos X1day
    9 CCG Rental Charges 997319 20.00
    Soup Laddle Golden 01nos @20 Per Nos
    X1day
    10 CCG Rental Charges 997319 240.00
    Platter 04nos @60per Nos X1day
    continued ...
    This is a Computer Generated Invoice
    Tax Invoice(Page 2)
    Homeseva 2024-2025
    GSTIN/UIN: 27AAJFH4134K1Z8
    Consignee (Ship to)
    Cisco Systems pvt ltd
    Sl Particulars Amount HSN/SAC Quantity Rate per
    No.
    11 CCG Rental Charges 997319 120.00
    Raita Bowl 02nos @60 Per Nos X1day
    12 CCG Rental Charges 997319 1,800.00
    Monkey Bowl 450nos @4per Nos X1day
    13 CCG Rental Charges 997319 675.00
    Dinner Plate 150nos @4.5 Per Nos X1day
    14 CCG Rental Charges 997319 300.00
    Ap Fork 150nos @2 Per Nos X1day
    15 CCG Rental Charges 997319 320.00
    Ap Spoon 160nos @2 Per Nos X1day
    16 CCG Rental Charges 997319 2,400.00
    Riser Set 08nos @300per Nos X1day
    17 CCG Rental Charges 997319 240.00
    Cup with Saucer 30 Nos @8per Nos X1day
    18 CCG Rental Charges 997319 900.00
    Menu Name Tag Holder (Golden) 30 Nos
    @30 Per Nos X1day
    19 CCG Rental Charges 997319 2,080.00
    Table with Table Cloth (Full) 08 Nos @260
    Per Nos X1day
    20 CCG Rental Charges 997319 880.00
    Chafing Fuel 22nos @40 Per Nos X1day
    continued ...
    This is a Computer Generated Invoice
    Tax Invoice(Page 3)
    Homeseva 2024-2025
    Sl Particulars Amount HSN/SAC Quantity Rate per
    No.
    21 CCG Rental Charges 997319 40.00
    Round Ladle 02nos @20per Nos X1day
    22 CCG Rental Charges 997319 260.00
    Dessert Spoon 130 Nos @2per Nos X1day
    23 CCG Rental Charges 997319 150.00
    Ice-cream Pot 01 nos @150 per nos x1day
    24 TRANSPORT CHARGES 996511 2,000.00
    2 Way
    CGST 1,746.45
    SGST 1,746.45
    Total ₹ 22,897.90
    HSN/SAC Total Taxable CGST SGST/UTGST
    Value Rate Amount Rate Amount Tax Amount
    997319 3,132.90 17,405.00 9% 1,566.45 9% 1,566.45
    996511 360.00 2,000.00 9% 180.00 9% 180.00
  `;

  const parsed = parseInvoiceTextToDraft(tally3PageText);
  assert.equal(parsed.firm, 'homeseva');
  assert.equal(parsed.invoice_number, '26-27/CCG/410');
  assert.equal(parsed.issued_at, '2026-12-08');
  assert.equal(parsed.delivery_date, '2026-11-17');
  assert.equal(parsed.event_date, '2026-11-18');
  assert.equal(parsed.rent_days, 1);
  assert.equal(parsed.dispatch_doc_no, 'Dc No -289');

  assert.equal(parsed.customer_name, 'SODEXO INDIA SERVICES PVT LTD');
  assert.equal(parsed.customer_gstin, '27AAACR2547Q1ZW');
  assert.ok(!parsed.customer_address?.includes('Invoice No'));
  assert.equal(parsed.consignee_name, 'Cisco Systems pvt ltd');
  assert.ok(parsed.consignee_address?.replace(/\s+/g, ' ').includes('Rajiv Gandhi Infotech Park, Hinjawadi, Pune,411057'));

  assert.equal(parsed.lines?.length, 23);
  assert.equal(parsed.lines?.[0]?.description, 'Soup Turin');
  assert.equal(parsed.lines?.[0]?.quantity, 1);
  assert.equal(parsed.lines?.[0]?.rate, 260);
  assert.equal(parsed.lines?.[12]?.description, 'Dinner Plate');
  assert.equal(parsed.lines?.[12]?.quantity, 150);
  assert.equal(parsed.lines?.[12]?.rate, 4.5);
  assert.equal(parsed.lines?.[12]?.amount, 675);
  assert.equal(parsed.lines?.[17]?.description, 'Menu Name Tag Holder (Golden)');
  assert.equal(parsed.lines?.[17]?.rate, 30);
  assert.equal(parsed.lines?.[22]?.description, 'Ice-cream Pot');
  assert.equal(parsed.lines?.[22]?.amount, 150);

  assert.equal(parsed.rent_amount, 17405);
  assert.equal(parsed.transport_charge, 2000);
  assert.equal(parsed.tax_rate, 18);
  assert.equal(parsed.tax_amount, 3492.9);
  assert.equal(parsed.total_amount, 22897.9);
});

test('parseInvoiceTextToDraft handles horizontal pdf-parse columns & zero-space HSN joins', () => {
  const horizontalText = `
    Tax Invoice
    Homeseva 2024-2025
    GSTIN/UIN: 27AAJFH4134K1Z8
    Invoice No. Dated
    26-27/CCG/411 10-Dec-26
    Dispatch Doc No. Delivery Note Date
    Dc No -290
    Other References
    Rent in Days -02
    Buyer (Bill to)
    ROYAL CATERERS
    Kothrud, Pune 411038
    Sl Particulars HSN/SAC Amount
    1CCG Rental Charges9973191,200.00
    Chafing Dish 03nos @200 Per Nos X2day
    2TRANSPORT CHARGES9965111,500.00
    2 Way
    Total ₹ 3,186.00
  `;
  const parsed = parseInvoiceTextToDraft(horizontalText);
  assert.equal(parsed.invoice_number, '26-27/CCG/411');
  assert.equal(parsed.issued_at, '2026-12-10');
  assert.equal(parsed.dispatch_doc_no, 'Dc No -290');
  assert.equal(parsed.rent_days, 2);
  assert.equal(parsed.lines?.length, 1);
  assert.equal(parsed.lines?.[0]?.description, 'Chafing Dish');
  assert.equal(parsed.lines?.[0]?.quantity, 3);
  assert.equal(parsed.lines?.[0]?.rate, 200);
  assert.equal(parsed.lines?.[0]?.days, 2);
  assert.equal(parsed.lines?.[0]?.amount, 1200);
  assert.equal(parsed.transport_charge, 1500);
  assert.equal(parsed.total_amount, 3186);
});

test('parseInvoiceTextToDraft extracts real pdf-parse split-line Tally CCG output (TAX INV-410) & 997319260.00 joins', () => {
  const realPdfParseSample = `
    Tax Invoice
    Homeseva 2024-2025
    GSTIN/UIN: 27AAJFH4134K1Z8
    Consignee (Ship to)
    Cisco Systems pvt ltd
    05/1, P/17 phase 1, Rajiv Gandhi Infotech park,
    Pune,411057
    State Name    : Maharashtra, Code : 27
    Buyer (Bill to)
    SODEXO INDIA SERVICES PVT LTD
    1st floor, Gemstar Commercial Complex,
    Mumbai Suburban, Maharashtra, 400064
    GSTIN/UIN    : 27AAACR2547Q1ZW
    State Name    :Maharashtra, Code : 27
    Invoice No.
    26-27/CCG/410
    Dispatch Doc No.
    Dc No -289
    Delivery Date -17/11/2026
    Dated
    8-Dec-26
    Rent in Days -01
    Event Date-18/11/26
    Sl
    ParticularsAmountperRateQuantityHSN/SAC
    No.
    1
    CCG Rental Charges260.00
    997319
    Soup Turin 01nos @260 Per Nos X1day
    2
    CCG Rental Charges960.00
    997319
    Soup Bowl and Saucer 120 Nos @8 Per Nos
    X1day
    3
    CCG Rental Charges675.00
    997319
    Dinner Plate 150nos @4.5 Per Nos X1day
    continued ...
    This is a Computer Generated Invoice
    Tax Invoice(Page  2)
    Homeseva 2024-2025
    Sl
    ParticularsAmountperRateQuantityHSN/SAC
    No.
    4
    CCG Rental Charges900.00
    997319
    Menu Name Tag Holder (Golden) 30 Nos
    @30 Per Nos X1day
    5
    TRANSPORT CHARGES2,000.00
    996511
    2 Way
    CGST1,746.45
    SGST1,746.45
    Total
    ₹ 5,658.10
    HSN/SACTotalSGST/UTGSTCGSTTaxable
    997319503.10251.559%251.559%2,795.00
  `;
  const parsed = parseInvoiceTextToDraft(realPdfParseSample);
  assert.equal(parsed.firm, 'homeseva');
  assert.equal(parsed.invoice_number, '26-27/CCG/410');
  assert.equal(parsed.issued_at, '2026-12-08');
  assert.equal(parsed.delivery_date, '2026-11-17');
  assert.equal(parsed.event_date, '2026-11-18');
  assert.equal(parsed.customer_name, 'SODEXO INDIA SERVICES PVT LTD');
  assert.equal(parsed.consignee_name, 'Cisco Systems pvt ltd');
  assert.equal(parsed.lines?.length, 4);
  assert.equal(parsed.lines?.[0]?.description, 'Soup Turin');
  assert.equal(parsed.lines?.[0]?.hsn_sac, '997319');
  assert.equal(parsed.lines?.[0]?.amount, 260);
  assert.equal(parsed.lines?.[2]?.description, 'Dinner Plate');
  assert.equal(parsed.lines?.[2]?.rate, 4.5);
  assert.equal(parsed.lines?.[3]?.description, 'Menu Name Tag Holder (Golden)');
  assert.equal(parsed.transport_charge, 2000);
  assert.equal(parsed.rent_amount, 2795);
  assert.equal(parsed.tax_rate, 18);
  assert.equal(parsed.total_amount, 5658.1);

  // Also ensure 6-digit SAC + small amount join doesn't get greedily eaten as 8-digit HSN
  const joinedSample = `
    Tax Invoice
    Homeseva 2024-2025
    Invoice No.
    26-27/CCG/412
    Dated
    10-Dec-26
    Buyer (Bill to)
    TAJ PUNE
    Sl Particulars HSN/SAC Amount
    1CCG Rental Charges997319260.00
    Soup Turin 01nos @260 Per Nos X1day
  `;
  const joinedParsed = parseInvoiceTextToDraft(joinedSample);
  assert.equal(joinedParsed.lines?.length, 1);
  assert.equal(joinedParsed.lines?.[0]?.hsn_sac, '997319');
  assert.equal(joinedParsed.lines?.[0]?.amount, 260);

  // 0% GST / non-tax bill detection + Output CGST / Round Off exclusion + E-Mail stripping
  const zeroTaxSample = `
    Tax Invoice
    Homeseva 2024-2025
    Invoice No.
    26-27/CCG/499
    Dated
    12-Dec-26
    Buyer (Bill to)
    MARRIOTT PUNE
    Koregaon Park, Pune
    E-Mail : accounts@marriott.com
    Sl Particulars Amount
    1 CCG Rental Charges 1,000.00
    Dinner Plate 100 Nos @10 Per Nos X1day
    Total ₹ 1,000.00
  `;
  const zeroTaxParsed = parseInvoiceTextToDraft(zeroTaxSample);
  assert.equal(zeroTaxParsed.tax_rate, 0);
  assert.equal(zeroTaxParsed.tax_amount, 0);
  assert.equal(zeroTaxParsed.total_amount, 1000);
  assert.equal(zeroTaxParsed.customer_address, 'Koregaon Park, Pune');

  const prefixedTaxSample = `
    Tax Invoice
    Homeseva 2024-2025
    Invoice No.
    26-27/CCG/500
    Sl Particulars HSN/SAC Amount
    1 CCG Rental Charges 997319 500.00
    Bowl 50 Nos @10 Per Nos X1day
    Output CGST 45.00
    Output SGST 45.00
    Round Off 0.00
    Total ₹ 590.00
  `;
  const prefixedTaxParsed = parseInvoiceTextToDraft(prefixedTaxSample);
  assert.equal(prefixedTaxParsed.lines?.length, 1);
  assert.equal(prefixedTaxParsed.rent_amount, 500);
});

test('Upload reset, step=any decimal safety, async DB save, zero-tax templates & sync delete/payment guards', () => {
  const uploadSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/UploadInvoiceModal.tsx'),
    'utf8'
  );
  const createSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/CreateInvoiceModal.tsx'),
    'utf8'
  );
  const syncSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/sync/route.ts'),
    'utf8'
  );
  const hsTplSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/HomesevaInvoiceTemplate.tsx'),
    'utf8'
  );
  const somTplSrc = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/SomeshwarInvoiceTemplate.tsx'),
    'utf8'
  );

  assert.match(uploadSrc, /e\.target\.value\s*=\s*''/);
  assert.match(uploadSrc, /if\s*\(!isOpen\)\s*\{[\s\S]*setExtractedData\(null\)/);
  assert.match(uploadSrc, /res\.text\(\)/);

  assert.ok(!/step="0\.5"/.test(createSrc), 'CreateInvoiceModal must not use step="0.5" that blocks decimal rates');
  assert.match(createSrc, /createInvoiceAsync\(created\)/);
  assert.match(createSrc, /setSelectedCustomerId\(matchedSavedCustomer\?\.id \|\| ''\)/);

  assert.match(syncSrc, /case 'delete_invoice':[\s\S]*isManagerOrOwnerAuthorized\(\)/);
  assert.match(syncSrc, /case 'delete_invoice':[\s\S]*businessId:\s*bizWhere/);
  assert.match(syncSrc, /case 'record_payment':[\s\S]*crockeryPayment\.upsert\(/);

  assert.ok(!/Number\(invoice\.tax_rate\)\s*\|\|\s*18/.test(hsTplSrc));
  assert.ok(!/invoice\.tax_rate\s*\|\|\s*18/.test(somTplSrc));
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exit(1);
}
