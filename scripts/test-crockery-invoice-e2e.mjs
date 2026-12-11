/**
 * HTTP end-to-end verification for crockery invoices with item-wise breakage.
 *
 * Local:
 *   node --env-file=.env scripts/test-crockery-invoice-e2e.mjs
 *
 * Remote (explicit opt-in):
 *   $env:E2E_BASE_URL='https://erphomeseva.tech'; $env:E2E_ALLOW_REMOTE='1'
 *   node --env-file=.env scripts/test-crockery-invoice-e2e.mjs
 *
 * Uses the real sync API and PostgreSQL. Everything created is deleted in a
 * finally block; the run aborts if cleanup cannot be verified.
 */

const RAW_BASE = process.env.E2E_BASE_URL || 'http://localhost:3000';
const BASE_URL = RAW_BASE.replace(/\/$/, '');
const IS_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE_URL);
const ALLOW_REMOTE = process.env.E2E_ALLOW_REMOTE === '1';

if (!IS_LOCAL && !ALLOW_REMOTE) {
  console.error('Refusing to run against a remote host without E2E_ALLOW_REMOTE=1');
  process.exit(1);
}

const RUN_ID = `e2e${Date.now()}`;
const ITEM_ID = `item-${RUN_ID}`;
const CUSTOMER_ID = `cust-${RUN_ID}`;
const INVOICE_1_ID = `inv-${RUN_ID}-a`;
const INVOICE_2_ID = `inv-${RUN_ID}-b`;
const INVOICE_3_ID = `inv-${RUN_ID}-c`;

let saCookie = '';
let passed = 0;
let failed = 0;

function assert(condition, name, details = '') {
  if (condition) {
    console.log(`  PASS: ${name}`);
    passed++;
  } else {
    console.error(`  FAIL: ${name}${details ? ` (${details})` : ''}`);
    failed++;
  }
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (saCookie) headers.Cookie = saCookie;

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    redirect: 'manual',
  });

  const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const saToken = setCookies
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('homeseva_sa_token='));
  if (saToken) saCookie = saToken;

  let json = null;
  const text = await res.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

async function action(name, payload) {
  const res = await api('/api/crockery-rental/sync', {
    method: 'POST',
    body: { action: name, payload },
  });
  if (res.status !== 200 || !res.json?.success) {
    throw new Error(`${name} failed: HTTP ${res.status} ${res.json?.error || res.text.slice(0, 200)}`);
  }
  return res.json;
}

function makeInvoice(overrides) {
  return {
    id: INVOICE_1_ID,
    firm: 'someshwar',
    invoice_number: `E2E-${RUN_ID}-A`,
    financial_year: '2026-27',
    booking_id: `direct-${RUN_ID}`,
    booking_number: 'DIRECT',
    customer_name: `E2E QA ${RUN_ID}`,
    customer_phone: '9000000000',
    customer_address: 'E2E Test Address',
    delivery_date: '2026-12-11',
    return_date: '2026-12-12',
    event_date: '2026-12-11',
    rent_days: 1,
    rent_amount: 1200,
    transport_charge: 0,
    damage_amount: 0,
    late_fee: 0,
    discount: 0,
    round_off: 0,
    tax_amount: 0,
    tax_rate: 0,
    total_amount: 0,
    advance_paid: 0,
    balance_due: 0,
    status: 'final',
    issued_at: new Date().toISOString(),
    issued_by: 'E2E Test',
    lines: [],
    ...overrides,
  };
}

async function cleanup() {
  const errors = [];
  for (const id of [INVOICE_1_ID, INVOICE_2_ID, INVOICE_3_ID]) {
    try {
      await action('delete_invoice', { id });
    } catch (err) {
      errors.push(String(err.message || err));
    }
  }
  try {
    await action('delete_customer', { id: CUSTOMER_ID });
  } catch (err) {
    // Customer may not have been created yet.
  }
  try {
    await action('delete_item', { id: ITEM_ID });
  } catch (err) {
    // Item may not have been created yet.
  }
  return errors;
}

async function verifyCleanup() {
  const res = await api('/api/crockery-rental/sync');
  if (res.status !== 200 || !res.json?.success) {
    throw new Error(`Cleanup verification GET failed: HTTP ${res.status}`);
  }
  const data = res.json.data;
  const leftovers = [];
  if ((data.items || []).some((it) => it.id === ITEM_ID)) leftovers.push('item');
  if ((data.customers || []).some((c) => c.id === CUSTOMER_ID)) leftovers.push('customer');
  if ((data.invoices || []).some((i) => i.id.startsWith(`inv-${RUN_ID}`))) leftovers.push('invoice');
  return leftovers;
}

