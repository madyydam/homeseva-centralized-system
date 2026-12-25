import type { Booking, BusinessProfile, Customer, Invoice, InvoiceFirm, Payment } from './types';

function getFirmLabel(firm?: InvoiceFirm): string {
  return firm === 'homeseva' ? 'Homeseva' : 'Someshwar Enterprises';
}

export type LedgerEntryType =
  | 'SALES_INVOICE'
  | 'RECEIPT'
  | 'BOOKING_ADVANCE'
  | 'BILL_ADJUSTMENT'
  | 'REFUND';

export type LedgerPeriodPreset = 'all' | 'this_fy' | 'this_month' | 'last_30' | 'last_90' | 'custom';

export type LedgerTypeFilter = 'all' | 'invoices' | 'receipts' | 'refunds';

export type AgingBucket = '0-30' | '31-60' | '61-90' | '90+';

export interface CustomerLedgerEntry {
  id: string;
  date: string; // YYYY-MM-DD or ISO
  dateKey: string; // YYYY-MM-DD
  timestampMs: number;
  sortOrder: number;
  vchType: LedgerEntryType;
  vchLabel: string;
  vchNo: string;
  particulars: string;
  subParticulars: string;
  debit: number;
  credit: number;
  runningBalance: number; // positive = Dr (receivable), negative = Cr (advance/credit)
  balanceType: 'Dr' | 'Cr' | '';
  method?: Payment['method'] | undefined;
  reference?: string | undefined;
  invoice?: Invoice | undefined;
  bookingId?: string | undefined;
  bookingNumber?: string | undefined;
  firm?: InvoiceFirm | undefined;
  status?: string | undefined;
  searchText?: string | undefined;
}

export interface BillWiseSummary {
  invoice: Invoice;
  dateKey: string;
  ageDays: number;
  billedAmount: number;
  settledAmount: number;
  balanceDue: number;
  agingBucket: AgingBucket;
  isOverdue: boolean;
}

export interface CustomerLedgerSummary {
  openingBalance: number;
  openingType: 'Dr' | 'Cr' | '';
  periodDebit: number;
  periodCredit: number;
  closingBalance: number;
  closingType: 'Dr' | 'Cr' | '';
  allTimeBilled: number;
  allTimeReceived: number;
  allTimeRefunded: number;
  allTimeNetBalance: number;
  allTimeClosingType: 'Dr' | 'Cr' | '';
  invoiceCount: number;
  paidInvoiceCount: number;
  unpaidInvoiceCount: number;
  overdueInvoiceCount: number;
  unbilledBookingsCount: number;
  totalBrokenOrMissing: number;
  agingTotals: Record<AgingBucket, number>;
}

export interface CustomerLedgerStatement {
  entries: CustomerLedgerEntry[];
  allEntriesCount: number;
  billWise: BillWiseSummary[];
  unbilledBookings: Booking[];
  summary: CustomerLedgerSummary;
}

function normStr(val?: string | null): string {
  return (val || '').trim().toLowerCase();
}

function roundMoney(n: number): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 100) / 100;
  return Math.abs(rounded) < 0.005 ? 0 : rounded;
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86400000;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getLocalDateKey(referenceDate: Date = new Date()): string {
  const yyyy = referenceDate.getFullYear();
  const mm = String(referenceDate.getMonth() + 1).padStart(2, '0');
  const dd = String(referenceDate.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function toDateKey(raw?: string | null): string {
  if (!raw) return '1970-01-01';
  const trimmed = raw.trim();

  // Pure calendar date strings ('YYYY-MM-DD') stay exact without TZ shift
  const pureDateMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  if (pureDateMatch?.[1]) return pureDateMatch[1];

  const dmyMatch = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/.exec(trimmed);
  if (dmyMatch) {
    const dd = dmyMatch[1]!.padStart(2, '0');
    const mm = dmyMatch[2]!.padStart(2, '0');
    const yyyy = dmyMatch[3]!.length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3]!;
    return `${yyyy}-${mm}-${dd}`;
  }

  // Full ISO timestamps (e.g. from toISOString()) convert deterministically to IST calendar date
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const ist = new Date(parsed.getTime() + IST_OFFSET_MS);
    const yyyy = ist.getUTCFullYear();
    const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(ist.getUTCDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  const prefixMatch = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  if (prefixMatch?.[1]) return prefixMatch[1];

  return '1970-01-01';
}

export function toTimestampMs(raw?: string | null): number {
  if (!raw) return 0;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed.getTime();
  const key = toDateKey(raw);
  const fallback = new Date(`${key}T00:00:00Z`);
  return Number.isNaN(fallback.getTime()) ? 0 : fallback.getTime();
}

function dateKeyToUtcMidnightMs(key: string): number {
  const parts = key.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!y || !m || !d) return 0;
  return Date.UTC(y, m - 1, d);
}

export function formatLedgerDate(raw?: string | null): string {
  const key = toDateKey(raw);
  const parts = key.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!y || !m || !d) return raw || '-';
  return `${String(d).padStart(2, '0')} ${SHORT_MONTHS[m - 1] || ''} ${y}`;
}

