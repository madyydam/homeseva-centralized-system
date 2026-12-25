import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useInventory } from '../InventoryContext';
import { Booking, Customer, Invoice, Payment } from '../types';
import { getFirmConfig } from '../firms';
import {
  buildCustomerLedgerStatement,
  buildLedgerCsvContent,
  buildLedgerExportRows,
  buildLedgerWhatsAppText,
  buildPrintableLedgerHtml,
  CustomerLedgerStatement,
  filterLedgerEntries,
  formatCurrencyINR,
  formatLedgerDate,
  formatTallyBalance,
  getDateRangeForPreset,
  getLocalDateKey,
  LedgerEntryType,
  LedgerPeriodPreset,
  LedgerTypeFilter,
} from '../customerLedgerLogic';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  MessageCircle,
  PlusCircle,
  Printer,
  Search,
  X,
} from 'lucide-react';

interface CustomerLedgerModalProps {
  customer: Customer;
  onClose: () => void;
  onSelectInvoice?: ((invoice: Invoice) => void) | undefined;
}

const PERIOD_PRESETS: { id: LedgerPeriodPreset; label: string }[] = [
  { id: 'all', label: 'All Time' },
  { id: 'this_fy', label: 'This FY (Apr–Mar)' },
  { id: 'this_month', label: 'This Month' },
  { id: 'last_30', label: 'Last 30 Days' },
  { id: 'last_90', label: 'Last 90 Days' },
  { id: 'custom', label: 'Custom Range' },
];

const VCH_BADGE_MAP: Record<LedgerEntryType, string> = {
  SALES_INVOICE: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30',
  RECEIPT: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
  BOOKING_ADVANCE: 'bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-500/30',
  BILL_ADJUSTMENT: 'bg-teal-500/10 text-teal-700 dark:text-teal-400 border-teal-500/30',
  REFUND: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30',
};

