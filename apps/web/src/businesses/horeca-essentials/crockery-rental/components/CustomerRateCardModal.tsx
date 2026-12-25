import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useInventory } from '../InventoryContext';
import { Customer, ItemCategory } from '../types';
import { canManagerOrOwnerAccess, computeRateCardDiff } from '../invoiceLineLogic';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  IndianRupee,
  Package,
  RotateCcw,
  Search,
  Tags,
  Upload,
  X,
} from 'lucide-react';

interface CustomerRateCardModalProps {
  customer: Customer;
  onClose: () => void;
}

const CATEGORIES: { key: ItemCategory | 'all'; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'plates', label: 'Plates' },
  { key: 'bowls', label: 'Bowls' },
  { key: 'glassware', label: 'Glassware' },
  { key: 'cups', label: 'Cups' },
  { key: 'cutlery', label: 'Cutlery' },
  { key: 'serving', label: 'Serving' },
  { key: 'other', label: 'Other' },
];

export const CustomerRateCardModal: React.FC<CustomerRateCardModalProps> = ({
  customer,
  onClose,
}) => {
  const { items, customerRates, saveCustomerRates, role } = useInventory();
  const canEditRates = canManagerOrOwnerAccess(role);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<ItemCategory | 'all'>('all');
  const [configuredOnly, setConfiguredOnly] = useState(false);
  const [draftRates, setDraftRates] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [unmatchedExcelNames, setUnmatchedExcelNames] = useState<string[]>([]);
  const [showConfirmSave, setShowConfirmSave] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const lastCustomerIdRef = useRef<string | null>(null);
  const isDirtyRef = useRef<boolean>(false);

  const activeItems = useMemo(
    () => items.filter((it) => it.active !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [items]
  );

  // Map of saved server rates for quick comparison
  const savedRateMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of customerRates) {
      if (r.customer_id === customer.id) {
        map.set(r.item_id, Math.round((Number(r.rate) || 0) * 100) / 100);
      }
    }
    return map;
  }, [customer.id, customerRates]);

  // Auto-fetch & hydrate existing customer-wise rates; guard against clobbering unsaved edits on refresh (B59)
  useEffect(() => {
    const switchingCustomer = lastCustomerIdRef.current !== customer.id;
    if (!switchingCustomer && isDirtyRef.current) {
      return;
    }
    lastCustomerIdRef.current = customer.id;
    isDirtyRef.current = false;
    const initial: Record<string, string> = {};
    for (const r of customerRates) {
      if (r.customer_id === customer.id) {
        initial[r.item_id] = String(r.rate);
      }
    }
    setDraftRates(initial);
    setSaveMessage(null);
    setSaveError(null);
    setUnmatchedExcelNames([]);
    setShowConfirmSave(false);
    setShowDiscardConfirm(false);
  }, [customer.id, customerRates]);

  const parsedDraftRatesList = useMemo(() => {
    const list: { itemId: string; rate: number }[] = [];
    for (const [itemId, raw] of Object.entries(draftRates)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (Number.isFinite(num) && num >= 0) {
        list.push({ itemId, rate: Math.round(num * 100) / 100 });
      }
    }
    return list;
  }, [draftRates]);

  const rateDiff = useMemo(
    () => computeRateCardDiff(customerRates, customer.id, parsedDraftRatesList, items),
    [customerRates, customer.id, parsedDraftRatesList, items]
  );

  const hasUnsavedChanges =
    rateDiff.added.length > 0 || rateDiff.modified.length > 0 || rateDiff.removed.length > 0;
  useEffect(() => {
    isDirtyRef.current = hasUnsavedChanges;
  }, [hasUnsavedChanges]);

  const configuredCount = useMemo(() => {
    let count = 0;
    for (const it of activeItems) {
      const val = draftRates[it.id];
      if (val !== undefined && val.trim() !== '' && Number.isFinite(Number(val)) && Number(val) >= 0) {
        count++;
      }
    }
    return count;
  }, [activeItems, draftRates]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeItems.filter((it) => {
      if (categoryFilter !== 'all' && it.category !== categoryFilter) return false;
      if (configuredOnly) {
        const val = draftRates[it.id];
        if (val === undefined || val.trim() === '') return false;
      }
      if (!q) return true;
      return it.name.toLowerCase().includes(q) || it.category.toLowerCase().includes(q);
    });
  }, [activeItems, categoryFilter, configuredOnly, draftRates, search]);

  const handleRateChange = (itemId: string, rawVal: string) => {
    setSaveMessage(null);
    setSaveError(null);
    setShowConfirmSave(false);
    setShowDiscardConfirm(false);
    setDraftRates((prev) => {
      const next = { ...prev };
      if (rawVal === '') {
        delete next[itemId];
      } else {
        next[itemId] = rawVal;
      }
      return next;
    });
  };

  const validateAndBuildPayload = (): { ok: true; list: { itemId: string; rate: number }[] } | { ok: false } => {
    const payloadRates: { itemId: string; rate: number }[] = [];
    for (const [itemId, raw] of Object.entries(draftRates)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (!Number.isFinite(num) || num < 0) {
        setSaveError('Please enter valid non-negative numbers for all prices.');
        return { ok: false };
      }
      payloadRates.push({ itemId, rate: Math.round(num * 100) / 100 });
    }
    return { ok: true, list: payloadRates };
  };

  const executeSave = async () => {
    if (!canEditRates || isSaving) return;
    setSaveError(null);
    setSaveMessage(null);

    const validated = validateAndBuildPayload();
    if (!validated.ok) return;

    setIsSaving(true);
    const res = await saveCustomerRates(customer.id, validated.list, 'replace');
    setIsSaving(false);

    if (!res.ok) {
      setSaveError(res.error || 'Could not save customer rate card.');
      return;
    }

    setShowConfirmSave(false);
    setShowDiscardConfirm(false);
    setUnmatchedExcelNames([]);
    setSaveMessage(`Confirmed & saved ${validated.list.length} custom rate${validated.list.length === 1 ? '' : 's'} for ${customer.name}.`);
  };

  const handleRequestSave = () => {
    if (!canEditRates || isSaving) return;
    setSaveError(null);
    setSaveMessage(null);
    const validated = validateAndBuildPayload();
    if (!validated.ok) return;

    if (!hasUnsavedChanges) {
      setSaveMessage('All rates are already up to date with server.');
      return;
    }

    // Always require explicit review & confirmation when changing/removing existing rates or saving changes
    setShowConfirmSave(true);
  };

  const handleRequestClose = () => {
    if (hasUnsavedChanges && canEditRates && !showDiscardConfirm) {
      setShowDiscardConfirm(true);
      return;
    }
    onClose();
  };

  const handleExportCustomerRatesExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const rows = activeItems.map((it, idx) => ({
        'Sr No': idx + 1,
        'Item Name': it.name,
        'Category': it.category,
        'Pack Size': it.pack_size,
        'Billing Basis': it.rent_basis === 'per_event' ? 'Per Event' : 'Per Day',
        'Customer Rate (₹)': draftRates[it.id] !== undefined && draftRates[it.id] !== '' ? Number(draftRates[it.id]) : '',
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [{ wch: 7 }, { wch: 34 }, { wch: 14 }, { wch: 11 }, { wch: 14 }, { wch: 18 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Rate Card');
      const safeName = customer.name.replace(/[^a-z0-9]+/gi, '_').slice(0, 28);
      XLSX.writeFile(wb, `RateCard_${safeName}.xlsx`);
    } catch (err) {
      console.error('Failed to export customer rate card:', err);
      setSaveError('Could not export customer rate card to Excel.');
    }
  };

  const handleImportCustomerRatesExcel = async (file: File) => {
    try {
      const XLSX = await import('xlsx');
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet || !wb.Sheets[firstSheet]) {
        setSaveError('Uploaded file contains no readable sheet.');
        return;
      }
      const rawRows: Record<string, unknown>[] = XLSX.utils.sheet_to_json(wb.Sheets[firstSheet], { defval: '' });
      const nextDraft: Record<string, string> = { ...draftRates };
      let matchedCount = 0;
      const unmatched: string[] = [];

      for (const row of rawRows) {
        const entries = Object.entries(row);
        const nameEntry = entries.find(([k]) =>
          ['item name', 'item_name', 'name', 'item', 'product', 'product name'].includes(k.trim().toLowerCase())
        );
        const rateEntry = entries.find(([k]) =>
          ['customer rate (₹)', 'customer rate', 'rate', 'price', 'rent', 'custom rate'].includes(k.trim().toLowerCase())
        );
        const rawItemLabel = nameEntry ? String(nameEntry[1] ?? '').trim() : '';
        const itemName = rawItemLabel.toLowerCase();
        if (!itemName || !rateEntry) continue;

        const rawRate = String(rateEntry[1] ?? '').trim();
        if (!rawRate) continue;
        const parsedRate = Number(rawRate);
        if (!Number.isFinite(parsedRate) || parsedRate < 0) {
          unmatched.push(`${rawItemLabel} (invalid rate "${rawRate}")`);
          continue;
        }

        const item = activeItems.find((it) => it.name.trim().toLowerCase() === itemName);
        if (item) {
          nextDraft[item.id] = String(Math.round(parsedRate * 100) / 100);
          matchedCount++;
        } else {
          unmatched.push(rawItemLabel);
        }
      }

      setDraftRates(nextDraft);
      setUnmatchedExcelNames(unmatched);
      setSaveError(null);
      setShowConfirmSave(false);
      setSaveMessage(`Loaded ${matchedCount} item rate(s) from Excel. Review changes and click "Save Rate Card" to confirm.`);
    } catch (err: any) {
      setSaveError(`Excel import failed: ${err?.message || 'Invalid file'}`);
    } finally {
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-muted/40 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs shrink-0">
              <Tags className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-black text-foreground truncate">
                  Rate Card: {customer.name}
                </h3>
                <span className="rounded-full bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                  {configuredCount} / {activeItems.length} Priced
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                All active items auto-loaded. Rates set here auto-apply whenever you create an invoice or booking for this customer.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRequestClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Search & Filter Controls */}
        <div className="p-4 border-b border-border space-y-3 bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search item name or category..."
                className="w-full rounded-xl border border-input bg-background pl-8 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setConfiguredOnly((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  configuredOnly
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-background text-muted-foreground border-border hover:bg-muted'
                }`}
              >
                Priced Only ({configuredCount})
              </button>

              <button
                type="button"
                onClick={handleExportCustomerRatesExcel}
                title="Export this customer's rate card to Excel"
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-500/20 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Sheet</span>
              </button>

              {canEditRates && (
                <>
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.[0]) handleImportCustomerRatesExcel(e.target.files[0]);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => excelInputRef.current?.click()}
                    title="Upload customer rates from Excel sheet"
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-600/30 bg-blue-500/10 px-2.5 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-blue-500/20 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Sheet</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setCategoryFilter(c.key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition ${
                  categoryFilter === c.key
                    ? 'bg-amber-600 text-white'
                    : 'bg-muted/50 text-muted-foreground hover:bg-muted'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Status Feedback & Diff / Unmatched Warnings */}
        {(saveMessage || saveError || unmatchedExcelNames.length > 0 || showDiscardConfirm) && (
          <div className="px-4 pt-3 space-y-2">
            {saveMessage && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-bold text-emerald-700 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{saveMessage}</span>
              </div>
            )}
            {saveError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-bold text-rose-600">
                {saveError}
              </div>
            )}
            {unmatchedExcelNames.length > 0 && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{unmatchedExcelNames.length} Excel row(s) skipped (name did not match Item Master):</span>
                </div>
                <p className="text-[11px] font-mono break-words">
                  {unmatchedExcelNames.slice(0, 8).join(', ')}
                  {unmatchedExcelNames.length > 8 ? ` (+${unmatchedExcelNames.length - 8} more)` : ''}
                </p>
              </div>
            )}
            {showDiscardConfirm && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-rose-700">
                  You have unsaved Rate Card edits ({rateDiff.added.length} new, {rateDiff.modified.length} changed, {rateDiff.removed.length} removed). Discard them?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDiscardConfirm(false)}
                    className="rounded-lg border border-border bg-background px-3 py-1 font-semibold text-foreground hover:bg-muted cursor-pointer"
                  >
                    Keep Editing
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg bg-rose-600 px-3 py-1 font-bold text-white hover:bg-rose-700 cursor-pointer"
                  >
                    Discard &amp; Close
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Auto-Fetched Item Master Rates Table */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {activeItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-10 text-center text-xs text-muted-foreground space-y-2">
              <Package className="h-8 w-8 mx-auto text-muted-foreground/40" />
              <p className="font-bold text-foreground">No active products in Item Master yet.</p>
              <p>Add products in Item Master &amp; Stock first — they will appear here automatically.</p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center text-xs text-muted-foreground">
              No items match your current filter.
            </div>
          ) : (
            <div className="rounded-xl border border-border overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/50 text-[11px] font-black uppercase tracking-wider text-muted-foreground border-b border-border">
                  <tr>
                    <th className="py-2.5 px-3.5">Item Name</th>
                    <th className="py-2.5 px-2.5">Category</th>
                    <th className="py-2.5 px-2.5 text-center">Pack</th>
                    <th className="py-2.5 px-2.5 text-center">Basis</th>
                    <th className="py-2.5 px-3.5 text-right w-40">Customer Rate (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filteredItems.map((it) => {
                    const val = draftRates[it.id] ?? '';
                    const isConfigured = val !== '' && Number(val) >= 0;
                    const savedVal = savedRateMap.get(it.id);
                    const numericDraft = isConfigured ? Math.round(Number(val) * 100) / 100 : undefined;
                    const isModified = savedVal !== undefined && numericDraft !== undefined && savedVal !== numericDraft;
                    const isNewlyAdded = savedVal === undefined && numericDraft !== undefined;
                    const isPendingRemoval = savedVal !== undefined && numericDraft === undefined;

                    return (
                      <tr
                        key={it.id}
                        className={`transition ${
                          isPendingRemoval
                            ? 'bg-rose-500/[0.05]'
                            : isModified
                            ? 'bg-amber-500/[0.06]'
                            : isNewlyAdded
                            ? 'bg-blue-500/[0.05]'
                            : isConfigured
                            ? 'bg-emerald-500/[0.03]'
                            : 'hover:bg-muted/20'
                        }`}
                      >
                        <td className="py-2.5 px-3.5">
                          <div className="font-bold text-foreground">{it.name}</div>
                          {isModified && (
                            <span className="text-[10px] font-bold text-amber-700">
                              Changed: ₹{savedVal} → ₹{numericDraft}
                            </span>
                          )}
                          {isNewlyAdded && (
                            <span className="text-[10px] font-bold text-blue-600">New rate</span>
                          )}
                          {isPendingRemoval && (
                            <span className="text-[10px] font-bold text-rose-600">
                              Will remove saved ₹{savedVal}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5">
                          <span className="px-2 py-0.5 rounded bg-muted text-[10px] font-semibold uppercase text-muted-foreground">
                            {it.category}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-center font-mono text-muted-foreground">
                          {it.pack_size}
                        </td>
                        <td className="py-2.5 px-2.5 text-center text-[11px] text-muted-foreground">
                          {it.rent_basis === 'per_event' ? 'Per Event' : 'Per Day'}
                        </td>
                        <td className="py-2 px-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <div className="relative w-28">
                              <IndianRupee className="absolute left-2 top-2 h-3 w-3 text-muted-foreground pointer-events-none" />
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={val}
                                readOnly={!canEditRates}
                                onChange={(e) => handleRateChange(it.id, e.target.value)}
                                placeholder="Set rate"
                                className={`w-full rounded-lg border pl-6 pr-2 py-1 text-xs font-mono font-bold text-right focus:outline-none focus:ring-2 focus:ring-amber-500/30 ${
                                  !canEditRates
                                    ? 'bg-muted/50 border-border text-muted-foreground cursor-default'
                                    : isConfigured
                                    ? 'bg-background border-emerald-500/40 text-foreground'
                                    : 'bg-background border-input text-foreground'
                                }`}
                              />
                            </div>
                            {canEditRates && val !== '' && (
                              <button
                                type="button"
                                onClick={() => handleRateChange(it.id, '')}
                                title="Clear rate"
                                className="p-1 rounded text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Confirm Changes Summary Drawer before saving to PostgreSQL */}
        {showConfirmSave && canEditRates && (
          <div className="mx-4 mb-2 rounded-xl border-2 border-amber-500/40 bg-amber-500/10 p-3.5 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="font-black text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>Confirm Rate Card Update for {customer.name}</span>
              </div>
              <span className="text-[11px] font-bold text-amber-800">
                +{rateDiff.added.length} New • {rateDiff.modified.length} Changed • {rateDiff.removed.length} Removed
              </span>
            </div>
            <div className="max-h-28 overflow-y-auto space-y-1 text-[11px]">
              {rateDiff.added.map((d) => (
                <div key={`add-${d.itemId}`} className="text-blue-700 font-semibold">
                  + Added: {d.itemName} = ₹{d.newRate}
                </div>
              ))}
              {rateDiff.modified.map((d) => (
                <div key={`mod-${d.itemId}`} className="text-amber-900 font-bold">
                  ~ Changed: {d.itemName} (₹{d.oldRate} → ₹{d.newRate})
                </div>
              ))}
              {rateDiff.removed.map((d) => (
                <div key={`rem-${d.itemId}`} className="text-rose-700 font-bold">
                  - Removed: {d.itemName} (was ₹{d.oldRate})
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowConfirmSave(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-1 font-semibold text-foreground hover:bg-muted cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Back to Edit
              </button>
              <button
                type="button"
                onClick={executeSave}
                disabled={isSaving}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-4 py-1 font-black text-white cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isSaving ? 'Saving...' : 'Confirm & Save Rate Card'}
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/30 px-5 py-3.5 text-xs">
          <span className="text-muted-foreground">
            {canEditRates
              ? hasUnsavedChanges
                ? `Unsaved changes: ${rateDiff.added.length} new, ${rateDiff.modified.length} edited, ${rateDiff.removed.length} cleared`
                : 'Rates apply automatically to future bills & bookings.'
              : 'Read-only view (Owner or Manager required to edit rates).'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRequestClose}
              className="rounded-xl border border-border bg-background px-4 py-1.5 font-semibold text-foreground hover:bg-muted cursor-pointer"
            >
              Close
            </button>
            {canEditRates && !showConfirmSave && (
              <button
                type="button"
                onClick={handleRequestSave}
                disabled={isSaving}
                className="rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-5 py-1.5 font-bold text-white shadow-xs transition cursor-pointer"
              >
                {isSaving ? 'Saving...' : hasUnsavedChanges ? 'Review & Save Rate Card' : 'Save Rate Card'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