export function getBalanceType(amount: number): 'Dr' | 'Cr' | '' {
  const rounded = roundMoney(amount);
  if (rounded > 0.005) return 'Dr';
  if (rounded < -0.005) return 'Cr';
  return '';
}

export function formatTallyBalance(amount: number): string {
  const rounded = roundMoney(amount);
  const abs = Math.abs(rounded);
  const absFormatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  });
  const suffix = getBalanceType(rounded);
  return suffix ? `₹${absFormatted} ${suffix}` : '₹0 (Settled)';
}

export function formatCurrencyINR(amount: number): string {
  const abs = Math.abs(roundMoney(amount));
  return `₹${abs.toLocaleString('en-IN', {
    minimumFractionDigits: abs % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function getDateRangeForPreset(
  preset: LedgerPeriodPreset,
  referenceDate: Date = new Date()
): { fromDate: string; toDate: string } {
  if (preset === 'all' || preset === 'custom') {
    return { fromDate: '', toDate: '' };
  }

  const yyyy = referenceDate.getFullYear();
  const mm = referenceDate.getMonth() + 1;
  const todayStr = getLocalDateKey(referenceDate);

  if (preset === 'this_month') {
    return {
      fromDate: `${yyyy}-${String(mm).padStart(2, '0')}-01`,
      toDate: todayStr,
    };
  }

  if (preset === 'this_fy') {
    // Indian Financial Year: April 1 to March 31
    const fyStartYear = mm >= 4 ? yyyy : yyyy - 1;
    return {
      fromDate: `${fyStartYear}-04-01`,
      toDate: todayStr,
    };
  }

  const daysBack = preset === 'last_30' ? 29 : 89;
  const start = new Date(referenceDate);
  start.setDate(start.getDate() - daysBack);
  return {
    fromDate: getLocalDateKey(start),
    toDate: todayStr,
  };
}

function getAgingBucket(ageDays: number): AgingBucket {
  if (ageDays <= 30) return '0-30';
  if (ageDays <= 60) return '31-60';
  if (ageDays <= 90) return '61-90';
  return '90+';
}

function doesPaymentBelongToInvoice(p: Payment, inv: Invoice): boolean {
  if (p.direction === 'refund') return false;
  if (p.invoice_id && p.invoice_id === inv.id) return true;
  if (p.booking_id && inv.booking_id && p.booking_id === inv.booking_id) {
    return true;
  }
  const pRef = normStr(p.booking_number);
  if (pRef && pRef === normStr(inv.invoice_number)) return true;
  if (
    pRef &&
    inv.booking_number &&
    pRef === normStr(inv.booking_number) &&
    pRef !== 'direct' &&
    pRef !== 'on-account'
  ) {
    return true;
  }
  return false;
}

export function filterLedgerEntries(
  entries: CustomerLedgerEntry[],
  typeFilter: LedgerTypeFilter = 'all',
  search: string = ''
): CustomerLedgerEntry[] {
  const q = normStr(search);
  if (typeFilter === 'all' && !q) return entries;

  return entries.filter((row) => {
    const matchType =
      typeFilter === 'all' ||
      (typeFilter === 'invoices' && (row.vchType === 'SALES_INVOICE' || row.vchType === 'BILL_ADJUSTMENT')) ||
      (typeFilter === 'receipts' && (row.vchType === 'RECEIPT' || row.vchType === 'BOOKING_ADVANCE')) ||
      (typeFilter === 'refunds' && row.vchType === 'REFUND');

    if (!matchType) return false;
    if (!q) return true;

    const hay =
      row.searchText ??
      `${row.vchNo} ${row.particulars} ${row.subParticulars} ${row.vchLabel} ${row.method || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

export function buildCustomerLedgerStatement(params: {
  customer: Customer;
  invoices: Invoice[];
  payments: Payment[];
  bookings: Booking[];
  fromDate?: string | undefined;
  toDate?: string | undefined;
  typeFilter?: LedgerTypeFilter | undefined;
  search?: string | undefined;
  referenceDate?: Date | undefined;
}): CustomerLedgerStatement {
  const {
    customer,
    invoices,
    payments,
    bookings,
    fromDate = '',
    toDate = '',
    typeFilter = 'all',
    search = '',
    referenceDate = new Date(),
  } = params;

  const custNorm = normStr(customer.name);
  const custInvoices = invoices.filter((inv) => {
    if (inv.customer_id && customer.id) {
      return inv.customer_id === customer.id;
    }
    return normStr(inv.customer_name) === custNorm;
  });
  const custPayments = payments.filter(
    (p) => (p.customer_id && p.customer_id === customer.id) || normStr(p.customer_name) === custNorm
  );
  const custBookings = bookings.filter(
    (b) => b.customer_id === customer.id || normStr(b.customer_name) === custNorm
  );

  // Track remaining unallocated payment amounts so multi-invoice bookings & ON-ACCOUNT payments never double-count
  const remainingPaymentById = new Map<string, number>();
  for (const p of custPayments) {
    if (p.direction !== 'refund' && (p.amount || 0) > 0) {
      remainingPaymentById.set(p.id, roundMoney(p.amount));
    }
  }

  const rawEntries: Omit<CustomerLedgerEntry, 'runningBalance' | 'balanceType'>[] = [];
  const invoiceGaps: { inv: Invoice; dateKey: string; ts: number; firmLabel: string; gap: number }[] = [];

  for (const inv of custInvoices) {
    const firmLabel = getFirmLabel(inv.firm || 'someshwar');
    const dateKey = toDateKey(inv.issued_at);
    const ts = toTimestampMs(inv.issued_at);
    const particulars = `To Sales A/c — ${firmLabel}`;
    const subParts: string[] = [];
    if (inv.booking_number) subParts.push(`Booking: #${inv.booking_number}`);
    if (inv.event_date) subParts.push(`Event: ${inv.event_date}`);
    if (inv.rent_days) subParts.push(`${inv.rent_days}d rental`);
    if (inv.tax_amount > 0) subParts.push(`GST ₹${Math.round(inv.tax_amount).toLocaleString('en-IN')}`);
    const subParticulars = subParts.join(' • ') || 'Crockery Rental Bill';

    rawEntries.push({
      id: `inv-${inv.id}`,
      date: inv.issued_at,
      dateKey,
      timestampMs: ts,
      sortOrder: 1,
      vchType: 'SALES_INVOICE',
      vchLabel: 'Sales Invoice',
      vchNo: inv.invoice_number,
      particulars,
      subParticulars,
      debit: roundMoney(inv.total_amount),
      credit: 0,
      invoice: inv,
      bookingId: inv.booking_id || undefined,
      bookingNumber: inv.booking_number || undefined,
      firm: inv.firm || 'someshwar',
      status: inv.status,
      searchText: `${inv.invoice_number} ${particulars} ${subParticulars} sales invoice`.toLowerCase(),
    });

    const recordedPaidOnInv = Math.max(0, roundMoney((inv.total_amount || 0) - (inv.balance_due || 0)));
    let remainingInvGap = recordedPaidOnInv;

    // Pass 1a: Exact invoice_id or invoice_number matches first
    for (const p of custPayments) {
      if (remainingInvGap <= 0) break;
      const avail = remainingPaymentById.get(p.id) || 0;
      if (avail <= 0) continue;
      const isExactInvoiceMatch =
        (p.invoice_id && p.invoice_id === inv.id) ||
        (normStr(p.booking_number) !== '' && normStr(p.booking_number) === normStr(inv.invoice_number));
      if (isExactInvoiceMatch) {
        const take = Math.min(remainingInvGap, avail);
        remainingInvGap = roundMoney(remainingInvGap - take);
        remainingPaymentById.set(p.id, roundMoney(avail - take));
      }
    }

    // Pass 1b: Booking-level matches up to remaining invoice settled gap
    for (const p of custPayments) {
      if (remainingInvGap <= 0) break;
      const avail = remainingPaymentById.get(p.id) || 0;
      if (avail <= 0) continue;
      if (doesPaymentBelongToInvoice(p, inv)) {
        const take = Math.min(remainingInvGap, avail);
        remainingInvGap = roundMoney(remainingInvGap - take);
        remainingPaymentById.set(p.id, roundMoney(avail - take));
      }
    }

    if (remainingInvGap > 0.5) {
      invoiceGaps.push({ inv, dateKey, ts, firmLabel, gap: remainingInvGap });
    }
  }

  // Pass 2: Absorb remaining invoice settled gaps using unlinked/ON-ACCOUNT or leftover received payments
  let unlinkedReceivedPool = 0;
  for (const avail of remainingPaymentById.values()) {
    if (avail > 0) {
      unlinkedReceivedPool = roundMoney(unlinkedReceivedPool + avail);
    }
  }

  invoiceGaps.sort((a, b) => (a.dateKey !== b.dateKey ? (a.dateKey < b.dateKey ? -1 : 1) : a.ts - b.ts));

  // Pass 3: Only emit Bill Adjustment for historical/inline advances with no Payment voucher anywhere
  for (const item of invoiceGaps) {
    const absorbed = Math.min(item.gap, unlinkedReceivedPool);
    unlinkedReceivedPool = roundMoney(unlinkedReceivedPool - absorbed);
    const residualAdjustment = roundMoney(item.gap - absorbed);

    if (residualAdjustment > 0.5) {
      const particulars = `By Advance / Settlement on Bill #${item.inv.invoice_number}`;
      const subParticulars =
        item.inv.advance_paid > 0
          ? `Advance recorded in bill (${item.firmLabel})`
          : `Settled balance recorded on invoice`;

      rawEntries.push({
        id: `inv-adj-${item.inv.id}`,
        date: item.inv.issued_at,
        dateKey: item.dateKey,
        timestampMs: item.ts + 1,
        sortOrder: 2,
        vchType: 'BILL_ADJUSTMENT',
        vchLabel: 'Advance / Adj.',
        vchNo: item.inv.invoice_number,
        particulars,
        subParticulars,
        debit: 0,
        credit: residualAdjustment,
        invoice: item.inv,
        bookingId: item.inv.booking_id || undefined,
        bookingNumber: item.inv.booking_number || undefined,
        firm: item.inv.firm || 'someshwar',
        status: item.inv.status,
        searchText: `${item.inv.invoice_number} ${particulars} ${subParticulars} advance adj.`.toLowerCase(),
      });
    }
  }

  for (const p of custPayments) {
    const dateKey = toDateKey(p.date);
    const ts = toTimestampMs(p.date);
    const isRefund = p.direction === 'refund';
    const isAdvance = !isRefund && normStr(p.notes).includes('advance');
    const vchType: LedgerEntryType = isRefund
      ? 'REFUND'
      : isAdvance
      ? 'BOOKING_ADVANCE'
      : 'RECEIPT';

    const vchLabel = isRefund ? 'Refund' : isAdvance ? 'Advance' : 'Receipt';
    const refLabel =
      p.reference ||
      (p.booking_number && p.booking_number !== 'DIRECT' && p.booking_number !== 'ON-ACCOUNT'
        ? p.booking_number
        : vchLabel.toUpperCase());

    const subParts: string[] = [];
    if (p.booking_number && p.booking_number !== 'DIRECT') subParts.push(`Ref: #${p.booking_number}`);
    if (p.reference) subParts.push(`Txn: ${p.reference}`);
    if (p.notes) subParts.push(p.notes);

    const particulars = isRefund ? `To Refund Paid — ${p.method}` : `By ${p.method} Receipt`;
    const subParticulars = subParts.join(' • ') || (isRefund ? 'Deposit / balance refund' : 'Payment received');

    rawEntries.push({
      id: `pay-${p.id}`,
      date: p.date,
      dateKey,
      timestampMs: ts,
      sortOrder: isRefund ? 3 : 2,
      vchType,
      vchLabel,
      vchNo: refLabel,
      particulars,
      subParticulars,
      debit: isRefund ? roundMoney(p.amount) : 0,
      credit: isRefund ? 0 : roundMoney(p.amount),
      method: p.method,
      reference: p.reference,
      bookingId: p.booking_id || undefined,
      bookingNumber: p.booking_number || undefined,
      searchText: `${refLabel} ${particulars} ${subParticulars} ${vchLabel} ${p.method || ''}`.toLowerCase(),
    });
  }

  // Chronological ascending sort (oldest first, matching Tally Party Statement)
  rawEntries.sort((a, b) => {
    if (a.dateKey !== b.dateKey) return a.dateKey < b.dateKey ? -1 : 1;
    if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id.localeCompare(b.id);
  });

  // Compute all-time running balance and opening balance prior to fromDate
  let openingBalance = 0;
  let allTimeBilled = 0;
  let allTimeReceived = 0;
  let allTimeRefunded = 0;

  const periodEntriesRaw: Omit<CustomerLedgerEntry, 'runningBalance' | 'balanceType'>[] = [];

  for (const row of rawEntries) {
    if (row.vchType === 'SALES_INVOICE') {
      allTimeBilled = roundMoney(allTimeBilled + row.debit);
    } else if (row.vchType === 'REFUND') {
      allTimeRefunded = roundMoney(allTimeRefunded + row.debit);
    } else {
      allTimeReceived = roundMoney(allTimeReceived + row.credit);
    }

    if (fromDate && row.dateKey < fromDate) {
      openingBalance = roundMoney(openingBalance + row.debit - row.credit);
      continue;
    }
    if (toDate && row.dateKey > toDate) {
      continue;
    }

    periodEntriesRaw.push(row);
  }

  // Compute running balance chronologically across period entries before UI view filtering
  let running = openingBalance;
  const periodEntriesWithBalance: CustomerLedgerEntry[] = [];
  let periodDebit = 0;
  let periodCredit = 0;

  for (const row of periodEntriesRaw) {
    running = roundMoney(running + row.debit - row.credit);
    periodDebit = roundMoney(periodDebit + row.debit);
    periodCredit = roundMoney(periodCredit + row.credit);

    periodEntriesWithBalance.push({
      ...row,
      runningBalance: running,
      balanceType: getBalanceType(running),
    });
  }

  const filteredEntries = filterLedgerEntries(periodEntriesWithBalance, typeFilter, search);
  const allTimeNetBalance = roundMoney(allTimeBilled + allTimeRefunded - allTimeReceived);

  // Bill-wise Aging & Unpaid Summary using DST-proof UTC calendar date diff
  const todayUtcMs = Date.UTC(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const agingTotals: Record<AgingBucket, number> = {
    '0-30': 0,
    '31-60': 0,
    '61-90': 0,
    '90+': 0,
  };

  let paidInvoiceCount = 0;
  let unpaidInvoiceCount = 0;
  let overdueInvoiceCount = 0;

  const billWise: BillWiseSummary[] = custInvoices
    .map((inv) => {
      const dateKey = toDateKey(inv.issued_at);
      const billUtcMs = dateKeyToUtcMidnightMs(dateKey);
      const ageDays = Math.max(0, Math.floor((todayUtcMs - billUtcMs) / DAY_MS));
      const billedAmount = roundMoney(inv.total_amount);
      const balanceDue = Math.max(0, roundMoney(inv.balance_due));
      const settledAmount = Math.max(0, roundMoney(billedAmount - balanceDue));
      const agingBucket = getAgingBucket(ageDays);
      const isOverdue = balanceDue > 0 && ageDays > 30;

      if (balanceDue > 0) {
        unpaidInvoiceCount++;
        agingTotals[agingBucket] = roundMoney(agingTotals[agingBucket] + balanceDue);
        if (isOverdue) overdueInvoiceCount++;
      } else {
        paidInvoiceCount++;
      }

      return {
        invoice: inv,
        dateKey,
        ageDays,
        billedAmount,
        settledAmount,
        balanceDue,
        agingBucket,
        isOverdue,
      };
    })
    .sort((a, b) => (a.dateKey !== b.dateKey ? (a.dateKey > b.dateKey ? -1 : 1) : 0));

  // Unbilled bookings & damages
  const invoicedBookingIds = new Set(custInvoices.map((i) => i.booking_id).filter(Boolean));
  const invoicedBookingNums = new Set(custInvoices.map((i) => normStr(i.booking_number)).filter(Boolean));

  const unbilledBookings = custBookings.filter(
    (b) =>
      b.status !== 'Cancelled' &&
      !invoicedBookingIds.has(b.id) &&
      !invoicedBookingNums.has(normStr(b.booking_number))
  );

  let totalBrokenOrMissing = 0;
  for (const b of custBookings) {
    for (const item of b.items) {
      totalBrokenOrMissing += (item.returned_broken || 0) + (item.returned_missing || 0);
    }
  }

  return {
    entries: filteredEntries,
    allEntriesCount: periodEntriesRaw.length,
    billWise,
    unbilledBookings,
    summary: {
      openingBalance,
      openingType: getBalanceType(openingBalance),
      periodDebit,
      periodCredit,
      closingBalance: running,
      closingType: getBalanceType(running),
      allTimeBilled,
      allTimeReceived,
      allTimeRefunded,
      allTimeNetBalance,
      allTimeClosingType: getBalanceType(allTimeNetBalance),
      invoiceCount: custInvoices.length,
      paidInvoiceCount,
      unpaidInvoiceCount,
      overdueInvoiceCount,
      unbilledBookingsCount: unbilledBookings.length,
      totalBrokenOrMissing,
      agingTotals,
    },
  };
}

export function buildLedgerExportRows(
  statement: CustomerLedgerStatement,
  customer: Customer,
  periodLabel: string
): Record<string, string | number>[] {
  const rows: Record<string, string | number>[] = [];
  const { summary, entries } = statement;

  rows.push({
    Date: '',
    Particulars: `Opening Balance b/f (${customer.name} • ${periodLabel})`,
    'Vch Type': 'Opening',
    'Vch / Ref No': '-',
    'Debit (₹)': summary.openingBalance > 0 ? summary.openingBalance : 0,
    'Credit (₹)': summary.openingBalance < 0 ? Math.abs(summary.openingBalance) : 0,
    'Balance (₹)': formatTallyBalance(summary.openingBalance),
  });

  for (const e of entries) {
    rows.push({
      Date: formatLedgerDate(e.date),
      Particulars: `${e.particulars}${e.subParticulars ? ` (${e.subParticulars})` : ''}`,
      'Vch Type': e.vchLabel,
      'Vch / Ref No': e.vchNo,
      'Debit (₹)': e.debit,
      'Credit (₹)': e.credit,
      'Balance (₹)': formatTallyBalance(e.runningBalance),
    });
  }

  rows.push({
    Date: '',
    Particulars: 'Closing Balance c/f (Period Totals)',
    'Vch Type': 'Closing',
    'Vch / Ref No': '-',
    'Debit (₹)': summary.periodDebit,
    'Credit (₹)': summary.periodCredit,
    'Balance (₹)': formatTallyBalance(summary.closingBalance),
  });

  return rows;
}

export function buildLedgerCsvContent(
  statement: CustomerLedgerStatement,
  customer: Customer,
  periodLabel: string
): string {
  const rows = buildLedgerExportRows(statement, customer, periodLabel);
  const headers = ['Date', 'Particulars', 'Vch Type', 'Vch / Ref No', 'Debit (₹)', 'Credit (₹)', 'Balance (₹)'];
  const escapeCell = (v: string | number) => {
    let str = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h] ?? '')).join(',')),
  ];
  // UTF-8 BOM for proper Rupee sign rendering in Excel CSV open
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildLedgerWhatsAppText(
  customer: Customer,
  profile: BusinessProfile,
  statement: CustomerLedgerStatement
): string {
  const { summary, billWise } = statement;
  const unpaid = billWise.filter((b) => b.balanceDue > 0).slice(0, 5);

  const lines: string[] = [
    `Dear *${customer.name}*,`,
    ``,
    `Here is your account ledger summary with *${profile.name}*:`,
    `• *Total Billed (Dr):* ${formatCurrencyINR(summary.allTimeBilled)}`,
    `• *Total Received (Cr):* ${formatCurrencyINR(summary.allTimeReceived)}`,
    `• *Net Closing Balance:* *${formatTallyBalance(summary.allTimeNetBalance)}*`,
  ];

  if (unpaid.length > 0) {
    lines.push(``);
    lines.push(`*Pending Bills (${summary.unpaidInvoiceCount}):*`);
    for (const b of unpaid) {
      lines.push(`- #${b.invoice.invoice_number} (${formatLedgerDate(b.dateKey)}): Due ${formatCurrencyINR(b.balanceDue)}`);
    }
    if (summary.unpaidInvoiceCount > unpaid.length) {
      lines.push(`...and ${summary.unpaidInvoiceCount - unpaid.length} more pending bill(s).`);
    }
  }

  if (profile.upi_id) {
    lines.push(``);
    lines.push(`UPI ID for payment: *${profile.upi_id}*`);
  }

  lines.push(``);
  lines.push(`Thank you for your continued business!`);
  return lines.join('\n');
}

