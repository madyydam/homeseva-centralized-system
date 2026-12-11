/**
 * Verification suite for item-wise breakage invoice lines.
 * Run with:
 *   node --experimental-strip-types scripts/test-crockery-damage-lines.mjs
 */

import assert from 'node:assert/strict';
import {
  DAMAGE_GRADE_OPTIONS,
  buildDamageInvoiceLines,
  buildDamageInvoiceLinesFromRates,
  buildReturnDamageInvoiceLines,
} from '../apps/web/src/businesses/horeca-essentials/crockery-rental/damageLineLogic.ts';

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

function makeBookingItem(overrides = {}) {
  return {
    id: 'bi-1',
    item_id: 'item-1',
    item_name: 'Bone China Dinner Plate',
    category: 'plates',
    pack_size: 25,
    quantity: 10,
    dispatched_quantity: 10,
    returned_good: 0,
    returned_broken: 0,
    returned_missing: 0,
    rate_snapshot: 12,
    rent_basis: 'per_day',
    replacement_cost_snapshot: 150,
    ...overrides,
  };
}

console.log('\n======================================================');
console.log('   CROCKERY ITEM-WISE BREAKAGE INVOICE VERIFICATION');
console.log('======================================================\n');

test('grade metadata exposes the three supported grades with multipliers', () => {
  assert.deepEqual(
    DAMAGE_GRADE_OPTIONS.map((g) => [g.value, g.multiplier]),
    [
      ['broken', 1],
      ['chipped', 0.5],
      ['missing', 1],
    ]
  );
});

test('final-rate helper does not apply the chipped multiplier twice', () => {
  const { lines, total } = buildDamageInvoiceLinesFromRates(
    [{ itemName: 'Wine Glass', quantity: 3, grade: 'chipped', rate: 100 }],
    { idPrefix: 'inv-test' }
  );
  assert.equal(total, 300);
  assert.equal(lines[0].rate, 100);
  assert.equal(lines[0].amount, 300);
  assert.equal(lines[0].description, 'Breakage (Chipped) - Wine Glass');
});

test('final-rate helper keeps manually edited rates exactly', () => {
  const { lines, total } = buildDamageInvoiceLinesFromRates(
    [{ itemName: 'Plate', quantity: 2, grade: 'broken', rate: 145.55 }],
    { idPrefix: 'inv-test' }
  );
  assert.equal(total, 291.1);
  assert.equal(lines[0].rate, 145.55);
});

test('broken item produces qty x full replacement cost line', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [{ itemId: 'item-1', itemName: 'Plate', quantity: 4, grade: 'broken', unitCost: 150 }],
    { idPrefix: 'inv-test' }
  );
  assert.equal(lines.length, 1);
  assert.equal(total, 600);
  assert.equal(lines[0].description, 'Breakage (Broken) - Plate');
  assert.equal(lines[0].quantity, 4);
  assert.equal(lines[0].rate, 150);
  assert.equal(lines[0].amount, 600);
  assert.equal(lines[0].type, 'damage');
  assert.equal(lines[0].per, 'Nos');
  assert.equal(lines[0].hsn_sac, '997319');
  assert.equal(lines[0].id, 'inv-test-damage-0-item-1');
});

test('chipped item charges 50% of replacement cost', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [{ itemName: 'Wine Glass', quantity: 3, grade: 'chipped', unitCost: 200 }],
    { idPrefix: 'inv-test' }
  );
  assert.equal(total, 300);
  assert.equal(lines[0].rate, 100);
  assert.equal(lines[0].amount, 300);
  assert.equal(lines[0].description, 'Breakage (Chipped) - Wine Glass');
});

test('missing item charges full replacement cost', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [{ itemName: 'Serving Bowl', quantity: 2, grade: 'missing', unitCost: 400 }],
    { idPrefix: 'inv-test' }
  );
  assert.equal(total, 800);
  assert.equal(lines[0].rate, 400);
  assert.equal(lines[0].description, 'Missing Item - Serving Bowl');
});

test('mixed rows sum exactly', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [
      { itemId: 'a', itemName: 'Plate', quantity: 4, grade: 'broken', unitCost: 150 },
      { itemId: 'b', itemName: 'Glass', quantity: 3, grade: 'chipped', unitCost: 200 },
      { itemId: 'c', itemName: 'Bowl', quantity: 2, grade: 'missing', unitCost: 400 },
    ],
    { idPrefix: 'inv-test' }
  );
  assert.equal(lines.length, 3);
  assert.equal(total, 1700);
  assert.equal(lines.reduce((sum, l) => sum + l.amount, 0), 1700);
});

test('zero, negative, NaN and missing rows are skipped safely', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [
      { itemName: 'Zero qty', quantity: 0, grade: 'broken', unitCost: 150 },
      { itemName: 'Zero cost', quantity: 2, grade: 'broken', unitCost: 0 },
      { itemName: 'Negative', quantity: -2, grade: 'missing', unitCost: 100 },
      { itemName: 'NaN', quantity: Number.NaN, grade: 'broken', unitCost: Number.NaN },
    ],
    { idPrefix: 'inv-test' }
  );
  assert.equal(lines.length, 0);
  assert.equal(total, 0);
});

