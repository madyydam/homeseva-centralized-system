'use client';

import { useState, useEffect, useMemo } from 'react';
import {
  X,
  ArrowLeft,
  PhoneCall,
  UserPlus,
  History,
  MessageCircle,
  Search,
  FileBarChart2,
  MapPin,
  Store,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { formatYmdToDmy, getWeekdayName } from './attendanceUtils';
import { formatWhatsAppLink, getStatusBadgeClass, formatDateToDMY } from './crm/crmUtils';
import type { DailyWorkReportLeadItem, DailyWorkReportSummary } from '@/lib/crmActivityTracker';

interface DailyWorkReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  apiBasePath: string;
  memberId: string;
  memberName: string;
  memberRole?: string | undefined;
  reportDate: string; // YYYY-MM-DD
  punchIn?: string | null | undefined;
  punchOut?: string | null | undefined;
  triggeredByPunchOut?: boolean | undefined;
}

type DrillFilter =
  | { type: 'added' }
  | { type: 'called' }
  | { type: 'old_called' }
  | { type: 'status'; value: string };

const STATUS_DISPLAY_ORDER = [
  'Interested',
  'Follow-up',
  'Negotiation',
  'Converted',
  'Not Picked',
  'Not Interested',
  'Not Selected',
];

export function DailyWorkReportModal({
  isOpen,
  onClose,
  apiBasePath,
  memberId,
  memberName,
  memberRole,
  reportDate,
  punchIn,
  punchOut,
  triggeredByPunchOut = false,
}: DailyWorkReportModalProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [summary, setSummary] = useState<DailyWorkReportSummary>({
    addedCount: 0,
    totalCallsCount: 0,
    oldLeadsCalledCount: 0,
    newLeadsCalledCount: 0,
    statusCounts: {},
  });
  const [leads, setLeads] = useState<DailyWorkReportLeadItem[]>([]);
  const [drillFilter, setDrillFilter] = useState<DrillFilter | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedNotesIds, setExpandedNotesIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!isOpen || !memberId || !reportDate) return;
    setDrillFilter(null);
    setSearchTerm('');
    setExpandedNotesIds(new Set());

    const controller = new AbortController();
    setIsLoading(true);
    setErrorMsg('');

    fetch(
      `${apiBasePath}/daily-work-report?memberId=${encodeURIComponent(memberId)}&date=${encodeURIComponent(
        reportDate
      )}`,
      { cache: 'no-store', signal: controller.signal }
    )
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!res.ok || !data?.success) {
          setErrorMsg(data?.error || 'Failed to load daily work report');
          return;
        }
        if (data.summary) setSummary(data.summary);
        if (Array.isArray(data.leads)) setLeads(data.leads);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setErrorMsg('Network error loading daily work report');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });

    return () => controller.abort();
  }, [isOpen, apiBasePath, memberId, reportDate]);

  const orderedStatuses = useMemo(() => {
    const keys = new Set<string>([
      ...STATUS_DISPLAY_ORDER,
      ...Object.keys(summary.statusCounts || {}),
    ]);
    return Array.from(keys).map((status) => ({
      status,
      count: summary.statusCounts?.[status] || 0,
    }));
  }, [summary.statusCounts]);

  const filteredDrillLeads = useMemo(() => {
    if (!drillFilter) return [];
    const q = searchTerm.trim().toLowerCase();

    return leads.filter((l) => {
      let matchesGroup = true;
      if (drillFilter.type === 'added') {
        matchesGroup = l.isNewToday;
      } else if (drillFilter.type === 'old_called') {
        matchesGroup = l.touchedFromOldLead;
      } else if (drillFilter.type === 'called') {
        matchesGroup = hasCallIndicator(l);
      } else if (drillFilter.type === 'status') {
        matchesGroup = l.reportStatus === drillFilter.value;
      }
      if (!matchesGroup) return false;

      if (!q) return true;
      return (
        l.clientName.toLowerCase().includes(q) ||
        l.phone.toLowerCase().includes(q) ||
        l.secondaryLabel.toLowerCase().includes(q) ||
        l.city.toLowerCase().includes(q) ||
        l.notesList.some((n) => n.toLowerCase().includes(q))
      );
    });
  }, [leads, drillFilter, searchTerm]);

  if (!isOpen) return null;

  const drillTitle = !drillFilter
    ? ''
    : drillFilter.type === 'added'
    ? 'Leads Added Today'
    : drillFilter.type === 'called'
    ? 'All Leads Called Today'
    : drillFilter.type === 'old_called'
    ? 'Old Leads Followed Up Today'
    : `Status: ${drillFilter.value}`;

  const toggleNotesExpand = (leadId: string) => {
    setExpandedNotesIds((prev) => {
      const next = new Set(prev);
      if (next.has(leadId)) next.delete(leadId);
      else next.add(leadId);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden text-slate-900 font-sans">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
              <FileBarChart2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  Daily Calling &amp; Lead Report
                </h3>
                {triggeredByPunchOut && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 border border-emerald-200 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                    <CheckCircle2 className="h-3 w-3" />
                    Shift Punched Out
                  </span>
                )}
              </div>
              <p className="text-[11px] font-semibold text-slate-500 mt-0.5 truncate">
                {memberName}
                {memberRole ? ` (${memberRole})` : ''} · {formatYmdToDmy(reportDate)} ({getWeekdayName(reportDate)})
                {punchIn ? ` · In: ${punchIn}` : ''}
                {punchOut ? ` · Out: ${punchOut}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition cursor-pointer shrink-0"
            aria-label="Close Daily Work Report"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
              {errorMsg}
            </div>
          )}

          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center space-y-2.5 text-slate-500">
              <div className="h-7 w-7 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
              <span className="text-xs font-bold">Fetching live CRM calling activity...</span>
            </div>
          ) : drillFilter === null ? (
            /* ── SUMMARY VIEW ── */
            <div className="space-y-5">
              {/* Top 3 Clickable Activity KPIs */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => setDrillFilter({ type: 'added' })}
                  className="group text-left rounded-2xl border border-blue-200 bg-blue-50/70 hover:bg-blue-50 hover:border-blue-400 p-4 transition cursor-pointer"
                >
                  <div className="flex items-center justify-between text-blue-700">
                    <span className="text-[10.5px] font-black uppercase tracking-wider">
                      Leads Added Today
                    </span>
                    <UserPlus className="h-4 w-4 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-2xl font-black font-mono text-slate-900">
                      {summary.addedCount}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-700 group-hover:translate-x-0.5 transition-transform">
                      View <ChevronRight className="h-3 w-3" />
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-blue-700/80 mt-0.5">
                    Created on {formatYmdToDmy(reportDate)}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setDrillFilter({ type: 'called' })}
                  className="group text-left rounded-2xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-50 hover:border-emerald-400 p-4 transition cursor-pointer"
                >
                  <div className="flex items-center justify-between text-emerald-700">
                    <span className="text-[10.5px] font-black uppercase tracking-wider">
                      Total Calls Made
                    </span>
                    <PhoneCall className="h-4 w-4 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-2xl font-black font-mono text-slate-900">
                      {summary.totalCallsCount}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 group-hover:translate-x-0.5 transition-transform">
                      View <ChevronRight className="h-3 w-3" />
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-emerald-700/80 mt-0.5">
                    New: {summary.newLeadsCalledCount} · Old Follow-ups: {summary.oldLeadsCalledCount}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setDrillFilter({ type: 'old_called' })}
                  className="group text-left rounded-2xl border border-amber-200 bg-amber-50/70 hover:bg-amber-50 hover:border-amber-400 p-4 transition cursor-pointer"
                >
                  <div className="flex items-center justify-between text-amber-800">
                    <span className="text-[10.5px] font-black uppercase tracking-wider">
                      Old Leads Updated
                    </span>
                    <History className="h-4 w-4 shrink-0" />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-2xl font-black font-mono text-slate-900">
                      {summary.oldLeadsCalledCount}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-800 group-hover:translate-x-0.5 transition-transform">
                      View <ChevronRight className="h-3 w-3" />
                    </span>
                  </div>
                  <p className="text-[10px] font-semibold text-amber-800/80 mt-0.5">
                    Prior-date leads with new notes/status/calls
                  </p>
                </button>
              </div>

              {/* Status-Wise Breakdown */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                      Status-Wise Breakdown
                    </h4>
                    <p className="text-[11px] text-slate-500 font-medium">
                      Tap any status to inspect live lead details directly in this popup
                    </p>
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-500">
                    {leads.length} Active Record{leads.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {orderedStatuses.map(({ status, count }) => {
                    const badgeClass = getStatusBadgeClass(status);
                    return (
                      <button
                        key={status}
                        type="button"
                        disabled={count === 0}
                        onClick={() => setDrillFilter({ type: 'status', value: status })}
                        className={`text-left rounded-xl border p-3 transition flex flex-col justify-between ${
                          count > 0
                            ? `${badgeClass} hover:shadow-sm cursor-pointer`
                            : 'bg-white border-slate-200 text-slate-400 opacity-60 cursor-default'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-extrabold truncate">{status}</span>
                          {count > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75" />}
                        </div>
                        <span className="mt-2 block text-xl font-black font-mono">{count}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            /* ── SAME-POPUP CRM DETAILS DRILLDOWN VIEW ── */
            <div className="space-y-3.5">
              {/* Drilldown Top Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-200">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDrillFilter(null)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back to Summary</span>
                  </button>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-slate-900">{drillTitle}</span>
                    <span className="rounded-full bg-blue-100 text-blue-800 px-2 py-0.5 text-[10px] font-mono font-black">
                      {filteredDrillLeads.length}
                    </span>
                  </div>
                </div>

                {/* Inline Search */}
                <div className="relative w-full sm:w-56">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Filter name, phone, notes..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs font-semibold text-slate-800 focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              {/* Leads List (Live CRM Details, Zero Duplication) */}
              {filteredDrillLeads.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500 font-semibold">
                  No leads matched this filter on {formatYmdToDmy(reportDate)}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredDrillLeads.map((lead, idx) => {
                    const waLink = formatWhatsAppLink(lead.phone);
                    const isExpanded = expandedNotesIds.has(lead.id);
                    const latestNote = lead.notesList.length > 0 ? lead.notesList[lead.notesList.length - 1] : '';

                    return (
                      <div
                        key={lead.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 hover:border-blue-300 transition space-y-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[10.5px] font-mono font-bold text-slate-400">
                                #{idx + 1}
                              </span>
                              <span className="text-xs font-black text-slate-900">
                                {lead.clientName}
                              </span>
                              {lead.isNewToday ? (
                                <span className="rounded-md bg-blue-50 border border-blue-200 px-1.5 py-0.5 text-[9.5px] font-extrabold text-blue-800">
                                  Added Today
                                </span>
                              ) : lead.touchedFromOldLead ? (
                                <span className="rounded-md bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[9.5px] font-extrabold text-amber-800">
                                  Old Lead Follow-up
                                </span>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 font-medium">
                              <span className="font-mono font-bold text-slate-900 inline-flex items-center gap-1.5">
                                {lead.phone || '—'}
                                {waLink && (
                                  <a
                                    href={waLink}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Open in WhatsApp"
                                    className="text-emerald-600 hover:text-emerald-700"
                                  >
                                    <MessageCircle className="h-3.5 w-3.5" />
                                  </a>
                                )}
                              </span>

                              {lead.secondaryLabel && (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <Store className="h-3 w-3 text-slate-400" />
                                  {lead.secondaryLabel}
                                </span>
                              )}

                              {lead.city && (
                                <span className="inline-flex items-center gap-1 text-slate-500">
                                  <MapPin className="h-3 w-3 text-slate-400" />
                                  {lead.city}
                                </span>
                              )}

                              <span className="font-mono text-slate-400">
                                {formatDateToDMY(lead.leadDate)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10.5px] font-mono font-bold text-slate-700">
                              Calls: {lead.callCount}
                            </span>
                            <span
                              className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-extrabold ${getStatusBadgeClass(
                                lead.reportStatus
                              )}`}
                            >
                              {lead.reportStatus}
                            </span>
                          </div>
                        </div>

                        {/* Notes Summary & Inline Expand */}
                        <div className="pt-2 border-t border-slate-100 text-[11.5px]">
                          {lead.notesList.length === 0 ? (
                            <span className="text-slate-400 italic">No notes recorded</span>
                          ) : (
                            <div className="space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-semibold text-slate-800 break-words flex-1">
                                  {isExpanded ? 'All Notes:' : latestNote}
                                </p>
                                {lead.notesList.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => toggleNotesExpand(lead.id)}
                                    className="shrink-0 inline-flex items-center gap-1 text-[10.5px] font-bold text-blue-700 hover:underline cursor-pointer"
                                  >
                                    <span>{lead.notesList.length}/5 Notes</span>
                                    {isExpanded ? (
                                      <ChevronUp className="h-3 w-3" />
                                    ) : (
                                      <ChevronDown className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                              </div>
                              {isExpanded && (
                                <ul className="space-y-1 pl-3 border-l-2 border-blue-200 text-slate-700">
                                  {lead.notesList.map((noteText, nIdx) => (
                                    <li key={nIdx} className="text-[11px] font-medium">
                                      <span className="font-mono text-slate-400 mr-1.5">
                                        Note {nIdx + 1}:
                                      </span>
                                      {noteText}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 bg-slate-50 shrink-0">
          <span className="text-[11px] font-medium text-slate-500">
            Fetched live from CRM records · No duplicate data stored
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-900 hover:bg-slate-800 px-5 py-2 text-xs font-bold text-white transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function hasCallIndicator(lead: DailyWorkReportLeadItem): boolean {
  if (lead.touchedFromOldLead) return true;
  if (lead.isNewToday) {
    return (
      (lead.reportStatus && lead.reportStatus !== 'Not Selected') ||
      lead.callCount > 0 ||
      lead.notesList.length > 0 ||
      lead.actionsOnDate.some((a) => a === 'status' || a === 'note' || a === 'call')
    );
  }
  return false;
}