function escapeHtml(text?: string | number | null): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function applyPaymentToInvoices(
  invoices: Invoice[],
  payment: Pick<Payment, 'booking_id' | 'booking_number' | 'invoice_id' | 'customer_name' | 'amount' | 'direction'>
): { nextInvoices: Invoice[]; updatedInvoices: Invoice[] } {
  if (payment.direction !== 'received' || (payment.amount || 0) <= 0) {
    return { nextInvoices: invoices, updatedInvoices: [] };
  }

  const invoiceId = (payment.invoice_id || '').trim();
  const bookingId = (payment.booking_id || '').trim();
  const refNum = normStr(payment.booking_number);
  const custNorm = normStr(payment.customer_name);

  // Match precedence: 1. Exact invoice_id, 2. Exact invoice_number, 3. booking_id (prefer unpaid first)
  let exactInv = invoiceId ? invoices.find((i) => i.id === invoiceId) : undefined;
  if (!exactInv && refNum && refNum !== 'direct' && refNum !== 'on-account' && refNum !== 'refund') {
    exactInv = invoices.find((i) => normStr(i.invoice_number) === refNum);
  }
  if (!exactInv && bookingId) {
    exactInv =
      invoices.find((i) => i.booking_id === bookingId && (i.balance_due || 0) > 0) ||
      invoices.find((i) => i.booking_id === bookingId);
  }

  if (exactInv) {
    const due = Math.max(0, roundMoney(exactInv.balance_due || 0));
    const applied = Math.min(due, roundMoney(payment.amount));
    const nextBalance = Math.max(0, roundMoney(due - applied));
    const updated: Invoice = {
      ...exactInv,
      balance_due: nextBalance,
      status: nextBalance === 0 ? 'paid' : 'final',
    };
    const updatedList: Invoice[] = [updated];
    const allocationById = new Map<string, Invoice>([[updated.id, updated]]);

    // Cascade any excess overpayment FIFO across the customer's other unpaid bills (B56)
    let excess = roundMoney(payment.amount - applied);
    if (excess > 0 && custNorm) {
      const others = invoices
        .filter(
          (i) =>
            i.id !== exactInv!.id &&
            ((exactInv!.customer_id && i.customer_id === exactInv!.customer_id) ||
              normStr(i.customer_name) === custNorm) &&
            (i.balance_due || 0) > 0
        )
        .sort((a, b) => {
          const ka = toDateKey(a.issued_at);
          const kb = toDateKey(b.issued_at);
          return ka !== kb ? (ka < kb ? -1 : 1) : 0;
        });

      for (const other of others) {
        if (excess <= 0) break;
        const deduct = Math.min(other.balance_due, excess);
        const nb = Math.max(0, roundMoney(other.balance_due - deduct));
        excess = roundMoney(excess - deduct);
        const updOther: Invoice = {
          ...other,
          balance_due: nb,
          status: nb === 0 ? 'paid' : 'final',
        };
        allocationById.set(updOther.id, updOther);
        updatedList.push(updOther);
      }
    }

    return {
      nextInvoices: invoices.map((i) => allocationById.get(i.id) || i),
      updatedInvoices: updatedList,
    };
  }

  // On-account settlement: allocate FIFO across customer's unpaid invoices (oldest first)
  if (!custNorm) {
    return { nextInvoices: invoices, updatedInvoices: [] };
  }

  const unpaidIdsChronological = invoices
    .filter((i) => normStr(i.customer_name) === custNorm && (i.balance_due || 0) > 0)
    .sort((a, b) => {
      const ka = toDateKey(a.issued_at);
      const kb = toDateKey(b.issued_at);
      return ka !== kb ? (ka < kb ? -1 : 1) : 0;
    })
    .map((i) => i.id);

  if (unpaidIdsChronological.length === 0) {
    return { nextInvoices: invoices, updatedInvoices: [] };
  }

  let remaining = roundMoney(payment.amount);
  const allocationById = new Map<string, Invoice>();

  for (const invId of unpaidIdsChronological) {
    if (remaining <= 0) break;
    const inv = invoices.find((i) => i.id === invId);
    if (!inv || inv.balance_due <= 0) continue;
    const deduct = Math.min(inv.balance_due, remaining);
    const nextBalance = Math.max(0, roundMoney(inv.balance_due - deduct));
    remaining = roundMoney(remaining - deduct);
    allocationById.set(inv.id, {
      ...inv,
      balance_due: nextBalance,
      status: nextBalance === 0 ? 'paid' : 'final',
    });
  }

  if (allocationById.size === 0) {
    return { nextInvoices: invoices, updatedInvoices: [] };
  }

  return {
    nextInvoices: invoices.map((i) => allocationById.get(i.id) || i),
    updatedInvoices: Array.from(allocationById.values()),
  };
}