async function main() {
  console.log('\n======================================================');
  console.log('  CROCKERY INVOICE ITEM-WISE BREAKAGE E2E');
  console.log(`  Target: ${BASE_URL}`);
  console.log(`  Run ID: ${RUN_ID}`);
  console.log('======================================================\n');

  // 1. Super admin login
  const username = process.env.SUPER_ADMIN_USERNAME || '';
  const password = process.env.SUPER_ADMIN_PASSWORD || '';
  const pin4 = process.env.SUPER_ADMIN_PIN4 || '';
  const pin8 = process.env.SUPER_ADMIN_PIN8 || '';
  if (!username || !password || !pin4 || !pin8) {
    throw new Error('SUPER_ADMIN_USERNAME / PASSWORD / PIN4 / PIN8 env vars are required.');
  }

  const login = await api('/api/auth/super-admin/login', {
    method: 'POST',
    body: { username, password, pin4, pin8 },
  });
  assert(login.status === 200 && login.json?.success === true, 'Super admin login succeeds');
  assert(!!saCookie, 'Super admin session cookie received');
  if (!saCookie) throw new Error('No super admin session cookie; aborting.');

  // 2. Seed item + customer through the real sync API
  const item = {
    id: ITEM_ID,
    name: `E2E Plate ${RUN_ID}`,
    category: 'plates',
    pack_size: 1,
    rent_per_day: 12,
    rent_basis: 'per_day',
    replacement_cost: 150,
    total_quantity: 100,
    in_godown: 100,
    out_on_rent: 0,
    in_cleaning: 0,
    written_off: 0,
    active: true,
  };
  const itemRes = await action('upsert_item', item);
  assert(itemRes.item?.id === ITEM_ID, 'Test item persisted');

  const customer = {
    id: CUSTOMER_ID,
    name: `E2E QA ${RUN_ID}`,
    phone: '9000000000',
    address: 'E2E Test Address',
    tag: 'regular',
  };
  const custRes = await action('upsert_customer', customer);
  assert(custRes.customer?.id === CUSTOMER_ID, 'Test customer persisted (inline-add / auto-save path)');

  // 3. Manual-invoice shape: item-wise breakage lines, no waiver
  const invoice1 = makeInvoice({
    id: INVOICE_1_ID,
    invoice_number: `E2E-${RUN_ID}-A`,
    damage_amount: 1700,
    total_amount: 2900,
    balance_due: 2900,
    lines: [
      {
        id: `line-${RUN_ID}-rent`,
        description: `E2E Plate ${RUN_ID}`,
        hsn_sac: '997311',
        quantity: 100,
        rate: 12,
        per: 'Nos',
        days: 1,
        amount: 1200,
        type: 'rent',
      },
      {
        id: `line-${RUN_ID}-broken`,
        description: `Breakage (Broken) - E2E Plate ${RUN_ID}`,
        hsn_sac: '997319',
        quantity: 4,
        rate: 150,
        per: 'Nos',
        days: 1,
        amount: 600,
        type: 'damage',
      },
      {
        id: `line-${RUN_ID}-chipped`,
        description: `Breakage (Chipped) - E2E Glass ${RUN_ID}`,
        hsn_sac: '997319',
        quantity: 3,
        rate: 100,
        per: 'Nos',
        days: 1,
        amount: 300,
        type: 'damage',
      },
      {
        id: `line-${RUN_ID}-missing`,
        description: `Missing Item - E2E Bowl ${RUN_ID}`,
        hsn_sac: '997319',
        quantity: 2,
        rate: 400,
        per: 'Nos',
        days: 1,
        amount: 800,
        type: 'damage',
      },
    ],
  });
  await action('upsert_invoice', invoice1);
  assert(true, 'Item-wise breakage invoice persisted');

  // 4. Return-flow shape: item lines + partial-waiver negative line
  const invoice2 = makeInvoice({
    id: INVOICE_2_ID,
    invoice_number: `E2E-${RUN_ID}-B`,
    damage_amount: 800,
    total_amount: 800,
    balance_due: 800,
    lines: [
      {
        id: `line-${RUN_ID}-r-broken`,
        description: `Breakage (Broken) - E2E Plate ${RUN_ID}`,
        hsn_sac: '997319',
        quantity: 4,
        rate: 150,
        per: 'Nos',
        days: 1,
        amount: 600,
        type: 'damage',
      },
      {
        id: `line-${RUN_ID}-r-chipped`,
        description: `Breakage (Chipped) - E2E Glass ${RUN_ID}`,
        hsn_sac: '997319',
        quantity: 3,
        rate: 100,
        per: 'Nos',
        days: 1,
        amount: 300,
        type: 'damage',
      },
      {
        id: `line-${RUN_ID}-r-waiver`,
        description: 'Breakage / Damage Waiver',
        hsn_sac: '997319',
        quantity: 1,
        rate: -100,
        per: 'Ls',
        days: 1,
        amount: -100,
        type: 'damage',
      },
    ],
  });
  await action('upsert_invoice', invoice2);
  assert(true, 'Return-flow invoice with waiver line persisted');

  // 5. Re-upsert must replace lines, not duplicate them
  await action('upsert_invoice', {
    ...invoice1,
    damage_amount: 600,
    total_amount: 1800,
    balance_due: 1800,
    lines: invoice1.lines.slice(0, 2),
  });
  assert(true, 'Invoice re-upsert accepted');

  // 6. Read back and verify exact persistence
  const sync = await api('/api/crockery-rental/sync');
  assert(sync.status === 200 && sync.json?.success === true, 'Workspace sync GET succeeds');
  const data = sync.json?.data || {};
  const savedItem = (data.items || []).find((it) => it.id === ITEM_ID);
  const savedCustomer = (data.customers || []).find((c) => c.id === CUSTOMER_ID);
  const savedInv1 = (data.invoices || []).find((i) => i.id === INVOICE_1_ID);
  const savedInv2 = (data.invoices || []).find((i) => i.id === INVOICE_2_ID);

  assert(!!savedItem && savedItem.replacement_cost === 150, 'Saved item replacement cost is correct');
  assert(!!savedCustomer && savedCustomer.name === customer.name, 'Saved customer is correct');
  assert(!!savedInv1 && !!savedInv2, 'Both test invoices are readable');

  const inv1Lines = savedInv1?.lines || [];
  const inv1Damage = inv1Lines.filter((l) => l.type === 'damage');
  assert(inv1Lines.length === 2 && inv1Damage.length === 1, 'Re-upsert replaced old lines without duplicates', `lines=${inv1Lines.length}`);
  assert(inv1Damage[0]?.description.includes('Broken'), 'Broken line description persisted');
  assert(inv1Damage[0]?.quantity === 4 && Number(inv1Damage[0]?.rate) === 150, 'Broken line qty/rate persisted');
  assert(Number(inv1Damage[0]?.amount) === 600, 'Broken line amount persisted');
  assert(Number(savedInv1?.damage_amount) === 600, 'Invoice damage_amount persisted', `got ${savedInv1?.damage_amount}`);

  const inv2Lines = savedInv2?.lines || [];
  const waiver = inv2Lines.find((l) => l.description.includes('Waiver'));
  const net = inv2Lines.reduce((sum, l) => sum + Number(l.amount || 0), 0);
  assert(inv2Lines.length === 3, 'Return-flow invoice keeps 3 item-wise lines', `lines=${inv2Lines.length}`);
  assert(!!waiver && Number(waiver.amount) === -100, 'Negative waiver line persisted');
  assert(net === 800, 'Return-flow line total matches net damage', `sum=${net}`);
  assert(Number(savedInv2?.damage_amount) === 800, 'Return-flow damage_amount is the net amount');

  console.log(`\nResults so far: ${passed} passed, ${failed} failed\n`);
}

let cleanupErrors = [];
try {
  await main();
} catch (err) {
  console.error(`\nFATAL: ${err?.message || err}`);
  failed++;
} finally {
  console.log('--- Cleanup ---');
  try {
    cleanupErrors = await cleanup();
  } catch (err) {
    cleanupErrors.push(String(err?.message || err));
  }
  try {
    const leftovers = await verifyCleanup();
    if (leftovers.length > 0) {
      console.error(`  FAIL: leftover test data: ${leftovers.join(', ')}`);
      failed++;
    } else {
      console.log('  PASS: all test data removed');
      passed++;
    }
  } catch (err) {
    console.error(`  FAIL: cleanup verification error: ${err?.message || err}`);
    failed++;
  }
  if (cleanupErrors.length > 0) {
    console.error(`  Cleanup warnings: ${cleanupErrors.join(' | ')}`);
  }
  console.log(`\nFinal: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
