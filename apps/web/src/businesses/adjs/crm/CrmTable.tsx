'use client';

import { memo, useState } from 'react';
import {
  Search,
  MessageCircle,
  Trash2,
  Pencil,
  Store,
  Package,
  MapPin,
} from 'lucide-react';
import { PrintboothLeadItem, PrintboothLeadStatusType } from '../types';
import {
  getStatusBadgeClass,
  formatDateToDMY,
  normalizeStatus,
  formatWhatsAppLink,
} from './crmUtils';

interface CrmTableProps {
  leads: PrintboothLeadItem[];
  selectedMonthName: string;
  selectedYear: string;
  searchTerm: string;
  setSearchTerm: (s: string) => void;
  statusFilter: string;
  setStatusFilter: (s: string) => void;
  dateFilter: string;
  setDateFilter: (s: string) => void;
  sortBy: 'newest' | 'oldest' | 'name';
  setSortBy: (s: 'newest' | 'oldest' | 'name') => void;
  onUpdateStatus: (leadId: string, newStatus: PrintboothLeadStatusType) => void;
  onUpdateCalls: (leadId: string, calls: number) => void;
  onOpenNotes: (lead: PrintboothLeadItem) => void;
  onEditLead: (lead: PrintboothLeadItem) => void;
  onDeleteLead: (leadId: string) => void;
}

