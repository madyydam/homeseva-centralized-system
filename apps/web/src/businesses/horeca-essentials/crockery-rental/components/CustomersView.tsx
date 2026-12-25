import React, { useState, useMemo, useCallback } from 'react';
import { useInventory } from '../InventoryContext';
import { Customer, Invoice } from '../types';
import { canManagerOrOwnerAccess, findCustomerDuplicateWarning } from '../invoiceLineLogic';
import {
  Users,
  Search,
  PlusCircle,
  Phone,
  MapPin,
  FileText,
  ShieldAlert,
  AlertTriangle,
  X,
  CreditCard,
  Building,
  Download,
  Upload,
  FileSpreadsheet,
  Pencil,
  Trash2,
  Tags,
  BookOpen,
} from 'lucide-react';
import { ImportCustomersExcelModal } from './ImportCustomersExcelModal';
import { CustomerRateCardModal } from './CustomerRateCardModal';
import { CustomerLedgerModal } from './CustomerLedgerModal';

interface CustomersViewProps {
  onSelectInvoice?: ((invoice: Invoice) => void) | undefined;
}

export const CustomersView: React.FC<CustomersViewProps> = ({ onSelectInvoice }) => {
  const { customers, customerRates, bookings, invoices, addCustomer, updateCustomer, deleteCustomer, bulkAddCustomers, role } = useInventory();
  const canEditCustomer = canManagerOrOwnerAccess(role);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState<'all' | 'regular' | 'caterer' | 'vip' | 'blacklisted'>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [rateCardCustomerId, setRateCardCustomerId] = useState<string | null>(null);
  const [ledgerCustomerId, setLedgerCustomerId] = useState<string | null>(null);

  const selectedCustomer = useMemo(
    () => (selectedCustomerId ? customers.find((c) => c.id === selectedCustomerId) || null : null),
    [customers, selectedCustomerId]
  );

  const rateCardCustomer = useMemo(
    () => (rateCardCustomerId ? customers.find((c) => c.id === rateCardCustomerId) || null : null),
    [customers, rateCardCustomerId]
  );

  const ledgerCustomer = useMemo(
    () => (ledgerCustomerId ? customers.find((c) => c.id === ledgerCustomerId) || null : null),
    [customers, ledgerCustomerId]
  );

  const rateCountByCustomer = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of customerRates) {
      counts.set(r.customer_id, (counts.get(r.customer_id) || 0) + 1);
    }
    return counts;
  }, [customerRates]);

  // Add / Edit Customer modal state
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [address, setAddress] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [sameShippingAsBilling, setSameShippingAsBilling] = useState(true);
  const [gstin, setGstin] = useState('');
  const [tag, setTag] = useState<'regular' | 'caterer' | 'blacklisted' | 'vip'>('regular');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);
  const [customerToDelete, setCustomerToDelete] = useState<Customer | null>(null);
  const [isDeletingCustomer, setIsDeletingCustomer] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleConfirmDeleteCustomer = async () => {
    if (!customerToDelete || isDeletingCustomer) return;
    setIsDeletingCustomer(true);
    setDeleteError(null);
    const res = await deleteCustomer(customerToDelete.id);
    setIsDeletingCustomer(false);
    if (!res.ok) {
      setDeleteError(res.error || 'Failed to delete customer.');
      return;
    }
    if (selectedCustomerId === customerToDelete.id) {
      setSelectedCustomerId(null);
    }
    if (rateCardCustomerId === customerToDelete.id) {
      setRateCardCustomerId(null);
    }
    if (ledgerCustomerId === customerToDelete.id) {
      setLedgerCustomerId(null);
    }
    setCustomerToDelete(null);
  };

  const { blacklistedCount, vipCount } = useMemo(() => {
    let blacklisted = 0;
    let vip = 0;
    for (let i = 0; i < customers.length; i++) {
      const t = customers[i]?.tag;
      if (t === 'blacklisted') blacklisted++;
      else if (t === 'vip') vip++;
    }
    return { blacklistedCount: blacklisted, vipCount: vip };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      const matchTag = tagFilter === 'all' || c.tag === tagFilter;
      if (!matchTag) return false;
      if (!q) return true;
      return (
        (c.name || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q) ||
        (c.alt_phone || '').toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q) ||
        (c.shipping_address || '').toLowerCase().includes(q) ||
        (c.gstin || '').toLowerCase().includes(q) ||
        (c.notes || '').toLowerCase().includes(q)
      );
    });
  }, [customers, tagFilter, search]);

  const resetCustomerForm = () => {
    setName('');
    setPhone('');
    setAltPhone('');
    setAddress('');
    setShippingAddress('');
    setSameShippingAsBilling(true);
    setGstin('');
    setTag('regular');
    setNotes('');
    setFormError(null);
    setDuplicateWarning(null);
    setIsSavingCustomer(false);
    setEditingCustomer(null);
  };

  const openAddCustomerModal = () => {
    resetCustomerForm();
    setShowCustomerModal(true);
  };

  const openEditCustomerModal = (customer: Customer) => {
    if (!canEditCustomer) return;
    const billing = customer.address || '';
    const shipping = customer.shipping_address || '';
    setEditingCustomer(customer);
    setName(customer.name || '');
    setPhone(customer.phone || '');
    setAltPhone(customer.alt_phone || '');
    setAddress(billing);
    if (shipping && shipping.trim() !== billing.trim()) {
      setShippingAddress(shipping);
      setSameShippingAsBilling(false);
    } else {
      setShippingAddress(billing);
      setSameShippingAsBilling(true);
    }
    setGstin(customer.gstin || '');
    setTag(customer.tag || 'regular');
    setNotes(customer.notes || '');
    setFormError(null);
    setShowCustomerModal(true);
  };

  const closeCustomerModal = () => {
    setShowCustomerModal(false);
    resetCustomerForm();
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingCustomer) return;
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const trimmedAddress = address.trim();
    const trimmedShipping = sameShippingAsBilling ? trimmedAddress : shippingAddress.trim();
    const resolvedShipping = trimmedShipping && trimmedShipping !== trimmedAddress ? trimmedShipping : undefined;

    if (!trimmedName) {
      setFormError('Customer name is required.');
      return;
    }

    const dup = findCustomerDuplicateWarning(customers, editingCustomer?.id, trimmedName, trimmedPhone);
    if (dup && duplicateWarning !== dup) {
      setDuplicateWarning(dup);
      return;
    }

    if (editingCustomer) {
      setIsSavingCustomer(true);
      const res = await updateCustomer({
        ...editingCustomer,
        name: trimmedName,
        phone: trimmedPhone,
        alt_phone: altPhone.trim() || undefined,
        address: trimmedAddress,
        shipping_address: resolvedShipping,
        gstin: gstin.trim().toUpperCase() || undefined,
        tag,
        notes: notes.trim() || undefined,
      });
      setIsSavingCustomer(false);
      if (!res.ok) {
        setFormError(res.error || 'Could not save customer changes to server.');
        return;
      }
    } else {
      addCustomer({
        name: trimmedName,
        phone: trimmedPhone,
        alt_phone: altPhone.trim() || undefined,
        address: trimmedAddress,
        shipping_address: resolvedShipping,
        gstin: gstin.trim().toUpperCase() || undefined,
        tag,
        notes: notes.trim() || undefined,
      });
    }

    closeCustomerModal();
  };

  const handleExportExcel = async () => {
    try {
      const XLSX = await import('xlsx');
      const exportData = filteredCustomers.map((c, idx) => {
        const metrics = customerMetricsMap.get(c.id);
        return {
          'Sr No': idx + 1,
          'Customer Name': c.name,
          'Phone': c.phone || '',
          'Alternative Phone': c.alt_phone || '',
          'Billing Address': c.address || '',
          'Shipping Address': c.shipping_address || c.address || '',
          'GSTIN': c.gstin || '',
          'Tag': c.tag,
          'Total Bookings': metrics?.custBookings.length || 0,
          'Total Billed (₹)': metrics?.totalBilled || 0,
          'Total Paid (₹)': metrics?.totalPaid || 0,
          'Outstanding Balance (₹)': metrics?.totalOutstanding || 0,
          'Notes': c.notes || '',
        };
      });

      const worksheet = XLSX.utils.json_to_sheet(exportData);
      worksheet['!cols'] = [
        { wch: 8 },
        { wch: 30 },
        { wch: 16 },
        { wch: 16 },
        { wch: 40 },
        { wch: 18 },
        { wch: 12 },
        { wch: 16 },
        { wch: 16 },
        { wch: 16 },
        { wch: 22 },
        { wch: 35 },
      ];

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Customers');
      const dateStr = new Date().toISOString().split('T')[0];
      XLSX.writeFile(workbook, `Crockery_Customers_${dateStr}.xlsx`);
    } catch (err) {
      console.error('Error exporting customers excel:', err);
      alert('Failed to export customers to Excel.');
    }
  };

  // Precompute metrics map in O(B + I + C) instead of O(C * (B + I)) nested scans
  const customerMetricsMap = useMemo(() => {
    const bookingsById = new Map<string, typeof bookings>();
    const bookingsByName = new Map<string, typeof bookings>();
    for (let i = 0; i < bookings.length; i++) {
      const b = bookings[i];
      if (!b) continue;
      if (b.customer_id) {
        const list = bookingsById.get(b.customer_id);
        if (list) list.push(b);
        else bookingsById.set(b.customer_id, [b]);
      }
      const norm = b.customer_name.trim().toLowerCase();
      if (norm) {
        const list = bookingsByName.get(norm);
        if (list) list.push(b);
        else bookingsByName.set(norm, [b]);
      }
    }

    const invoiceTotalsByName = new Map<string, { totalBilled: number; totalOutstanding: number }>();
    for (let i = 0; i < invoices.length; i++) {
      const inv = invoices[i];
      if (!inv) continue;
      const norm = inv.customer_name.trim().toLowerCase();
      const prev = invoiceTotalsByName.get(norm);
      if (prev) {
        prev.totalBilled += inv.total_amount;
        prev.totalOutstanding += inv.balance_due;
      } else {
        invoiceTotalsByName.set(norm, {
          totalBilled: inv.total_amount,
          totalOutstanding: inv.balance_due,
        });
      }
    }

    const map = new Map<
      string,
      {
        custBookings: typeof bookings;
        totalBilled: number;
        totalPaid: number;
        totalOutstanding: number;
        totalBrokenOrMissing: number;
      }
    >();

    for (const c of customers) {
      const normName = c.name.trim().toLowerCase();
      const byId = bookingsById.get(c.id) || [];
      const byName = bookingsByName.get(normName) || [];
      let custBookings: typeof bookings;
      if (byId.length === 0) {
        custBookings = byName;
      } else if (byName.length === 0) {
        custBookings = byId;
      } else {
        const seen = new Set(byId.map((b) => b.id));
        custBookings = [...byId];
        for (const b of byName) {
          if (!seen.has(b.id)) custBookings.push(b);
        }
      }

      const invTotals = invoiceTotalsByName.get(normName);
      const totalBilled = invTotals?.totalBilled || 0;
      const totalOutstanding = invTotals?.totalOutstanding || 0;
      const totalPaid = totalBilled - totalOutstanding;

      let totalBrokenOrMissing = 0;
      for (const b of custBookings) {
        for (const i of b.items) {
          totalBrokenOrMissing += (i.returned_broken || 0) + (i.returned_missing || 0);
        }
      }

      map.set(c.id, {
        custBookings,
        totalBilled,
        totalPaid,
        totalOutstanding,
        totalBrokenOrMissing,
      });
    }

    return map;
  }, [customers, bookings, invoices]);

  // Compute metrics for selected customer
  const getCustomerMetrics = useCallback(
    (c: Customer) => {
      const cached = customerMetricsMap.get(c.id);
      if (cached) return cached;

      const normName = c.name.trim().toLowerCase();
      const custBookings = bookings.filter(
        (b) => b.customer_id === c.id || b.customer_name.trim().toLowerCase() === normName
      );
      const custInvoices = invoices.filter(
        (i) => i.customer_name.trim().toLowerCase() === normName
      );
      const totalBilled = custInvoices.reduce((sum, i) => sum + i.total_amount, 0);
      const totalOutstanding = custInvoices.reduce((sum, i) => sum + i.balance_due, 0);
      const totalPaid = totalBilled - totalOutstanding;

      let totalBrokenOrMissing = 0;
      for (const b of custBookings) {
        for (const i of b.items) {
          totalBrokenOrMissing += (i.returned_broken || 0) + (i.returned_missing || 0);
        }
      }

      return {
        custBookings,
        totalBilled,
        totalPaid,
        totalOutstanding,
        totalBrokenOrMissing,
      };
    },
    [customerMetricsMap, bookings, invoices]
  );

  return (
    <div className="space-y-6">
      {/* Top Header & Search */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-foreground">
              Customer Directory & Profiles
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Caterers, event organizers, and banquet halls with booking history, outstanding ledger, and damage records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search name, phone, GSTIN, address..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-lg border border-input bg-background pl-8 pr-7 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  title="Clear search"
                  className="absolute right-2 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Excel Export Button */}
            <button
              onClick={handleExportExcel}
              title="Export customer directory to Excel (.xlsx)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/20 active:scale-95 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Excel</span>
            </button>

            {/* Excel Bulk Import Button */}
            <button
              onClick={() => setShowImportModal(true)}
              title="Bulk import customers from Excel with downloadable sample template"
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700 dark:text-blue-400 hover:bg-blue-500/20 active:scale-95 transition cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Excel</span>
            </button>

            {/* Single Add Customer Button */}
            <button
              onClick={openAddCustomerModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90 transition cursor-pointer"
            >
              <PlusCircle className="h-4 w-4" />
              <span>Add Customer</span>
            </button>
          </div>
        </div>

        {/* Tag Filters */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
          <button
            onClick={() => setTagFilter('all')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              tagFilter === 'all' ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground hover:bg-muted'
            }`}
          >
            All Customers ({customers.length})
          </button>
          <button
            onClick={() => setTagFilter('caterer')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              tagFilter === 'caterer' ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground hover:bg-muted'
            }`}
          >
            Caterers
          </button>
          <button
            onClick={() => setTagFilter('regular')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              tagFilter === 'regular' ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground hover:bg-muted'
            }`}
          >
            Regular
          </button>
          <button
            onClick={() => setTagFilter('vip')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              tagFilter === 'vip' ? 'bg-amber-600 text-white' : 'bg-muted/40 text-amber-700 hover:bg-muted'
            }`}
          >
            VIP ({vipCount})
          </button>
          <button
            onClick={() => setTagFilter('blacklisted')}
            className={`px-3 py-1 rounded-lg text-xs font-semibold cursor-pointer transition ${
              tagFilter === 'blacklisted' ? 'bg-rose-600 text-white' : 'bg-muted/40 text-rose-600 hover:bg-muted'
            }`}
          >
            Blacklisted ({blacklistedCount})
          </button>
        </div>
      </div>

      {/* Customer Cards Grid */}
      {filteredCustomers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card p-12 text-center space-y-3">
          <Users className="h-9 w-9 mx-auto text-muted-foreground/40" />
          <div>
            <p className="text-sm font-bold text-foreground">No customers found</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              {search || tagFilter !== 'all'
                ? 'Try clearing your search or tag filter, or add a new customer.'
                : 'Click "Add Customer" to create your first customer profile.'}
            </p>
          </div>
          {(search || tagFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setTagFilter('all');
              }}
              className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredCustomers.map((cust) => {
            const metrics = getCustomerMetrics(cust);

            return (
              <div
                key={cust.id}
                onClick={() => setSelectedCustomerId(cust.id)}
                className="rounded-2xl border border-border bg-card p-5 shadow-xs hover:border-primary/40 transition cursor-pointer space-y-3 group"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        cust.tag === 'caterer'
                          ? 'bg-blue-500/10 text-blue-600'
                          : cust.tag === 'blacklisted'
                          ? 'bg-rose-500/10 text-rose-600'
                          : cust.tag === 'vip'
                          ? 'bg-amber-500/15 text-amber-700'
                          : 'bg-emerald-500/10 text-emerald-600'
                      }`}>
                        {cust.tag}
                      </span>
                      {cust.gstin && (
                        <span className="text-[10px] font-mono text-muted-foreground truncate">
                          {cust.gstin}
                        </span>
                      )}
                    </div>
                    <h3 className="font-bold text-foreground text-sm mt-1 truncate">
                      {cust.name}
                    </h3>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                      <Phone className="h-3 w-3 shrink-0" />
                      <span>{cust.phone || 'No phone saved'}</span>
                      {cust.alt_phone && (
                        <span className="text-[11px] text-muted-foreground/80 truncate">• {cust.alt_phone}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    {canEditCustomer && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditCustomerModal(cust);
                          }}
                          title="Edit Customer"
                          aria-label={`Edit ${cust.name}`}
                          className="inline-flex items-center justify-center rounded-lg border border-border bg-background p-1.5 text-muted-foreground hover:text-primary hover:border-primary/40 hover:bg-primary/5 transition cursor-pointer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteError(null);
                            setCustomerToDelete(cust);
                          }}
                          title="Delete Customer"
                          aria-label={`Delete ${cust.name}`}
                          className="inline-flex items-center justify-center rounded-lg border border-border bg-background p-1.5 text-muted-foreground hover:text-rose-600 hover:border-rose-500/40 hover:bg-rose-500/10 transition cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {metrics.totalOutstanding > 0 && (
                      <div className="text-right">
                        <span className="text-[10px] text-rose-600 uppercase font-bold block leading-none">Due</span>
                        <div className="font-mono font-bold text-xs text-rose-600 mt-0.5">
                          ₹{metrics.totalOutstanding.toLocaleString('en-IN')}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-0.5 text-xs text-muted-foreground">
                  <p className="line-clamp-1">
                    <span className="font-semibold text-foreground/80">Billing:</span> {cust.address || 'No billing address'}
                  </p>
                  {cust.shipping_address && cust.shipping_address.trim() !== (cust.address || '').trim() && (
                    <p className="line-clamp-1">
                      <span className="font-semibold text-foreground/80">Shipping:</span> {cust.shipping_address}
                    </p>
                  )}
                </div>

                {/* Stats Footer */}
                <div className="pt-2 border-t border-border/60 flex justify-between items-center text-[11px] text-muted-foreground">
                  <span>
                    {metrics.custBookings.length} Bookings
                    {role !== 'godown' && (rateCountByCustomer.get(cust.id) || 0) > 0 && (
                      <span className="ml-1.5 text-amber-700 font-semibold">
                        • {rateCountByCustomer.get(cust.id)} Rates
                      </span>
                    )}
                  </span>
                  {role !== 'godown' && (
                    <span>Billed: <strong className="text-foreground">₹{metrics.totalBilled.toLocaleString('en-IN')}</strong></span>
                  )}
                  {metrics.totalBrokenOrMissing > 0 && (
                    <span className="text-rose-600 font-semibold">{metrics.totalBrokenOrMissing} Lost/Broken</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Customer Detail Drawer */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="relative w-full max-w-2xl rounded-2xl border border-border bg-card shadow-2xl p-6 space-y-5 my-6 text-xs">
            <div className="flex items-start justify-between border-b border-border pb-4 gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-foreground">{selectedCustomer.name}</h3>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-bold uppercase">
                    {selectedCustomer.tag}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Phone: {selectedCustomer.phone || 'Not provided'} {selectedCustomer.alt_phone ? `• Alt: ${selectedCustomer.alt_phone}` : ''}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground/80">Billing:</span> {selectedCustomer.address || 'No billing address saved'}
                </p>
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground/80">Shipping:</span>{' '}
                  {selectedCustomer.shipping_address && selectedCustomer.shipping_address.trim() !== (selectedCustomer.address || '').trim()
                    ? selectedCustomer.shipping_address
                    : selectedCustomer.address
                    ? 'Same as Billing'
                    : 'No shipping address saved'}
                </p>
                {selectedCustomer.gstin && (
                  <p className="text-[11px] font-mono text-muted-foreground">GSTIN: {selectedCustomer.gstin}</p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {role !== 'godown' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setLedgerCustomerId(selectedCustomer.id)}
                      title="Open detailed Tally / ERP Party Ledger"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 transition cursor-pointer"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Ledger</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRateCardCustomerId(selectedCustomer.id)}
                      title="Open customer item-wise Rate Card"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-500/20 transition cursor-pointer"
                    >
                      <Tags className="h-3.5 w-3.5" />
                      <span>Rate Card ({rateCountByCustomer.get(selectedCustomer.id) || 0})</span>
                    </button>
                  </>
                )}
                {canEditCustomer && (
                  <button
                    type="button"
                    onClick={() => openEditCustomerModal(selectedCustomer)}
                    title="Edit Profile"
                    aria-label={`Edit ${selectedCustomer.name}`}
                    className="inline-flex items-center justify-center rounded-lg border border-border bg-background p-2 text-muted-foreground hover:text-primary hover:bg-muted transition cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  onClick={() => setSelectedCustomerId(null)}
                  className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Metrics Row */}
            {(() => {
              const m = getCustomerMetrics(selectedCustomer);
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-xl border border-border bg-muted/20 p-3">
                      <span className="text-[10px] text-muted-foreground uppercase font-semibold">Total Billed</span>
                      <div className="text-base font-bold font-mono text-foreground mt-0.5">
                        ₹{m.totalBilled.toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border bg-muted/20 p-3">
                      <span className="text-[10px] text-muted-foreground uppercase font-semibold">Total Paid</span>
                      <div className="text-base font-bold font-mono text-emerald-600 mt-0.5">
                        ₹{m.totalPaid.toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3">
                      <span className="text-[10px] text-rose-600 uppercase font-semibold">Outstanding Due</span>
                      <div className="text-base font-bold font-mono text-rose-600 mt-0.5">
                        ₹{m.totalOutstanding.toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>

                  {/* Booking History */}
                  <div className="space-y-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Booking History ({m.custBookings.length})
                    </span>
                    {m.custBookings.length === 0 ? (
                      <p className="text-muted-foreground text-xs">No bookings recorded yet.</p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto">
                        {m.custBookings.map((b) => (
                          <div
                            key={b.id}
                            className="flex justify-between items-center p-2.5 rounded-lg border border-border bg-muted/20"
                          >
                            <div>
                              <span className="font-mono font-bold text-foreground">{b.booking_number}</span>
                              <span className="text-muted-foreground ml-2">({b.event_type} on {b.event_date})</span>
                            </div>
                            <span className="font-semibold text-primary">{b.status}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {selectedCustomer.notes && (
                    <div className="rounded-xl border border-border bg-muted/20 p-3 text-xs">
                      <span className="font-bold text-[10px] text-muted-foreground uppercase">Notes:</span>
                      <p className="text-foreground mt-0.5">{selectedCustomer.notes}</p>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="flex justify-end gap-2 pt-2">
              {canEditCustomer && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditCustomerModal(selectedCustomer)}
                    title="Edit Customer"
                    aria-label={`Edit ${selectedCustomer.name}`}
                    className="inline-flex items-center justify-center rounded-lg border border-border p-2 text-muted-foreground hover:text-primary hover:bg-primary/5 cursor-pointer transition"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setCustomerToDelete(selectedCustomer);
                    }}
                    title="Delete Customer"
                    aria-label={`Delete ${selectedCustomer.name}`}
                    className="inline-flex items-center justify-center rounded-lg border border-border p-2 text-muted-foreground hover:text-rose-600 hover:bg-rose-500/10 cursor-pointer transition"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <button
                onClick={() => setSelectedCustomerId(null)}
                className="rounded-lg bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      {showCustomerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="relative w-full max-w-md rounded-2xl border border-border bg-card shadow-2xl p-6 space-y-4 my-6 text-xs">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div>
                <h3 className="text-sm font-bold text-foreground">
                  {editingCustomer ? 'Edit Customer Profile' : 'Add New Customer'}
                </h3>
                {editingCustomer && (
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Updating details for {editingCustomer.name}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeCustomerModal}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-600">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveCustomer} className="space-y-3">
              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Name *</label>
                <input
                  type="text"
                  placeholder="e.g. Agarwal Caterers"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-semibold text-muted-foreground uppercase">Phone (Optional)</label>
                  <input
                    type="tel"
                    placeholder="Optional (e.g. 9811223344)"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-muted-foreground uppercase">Alt Phone</label>
                  <input
                    type="tel"
                    placeholder="Optional"
                    value={altPhone}
                    onChange={(e) => setAltPhone(e.target.value)}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Billing Address</label>
                <input
                  type="text"
                  placeholder="e.g. Office / Registered Billing Address"
                  value={address}
                  onChange={(e) => {
                    const val = e.target.value;
                    setAddress(val);
                    if (sameShippingAsBilling) {
                      setShippingAddress(val);
                    }
                  }}
                  className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10px] font-semibold text-muted-foreground uppercase">Shipping / Delivery Address</label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={sameShippingAsBilling}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSameShippingAsBilling(checked);
                        if (checked) {
                          setShippingAddress(address);
                        }
                      }}
                      className="rounded text-primary focus:ring-primary/30"
                    />
                    <span>Same as Billing</span>
                  </label>
                </div>
                <input
                  type="text"
                  disabled={sameShippingAsBilling}
                  placeholder="e.g. Banquet Hall / Delivery Site Address"
                  value={sameShippingAsBilling ? address : shippingAddress}
                  onChange={(e) => setShippingAddress(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-semibold text-muted-foreground uppercase">GSTIN (Optional)</label>
                  <input
                    type="text"
                    placeholder="07AAAAA0000A1Z5"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-mono mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-muted-foreground uppercase">Customer Type</label>
                  <select
                    value={tag}
                    onChange={(e) => setTag(e.target.value as Customer['tag'])}
                    className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                  >
                    <option value="regular">Regular Host</option>
                    <option value="caterer">Caterer / Decorator</option>
                    <option value="vip">VIP Client</option>
                    <option value="blacklisted">Blacklisted</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Notes / Terms</label>
                <input
                  type="text"
                  placeholder="e.g. Always pays by cheque on 7th of month"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs mt-1 focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              {duplicateWarning && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-800 space-y-1">
                  <p>⚠️ {duplicateWarning}</p>
                  <p className="font-semibold">Click &quot;{editingCustomer ? 'Confirm & Save Changes' : 'Confirm & Save Customer'}&quot; again only if intentional.</p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={closeCustomerModal}
                  className="rounded-lg border px-3 py-1.5 text-xs cursor-pointer hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCustomer}
                  className="rounded-lg bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                >
                  {isSavingCustomer
                    ? 'Saving...'
                    : duplicateWarning
                    ? editingCustomer
                      ? 'Confirm & Save Changes'
                      : 'Confirm & Save Customer'
                    : editingCustomer
                    ? 'Save Changes'
                    : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Bulk Excel Import Modal */}
      <ImportCustomersExcelModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        onImportSuccess={(newCustomers) => {
          bulkAddCustomers(newCustomers);
        }}
      />

      {/* Customer Rate Card Modal (Auto-fetches catalog items cleanly on demand) */}
      {rateCardCustomer && (
        <CustomerRateCardModal
          customer={rateCardCustomer}
          onClose={() => setRateCardCustomerId(null)}
        />
      )}

      {/* Detailed Customer Party Ledger Modal */}
      {ledgerCustomer && (
        <CustomerLedgerModal
          customer={ledgerCustomer}
          onClose={() => setLedgerCustomerId(null)}
          onSelectInvoice={onSelectInvoice}
        />
      )}

      {/* Delete Customer Confirmation Modal */}
      {customerToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3 text-xs">
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-sm font-bold text-foreground">Delete Customer?</h4>
              <button
                type="button"
                onClick={() => {
                  setCustomerToDelete(null);
                  setDeleteError(null);
                }}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-muted-foreground">
              Are you sure you want to delete <span className="font-bold text-foreground">{customerToDelete.name}</span>
              {customerToDelete.phone ? ` (${customerToDelete.phone})` : ''}? This action cannot be undone.
            </p>
            {deleteError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-semibold text-rose-600">
                {deleteError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={() => {
                  setCustomerToDelete(null);
                  setDeleteError(null);
                }}
                className="rounded-lg border border-border px-3.5 py-1.5 font-semibold text-muted-foreground hover:bg-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingCustomer}
                onClick={handleConfirmDeleteCustomer}
                className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3.5 py-1.5 font-bold text-white shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isDeletingCustomer ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