test('line IDs stay unique when the same item repeats', () => {
  const { lines } = buildDamageInvoiceLines(
    [
      { itemId: 'same', itemName: 'Plate', quantity: 1, grade: 'broken', unitCost: 100 },
      { itemId: 'same', itemName: 'Plate', quantity: 1, grade: 'chipped', unitCost: 100 },
    ],
    { idPrefix: 'inv-test' }
  );
  assert.equal(new Set(lines.map((l) => l.id)).size, lines.length);
});

test('partial waiver adds one negative line and preserves the net total', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [
      { itemName: 'Plate', quantity: 2, grade: 'broken', unitCost: 300 },
      { itemName: 'Bowl', quantity: 1, grade: 'missing', unitCost: 400 },
    ],
    { idPrefix: 'inv-test', waiverAmount: 250 }
  );
  assert.equal(total, 750);
  const waiverLine = lines.find((l) => l.description.includes('Waiver'));
  assert.ok(waiverLine);
  assert.equal(waiverLine.amount, -250);
  assert.equal(lines.reduce((sum, l) => sum + l.amount, 0), 750);
});

test('full waiver drops all damage lines (matches legacy no-line behaviour)', () => {
  const { lines, total } = buildDamageInvoiceLines(
    [{ itemName: 'Plate', quantity: 2, grade: 'broken', unitCost: 300 }],
    { idPrefix: 'inv-test', waiverAmount: 600 }
  );
  assert.equal(lines.length, 0);
  assert.equal(total, 0);
});

test('return flow itemizes broken, chipped and missing items', () => {
  const items = [
    makeBookingItem({ id: 'bi-1', item_id: 'plate', item_name: 'Plate', returned_broken: 4, damage_grade: 'broken' }),
    makeBookingItem({
      id: 'bi-2',
      item_id: 'glass',
      item_name: 'Glass',
      replacement_cost_snapshot: 200,
      returned_broken: 3,
      damage_grade: 'chipped',
    }),
    makeBookingItem({
      id: 'bi-3',
      item_id: 'bowl',
      item_name: 'Bowl',
      replacement_cost_snapshot: 400,
      returned_missing: 2,
    }),
  ];
  const result = buildReturnDamageInvoiceLines(items, 1700, 0, 'inv-return');
  assert.equal(result.mode, 'itemized');
  assert.equal(result.total, 1700);
  assert.equal(result.lines.length, 3);
  assert.deepEqual(
    result.lines.map((l) => l.amount),
    [600, 300, 800]
  );
  assert.equal(result.lines.reduce((sum, l) => sum + l.amount, 0), 1700);
});

test('return flow partial waiver keeps the exact legacy net total', () => {
  const items = [makeBookingItem({ returned_broken: 4 })];
  const result = buildReturnDamageInvoiceLines(items, 600, 100, 'inv-return');
  assert.equal(result.mode, 'itemized');
  assert.equal(result.total, 500);
  assert.equal(result.lines.reduce((sum, l) => sum + l.amount, 0), 500);
  assert.equal(result.lines.filter((l) => l.description.includes('Waiver')).length, 1);
});

test('return flow full waiver produces no damage lines', () => {
  const items = [makeBookingItem({ returned_broken: 4 })];
  const result = buildReturnDamageInvoiceLines(items, 600, 600, 'inv-return');
  assert.equal(result.mode, 'itemized');
  assert.equal(result.lines.length, 0);
  assert.equal(result.total, 0);
});

test('return flow falls back when item detail does not match damage_charge', () => {
  const items = [makeBookingItem({ returned_broken: 4 })];
  const result = buildReturnDamageInvoiceLines(items, 1000, 0, 'inv-return');
  assert.equal(result.mode, 'fallback');
  assert.equal(result.lines.length, 0);
  assert.equal(result.total, 1000);
});

test('return flow falls back for legacy bookings with no per-item detail', () => {
  const items = [makeBookingItem({ returned_broken: 0, returned_missing: 0 })];
  const result = buildReturnDamageInvoiceLines(items, 500, 0, 'inv-return');
  assert.equal(result.mode, 'fallback');
  assert.equal(result.total, 500);
});

test('return flow falls back safely when legacy fields are missing entirely', () => {
  const items = [{ item_id: 'legacy', item_name: 'Legacy Item' }];
  const result = buildReturnDamageInvoiceLines(items, 500, 0, 'inv-return');
  assert.equal(result.mode, 'fallback');
  assert.equal(result.total, 500);
});

test('return flow with zero damage charge returns empty itemized result', () => {
  const result = buildReturnDamageInvoiceLines([], 0, 0, 'inv-return');
  assert.equal(result.mode, 'itemized');
  assert.equal(result.lines.length, 0);
  assert.equal(result.total, 0);
});

test('decimal rounding mismatch safely falls back instead of changing totals', () => {
  const items = [
    makeBookingItem({
      replacement_cost_snapshot: 199.99,
      returned_broken: 3,
      damage_grade: 'chipped',
    }),
  ];
  const charge = 3 * 199.99 * 0.5;
  const result = buildReturnDamageInvoiceLines(items, charge, 0, 'inv-return');
  assert.equal(result.mode, 'fallback');
});

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