export const CrmTable = memo(function CrmTable({
  leads,
  selectedMonthName,
  selectedYear,
  searchTerm,
  setSearchTerm,
  statusFilter,
  setStatusFilter,
  dateFilter,
  setDateFilter,
  sortBy,
  setSortBy,
  onUpdateStatus,
  onUpdateCalls,
  onOpenNotes,
  onEditLead,
  onDeleteLead,
}: CrmTableProps) {
  const [leadToDelete, setLeadToDelete] = useState<PrintboothLeadItem | null>(null);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col font-sans">
      {/* Table Toolbar */}
      <div className="p-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3 text-xs">
        {/* Search */}
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search merchant, phone, shop, city, notes..."
            className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Status filter */}
          <div className="flex items-center space-x-1.5">
            <span className="font-bold text-slate-500 text-[11px]">Status:</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="notselected">Not Selected</option>
              <option value="interested">Interested</option>
              <option value="followup">Follow-up</option>
              <option value="negotiation">Negotiation</option>
              <option value="converted">Converted (Machine Sold)</option>
              <option value="notpicked">Not Picked</option>
              <option value="notinterested">Not Interested</option>
            </select>
          </div>

          {/* Date filter */}
          <div className="flex items-center space-x-1.5">
            <span className="font-bold text-slate-500 text-[11px]">Date:</span>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            />
            {dateFilter && (
              <button
                onClick={() => setDateFilter('')}
                className="text-[10px] text-blue-700 font-bold hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          {/* Sort */}
          <div className="flex items-center space-x-1.5">
            <span className="font-bold text-slate-500 text-[11px]">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="name">Merchant Name (A-Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Leads Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-extrabold text-[10.5px]">
            <tr>
              <th className="py-3 px-2.5 w-10 text-center">#</th>
              <th className="py-3 px-3 min-w-[155px]">Merchant / Shop Name</th>
              <th className="py-3 px-3 min-w-[125px]">Phone Number</th>
              <th className="py-3 px-3 min-w-[92px]">Date</th>
              <th className="py-3 px-2.5 w-[124px]">Status</th>
              <th className="py-3 px-3 min-w-[230px]">Notes</th>
              <th className="py-3 px-2.5 w-[64px] text-center">Calls</th>
              <th className="py-3 px-3 w-[80px] text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
            {leads.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-400">
                  <Package className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                  <p className="font-bold text-slate-600">No kiosk inquiries found for this filter</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Click &quot;+ Add New Lead&quot; to record an inquiry.</p>
                </td>
              </tr>
            ) : (
              leads.map((lead, idx) => {
                const isConverted = lead.status === 'Converted';
                const filledNotes = lead.notesList.map((n) => n.trim()).filter(Boolean);
                const notesFilledCount = filledNotes.length;
                const latestNote = notesFilledCount > 0 ? filledNotes[notesFilledCount - 1] : '';
                const waLink = formatWhatsAppLink(lead.phone);

                return (
                  <tr key={lead.id} className="hover:bg-blue-50/30 transition">
                    {/* Index */}
                    <td className="py-3.5 px-2.5 text-center text-slate-400 font-mono font-bold text-[11px]">
                      {idx + 1}
                    </td>

                    {/* Merchant & Business */}
                    <td className="py-3.5 px-3">
                      <div className="space-y-1">
                        <span className="font-extrabold text-slate-900 block text-xs">
                          {lead.clientName}
                        </span>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {lead.shopName && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                              <Store className="h-3 w-3 text-slate-400" />
                              <span>{lead.shopName}</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditLead(lead)}
                            title={lead.city?.trim() ? 'Click to edit location / lead details' : 'Click to add location'}
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold border transition cursor-pointer ${
                              lead.city?.trim()
                                ? 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                                : 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200/80 hover:text-slate-800'
                            }`}
                          >
                            <MapPin
                              className={`h-2.5 w-2.5 shrink-0 ${
                                lead.city?.trim() ? 'text-blue-600' : 'text-slate-400'
                              }`}
                            />
                            <span>{lead.city?.trim() || 'Add Location'}</span>
                          </button>
                        </div>

                        {/* Converted Kiosk Model & City (ONLY SHOWN IF CONVERTED) */}
                        {isConverted && lead.kioskModel && (
                          <div className="inline-flex items-center gap-1 rounded bg-blue-100 text-blue-900 px-2 py-0.5 text-[10px] font-extrabold border border-blue-200 mt-0.5">
                            <Package className="h-3 w-3 text-blue-700" />
                            <span>{lead.kioskModel}</span>
                            {lead.installationCity && (
                              <span className="text-blue-700 font-normal">({lead.installationCity})</span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>

                    {/* Phone Number */}
                    <td className="py-3.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span>{lead.phone}</span>
                        {waLink && (
                          <a
                            href={waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-emerald-600 hover:text-emerald-700 transition"
                            title="Chat on WhatsApp"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </td>

                    {/* Date (3rd data column) */}
                    <td className="py-3.5 px-3 font-mono text-[11px] text-slate-600 font-semibold whitespace-nowrap">
                      {formatDateToDMY(lead.leadDate)}
                    </td>

                    {/* Status Dropdown (Compact Width) */}
                    <td className="py-3.5 px-2.5">
                      <select
                        value={lead.status}
                        onChange={(e) => onUpdateStatus(lead.id, e.target.value as PrintboothLeadStatusType)}
                        className={`w-[116px] max-w-[120px] truncate rounded-xl border px-2 py-1 text-xs font-bold transition focus:outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer ${getStatusBadgeClass(
                          lead.status
                        )}`}
                      >
                        <option value="Not Selected">Not Selected</option>
                        <option value="Interested">Interested</option>
                        <option value="Follow-up">Follow-up</option>
                        <option value="Negotiation">Negotiation</option>
                        <option value="Converted">Converted</option>
                        <option value="Not Picked">Not Picked</option>
                        <option value="Not Interested">Not Interested</option>
                      </select>
                    </td>

                    {/* Notes (Latest Bold Note + x/5 & Blue Pencil at row end) */}
                    <td className="py-3.5 px-3">
                      <div className="flex items-center justify-between gap-2.5 min-w-[220px] max-w-[320px]">
                        <div
                          onClick={() => onOpenNotes(lead)}
                          title={latestNote || 'Click to add note'}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          {latestNote ? (
                            <p className="text-[12.5px] leading-snug font-bold text-slate-900 break-words line-clamp-2">
                              {latestNote}
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-400 italic">No notes added</p>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => onOpenNotes(lead)}
                          className="shrink-0 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-bold text-blue-600 hover:bg-blue-50 transition cursor-pointer"
                          title={notesFilledCount > 0 ? `Edit notes (${notesFilledCount}/5)` : 'Add note'}
                          aria-label={`Edit notes (${notesFilledCount}/5)`}
                        >
                          <span className="font-mono">{notesFilledCount}/5</span>
                          <Pencil className="h-3.5 w-3.5 shrink-0 text-blue-600" />
                        </button>
                      </div>
                    </td>

                    {/* Calls (Compact: Number + Dropdown Chevron Only) */}
                    <td className="py-3.5 px-2.5 text-center">
                      <select
                        value={lead.callCount}
                        onChange={(e) => onUpdateCalls(lead.id, Number(e.target.value))}
                        aria-label="Calls count"
                        className="w-12 rounded-xl border border-slate-200 bg-white px-1.5 py-1 text-xs font-bold text-slate-800 focus:border-blue-600 focus:outline-none cursor-pointer"
                      >
                        <option value={0}>0</option>
                        <option value={1}>1</option>
                        <option value={2}>2</option>
                        <option value={3}>3</option>
                        <option value={4}>4</option>
                        <option value={5}>5</option>
                      </select>
                    </td>

                    {/* Actions (Red Pencil for Full Lead Edit + Delete Bin) */}
                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => onEditLead(lead)}
                          className="p-1 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 transition cursor-pointer"
                          title="Edit Lead Details"
                          aria-label="Edit Lead Details"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setLeadToDelete(lead)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer"
                          title="Delete Lead"
                          aria-label="Delete Lead"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Delete Confirmation Modal */}
      {leadToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl border border-slate-200 text-slate-900 space-y-3">
            <h4 className="font-extrabold text-sm text-slate-900">Delete Kiosk Lead?</h4>
            <p className="text-xs text-slate-500">
              Are you sure you want to delete lead <span className="font-bold">{leadToDelete.clientName}</span> ({leadToDelete.phone})? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setLeadToDelete(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-1.5 font-bold text-slate-600 hover:bg-slate-50 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onDeleteLead(leadToDelete.id);
                  setLeadToDelete(null);
                }}
                className="rounded-xl bg-rose-600 hover:bg-rose-700 px-3.5 py-1.5 font-bold text-white shadow-sm text-xs"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