export function buildPrintableLedgerHtml(
  customer: Customer,
  profile: BusinessProfile,
  statement: CustomerLedgerStatement,
  periodLabel: string
): string {
  const { entries, summary } = statement;

  const entryRowsHtml = entries
    .map(
      (e) => `
      <tr>
        <td style="white-space:nowrap;">${escapeHtml(formatLedgerDate(e.date))}</td>
        <td>
          <div style="font-weight:600;color:#0f172a;">${escapeHtml(e.particulars)}</div>
          <div style="font-size:10px;color:#475569;">${escapeHtml(e.subParticulars)}</div>
        </td>
        <td>${escapeHtml(e.vchLabel)}</td>
        <td style="font-family:monospace;">${escapeHtml(e.vchNo)}</td>
        <td style="text-align:right;font-family:monospace;">${e.debit > 0 ? escapeHtml(formatCurrencyINR(e.debit)) : '-'}</td>
        <td style="text-align:right;font-family:monospace;">${e.credit > 0 ? escapeHtml(formatCurrencyINR(e.credit)) : '-'}</td>
        <td style="text-align:right;font-family:monospace;font-weight:700;">${escapeHtml(formatTallyBalance(e.runningBalance))}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Party Ledger - ${escapeHtml(customer.name)}</title>
  <style>
    @page { size: A4; margin: 12mm; }
    body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; color: #0f172a; margin: 0; padding: 16px; font-size: 12px; }
    .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; }
    .party-box { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; display: flex; justify-content: space-between; gap: 16px; }
    .summary-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px 10px; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .kpi-val { font-size: 14px; font-weight: 800; font-family: monospace; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f1f5f9; font-weight: 700; text-transform: uppercase; font-size: 10px; }
    .muted-row td { background: #f8fafc; font-weight: 700; }
    .footer-sign { display: flex; justify-content: space-between; margin-top: 28px; font-size: 11px; color: #475569; }
    @media print { .no-print { display: none !important; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <div style="font-size:18px;font-weight:900;text-transform:uppercase;">${escapeHtml(profile.name)}</div>
      <div style="font-size:11px;color:#475569;">${escapeHtml(profile.address)}</div>
      <div style="font-size:11px;color:#334155;">Phone: <strong>${escapeHtml(profile.phone)}</strong> | GSTIN: <strong>${escapeHtml(profile.gstin)}</strong></div>
    </div>
    <div style="text-align:right;">
      <div style="display:inline-block;background:#0f172a;color:#fff;padding:3px 8px;border-radius:4px;font-size:10px;font-weight:800;text-transform:uppercase;">PARTY LEDGER STATEMENT</div>
      <div style="margin-top:6px;font-size:11px;">Period: <strong>${escapeHtml(periodLabel)}</strong></div>
      <div style="font-size:10px;color:#64748b;">Generated: ${escapeHtml(new Date().toLocaleString('en-IN'))}</div>
    </div>
  </div>

  <div class="party-box">
    <div>
      <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;">Ledger Account (Party)</div>
      <div style="font-size:14px;font-weight:800;margin-top:2px;">${escapeHtml(customer.name)}</div>
      <div>${escapeHtml(customer.address || 'Address not specified')}</div>
    </div>
    <div style="text-align:right;">
      <div>Phone: <strong>${escapeHtml(customer.phone || 'N/A')}</strong></div>
      <div>GSTIN: <strong>${escapeHtml(customer.gstin || 'Unregistered')}</strong></div>
      <div>Category: <strong style="text-transform:uppercase;">${escapeHtml(customer.tag)}</strong></div>
    </div>
  </div>

  <div class="summary-grid">
    <div class="kpi"><div class="kpi-label">Opening Balance</div><div class="kpi-val">${escapeHtml(formatTallyBalance(summary.openingBalance))}</div></div>
    <div class="kpi"><div class="kpi-label">Period Billed (Dr)</div><div class="kpi-val">${escapeHtml(formatCurrencyINR(summary.periodDebit))}</div></div>
    <div class="kpi"><div class="kpi-label">Period Received (Cr)</div><div class="kpi-val">${escapeHtml(formatCurrencyINR(summary.periodCredit))}</div></div>
    <div class="kpi"><div class="kpi-label">Closing Balance</div><div class="kpi-val">${escapeHtml(formatTallyBalance(summary.closingBalance))}</div></div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Date</th>
        <th>Particulars</th>
        <th>Vch Type</th>
        <th>Vch / Ref No</th>
        <th style="text-align:right;">Debit (₹)</th>
        <th style="text-align:right;">Credit (₹)</th>
        <th style="text-align:right;">Balance</th>
      </tr>
    </thead>
    <tbody>
      <tr class="muted-row">
        <td>-</td>
        <td>Opening Balance b/f</td>
        <td>Opening</td>
        <td>-</td>
        <td style="text-align:right;font-family:monospace;">${summary.openingBalance > 0 ? escapeHtml(formatCurrencyINR(summary.openingBalance)) : '-'}</td>
        <td style="text-align:right;font-family:monospace;">${summary.openingBalance < 0 ? escapeHtml(formatCurrencyINR(Math.abs(summary.openingBalance))) : '-'}</td>
        <td style="text-align:right;font-family:monospace;">${escapeHtml(formatTallyBalance(summary.openingBalance))}</td>
      </tr>
      ${
        entryRowsHtml ||
        `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:18px;">No ledger transactions recorded in this period.</td></tr>`
      }
      <tr class="muted-row">
        <td>-</td>
        <td>Closing Balance c/f (Period Totals)</td>
        <td>Closing</td>
        <td>-</td>
        <td style="text-align:right;font-family:monospace;">${escapeHtml(formatCurrencyINR(summary.periodDebit))}</td>
        <td style="text-align:right;font-family:monospace;">${escapeHtml(formatCurrencyINR(summary.periodCredit))}</td>
        <td style="text-align:right;font-family:monospace;">${escapeHtml(formatTallyBalance(summary.closingBalance))}</td>
      </tr>
    </tbody>
  </table>

  <div class="footer-sign">
    <div>Subject to Pune Jurisdiction • Computer-generated Party Statement</div>
    <div style="border-top:1px solid #64748b;padding-top:4px;font-weight:700;color:#0f172a;">For ${escapeHtml(profile.name)} (Authorised Signatory)</div>
  </div>
</body>
</html>`;
}
