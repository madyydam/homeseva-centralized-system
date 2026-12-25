'use client';

import { useState, useMemo, useEffect, useCallback, useDeferredValue, useRef } from 'react';
import {
  FileSpreadsheet,
  Download,
  Plus,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { PrintboothLeadItem, PrintboothLeadStatusType, KioskModelType } from './types';
import { adjsDb } from './db';
import {
  MONTHS_LIST,
  AVAILABLE_YEARS,
  ParsedImportLead,
  normalizeStatus,
  formatDateToDMY,
  normalizeDateToYMD,
} from './crm/crmUtils';
import { CrmKpiCards, MonthKpiStats } from './crm/CrmKpiCards';
import { CrmTable } from './crm/CrmTable';
import { CrmMonthsView } from './crm/CrmMonthsView';
import { LeadNotesModal } from './crm/LeadNotesModal';
import { AddLeadModal } from './crm/AddLeadModal';
import { ConversionModal } from './crm/ConversionModal';
import { ImportExcelModal } from './crm/ImportExcelModal';

export * from './crm/crmUtils';

interface CrmViewProps {
  initialViewMode?: 'month-selector' | 'month-sheet';
  initialStatusFilter?: string;
  telecallerId?: string | undefined;
  telecallerName?: string | undefined;
  telecallerEmail?: string | undefined;
  onRefresh?: () => void;
}

export function CrmView({
  initialViewMode = 'month-sheet',
  initialStatusFilter = 'all',
  telecallerId,
  telecallerName,
  telecallerEmail,
  onRefresh,
}: CrmViewProps) {
  // Centralized Leads state (Scoped to caller if telecallerId provided)
  const [leads, setLeads] = useState<PrintboothLeadItem[]>(() => adjsDb.getCrmLeads(telecallerId));

  const refreshCentralData = useCallback(() => {
    setLeads([...adjsDb.getCrmLeads(telecallerId)]);
    if (onRefresh) onRefresh();
  }, [telecallerId, onRefresh]);

  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
    } else {
      refreshCentralData();
    }
    adjsDb.syncFromBackend(telecallerId);
    const unsubscribe = adjsDb.subscribe(() => {
      refreshCentralData();
    });
    return () => unsubscribe();
  }, [refreshCentralData, telecallerId]);

  // NAVIGATION / VIEW MODE: 'month-selector' vs 'month-sheet'
  const [viewMode, setViewMode] = useState<'month-selector' | 'month-sheet'>(initialViewMode);
  const [selectedYear, setSelectedYear] = useState<string>(() => String(new Date().getFullYear()));
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    String(new Date().getMonth() + 1).padStart(2, '0')
  );

  // Table Filters (within month sheet - Status, Date & Sort)
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [statusFilter, setStatusFilter] = useState<string>(initialStatusFilter);
  const [dateFilter, setDateFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name'>('newest');

  // Modals & Feedback
  const [showAddLeadModal, setShowAddLeadModal] = useState(false);
  const [editingLead, setEditingLead] = useState<PrintboothLeadItem | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [activeNotesLead, setActiveNotesLead] = useState<PrintboothLeadItem | null>(null);
  const [conversionModalLead, setConversionModalLead] = useState<PrintboothLeadItem | null>(null);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [syncError, setSyncError] = useState<string>('');

  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  useEffect(() => {
    const unsubErr = adjsDb.subscribeErrors((msg) => setSyncError(msg));
    return () => unsubErr();
  }, []);

  const activeMonthObj = useMemo(() => {
    return MONTHS_LIST.find((m) => m.value === selectedMonth) || MONTHS_LIST[9]!;
  }, [selectedMonth]);

  // Leads for the selected month and year
  const currentMonthLeads = useMemo(() => {
    return leads.filter((lead) => {
      if (!lead.leadDate) return false;
      const parts = lead.leadDate.split('-');
      if (parts.length >= 2) {
        return parts[0] === selectedYear && parts[1] === selectedMonth;
      }
      return false;
    });
  }, [leads, selectedYear, selectedMonth]);

  // KPI calculations for the selected month
  const monthKpis: MonthKpiStats = useMemo(() => {
    let converted = 0;
    let interested = 0;
    let followUp = 0;
    let notPicked = 0;
    let notInterested = 0;

    for (const lead of currentMonthLeads) {
      const norm = normalizeStatus(lead.status);
      if (norm === 'converted') converted++;
      else if (norm === 'interested') interested++;
      else if (norm === 'followup' || norm === 'negotiation') followUp++;
      else if (norm === 'notpicked') notPicked++;
      else if (norm === 'notinterested') notInterested++;
    }

    return {
      total: currentMonthLeads.length,
      converted,
      interested,
      followUp,
      notPicked,
      notInterested,
    };
  }, [currentMonthLeads]);

  // Filtered Leads for Table
  const tableLeads = useMemo(() => {
    return currentMonthLeads
      .filter((lead) => {
        // Status filter
        if (statusFilter !== 'all') {
          const leadNorm = normalizeStatus(lead.status);
          const filterNorm = normalizeStatus(statusFilter);
          if (leadNorm !== filterNorm) {
            // Handle combined filter if needed
            if (!(filterNorm === 'followup' && leadNorm === 'negotiation')) {
              return false;
            }
          }
        }

        // Date filter
        if (dateFilter) {
          const leadYmd = normalizeDateToYMD(lead.leadDate);
          if (leadYmd !== dateFilter) return false;
        }

        // Search term filter
        if (deferredSearchTerm.trim()) {
          const q = deferredSearchTerm.toLowerCase();
          const matchName = lead.clientName.toLowerCase().includes(q);
          const matchPhone = lead.phone.toLowerCase().includes(q);
          const matchShop = (lead.shopName || '').toLowerCase().includes(q);
          const matchModel = (lead.kioskModel || '').toLowerCase().includes(q);
          const matchCity = (lead.city || lead.installationCity || '').toLowerCase().includes(q);
          const matchNotes = lead.notesList.some((n) => n.toLowerCase().includes(q));
          if (!matchName && !matchPhone && !matchShop && !matchModel && !matchCity && !matchNotes) {
            return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') {
          return a.clientName.localeCompare(b.clientName);
        }
        if (sortBy === 'oldest') {
          return (a.leadDate || '').localeCompare(b.leadDate || '');
        }
        // default newest
        return (b.leadDate || '').localeCompare(a.leadDate || '');
      });
  }, [currentMonthLeads, statusFilter, dateFilter, deferredSearchTerm, sortBy]);

  // Month navigation handlers
  const handlePrevMonth = () => {
    const curIdx = MONTHS_LIST.findIndex((m) => m.value === selectedMonth);
    if (curIdx > 0) {
      setSelectedMonth(MONTHS_LIST[curIdx - 1]!.value);
    } else {
      setSelectedMonth('12');
      const curYearNum = Number(selectedYear);
      if (curYearNum > 2024) setSelectedYear(String(curYearNum - 1));
    }
  };

  const handleNextMonth = () => {
    const curIdx = MONTHS_LIST.findIndex((m) => m.value === selectedMonth);
    if (curIdx < MONTHS_LIST.length - 1) {
      setSelectedMonth(MONTHS_LIST[curIdx + 1]!.value);
    } else {
      setSelectedMonth('01');
      const curYearNum = Number(selectedYear);
      const maxYear = Math.max(2026, new Date().getFullYear());
      if (curYearNum < maxYear) setSelectedYear(String(curYearNum + 1));
    }
  };

  // Status change handler
  const handleUpdateStatus = useCallback((leadId: string, newStatus: PrintboothLeadStatusType) => {
    if (newStatus === 'Converted') {
      const target = adjsDb.getCrmLeads(telecallerId).find((l) => l.id === leadId);
      if (target) {
        setConversionModalLead(target);
        return;
      }
    }

    adjsDb.updateCrmLead(leadId, { status: newStatus });
  }, [telecallerId]);

  // Confirm conversion with Kiosk details
  const handleConfirmConversion = (
    leadId: string,
    kioskModel: KioskModelType,
    installationCity: string,
    unitsOrdered: number
  ) => {
    adjsDb.updateCrmLead(leadId, {
      status: 'Converted',
      kioskModel,
      installationCity,
      unitsOrdered,
    });

    // Auto-create order in machine sales pipeline
    const lead = leads.find((l) => l.id === leadId);
    if (lead) {
      adjsDb.addOrder({
        id: `PB-ORD-${Date.now().toString().slice(-4)}`,
        orderNumber: `PB/${new Date().getFullYear()}/${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 6).toUpperCase() : String(Date.now()).slice(-5)}`,
        merchantName: lead.clientName,
        phone: lead.phone,
        shopName: lead.shopName || lead.clientName,
        kioskModel,
        units: unitsOrdered || 1,
        unitPrice: 285000,
        totalAmount: (unitsOrdered || 1) * 285000,
        stage: 'Order Booked',
        city: installationCity,
        orderDate: new Date().toISOString().split('T')[0] || '',
      });
    }
  };

  const handleUpdateCalls = useCallback((leadId: string, calls: number) => {
    adjsDb.updateCrmLead(leadId, { callCount: calls });
  }, []);

  const handleSaveNotes = useCallback((leadId: string, notes: [string, string, string, string, string]) => {
    adjsDb.updateLeadNotes(leadId, notes);
  }, []);

  const handleDeleteLead = useCallback((leadId: string) => {
    adjsDb.deleteCrmLead(leadId);
  }, []);

  const handleOpenNotes = useCallback((lead: PrintboothLeadItem) => {
    setActiveNotesLead(lead);
  }, []);

  const handleEditLead = useCallback((lead: PrintboothLeadItem) => {
    setEditingLead(lead);
  }, []);

  const generateUUID = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  };

  const handleCreateLead = (leadData: Omit<PrintboothLeadItem, 'id' | 'createdAt' | 'updatedAt'>) => {
    const newLead: PrintboothLeadItem = {
      ...leadData,
      telecallerId: telecallerId || undefined,
      telecallerName: telecallerName || undefined,
      telecallerEmail: telecallerEmail || undefined,
      id: generateUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    adjsDb.addCrmLead(newLead);
  };

  const handleUpdateLeadDetails = (leadId: string, updates: Partial<PrintboothLeadItem>) => {
    adjsDb.updateCrmLead(leadId, updates);
  };

  const handleBatchImport = (importedList: Omit<PrintboothLeadItem, 'id' | 'createdAt' | 'updatedAt'>[]) => {
    const toInsert: PrintboothLeadItem[] = importedList.map((item) => ({
      ...item,
      telecallerId: telecallerId || undefined,
      telecallerName: telecallerName || undefined,
      telecallerEmail: telecallerEmail || undefined,
      id: generateUUID(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }));
    adjsDb.batchAddCrmLeads(toInsert);
  };

  // Export Excel (.xlsx) with complete structured columns matching Import format
  const handleExportExcel = useCallback(async () => {
    if (tableLeads.length === 0) return;
    try {
      setIsExportingExcel(true);
      const XLSX = await import('xlsx');

      const headers = [
        'Merchant Name',
        'Phone Number',
        'Shop / Store Name',
        'Location Category',
        'Status',
        'Date (DD/MM/YYYY)',
        'Calls (0-5)',
        'Note 1',
        'Note 2',
        'Note 3',
        'Note 4',
        'Note 5',
        'Kiosk Model',
        'Units Ordered',
        'Installation City',
        'Telecaller Name',
        'Telecaller Email',
      ];

      const rows = tableLeads.map((l) => [
        l.clientName || "Don't know",
        l.phone || '',
        l.shopName || '',
        l.locationCategory || '',
        l.status || '',
        formatDateToDMY(l.leadDate),
        l.callCount ?? 0,
        l.notesList?.[0] || '',
        l.notesList?.[1] || '',
        l.notesList?.[2] || '',
        l.notesList?.[3] || '',
        l.notesList?.[4] || '',
        l.kioskModel || '',
        l.unitsOrdered || '',
        l.installationCity || '',
        l.telecallerName || telecallerName || '',
        l.telecallerEmail || telecallerEmail || '',
      ]);

      const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      worksheet['!cols'] = [
        { wch: 22 }, // Merchant Name
        { wch: 16 }, // Phone Number
        { wch: 26 }, // Shop Name
        { wch: 24 }, // Category
        { wch: 16 }, // Status
        { wch: 18 }, // Date
        { wch: 14 }, // Calls
        { wch: 36 }, // Note 1
        { wch: 36 }, // Note 2
        { wch: 30 }, // Note 3
        { wch: 30 }, // Note 4
        { wch: 30 }, // Note 5
        { wch: 32 }, // Kiosk Model
        { wch: 16 }, // Units Ordered
        { wch: 20 }, // Installation City
        { wch: 22 }, // Telecaller Name
        { wch: 26 }, // Telecaller Email
      ];

      const workbook = XLSX.utils.book_new();
      const sheetName = `Leads - ${activeMonthObj.short} ${selectedYear}`;
      XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
      XLSX.writeFile(workbook, `ADJS_Printbooth_Leads_${activeMonthObj.short}_${selectedYear}.xlsx`);
    } catch (err: any) {
      console.error('Export Excel failed:', err);
      setSyncError('Failed to export Excel file: ' + (err?.message || 'Error'));
    } finally {
      setIsExportingExcel(false);
    }
  }, [tableLeads, activeMonthObj, selectedYear, telecallerName, telecallerEmail]);

  return (
    <div className="space-y-5 font-sans">
      {syncError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-800">
          <span>{syncError}</span>
          <button
            type="button"
            onClick={() => setSyncError('')}
            className="rounded-lg p-1 text-rose-500 hover:bg-rose-100 hover:text-rose-800 transition cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {/* Main View Mode Render */}
      {viewMode === 'month-selector' ? (
        <CrmMonthsView
          selectedYear={selectedYear}
          setSelectedYear={setSelectedYear}
          leads={leads}
          onSelectMonth={(mVal) => {
            setSelectedMonth(mVal);
            setViewMode('month-sheet');
          }}
        />
      ) : (
        <div className="space-y-4">
          {/* Top Month Sheet Single-Row Ribbon */}
          <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs">
            {/* Left: Back to Months */}
            <button
              onClick={() => setViewMode('month-selector')}
              className="inline-flex items-center space-x-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3.5 py-2 text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-slate-500" />
              <span>Back to Months</span>
            </button>

            {/* Right: Month Stepper + Import + Export + Add Lead in One Row */}
            <div className="flex items-center space-x-2">
              {/* Month Stepper */}
              <div className="flex items-center rounded-xl border border-slate-200 bg-slate-50 p-1">
                <button
                  onClick={handlePrevMonth}
                  className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-slate-900 transition"
                  title="Previous Month"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-2.5 text-xs font-black text-slate-800 font-mono">
                  {activeMonthObj.short} {selectedYear}
                </span>
                <button
                  onClick={handleNextMonth}
                  className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-slate-900 transition"
                  title="Next Month"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <button
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center space-x-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer"
                title="Import Leads from Excel Sheet (.xlsx, .xls, .csv)"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-blue-600" />
                <span>Import Excel</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={isExportingExcel || tableLeads.length === 0}
                className="inline-flex items-center space-x-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 transition shadow-2xs cursor-pointer disabled:opacity-50"
                title="Export Leads to Microsoft Excel (.xlsx)"
              >
                {isExportingExcel ? (
                  <div className="h-3.5 w-3.5 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>Export Excel</span>
              </button>

              <button
                onClick={() => setShowAddLeadModal(true)}
                className="inline-flex items-center space-x-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>+ Add New Lead</span>
              </button>
            </div>
          </div>

          {/* KPI Stat Cards */}
          <CrmKpiCards
            stats={monthKpis}
            currentFilter={statusFilter}
            onFilterChange={(newF) => setStatusFilter(newF)}
          />

          {/* Leads Table */}
          <CrmTable
            leads={tableLeads}
            selectedMonthName={activeMonthObj.name}
            selectedYear={selectedYear}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            dateFilter={dateFilter}
            setDateFilter={setDateFilter}
            sortBy={sortBy}
            setSortBy={setSortBy}
            onUpdateStatus={handleUpdateStatus}
            onUpdateCalls={handleUpdateCalls}
            onOpenNotes={handleOpenNotes}
            onEditLead={handleEditLead}
            onDeleteLead={handleDeleteLead}
          />
        </div>
      )}

      {/* MODALS */}
      {(showAddLeadModal || editingLead) && (
        <AddLeadModal
          key={editingLead ? editingLead.id : 'add-new-lead'}
          isOpen={showAddLeadModal || Boolean(editingLead)}
          onClose={() => {
            setShowAddLeadModal(false);
            setEditingLead(null);
          }}
          selectedMonthName={activeMonthObj.name}
          selectedYear={selectedYear}
          defaultDate={(() => {
            const now = new Date();
            const isCurMonth =
              selectedYear === String(now.getFullYear()) &&
              selectedMonth === String(now.getMonth() + 1).padStart(2, '0');
            return `${selectedYear}-${selectedMonth}-${
              isCurMonth ? String(now.getDate()).padStart(2, '0') : '01'
            }`;
          })()}
          existingLeads={leads}
          editingLead={editingLead}
          onSave={handleCreateLead}
          onUpdate={handleUpdateLeadDetails}
        />
      )}

      {activeNotesLead && (
        <LeadNotesModal
          isOpen={Boolean(activeNotesLead)}
          onClose={() => setActiveNotesLead(null)}
          lead={activeNotesLead}
          onSaveNotes={handleSaveNotes}
        />
      )}

      {conversionModalLead && (
        <ConversionModal
          isOpen={Boolean(conversionModalLead)}
          onClose={() => setConversionModalLead(null)}
          lead={conversionModalLead}
          onConfirm={handleConfirmConversion}
        />
      )}

      {showImportModal && (
        <ImportExcelModal
          isOpen={showImportModal}
          onClose={() => setShowImportModal(false)}
          existingLeads={leads}
          defaultMonth={selectedMonth}
          defaultYear={selectedYear}
          onImportLeads={handleBatchImport}
        />
      )}
    </div>
  );
}