export const CustomerLedgerModal: React.FC<CustomerLedgerModalProps> = ({
  customer,
  onClose,
  onSelectInvoice,
}) => {
  const { invoices, payments, bookings, profile, role, recordPayment, syncError } = useInventory();

  const [periodPreset, setPeriodPreset] = useState<LedgerPeriodPreset>('all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [viewTab, setViewTab] = useState<'statement' | 'billwise' | 'bookings'>('statement');
  const [typeFilter, setTypeFilter] = useState<LedgerTypeFilter>('all');
  const [search, setSearch] = useState<string>('');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Record Payment / Refund Inline Modal State
  const [showRecordEntry, setShowRecordEntry] = useState<boolean>(false);
  const [entryDirection, setEntryDirection] = useState<'received' | 'refund'>('received');
  const [targetInvoiceId, setTargetInvoiceId] = useState<string>('on_account');
  const [entryAmount, setEntryAmount] = useState<number>(0);
  const [entryMethod, setEntryMethod] = useState<Payment['method']>('UPI');
  const [entryDate, setEntryDate] = useState<string>(() => getLocalDateKey());
  const [entryRef, setEntryRef] = useState<string>('');
  const [entryNotes, setEntryNotes] = useState<string>('');
  const [entryError, setEntryError] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-invoice-modal="true"]')) return;
      e.stopPropagation();
      if (showRecordEntry) {
        setShowRecordEntry(false);
      } else {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showRecordEntry, onClose]);

  const custBookings = useMemo<Booking[]>(() => {
    const norm = customer.name.trim().toLowerCase();
    return bookings
      .filter((b) => b.customer_id === customer.id || b.customer_name.trim().toLowerCase() === norm)
      .sort((a, b) => (a.event_date > b.event_date ? -1 : a.event_date < b.event_date ? 1 : 0));
  }, [bookings, customer]);

  // Decouple heavy accounting + aging pass from high-frequency typeFilter / search keystrokes
  const baseStatement = useMemo(
    () =>
      buildCustomerLedgerStatement({
        customer,
        invoices,
        payments,
        bookings,
        fromDate,
        toDate,
      }),
    [customer, invoices, payments, bookings, fromDate, toDate]
  );

  const filteredEntries = useMemo(
    () => filterLedgerEntries(baseStatement.entries, typeFilter, search),
    [baseStatement.entries, typeFilter, search]
  );

  const statement = useMemo<CustomerLedgerStatement>(
    () => ({
      ...baseStatement,
      entries: filteredEntries,
    }),
    [baseStatement, filteredEntries]
  );

  const unpaidBills = useMemo(
    () => baseStatement.billWise.filter((b) => b.balanceDue > 0),
    [baseStatement.billWise]
  );

  const periodLabel = useMemo(() => {
    if (!fromDate && !toDate) return 'All Time';
    if (fromDate && toDate) return `${formatLedgerDate(fromDate)} to ${formatLedgerDate(toDate)}`;
    if (fromDate) return `From ${formatLedgerDate(fromDate)}`;
    return `Up to ${formatLedgerDate(toDate)}`;
  }, [fromDate, toDate]);

  const handleSelectPreset = (preset: LedgerPeriodPreset) => {
    setPeriodPreset(preset);
    if (preset === 'custom') return;
    const range = getDateRangeForPreset(preset);
    setFromDate(range.fromDate);
    setToDate(range.toDate);
  };

  const notify = (msg: string) => {
    setStatusNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setStatusNotice(null);
    }, 3500);
  };

  const handleOpenRecordModal = (presetInvoice?: Invoice) => {
    setEntryDirection('received');
    if (presetInvoice) {
      setTargetInvoiceId(presetInvoice.id);
      setEntryAmount(Math.max(0, presetInvoice.balance_due));
      setEntryNotes(`Settlement for Bill #${presetInvoice.invoice_number}`);
    } else {
      setTargetInvoiceId('on_account');
      setEntryAmount(
        baseStatement.summary.allTimeNetBalance > 0
          ? Math.round(baseStatement.summary.allTimeNetBalance * 100) / 100
          : 0
      );
      setEntryNotes('Ledger account payment received');
    }
    setEntryMethod('UPI');
    setEntryDate(getLocalDateKey());
    setEntryRef('');
    setEntryError(null);
    setShowRecordEntry(true);
  };

  const handleSubmitEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAmount = Math.round((Number(entryAmount) || 0) * 100) / 100;
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      setEntryError('Please enter a valid positive amount.');
      return;
    }

    const selectedInv =
      entryDirection === 'received' && targetInvoiceId !== 'on_account'
        ? invoices.find((i) => i.id === targetInvoiceId)
        : undefined;

    const isoDate = entryDate ? `${entryDate}T06:30:00.000Z` : new Date().toISOString();

    const res = await recordPayment({
      booking_id: selectedInv ? selectedInv.booking_id : '',
      booking_number: selectedInv
        ? (selectedInv.booking_number && selectedInv.booking_number !== 'DIRECT'
            ? selectedInv.booking_number
            : selectedInv.invoice_number)
        : entryDirection === 'refund'
        ? 'REFUND'
        : 'ON-ACCOUNT',
      invoice_id: selectedInv?.id,
      customer_id: customer.id,
      customer_name: customer.name,
      amount: cleanAmount,
      method: entryMethod,
      reference: entryRef.trim() || `VCH-${Date.now().toString().slice(-6)}`,
      notes:
        entryNotes.trim() ||
        (entryDirection === 'refund'
          ? 'Refund issued to party'
          : selectedInv
          ? `Against Bill #${selectedInv.invoice_number}`
          : 'On-account receipt'),
      date: isoDate,
      received_by: role === 'owner' ? 'Owner' : 'Accounts / Counter',
      direction: entryDirection,
    });

    if (!res.ok) {
      setEntryError(res.error || 'Failed to save voucher to database.');
      return;
    }

    setShowRecordEntry(false);
    notify(
      entryDirection === 'refund'
        ? `Refund of ${formatCurrencyINR(cleanAmount)} recorded in ledger.`
        : `Receipt of ${formatCurrencyINR(cleanAmount)} credited & balances updated.`
    );
  };

  const safeFileSlug = (customer.name || 'Customer').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
  const dateSlug = getLocalDateKey();

  const handleExportExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();

      // Sheet 1: Party Statement (with Party & Period Header rows)
      const statementRows = buildLedgerExportRows(statement, customer, periodLabel);
      const wsStatement = XLSX.utils.json_to_sheet(statementRows);
      wsStatement['!cols'] = [
        { wch: 14 },
        { wch: 46 },
        { wch: 16 },
        { wch: 20 },
        { wch: 15 },
        { wch: 15 },
        { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, wsStatement, 'Ledger Statement');

      // Sheet 2: Bill-wise Aging & Outstanding
      const billRows = statement.billWise.map((b, idx) => ({
        'Sr No': idx + 1,
        'Bill Date': formatLedgerDate(b.dateKey),
        'Invoice #': b.invoice.invoice_number,
        Firm: getFirmConfig(b.invoice.firm || 'someshwar').name,
        'Booking #': b.invoice.booking_number || '-',
        'Bill Amount (₹)': b.billedAmount,
        'Settled (₹)': b.settledAmount,
        'Balance Due (₹)': b.balanceDue,
        'Age (Days)': b.ageDays,
        'Aging Bucket': `${b.agingBucket} Days`,
        Status: b.balanceDue === 0 ? 'PAID' : b.isOverdue ? 'OVERDUE' : 'PENDING',
      }));
      const wsBills = XLSX.utils.json_to_sheet(
        billRows.length > 0
          ? billRows
          : [{ Info: 'No invoices recorded for this customer yet.' }]
      );
      wsBills['!cols'] = [
        { wch: 8 },
        { wch: 14 },
        { wch: 20 },
        { wch: 22 },
        { wch: 16 },
        { wch: 16 },
        { wch: 14 },
        { wch: 16 },
        { wch: 12 },
        { wch: 14 },
        { wch: 12 },
      ];
      XLSX.utils.book_append_sheet(wb, wsBills, 'Bill-wise Aging');

      XLSX.writeFile(wb, `Ledger_${safeFileSlug}_${dateSlug}.xlsx`);
      notify('Excel ledger workbook exported (Statement + Bill-wise Aging).');
    } catch (err) {
      console.error('Excel export failed:', err);
      alert('Failed to export Excel ledger.');
    }
  };

  const handleExportCsv = () => {
    try {
      const csvContent = buildLedgerCsvContent(statement, customer, periodLabel);
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ledger_${safeFileSlug}_${dateSlug}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('CSV ledger statement downloaded.');
    } catch (err) {
      console.error('CSV export failed:', err);
      alert('Failed to export CSV ledger.');
    }
  };

  const handlePrintPdfStatement = () => {
    const html = buildPrintableLedgerHtml(customer, profile, statement, periodLabel);
    const win = window.open('', '_blank', 'width=1024,height=780');
    if (win) {
      try {
        win.document.open();
        win.document.write(html);
        win.document.close();
        window.setTimeout(() => {
          try {
            if (!win.closed) {
              win.focus();
              win.print();
            }
          } catch (_) {}
        }, 250);
      } catch (_) {}
    } else {
      // Fallback: download HTML if browser blocked popup
      const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Ledger_Statement_${safeFileSlug}_${dateSlug}.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      notify('Popup was blocked — downloaded printable Ledger Statement HTML instead.');
    }
  };

  const handleShareWhatsApp = async () => {
    const msg = buildLedgerWhatsAppText(customer, profile, statement);
    const digits = (customer.phone || '').replace(/\D/g, '');
    const waPhone = digits.length === 10 ? `91${digits}` : digits.length >= 11 ? digits : '';
    const encoded = encodeURIComponent(msg);
    if (waPhone) {
      window.open(`https://wa.me/${waPhone}?text=${encoded}`, '_blank');
      return;
    }
    try {
      await navigator.clipboard.writeText(msg);
      notify('No phone saved — Ledger summary copied to clipboard for WhatsApp.');
    } catch {
      window.open(`https://wa.me/?text=${encoded}`, '_blank');
    }
  };

  const { summary } = statement;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto">
      <div className="relative w-full max-w-6xl max-h-[94vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden text-xs">
        {/* Top ERP Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border bg-muted/30 px-5 py-4 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs shrink-0">
                <BookOpen className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-black text-foreground truncate">{customer.name}</h2>
                  <span className="rounded-full bg-indigo-500/10 border border-indigo-500/30 px-2 py-0.5 text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-300">
                    Party Ledger
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                    {customer.tag}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground truncate">
                  {customer.phone ? `Ph: ${customer.phone}` : 'No phone'}
                  {customer.gstin ? ` • GSTIN: ${customer.gstin}` : ' • Unregistered'}
                  {customer.address ? ` • ${customer.address}` : ''}
                </p>
              </div>
            </div>
          </div>

          {/* Export & Settlement Toolbar */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleOpenRecordModal()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 active:scale-95 transition cursor-pointer"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              <span>Record Receipt / Refund</span>
            </button>

            <button
              type="button"
              onClick={handlePrintPdfStatement}
              title="Print or Save as A4 PDF Ledger Statement"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground hover:bg-muted transition cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5 text-slate-600" />
              <span>Print / PDF</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              title="Download Tally-format Excel (.xlsx) with Statement & Bill-wise Aging"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 transition cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              title="Download accounting CSV"
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600/30 bg-blue-500/10 px-2.5 py-1.5 text-xs font-bold text-blue-700 dark:text-blue-400 hover:bg-blue-500/20 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={handleShareWhatsApp}
              title="Send ledger summary & unpaid bills on WhatsApp"
              className="inline-flex items-center gap-1.5 rounded-lg border border-green-600/30 bg-green-500/10 px-2.5 py-1.5 text-xs font-bold text-green-700 dark:text-green-400 hover:bg-green-500/20 transition cursor-pointer"
            >
              <MessageCircle className="h-3.5 w-3.5" />
              <span>WhatsApp</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Party Ledger"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {syncError && (
          <div className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 shrink-0">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Database Sync Warning: {syncError}</span>
          </div>
        )}

        {statusNotice && (
          <div className="flex items-center gap-2 border-b border-emerald-500/30 bg-emerald-500/10 px-5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusNotice}</span>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Tally F2 Period Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-muted-foreground mr-1">
                <Calendar className="h-3.5 w-3.5" />
                Period:
              </span>
              {PERIOD_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    periodPreset === p.id
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'bg-background border border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-muted-foreground">From</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setPeriodPreset('custom');
                    setFromDate(e.target.value);
                  }}
                  className="rounded-lg border border-input bg-background px-2 py-1 text-[11px] font-mono text-foreground"
                />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-muted-foreground">To</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setPeriodPreset('custom');
                    setToDate(e.target.value);
                  }}
                  className="rounded-lg border border-input bg-background px-2 py-1 text-[11px] font-mono text-foreground"
                />
              </div>
              {(fromDate || toDate) && (
                <button
                  type="button"
                  onClick={() => handleSelectPreset('all')}
                  className="text-[11px] font-semibold text-primary hover:underline cursor-pointer px-1"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* 5 ERP Summary KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="rounded-xl border border-border bg-background p-3">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">
                Opening Balance
              </span>
              <div className="text-sm font-black font-mono text-foreground mt-1">
                {formatTallyBalance(summary.openingBalance)}
              </div>
              <span className="text-[10px] text-muted-foreground">
                {fromDate ? `Before ${formatLedgerDate(fromDate)}` : 'Brought forward'}
              </span>
            </div>

            <div className="rounded-xl border border-border bg-background p-3">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">
                Period Billed (Dr)
              </span>
              <div className="text-sm font-black font-mono text-amber-700 dark:text-amber-400 mt-1">
                {formatCurrencyINR(summary.periodDebit)}
              </div>
              <span className="text-[10px] text-muted-foreground">
                All-time: {formatCurrencyINR(summary.allTimeBilled)}
              </span>
            </div>

            <div className="rounded-xl border border-border bg-background p-3">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">
                Period Received (Cr)
              </span>
              <div className="text-sm font-black font-mono text-emerald-600 mt-1">
                {formatCurrencyINR(summary.periodCredit)}
              </div>
              <span className="text-[10px] text-muted-foreground">
                All-time: {formatCurrencyINR(summary.allTimeReceived)}
              </span>
            </div>

            <div
              className={`rounded-xl border p-3 ${
                summary.closingBalance > 0.005
                  ? 'border-rose-500/30 bg-rose-500/5'
                  : 'border-emerald-500/30 bg-emerald-500/5'
              }`}
            >
              <span
                className={`text-[10px] font-bold uppercase ${
                  summary.closingBalance > 0.005 ? 'text-rose-600' : 'text-emerald-600'
                }`}
              >
                Closing Balance
              </span>
              <div
                className={`text-sm font-black font-mono mt-1 ${
                  summary.closingBalance > 0.005 ? 'text-rose-600' : 'text-emerald-600'
                }`}
              >
                {formatTallyBalance(summary.closingBalance)}
              </div>
              <span className="text-[10px] text-muted-foreground">
                {summary.closingType === 'Dr'
                  ? 'Receivable from party'
                  : summary.closingType === 'Cr'
                  ? 'Advance credit balance'
                  : 'Account settled'}
              </span>
            </div>

            <div className="rounded-xl border border-border bg-background p-3 col-span-2 sm:col-span-1">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">
                Bills &amp; Operations
              </span>
              <div className="text-sm font-black font-mono text-foreground mt-1">
                {summary.unpaidInvoiceCount} Unpaid / {summary.invoiceCount} Bills
              </div>
              <span className="text-[10px] text-muted-foreground">
                {summary.overdueInvoiceCount > 0
                  ? `${summary.overdueInvoiceCount} overdue (>30d)`
                  : `${summary.unbilledBookingsCount} unbilled bookings`}
                {summary.totalBrokenOrMissing > 0 ? ` • ${summary.totalBrokenOrMissing} dmg` : ''}
              </span>
            </div>
          </div>

          {/* View Mode Switcher & Search */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5 border-b md:border-b-0 border-border pb-2 md:pb-0">
              <button
                type="button"
                onClick={() => setViewTab('statement')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  viewTab === 'statement'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Account Statement ({statement.allEntriesCount})</span>
              </button>

              <button
                type="button"
                onClick={() => setViewTab('billwise')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  viewTab === 'billwise'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Bill-wise Aging ({statement.billWise.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setViewTab('bookings')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                  viewTab === 'bookings'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-muted/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                <IndianRupee className="h-3.5 w-3.5" />
                <span>Bookings &amp; Damages ({custBookings.length})</span>
              </button>
            </div>

            {viewTab === 'statement' && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-lg border border-border bg-muted/30 p-0.5">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'invoices', label: 'Bills' },
                      { id: 'receipts', label: 'Receipts' },
                      { id: 'refunds', label: 'Refunds' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTypeFilter(f.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition ${
                        typeFilter === f.id
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-56">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    placeholder="Search bill #, ref, method..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full rounded-lg border border-input bg-background pl-8 pr-7 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      className="absolute right-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Tab 1: Tally Account Statement */}
          {viewTab === 'statement' && (
            <div className="rounded-xl border border-border bg-background overflow-hidden">
              <div className="overflow-x-auto max-h-[46vh]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 z-10 bg-muted/90 backdrop-blur-xs border-b border-border text-[10px] font-bold uppercase text-muted-foreground">
                    <tr>
                      <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                      <th className="py-2.5 px-3">Particulars</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Vch Type</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Vch / Ref No</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Debit (₹)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Credit (₹)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70 text-xs">
                    {/* Opening Balance b/f Row */}
                    <tr className="bg-muted/25 font-semibold text-muted-foreground">
                      <td className="py-2 px-3 font-mono text-[11px]">
                        {fromDate ? formatLedgerDate(fromDate) : '-'}
                      </td>
                      <td className="py-2 px-3">Opening Balance b/f</td>
                      <td className="py-2 px-3 text-[11px]">Opening</td>
                      <td className="py-2 px-3 font-mono text-[11px]">-</td>
                      <td className="py-2 px-3 text-right font-mono">
                        {summary.openingBalance > 0 ? formatCurrencyINR(summary.openingBalance) : '-'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {summary.openingBalance < 0
                          ? formatCurrencyINR(Math.abs(summary.openingBalance))
                          : '-'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-foreground">
                        {formatTallyBalance(summary.openingBalance)}
                      </td>
                    </tr>

                    {statement.entries.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-muted-foreground">
                          No ledger vouchers match the selected period or filter.
                        </td>
                      </tr>
                    ) : (
                      statement.entries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-muted/20 transition-colors">
                          <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap text-muted-foreground">
                            {formatLedgerDate(entry.date)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-foreground">{entry.particulars}</div>
                            {entry.subParticulars && (
                              <div className="text-[11px] text-muted-foreground mt-0.5">
                                {entry.subParticulars}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                                VCH_BADGE_MAP[entry.vchType]
                              }`}
                            >
                              {entry.vchLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                            {entry.invoice && onSelectInvoice ? (
                              <button
                                type="button"
                                onClick={() => onSelectInvoice(entry.invoice!)}
                                className="inline-flex items-center gap-1 font-bold text-primary hover:underline cursor-pointer"
                                title="Open Invoice Preview"
                              >
                                <span>{entry.vchNo}</span>
                                <ExternalLink className="h-3 w-3" />
                              </button>
                            ) : (
                              <span className="font-semibold text-foreground">{entry.vchNo}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
                            {entry.debit > 0 ? formatCurrencyINR(entry.debit) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-600 whitespace-nowrap">
                            {entry.credit > 0 ? formatCurrencyINR(entry.credit) : '-'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-bold whitespace-nowrap ${
                              entry.balanceType === 'Dr'
                                ? 'text-rose-600'
                                : entry.balanceType === 'Cr'
                                ? 'text-emerald-600'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {formatTallyBalance(entry.runningBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot className="sticky bottom-0 z-10 bg-muted/95 border-t-2 border-border text-xs font-bold">
                    <tr>
                      <td colSpan={4} className="py-2.5 px-3 text-foreground">
                        Closing Balance c/f ({periodLabel})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                        {formatCurrencyINR(summary.periodDebit)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-600">
                        {formatCurrencyINR(summary.periodCredit)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono ${
                          summary.closingBalance > 0.005 ? 'text-rose-600' : 'text-emerald-600'
                        }`}
                      >
                        {formatTallyBalance(summary.closingBalance)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Tab 2: Bill-wise Aging & Outstanding */}
          {viewTab === 'billwise' && (
            <div className="space-y-3">
              {/* Aging Bucket Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {(
                  [
                    { key: '0-30', label: '0–30 Days (Current)', cls: 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700' },
                    { key: '31-60', label: '31–60 Days Due', cls: 'border-amber-500/30 bg-amber-500/5 text-amber-700' },
                    { key: '61-90', label: '61–90 Days Overdue', cls: 'border-orange-500/30 bg-orange-500/5 text-orange-700' },
                    { key: '90+', label: '90+ Days Critical', cls: 'border-rose-500/30 bg-rose-500/5 text-rose-700' },
                  ] as const
                ).map((bucket) => (
                  <div key={bucket.key} className={`rounded-xl border p-3 ${bucket.cls}`}>
                    <span className="text-[10px] font-bold uppercase">{bucket.label}</span>
                    <div className="text-sm font-black font-mono mt-0.5">
                      {formatCurrencyINR(summary.agingTotals[bucket.key])}
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-border bg-background overflow-hidden">
                <div className="overflow-x-auto max-h-[40vh]">
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 bg-muted/90 border-b border-border text-[10px] font-bold uppercase text-muted-foreground">
                      <tr>
                        <th className="py-2.5 px-3">Bill Date</th>
                        <th className="py-2.5 px-3">Invoice #</th>
                        <th className="py-2.5 px-3">Firm / Booking</th>
                        <th className="py-2.5 px-3 text-right">Age</th>
                        <th className="py-2.5 px-3 text-right">Bill Amount</th>
                        <th className="py-2.5 px-3 text-right">Settled</th>
                        <th className="py-2.5 px-3 text-right">Pending Due</th>
                        <th className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70 text-xs">
                      {statement.billWise.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-muted-foreground">
                            No invoices generated or uploaded for this customer yet.
                          </td>
                        </tr>
                      ) : (
                        statement.billWise.map((b) => (
                          <tr key={b.invoice.id} className="hover:bg-muted/20">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-muted-foreground">
                              {formatLedgerDate(b.dateKey)}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-foreground">
                              {onSelectInvoice ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectInvoice(b.invoice)}
                                  className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                                >
                                  <span>{b.invoice.invoice_number}</span>
                                  <ExternalLink className="h-3 w-3" />
                                </button>
                              ) : (
                                b.invoice.invoice_number
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-foreground">
                                {getFirmConfig(b.invoice.firm || 'someshwar').name}
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                {b.invoice.booking_number ? `Booking #${b.invoice.booking_number}` : 'Direct / Uploaded Bill'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">
                              <span
                                className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  b.balanceDue === 0
                                    ? 'bg-emerald-500/10 text-emerald-700'
                                    : b.ageDays > 60
                                    ? 'bg-rose-500/10 text-rose-600'
                                    : b.ageDays > 30
                                    ? 'bg-amber-500/10 text-amber-700'
                                    : 'bg-muted text-muted-foreground'
                                }`}
                              >
                                {b.balanceDue === 0 ? 'Paid' : `${b.ageDays}d`}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold">
                              {formatCurrencyINR(b.billedAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-emerald-600">
                              {formatCurrencyINR(b.settledAmount)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono font-bold ${
                                b.balanceDue > 0 ? 'text-rose-600' : 'text-emerald-600'
                              }`}
                            >
                              {formatCurrencyINR(b.balanceDue)}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {onSelectInvoice && (
                                  <button
                                    type="button"
                                    onClick={() => onSelectInvoice(b.invoice)}
                                    className="rounded-md border border-border px-2 py-1 text-[11px] font-semibold hover:bg-muted cursor-pointer"
                                  >
                                    View
                                  </button>
                                )}
                                {b.balanceDue > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenRecordModal(b.invoice)}
                                    className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 cursor-pointer"
                                  >
                                    Settle
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Tab 3: Bookings & Damage Records */}
          {viewTab === 'bookings' && (
            <div className="rounded-xl border border-border bg-background overflow-hidden">
              <div className="overflow-x-auto max-h-[44vh]">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-muted/90 border-b border-border text-[10px] font-bold uppercase text-muted-foreground">
                    <tr>
                      <th className="py-2.5 px-3">Booking #</th>
                      <th className="py-2.5 px-3">Event &amp; Venue</th>
                      <th className="py-2.5 px-3">Event / Return Dates</th>
                      <th className="py-2.5 px-3 text-right">Advance</th>
                      <th className="py-2.5 px-3 text-right">Security Dep.</th>
                      <th className="py-2.5 px-3 text-right">Broken / Missing</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70 text-xs">
                    {custBookings.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-muted-foreground">
                          No rental bookings recorded for this customer. Invoices above reflect direct or uploaded bills.
                        </td>
                      </tr>
                    ) : (
                      custBookings.map((b) => {
                        const dmgQty = b.items.reduce(
                          (acc, item) => acc + (item.returned_broken || 0) + (item.returned_missing || 0),
                          0
                        );
                        return (
                          <tr key={b.id} className="hover:bg-muted/20">
                            <td className="py-2.5 px-3 font-mono font-bold text-foreground">
                              {b.booking_number}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold">{b.event_type}</div>
                              <div className="text-[11px] text-muted-foreground truncate max-w-xs">
                                {b.venue_name || b.venue_address || '-'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-muted-foreground">
                              {b.event_date} → {b.actual_return_date || b.expected_return_date}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono text-emerald-600 font-semibold">
                              {formatCurrencyINR(b.advance_paid)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">
                              {formatCurrencyINR(b.security_deposit)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">
                              {dmgQty > 0 ? (
                                <span className="inline-flex items-center gap-1 font-bold text-rose-600">
                                  <AlertTriangle className="h-3 w-3" />
                                  {dmgQty} pcs
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <span className="rounded-full bg-muted px-2.5 py-0.5 text-[10px] font-bold uppercase text-foreground">
                                {b.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Footer */}
        <div className="flex items-center justify-between border-t border-border bg-muted/20 px-5 py-3 shrink-0">
          <div className="text-[11px] text-muted-foreground">
            Net Party Account Status:{' '}
            <strong className={summary.allTimeNetBalance > 0.005 ? 'text-rose-600' : 'text-emerald-600'}>
              {formatTallyBalance(summary.allTimeNetBalance)}
            </strong>{' '}
            ({summary.invoiceCount} total bill{summary.invoiceCount === 1 ? '' : 's'})
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90 cursor-pointer"
          >
            Close Ledger
          </button>
        </div>

        {/* Record Party Receipt / Refund Sub-Modal */}
        {showRecordEntry && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div>
                  <h3 className="text-sm font-bold text-foreground">Record Ledger Voucher</h3>
                  <p className="text-[11px] text-muted-foreground">{customer.name}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRecordEntry(false)}
                  className="rounded-lg p-1 text-muted-foreground hover:bg-muted cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {entryError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-semibold text-rose-600">
                  {entryError}
                </div>
              )}

              <form onSubmit={handleSubmitEntry} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEntryDirection('received');
                      setEntryError(null);
                    }}
                    className={`rounded-lg border py-2 text-xs font-bold cursor-pointer transition ${
                      entryDirection === 'received'
                        ? 'border-emerald-600 bg-emerald-500/10 text-emerald-700'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    Receipt (Payment In / Cr)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEntryDirection('refund');
                      setTargetInvoiceId('on_account');
                      setEntryError(null);
                    }}
                    className={`rounded-lg border py-2 text-xs font-bold cursor-pointer transition ${
                      entryDirection === 'refund'
                        ? 'border-rose-600 bg-rose-500/10 text-rose-700'
                        : 'border-border text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    Refund Paid (Dr)
                  </button>
                </div>

                {entryDirection === 'received' && (
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Adjust Against Invoice
                    </label>
                    <select
                      value={targetInvoiceId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTargetInvoiceId(val);
                        if (val !== 'on_account') {
                          const found = unpaidBills.find((b) => b.invoice.id === val);
                          if (found) setEntryAmount(found.balanceDue);
                        }
                      }}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs font-semibold mt-1"
                    >
                      <option value="on_account">
                        On Account (Auto-adjust oldest unpaid bills FIFO)
                      </option>
                      {unpaidBills.map((b) => (
                        <option key={b.invoice.id} value={b.invoice.id}>
                          #{b.invoice.invoice_number} — Pending {formatCurrencyINR(b.balanceDue)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Amount (₹) *
                    </label>
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={entryAmount || ''}
                      onChange={(e) => {
                        setEntryAmount(parseFloat(e.target.value) || 0);
                        setEntryError(null);
                      }}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-black font-mono mt-1 text-primary"
                      required
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Voucher Date *
                    </label>
                    <input
                      type="date"
                      value={entryDate}
                      onChange={(e) => setEntryDate(e.target.value)}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs font-mono mt-1"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Payment Mode
                    </label>
                    <select
                      value={entryMethod}
                      onChange={(e) => setEntryMethod(e.target.value as Payment['method'])}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs font-semibold mt-1"
                    >
                      <option value="UPI">UPI</option>
                      <option value="Cash">Cash</option>
                      <option value="Bank Transfer">Bank Transfer (NEFT/RTGS)</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Ref / UTR / Cheque #
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. UTR8291038"
                      value={entryRef}
                      onChange={(e) => setEntryRef(e.target.value)}
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs font-mono mt-1"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-bold uppercase text-muted-foreground">
                    Narration / Notes
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Settled via HDFC NEFT"
                    value={entryNotes}
                    onChange={(e) => setEntryNotes(e.target.value)}
                    className="w-full rounded-lg border border-input bg-background px-3 py-2 text-xs mt-1"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => setShowRecordEntry(false)}
                    className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={`rounded-lg px-4 py-1.5 text-xs font-bold text-white cursor-pointer ${
                      entryDirection === 'refund'
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                    }`}
                  >
                    Save Voucher
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
