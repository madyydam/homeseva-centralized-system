import React, { useState, useMemo } from 'react';
import { useInventory } from '../InventoryContext';
import { StockMovementType } from '../types';
import { ImportItemsExcelModal } from './ImportItemsExcelModal';
import {
  Search,
  ArrowRight,
  ShieldCheck,
  PlusCircle,
  Download,
  Upload,
  X,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';

const MOVEMENT_TYPES: { key: string; label: string }[] = [
  { key: 'all', label: 'All Movements' },
  { key: 'OPENING', label: 'Opening Stock' },
  { key: 'PURCHASE', label: 'Purchases' },
  { key: 'DISPATCH', label: 'Dispatches' },
  { key: 'RETURN_GOOD', label: 'Returns (Good)' },
  { key: 'RETURN_BROKEN', label: 'Returns (Broken)' },
  { key: 'RETURN_MISSING', label: 'Returns (Missing)' },
  { key: 'WASH_DONE', label: 'Washed / Restocked' },
  { key: 'ADJUSTMENT', label: 'Adjustments' },
];

export const LedgerView: React.FC = () => {
  const { ledger, items, addStockAdjustment, importStockFromExcel, role } = useInventory();
  const [selectedType, setSelectedType] = useState<string>('all');
  const [selectedItemId, setSelectedItemId] = useState<string>('all');
  const [search, setSearch] = useState('');

  // + Add Stock Modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [addEntryItemId, setAddEntryItemId] = useState('');
  const [addEntryType, setAddEntryType] = useState<StockMovementType>('PURCHASE');
  const [adjustDirection, setAdjustDirection] = useState<'add' | 'deduct'>('add');
  const [addEntryQty, setAddEntryQty] = useState(50);
  const [addEntryReason, setAddEntryReason] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  // Import Excel Modal & feedback banner
  const [showImportModal, setShowImportModal] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    message: string;
    errors: string[];
  } | null>(null);

  const canManageStock =
    role === 'owner' ||
    role === 'manager' ||
    role === 'godown' ||
    (role as string) === 'General Manager' ||
    (role as string) === 'general_manager';

  const filteredLedger = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledger.filter((entry) => {
      const matchType = selectedType === 'all' || entry.type === selectedType;
      if (!matchType) return false;
      const matchItem = selectedItemId === 'all' || entry.item_id === selectedItemId;
      if (!matchItem) return false;
      if (!q) return true;
      return (
        entry.item_name.toLowerCase().includes(q) ||
        (entry.booking_number && entry.booking_number.toLowerCase().includes(q)) ||
        entry.reason.toLowerCase().includes(q) ||
        entry.user.toLowerCase().includes(q)
      );
    });
  }, [ledger, selectedType, selectedItemId, search]);

  const handleOpenAddModal = () => {
    setAddEntryItemId(items[0]?.id || '');
    setAddEntryType('PURCHASE');
    setAdjustDirection('add');
    setAddEntryQty(50);
    setAddEntryReason('');
    setAddError(null);
    setShowAddModal(true);
  };

  const handleSubmitAddStock = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);

    const targetId = addEntryItemId || items[0]?.id || '';
    if (!targetId) {
      setAddError('Please add an item in Item Master first before recording stock.');
      return;
    }

    const absQty = Math.abs(Math.trunc(Number(addEntryQty) || 0));
    const signedQty =
      addEntryType === 'ADJUSTMENT' && adjustDirection === 'deduct'
        ? -absQty
        : absQty;

    const result = addStockAdjustment(targetId, addEntryType, signedQty, addEntryReason.trim());
    if (!result.ok) {
      setAddError(result.error || 'Could not record stock movement.');
      return;
    }

    setShowAddModal(false);
    setAddEntryReason('');
    setAddError(null);
  };

  const handleExportExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const exportData = filteredLedger.map((entry, idx) => ({
        'Sr No': idx + 1,
        'Timestamp': new Date(entry.created_at).toLocaleString('en-IN'),
        'Item Name': entry.item_name,
        'Movement Type': entry.type,
        'Quantity (pcs)': entry.quantity,
        'Flow From': entry.bucket_from || '—',
        'Flow To': entry.bucket_to || '—',
        'Booking Reference': entry.booking_number || '—',
        'User': entry.user,
        'Reason / Notes': entry.reason,
      }));

      const worksheet = XLSX.utils.json_to_sheet(exportData);
      worksheet['!cols'] = [
        { wch: 8 },
        { wch: 22 },
        { wch: 30 },
        { wch: 18 },
        { wch: 16 },
        { wch: 16 },
        { wch: 16 },
        { wch: 18 },
        { wch: 14 },
        { wch: 35 },
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Stock Ledger');
      const dateStr = new Date().toISOString().split('T')[0];
      XLSX.writeFile(workbook, `Crockery_Stock_Ledger_${dateStr}.xlsx`);
    } catch (err) {
      console.error('Error exporting ledger to Excel:', err);
      alert('Failed to export Stock Ledger to Excel.');
    }
  };

  const getTypeBadge = (type: StockMovementType) => {
    switch (type) {
      case 'OPENING':
        return <span className="bg-indigo-500/10 text-indigo-600 px-2 py-0.5 rounded text-[10px] font-bold">OPENING</span>;
      case 'DISPATCH':
        return <span className="bg-blue-500/10 text-blue-600 px-2 py-0.5 rounded text-[10px] font-bold">DISPATCH</span>;
      case 'RETURN_GOOD':
        return <span className="bg-emerald-500/10 text-emerald-600 px-2 py-0.5 rounded text-[10px] font-bold">RETURN (GOOD)</span>;
      case 'RETURN_BROKEN':
        return <span className="bg-amber-500/10 text-amber-600 px-2 py-0.5 rounded text-[10px] font-bold">BREAKAGE</span>;
      case 'RETURN_MISSING':
        return <span className="bg-rose-500/10 text-rose-600 px-2 py-0.5 rounded text-[10px] font-bold">MISSING</span>;
      case 'WASH_DONE':
        return <span className="bg-purple-500/10 text-purple-600 px-2 py-0.5 rounded text-[10px] font-bold">WASHED</span>;
      case 'PURCHASE':
        return <span className="bg-cyan-500/10 text-cyan-600 px-2 py-0.5 rounded text-[10px] font-bold">PURCHASE</span>;
      case 'ADJUSTMENT':
        return <span className="bg-slate-500/10 text-slate-700 px-2 py-0.5 rounded text-[10px] font-bold">ADJUSTMENT</span>;
      default:
        return <span className="bg-muted text-muted-foreground px-2 py-0.5 rounded text-[10px] font-bold">{type}</span>;
    }
  };

  const selectedModalItem = items.find((i) => i.id === (addEntryItemId || items[0]?.id));

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <h2 className="text-base font-bold text-foreground">
                Automatic Stock Ledger (Audit Trail)
              </h2>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Track purchases, opening balances, breakage/missing write-offs, adjustments, dispatches, and returns. Breakage &amp; missing entries deduct from Main stock and add to Written Off.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="rounded-lg border border-input bg-background px-3 py-1.5 text-xs text-foreground font-medium"
            >
              <option value="all">-- Filter By Item --</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-52">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search booking #, reason..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-input bg-background pl-8 pr-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
              />
            </div>

            <button
              type="button"
              onClick={handleExportExcel}
              title="Export Stock Ledger to Excel (.xlsx)"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 active:scale-95 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Excel</span>
            </button>

            {canManageStock && (
              <>
                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  title="Import stock movements and items via Excel with downloadable sample template"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-600/30 bg-blue-500/10 px-3 py-2 text-xs font-bold text-blue-700 dark:text-blue-400 hover:bg-blue-500/20 active:scale-95 transition cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import Excel</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenAddModal}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-700 active:scale-95 transition cursor-pointer"
                >
                  <PlusCircle className="h-4 w-4" />
                  <span>+ Add Stock</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Excel Import Summary Banner */}
        {importFeedback && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs space-y-1">
            <div className="flex items-center justify-between gap-2 text-emerald-800 font-bold">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                {importFeedback.message}
              </span>
              <button
                type="button"
                onClick={() => setImportFeedback(null)}
                className="rounded p-0.5 hover:bg-emerald-500/20 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {importFeedback.errors.length > 0 && (
              <ul className="list-disc pl-5 text-rose-700 text-[11px] space-y-0.5">
                {importFeedback.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Movement Type Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-2 border-t border-border">
          {MOVEMENT_TYPES.map((t) => (
            <button
              key={t.key}
              onClick={() => setSelectedType(t.key)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                selectedType === t.key
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'bg-muted/40 text-muted-foreground hover:bg-muted'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Ledger Table */}
      <div className="rounded-2xl border border-border bg-card shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted/40 text-muted-foreground font-bold border-b border-border">
              <tr>
                <th className="p-3.5">Timestamp</th>
                <th className="p-3.5">Item Name</th>
                <th className="p-3.5">Type</th>
                <th className="p-3.5 text-center">Quantity</th>
                <th className="p-3.5">Bucket Flow</th>
                <th className="p-3.5">Booking Ref</th>
                <th className="p-3.5">User / Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y border-border font-medium">
              {filteredLedger.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-muted-foreground">
                    No stock ledger entries found.
                  </td>
                </tr>
              ) : (
                filteredLedger.map((entry) => {
                  const dateObj = new Date(entry.created_at);
                  const formattedDate = isNaN(dateObj.getTime())
                    ? '—'
                    : dateObj.toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                  return (
                    <tr key={entry.id} className="hover:bg-muted/20 transition">
                      <td className="p-3.5 text-muted-foreground font-mono text-[11px] whitespace-nowrap">
                        {formattedDate}
                      </td>
                      <td className="p-3.5 font-bold text-foreground">
                        {entry.item_name}
                      </td>
                      <td className="p-3.5">{getTypeBadge(entry.type)}</td>
                      <td className="p-3.5 text-center font-mono font-bold text-sm text-foreground">
                        {entry.quantity} pcs
                      </td>
                      <td className="p-3.5 text-xs">
                        {entry.bucket_from || entry.bucket_to ? (
                          <div className="flex items-center gap-1.5 text-muted-foreground">
                            {entry.bucket_from && <span className="font-semibold text-foreground">{entry.bucket_from}</span>}
                            {entry.bucket_from && entry.bucket_to && <ArrowRight className="h-3 w-3" />}
                            {entry.bucket_to && <span className="font-semibold text-emerald-600">{entry.bucket_to}</span>}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="p-3.5 font-mono text-xs font-semibold text-foreground">
                        {entry.booking_number || '—'}
                      </td>
                      <td className="p-3.5 text-xs">
                        <span className="font-semibold text-foreground">{entry.user}:</span>{' '}
                        <span className="text-muted-foreground">{entry.reason}</span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* + Add Stock Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="relative w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl p-6 space-y-4 my-6 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-base font-bold text-foreground">+ Add Stock / Ledger Entry</h3>
                <p className="text-xs text-muted-foreground">
                  Record Purchase, Breakage, Missing, or Manual Adjustment
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {addError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-700 flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{addError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitAddStock} className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-foreground uppercase tracking-wider mb-1">
                  Select Crockery Item
                </label>
                <select
                  value={addEntryItemId || items[0]?.id || ''}
                  onChange={(e) => {
                    setAddEntryItemId(e.target.value);
                    setAddError(null);
                  }}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground cursor-pointer"
                  required
                >
                  {items.length === 0 ? (
                    <option value="">No items in Item Master yet</option>
                  ) : (
                    items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} (In Godown: {item.in_godown} | Main: {item.total_quantity})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-foreground uppercase tracking-wider mb-1">
                  Movement Type
                </label>
                <select
                  value={addEntryType}
                  onChange={(e) => {
                    setAddEntryType(e.target.value as StockMovementType);
                    setAddError(null);
                  }}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground cursor-pointer"
                >
                  <option value="PURCHASE">Purchase / Stock In (+ Godown &amp; Main)</option>
                  <option value="RETURN_BROKEN">Breakage / Damaged (- Godown &amp; Main, + Written Off)</option>
                  <option value="RETURN_MISSING">Missing / Lost (- Godown &amp; Main, + Written Off)</option>
                  <option value="ADJUSTMENT">Adjustment (+/- Godown &amp; Main)</option>
                </select>
              </div>

              {addEntryType === 'ADJUSTMENT' && (
                <div>
                  <label className="block text-[11px] font-bold text-foreground uppercase tracking-wider mb-1">
                    Adjustment Direction
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setAdjustDirection('add')}
                      className={`rounded-xl border px-3 py-2 font-bold cursor-pointer transition ${
                        adjustDirection === 'add'
                          ? 'border-emerald-600 bg-emerald-500/10 text-emerald-700'
                          : 'border-border text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      + Add to Stock
                    </button>
                    <button
                      type="button"
                      onClick={() => setAdjustDirection('deduct')}
                      className={`rounded-xl border px-3 py-2 font-bold cursor-pointer transition ${
                        adjustDirection === 'deduct'
                          ? 'border-rose-600 bg-rose-500/10 text-rose-700'
                          : 'border-border text-muted-foreground hover:bg-muted'
                      }`}
                    >
                      - Deduct from Stock
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-foreground uppercase tracking-wider mb-1">
                  Quantity (pcs)
                </label>
                <input
                  type="number"
                  min={1}
                  value={addEntryQty}
                  onChange={(e) => {
                    setAddEntryQty(Math.max(0, parseInt(e.target.value, 10) || 0));
                    setAddError(null);
                  }}
                  placeholder="e.g. 50"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-foreground font-mono font-bold"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-foreground uppercase tracking-wider mb-1">
                  Reason / Notes / PO Ref
                </label>
                <input
                  type="text"
                  value={addEntryReason}
                  onChange={(e) => setAddEntryReason(e.target.value)}
                  placeholder="e.g. Purchase order PO-981 / Warehouse breakage check"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-foreground font-medium"
                  required
                />
              </div>

              {selectedModalItem && (() => {
                const isLoss = addEntryType === 'RETURN_BROKEN' || addEntryType === 'RETURN_MISSING';
                const absQty = Math.abs(Math.trunc(Number(addEntryQty) || 0));
                const delta = isLoss
                  ? -absQty
                  : addEntryType === 'ADJUSTMENT' && adjustDirection === 'deduct'
                  ? -absQty
                  : absQty;
                const projectedGodown = Math.max(0, selectedModalItem.in_godown + delta);
                const projectedTotal = Math.max(0, selectedModalItem.total_quantity + delta);
                const projectedWrittenOff = isLoss
                  ? selectedModalItem.written_off + absQty
                  : selectedModalItem.written_off;
                const exceedsGodown = isLoss && absQty > selectedModalItem.in_godown;

                return (
                  <div className="rounded-xl border border-border bg-muted/30 p-3 space-y-1 text-xs">
                    <div className="flex justify-between text-muted-foreground">
                      <span>Current Godown / Main:</span>
                      <span className="font-mono font-bold text-foreground">
                        {selectedModalItem.in_godown} / {selectedModalItem.total_quantity} pcs
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>Projected Godown / Main:</span>
                      <span className={`font-mono font-bold ${delta < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        {projectedGodown} / {projectedTotal} pcs
                      </span>
                    </div>
                    {isLoss && (
                      <div className="flex justify-between text-muted-foreground">
                        <span>Projected Written Off:</span>
                        <span className="font-mono font-bold text-rose-600">{projectedWrittenOff} pcs</span>
                      </div>
                    )}
                    {exceedsGodown && (
                      <p className="text-[11px] font-semibold text-rose-600 pt-1">
                        Exceeds available In Godown stock ({selectedModalItem.in_godown} pcs).
                      </p>
                    )}
                  </div>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl text-muted-foreground hover:bg-muted font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={items.length === 0}
                  className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold cursor-pointer transition shadow-sm active:scale-95"
                >
                  Record Stock Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Ledger Excel Import Modal */}
      <ImportItemsExcelModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        existingItems={items}
        onImportSuccess={(rows) => {
          const result = importStockFromExcel(rows);
          setImportFeedback({
            message: `Excel Import complete: ${result.createdCount} new item(s) created, ${result.updatedCount} existing item(s) updated, ${result.movementsCount} Stock Ledger movement(s) posted.`,
            errors: result.errors,
          });
        }}
      />
    </div>
  );
};
