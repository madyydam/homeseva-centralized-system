/**
 * Automated Verification Suite for HomeSeva Crockery Rental Workflow (R1-R4)
 * Run with: pnpm exec tsx scripts/test-crockery-stock-workflow.mjs
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import {
  createItemWithOpeningStock,
  applyStockMovement,
  parseStockExcelRows,
  processStockExcelImport,
  computeStockDistributionPercents,
} from '../apps/web/src/businesses/horeca-essentials/crockery-rental/stockLogic.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const XLSX = require(path.join(repoRoot, 'apps/web/node_modules/xlsx'));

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

console.log('\n========================================');
console.log('🧪 CROCKERY RENTAL STOCK WORKFLOW TESTS');
console.log('========================================\n');

// ---------------------------------------------------------------------------
// (a) Opening Quantity: 0 (no ledger entry) vs > 0 (OPENING ledger entry)
// ---------------------------------------------------------------------------
console.log('[1/5] Opening Quantity Behavior (R1)...');

test('createItemWithOpeningStock defaults opening quantity to 0 with null openingMovement', () => {
  const res = createItemWithOpeningStock(
    {
      name: 'White Melamine Quarter Plate',
      category: 'plates',
      pack_size: 25,
      rent_per_day: 3,
      rent_basis: 'per_day',
      replacement_cost: 60,
    },
    'owner',
    1700000000000
  );

  assert.equal(res.item.total_quantity, 0);
  assert.equal(res.item.in_godown, 0);
  assert.equal(res.item.out_on_rent, 0);
  assert.equal(res.item.in_cleaning, 0);
  assert.equal(res.item.written_off, 0);
  assert.equal(res.openingMovement, null);
});

test('createItemWithOpeningStock with explicit 0 creates no ledger entry', () => {
  const res = createItemWithOpeningStock(
    {
      name: 'Soup Bowl 6-inch',
      category: 'bowls',
      pack_size: 20,
      rent_per_day: 4,
      rent_basis: 'per_day',
      replacement_cost: 50,
      opening_quantity: 0,
    },
    'manager',
    1700000000100
  );

  assert.equal(res.item.total_quantity, 0);
  assert.equal(res.item.in_godown, 0);
  assert.equal(res.openingMovement, null);
});

test('createItemWithOpeningStock with > 0 creates OPENING StockMovement', () => {
  const res = createItemWithOpeningStock(
    {
      name: 'Crystal Wine Goblet',
      category: 'glassware',
      pack_size: 24,
      rent_per_day: 8,
      rent_basis: 'per_day',
      replacement_cost: 120,
      opening_quantity: 120,
    },
    'owner',
    1700000000200
  );

  assert.equal(res.item.total_quantity, 120);
  assert.equal(res.item.in_godown, 120);
  assert.equal(res.item.written_off, 0);
  assert.ok(res.openingMovement !== null);
  assert.equal(res.openingMovement.type, 'OPENING');
  assert.equal(res.openingMovement.quantity, 120);
  assert.equal(res.openingMovement.item_id, res.item.id);
  assert.equal(res.openingMovement.bucket_from, 'External / Opening');
  assert.equal(res.openingMovement.bucket_to, 'In godown');
});

// ---------------------------------------------------------------------------
// (b) Purchase / Breakage / Missing / Adjustment math & validation
// ---------------------------------------------------------------------------
console.log('\n[2/5] Stock Movements, Breakage & Invariant Rules (R2 & R3)...');

test('PURCHASE increases in_godown and total_quantity identically', () => {
  const { item } = createItemWithOpeningStock(
    {
      name: 'Gold Rim Dinner Plate',
      category: 'plates',
      pack_size: 25,
      rent_per_day: 10,
      rent_basis: 'per_day',
      replacement_cost: 150,
      opening_quantity: 100,
    },
    'owner',
    1700000001000
  );

  const res = applyStockMovement(
    item,
    { type: 'PURCHASE', quantity: 50, reason: 'PO-101 supplier batch' },
    'owner',
    1700000001100
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.item.total_quantity, 150);
    assert.equal(res.item.in_godown, 150);
    assert.equal(res.item.written_off, 0);
    assert.equal(res.movement.type, 'PURCHASE');
    assert.equal(res.movement.quantity, 50);
    assert.equal(res.movement.bucket_to, 'In godown');
  }
});

test('RETURN_BROKEN and RETURN_MISSING deduct from in_godown & total_quantity and add to written_off', () => {
  const { item: base } = createItemWithOpeningStock(
    {
      name: 'Glass Tumbler',
      category: 'glassware',
      pack_size: 24,
      rent_per_day: 5,
      rent_basis: 'per_day',
      replacement_cost: 70,
      opening_quantity: 60,
    },
    'owner',
    1700000002000
  );

  // Simulate 10 out on rent and 5 in cleaning so total_quantity = 60, in_godown = 45
  const withBuckets = {
    ...base,
    in_godown: 45,
    out_on_rent: 10,
    in_cleaning: 5,
    total_quantity: 60,
  };

  const brokenRes = applyStockMovement(
    withBuckets,
    { type: 'RETURN_BROKEN', quantity: 5, reason: 'Broken in rack' },
    'godown',
    1700000002100
  );
  assert.equal(brokenRes.ok, true);
  if (brokenRes.ok) {
    assert.equal(brokenRes.item.in_godown, 40);
    assert.equal(brokenRes.item.total_quantity, 55);
    assert.equal(brokenRes.item.written_off, 5);
    assert.equal(
      brokenRes.item.in_godown + brokenRes.item.out_on_rent + brokenRes.item.in_cleaning,
      brokenRes.item.total_quantity
    );
    assert.equal(brokenRes.movement.bucket_from, 'In godown');
    assert.equal(brokenRes.movement.bucket_to, 'Written off');

    const missingRes = applyStockMovement(
      brokenRes.item,
      { type: 'RETURN_MISSING', quantity: 10, reason: 'Audit shortage' },
      'godown',
      1700000002200
    );
    assert.equal(missingRes.ok, true);
    if (missingRes.ok) {
      assert.equal(missingRes.item.in_godown, 30);
      assert.equal(missingRes.item.total_quantity, 45);
      assert.equal(missingRes.item.written_off, 15);
      assert.equal(
        missingRes.item.in_godown + missingRes.item.out_on_rent + missingRes.item.in_cleaning,
        missingRes.item.total_quantity
      );
    }
  }
});

test('RETURN_BROKEN / RETURN_MISSING rejects cleanly when qty > in_godown or qty <= 0', () => {
  const { item } = createItemWithOpeningStock(
    {
      name: 'Ceramic Cup',
      category: 'cups',
      pack_size: 12,
      rent_per_day: 3,
      rent_basis: 'per_day',
      replacement_cost: 45,
      opening_quantity: 12,
    },
    'owner',
    1700000003000
  );

  const tooMuch = applyStockMovement(
    item,
    { type: 'RETURN_BROKEN', quantity: 13, reason: 'Over-deduct' },
    'owner'
  );
  assert.equal(tooMuch.ok, false);
  if (!tooMuch.ok) {
    assert.match(tooMuch.error, /only 12 pcs available in godown/i);
  }

  const zeroQty = applyStockMovement(
    item,
    { type: 'RETURN_MISSING', quantity: 0, reason: 'Zero' },
    'owner'
  );
  assert.equal(zeroQty.ok, false);
});

test('ADJUSTMENT supports positive and negative deltas consistently and preserves bucket invariant', () => {
  const { item: base } = createItemWithOpeningStock(
    {
      name: 'Serving Spoon',
      category: 'cutlery',
      pack_size: 50,
      rent_per_day: 2,
      rent_basis: 'per_day',
      replacement_cost: 30,
      opening_quantity: 20,
    },
    'owner',
    1700000004000
  );
  const withRent = { ...base, in_godown: 10, out_on_rent: 10, total_quantity: 20 };

  const addRes = applyStockMovement(
    withRent,
    { type: 'ADJUSTMENT', quantity: 5, reason: 'Found 5 extra' },
    'owner',
    1700000004100
  );
  assert.equal(addRes.ok, true);
  if (addRes.ok) {
    assert.equal(addRes.item.in_godown, 15);
    assert.equal(addRes.item.total_quantity, 25);
    assert.equal(
      addRes.item.in_godown + addRes.item.out_on_rent + addRes.item.in_cleaning,
      addRes.item.total_quantity
    );

    // Negative adjustment larger than in_godown clamps consistently so invariant holds
    const subRes = applyStockMovement(
      addRes.item,
      { type: 'ADJUSTMENT', quantity: -20, reason: 'Count reconciliation' },
      'owner',
      1700000004200
    );
    assert.equal(subRes.ok, true);
    if (subRes.ok) {
      assert.equal(subRes.item.in_godown, 0);
      assert.equal(subRes.item.total_quantity, 10);
      assert.equal(subRes.movement.quantity, 15);
      assert.equal(
        subRes.item.in_godown + subRes.item.out_on_rent + subRes.item.in_cleaning,
        subRes.item.total_quantity
      );
    }
  }

  const zeroAdj = applyStockMovement(
    withRent,
    { type: 'ADJUSTMENT', quantity: 0, reason: 'Noop' },
    'owner'
  );
  assert.equal(zeroAdj.ok, false);
});

// ---------------------------------------------------------------------------
// (c) Zero-stock visibility & pctLost progress bar fix
// ---------------------------------------------------------------------------
console.log('\n[3/5] Zero-Stock Visibility & Progress Bar Math (R2)...');

test('Full write-off reduces total_quantity to 0 while preserving written_off & progress bar math', () => {
  const { item } = createItemWithOpeningStock(
    {
      name: 'Delicate Champagne Flute',
      category: 'glassware',
      pack_size: 12,
      rent_per_day: 12,
      rent_basis: 'per_day',
      replacement_cost: 200,
      opening_quantity: 24,
    },
    'owner',
    1700000005000
  );

  const res = applyStockMovement(
    item,
    { type: 'RETURN_BROKEN', quantity: 24, reason: 'Crate dropped' },
    'owner',
    1700000005100
  );
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.item.total_quantity, 0);
    assert.equal(res.item.in_godown, 0);
    assert.equal(res.item.written_off, 24);
    const pcts = computeStockDistributionPercents(res.item);
    assert.equal(pcts.pctGodown, 0);
    assert.equal(pcts.pctLost, 100);
  }
});

test('computeStockDistributionPercents returns 0% lost when total_quantity === 0 and written_off === 0', () => {
  const { item } = createItemWithOpeningStock(
    {
      name: 'Zero Stock Starter Plate',
      category: 'plates',
      pack_size: 25,
      rent_per_day: 5,
      rent_basis: 'per_day',
      replacement_cost: 90,
      opening_quantity: 0,
    },
    'owner'
  );

  const pcts = computeStockDistributionPercents(item);
  assert.deepEqual(pcts, { pctGodown: 0, pctRented: 0, pctClean: 0, pctLost: 0 });
});

// ---------------------------------------------------------------------------
// (d) Excel Import parsing, auto-create, existing update & real XLSX buffer
// ---------------------------------------------------------------------------
console.log('\n[4/5] Excel Import Auto-Create, Existing Update & XLSX Parsing (R3)...');

test('parseStockExcelRows handles real XLSX sheet, default Type=Purchase, optional Category/Pack, and ignores price columns', () => {
  const sheetRows = [
    {
      'Item Name': 'Royal Dinner Plate',
      'Quantity': 200,
      // Type omitted -> defaults to PURCHASE
      'Rate': 12,
      'Category': 'plates',
      'Pack': 25,
    },
    {
      'Item Name': 'Royal Dinner Plate',
      'Quantity': 10,
      'Type': 'Breakage',
      'Reason': 'Unloading crack',
    },
    {
      'Item Name': 'Existing Soup Bowl',
      'Quantity': 50,
      'Type': 'Stock In',
    },
    {
      'Item Name': 'Existing Soup Bowl',
      'Quantity': -5,
      'Type': 'Adjustment',
      'Reason': 'Count variance',
    },
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  XLSX.utils.book_append_sheet(wb, ws, 'Stock');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const readWb = XLSX.read(buf, { type: 'buffer' });
  const rawRows = XLSX.utils.sheet_to_json(readWb.Sheets['Stock'], { defval: '' });

  const { rows, errors } = parseStockExcelRows(rawRows);
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].type, 'PURCHASE');
  assert.equal(rows[0].category, 'plates');
  assert.equal(rows[0].pack_size, 25);
  assert.equal(rows[1].type, 'RETURN_BROKEN');
  assert.equal(rows[2].type, 'PURCHASE');
  assert.equal(rows[3].type, 'ADJUSTMENT');
  assert.equal(rows[3].quantity, -5);

  const { item: existingBowl } = createItemWithOpeningStock(
    {
      id: 'item-existing-bowl',
      name: 'Existing Soup Bowl',
      category: 'bowls',
      pack_size: 20,
      rent_per_day: 6,
      rent_basis: 'per_day',
      replacement_cost: 65,
      opening_quantity: 100,
    },
    'owner',
    1700000006000
  );

  const imported = processStockExcelImport([existingBowl], rows, 'owner', 1700000006100);
  assert.equal(imported.errors.length, 0);
  assert.equal(imported.createdCount, 1);
  assert.equal(imported.updatedCount, 1);
  assert.equal(imported.movements.length, 4);
  assert.equal(imported.nextItems.length, 2);
  assert.equal(imported.upsertedItems.length, 2);

  const newPlate = imported.nextItems.find((i) => i.name === 'Royal Dinner Plate');
  assert.ok(newPlate);
  assert.equal(newPlate.total_quantity, 190);
  assert.equal(newPlate.in_godown, 190);
  assert.equal(newPlate.written_off, 10);
  // Stock Excel intentionally does not import prices; rates live on Customer Rate Cards
  assert.equal(newPlate.rent_per_day, 0);
  assert.equal(newPlate.replacement_cost, 0);
  assert.equal(newPlate.category, 'plates');
  assert.equal(newPlate.pack_size, 25);

  const updatedBowl = imported.nextItems.find((i) => i.id === 'item-existing-bowl');
  assert.ok(updatedBowl);
  assert.equal(updatedBowl.total_quantity, 145);
  assert.equal(updatedBowl.in_godown, 145);
  // Existing item metadata preserved
  assert.equal(updatedBowl.rent_per_day, 6);
  assert.equal(updatedBowl.pack_size, 20);
});

test('processStockExcelImport matches names case-insensitively and rejects breakage on missing/insufficient stock', () => {
  const { item: existing } = createItemWithOpeningStock(
    {
      id: 'item-cup',
      name: 'Espresso Cup',
      category: 'cups',
      pack_size: 12,
      rent_per_day: 4,
      rent_basis: 'per_day',
      replacement_cost: 50,
      opening_quantity: 10,
    },
    'owner'
  );

  const { rows } = parseStockExcelRows([
    { 'Item Name': '  espresso cup ', 'Quantity': 5, 'Type': 'Purchase' },
    { 'Item Name': 'espresso cup', 'Quantity': 50, 'Type': 'Missing' }, // exceeds 15 in godown
    { 'Item Name': 'Ghost Item', 'Quantity': 3, 'Type': 'Breakage' }, // does not exist
  ]);

  const res = processStockExcelImport([existing], rows, 'manager', 1700000007000);
  assert.equal(res.createdCount, 0);
  assert.equal(res.updatedCount, 1);
  assert.equal(res.movements.length, 1);
  assert.equal(res.errors.length, 2);
  assert.equal(res.nextItems[0].total_quantity, 15);
  assert.equal(res.nextItems[0].in_godown, 15);
});

// ---------------------------------------------------------------------------
// (e) Structural Verification of UI, Server-First Context, API & Schema (R1-R4)
// ---------------------------------------------------------------------------
console.log('\n[5/5] Verifying UI Cleanup, Server-First Sync, API & Schema Contracts (R1-R4)...');

test('ItemsView.tsx removes Export/Import/Wrench/Power and defaults Opening Qty to 0', () => {
  const itemsView = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/ItemsView.tsx'),
    'utf-8'
  );

  assert.ok(itemsView.includes('+ Add Item'), 'ItemsView keeps + Add Item');
  assert.ok(itemsView.includes('Opening Quantity'), 'ItemsView has Opening Quantity field');
  assert.ok(itemsView.includes('useState(0)'), 'Opening Quantity defaults to 0');
  assert.ok(itemsView.includes('computeStockDistributionPercents'), 'ItemsView uses computeStockDistributionPercents');
  assert.ok(!itemsView.includes('Export Excel'), 'ItemsView must not have Export Excel');
  assert.ok(!itemsView.includes('Import Excel'), 'ItemsView must not have Import Excel');
  assert.ok(!itemsView.includes('ImportItemsExcelModal'), 'ItemsView must not mount ImportItemsExcelModal');
  assert.ok(!itemsView.includes('Wrench'), 'ItemsView must not have Wrench button');
  assert.ok(!itemsView.includes('Power'), 'ItemsView must not have Power deactivate button');
  assert.ok(!itemsView.includes('adjustingItem'), 'ItemsView must not have adjustment modal');
});

test('LedgerView.tsx & ImportItemsExcelModal.tsx provide + Add Stock, Import Excel, Export Excel & OPENING support', () => {
  const ledgerView = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/LedgerView.tsx'),
    'utf-8'
  );
  const importModal = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/components/ImportItemsExcelModal.tsx'),
    'utf-8'
  );

  assert.ok(ledgerView.includes('+ Add Stock'), 'LedgerView has + Add Stock');
  assert.ok(ledgerView.includes('Import Excel'), 'LedgerView has Import Excel');
  assert.ok(ledgerView.includes('Export Excel'), 'LedgerView has Export Excel');
  assert.ok(ledgerView.includes("'OPENING'"), 'LedgerView includes OPENING movement filter/badge');
  assert.ok(ledgerView.includes('RETURN_BROKEN') && ledgerView.includes('RETURN_MISSING'), 'LedgerView supports Breakage and Missing');
  assert.ok(importModal.includes("'Type': 'Purchase'"), 'Sample template includes Type column');
  assert.ok(importModal.includes('New Item') && importModal.includes('Existing Item'), 'Preview distinguishes New vs Existing items');
});

test('InventoryContext.tsx implements server-first state without auto-pushing localStorage on empty server DB', () => {
  const ctx = readFileSync(
    path.join(repoRoot, 'apps/web/src/businesses/horeca-essentials/crockery-rental/InventoryContext.tsx'),
    'utf-8'
  );

  assert.ok(ctx.includes("fetch('/api/crockery-rental/sync', { cache: 'no-store' })"), 'Uses no-store server fetch');
  assert.ok(!ctx.includes('localStorage.clear()'), 'Does not call localStorage.clear()');
  assert.ok(ctx.includes('Object.values(STORAGE_KEYS).forEach'), 'resetAllData clears only STORAGE_KEYS');
  assert.ok(ctx.includes('upsert_item_with_movement'), 'Uses atomic upsert_item_with_movement');
  assert.ok(ctx.includes('batch_stock_import'), 'Uses transactional batch_stock_import');
  assert.ok(ctx.includes('if (!res.ok || !json?.success)'), 'Checks !res.ok in syncToPostgres');
  assert.ok(
    ctx.includes('useState<Item[]>(initialItems)') &&
      ctx.includes('useState<StockMovement[]>(initialLedger)'),
    'Initializes state cleanly without reading stale localStorage on mount'
  );
});

test('sync/route.ts, schema.prisma, and 02_horeca_crockery.sql satisfy FK safety and schema alignment', () => {
  const route = readFileSync(
    path.join(repoRoot, 'apps/web/src/app/api/crockery-rental/sync/route.ts'),
    'utf-8'
  );
  const schema = readFileSync(
    path.join(repoRoot, 'packages/db/prisma/schema.prisma'),
    'utf-8'
  );
  const sql = readFileSync(
    path.join(repoRoot, 'database/02_horeca_crockery.sql'),
    'utf-8'
  );

  assert.ok(route.includes("case 'upsert_item_with_movement'"), 'API has upsert_item_with_movement');
  assert.ok(route.includes("case 'batch_stock_import'"), 'API has batch_stock_import');
  assert.ok(route.includes('crockeryBookingItem.count'), 'delete_item checks booking references');
  assert.ok(route.includes('409'), 'delete_item returns 409 when referenced by bookings');
  assert.ok(route.includes('tx.crockeryStockMovement.deleteMany'), 'delete_item cleans up stock movements in transaction');
  assert.ok(!route.includes('low_stock_threshold || 50'), 'No || 50 fallback for low_stock_threshold');
  assert.ok(route.includes('low_stock_threshold ?? 50') || route.includes('lowStockThreshold'), 'Preserves 0 low_stock_threshold');

  assert.ok(
    schema.includes('item          CrockeryItem? @relation(fields: [itemId], references: [id], onDelete: Cascade)'),
    'schema.prisma sets onDelete: Cascade on CrockeryStockMovement.item'
  );
  assert.ok(sql.includes('"total_quantity"') && sql.includes('"in_godown"') && sql.includes('"pack_size"'), '02_horeca_crockery.sql aligned with Prisma crockery_items');
  assert.ok(!sql.includes('item_code TEXT UNIQUE'), 'Legacy incompatible item_code column removed from 02_horeca_crockery.sql');
});

console.log('\n========================================');
console.log(`📊 RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('========================================\n');

process.exit(failed > 0 ? 1 : 0);
