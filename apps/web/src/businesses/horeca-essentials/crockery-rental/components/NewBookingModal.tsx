import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useInventory } from '../InventoryContext';
import { Booking, BookingItem, Item, ItemCategory, RentBasis } from '../types';
import {
  EditableBookingLine,
  applyBookingLineUpdates,
  buildBookingLineFromCatalog,
  buildCustomBookingLine,
  canManagerOrOwnerAccess,
  computeMergeRateDiff,
  filterCatalogItems,
  filterSavedCustomers,
  findCustomerDuplicateWarning,
  reapplyCustomerRatesToBookingLines,
  resolveCustomerRateForItem,
  swapBookingLineWithCatalog,
} from '../invoiceLineLogic';
import {
  AlertCircle,
  AlertTriangle,
  CalendarPlus,
  Check,
  Edit2,
  Package,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

interface NewBookingModalProps {
  onClose: () => void;
  onSuccess: (booking: Booking) => void;
}

const BOOKING_CATEGORIES: { key: ItemCategory; label: string }[] = [
  { key: 'plates', label: 'Plates' },
  { key: 'bowls', label: 'Bowls' },
  { key: 'glassware', label: 'Glassware' },
  { key: 'cups', label: 'Cups' },
  { key: 'cutlery', label: 'Cutlery' },
  { key: 'serving', label: 'Serving' },
  { key: 'other', label: 'Other' },
];

export const NewBookingModal: React.FC<NewBookingModalProps> = ({ onClose, onSuccess }) => {
  const {
    customers,
    customerRates,
    addCustomer,
    updateCustomer,
    saveCustomerRates,
    items: masterItems,
    packages,
    getAvailableStock,
    createBooking,
    role,
  } = useInventory();

  const canManageCustomAndRates = canManagerOrOwnerAccess(role);

  // Step 1: Customer Search, Selection, Add & Inline Edit
  const [selectedCustomerId, setSelectedCustomerId] = useState(customers[0]?.id || '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const customerPickerRef = useRef<HTMLDivElement>(null);

  const [showNewCustomerForm, setShowNewCustomerForm] = useState(customers.length === 0);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustShippingAddress, setNewCustShippingAddress] = useState('');
  const [newCustDuplicateWarning, setNewCustDuplicateWarning] = useState<string | null>(null);

  const [showEditCustomerForm, setShowEditCustomerForm] = useState(false);
  const [editCustName, setEditCustName] = useState('');
  const [editCustPhone, setEditCustPhone] = useState('');
  const [editCustAddress, setEditCustAddress] = useState('');
  const [editCustShippingAddress, setEditCustShippingAddress] = useState('');
  const [editCustDuplicateWarning, setEditCustDuplicateWarning] = useState<string | null>(null);
  const [isSavingCustomerEdit, setIsSavingCustomerEdit] = useState(false);

  // Step 2: Event Dates
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  const dayAfter = new Date(Date.now() + 2 * 86400000).toISOString().split('T')[0];

  const [eventType, setEventType] = useState<Booking['event_type']>('Wedding');
  const [eventDate, setEventDate] = useState(tomorrow);
  const [deliveryDate, setDeliveryDate] = useState(tomorrow);
  const [expectedReturnDate, setExpectedReturnDate] = useState(dayAfter);
  const [venueName, setVenueName] = useState('');
  const [venueAddress, setVenueAddress] = useState('');
  const [contactPerson, setContactPerson] = useState('');

  // Step 3: Package combo expander
  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [guestCount, setGuestCount] = useState(250);

  // Step 4: Items lines (Catalog + Custom + Inline Name/Rate Edit)
  const [selectedLines, setSelectedLines] = useState<EditableBookingLine[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [showProductDropdown, setShowProductDropdown] = useState(false);
  const productPickerRef = useRef<HTMLDivElement>(null);

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState<ItemCategory>('other');
  const [customPackSize, setCustomPackSize] = useState(1);
  const [customQty, setCustomQty] = useState(1);
  const [customRate, setCustomRate] = useState(0);
  const [customBasis, setCustomBasis] = useState<RentBasis>('per_day');

  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [swapSearch, setSwapSearch] = useState('');
  const [showSwapDropdown, setShowSwapDropdown] = useState(false);
  const swapPickerRef = useRef<HTMLDivElement>(null);

  // Step 5: Commercials & Rate Sync Confirmations
  const [transportCharge, setTransportCharge] = useState(500);
  const [discount, setDiscount] = useState(0);
  const [advancePaid, setAdvancePaid] = useState(1000);
  const [securityDeposit] = useState(1000);
  const [notes, setNotes] = useState('');

  const [allowOverbooking, setAllowOverbooking] = useState(false);
  const [overbookingReason, setOverbookingReason] = useState('');

  const [saveRatesToCard, setSaveRatesToCard] = useState(false);
  const [confirmRateOverwrite, setConfirmRateOverwrite] = useState(false);
  const [confirmZeroRateBooking, setConfirmZeroRateBooking] = useState(false);
  const [isSavingBooking, setIsSavingBooking] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const currentCustomer = customers.find((c) => c.id === selectedCustomerId);
  const isBlacklisted = currentCustomer?.tag === 'blacklisted';

  const rateCountByCustomer = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of customerRates) {
      map.set(r.customer_id, (map.get(r.customer_id) || 0) + 1);
    }
    return map;
  }, [customerRates]);

  const filteredCustomers = useMemo(
    () => filterSavedCustomers(customers, customerSearch),
    [customers, customerSearch]
  );

  const filteredCatalogItems = useMemo(
    () => filterCatalogItems(masterItems, productSearch),
    [masterItems, productSearch]
  );

  const filteredSwapItems = useMemo(
    () => filterCatalogItems(masterItems, swapSearch),
    [masterItems, swapSearch]
  );

  // Close dropdowns on outside click
  useEffect(() => {
    const onMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (customerPickerRef.current && !customerPickerRef.current.contains(target)) {
        setShowCustomerDropdown(false);
      }
      if (productPickerRef.current && !productPickerRef.current.contains(target)) {
        setShowProductDropdown(false);
      }
      if (swapPickerRef.current && !swapPickerRef.current.contains(target)) {
        setShowSwapDropdown(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Calculate rental days
  const delTime = new Date(deliveryDate || '').getTime();
  const retTime = new Date(expectedReturnDate || '').getTime();
  const rentDays =
    Number.isFinite(delTime) && Number.isFinite(retTime)
      ? Math.max(1, Math.round((retTime - delTime) / 86400000) + 1)
      : 1;

  const lastAutoVenueAddressRef = useRef('');

  const handleSelectCustomer = (customerId: string) => {
    setSelectedCustomerId(customerId);
    setCustomerSearch('');
    setShowCustomerDropdown(false);
    setShowEditCustomerForm(false);
    setFormError(null);
    setSelectedLines((prev) => reapplyCustomerRatesToBookingLines(prev, customerRates, customerId));
    const picked = customers.find((c) => c.id === customerId);
    const defaultShipping = picked?.shipping_address || '';
    if (!venueAddress.trim() || venueAddress === lastAutoVenueAddressRef.current) {
      setVenueAddress(defaultShipping);
      lastAutoVenueAddressRef.current = defaultShipping;
    }
  };

  const handleOpenEditCustomer = () => {
    if (!currentCustomer || !canManageCustomAndRates) return;
    setEditCustName(currentCustomer.name);
    setEditCustPhone(currentCustomer.phone || '');
    setEditCustAddress(currentCustomer.address || '');
    setEditCustShippingAddress(currentCustomer.shipping_address || '');
    setEditCustDuplicateWarning(null);
    setShowEditCustomerForm(true);
    setShowNewCustomerForm(false);
    setFormError(null);
  };

  const handleSaveInlineCustomerEdit = async () => {
    if (!currentCustomer || isSavingCustomerEdit) return;
    const trimmedName = editCustName.trim();
    const trimmedPhone = editCustPhone.trim();
    const trimmedAddress = editCustAddress.trim();
    const trimmedShipping = editCustShippingAddress.trim();
    const resolvedShipping = trimmedShipping && trimmedShipping !== trimmedAddress ? trimmedShipping : undefined;
    if (!trimmedName) {
      setFormError('Customer name is required.');
      return;
    }

    const dup = findCustomerDuplicateWarning(customers, currentCustomer.id, trimmedName, trimmedPhone);
    if (dup && editCustDuplicateWarning !== dup) {
      setEditCustDuplicateWarning(dup);
      return;
    }

    setIsSavingCustomerEdit(true);
    const res = await updateCustomer({
      ...currentCustomer,
      name: trimmedName,
      phone: trimmedPhone,
      address: trimmedAddress,
      shipping_address: resolvedShipping,
    });
    setIsSavingCustomerEdit(false);

    if (!res.ok) {
      setFormError(res.error || 'Could not update customer profile on server.');
      return;
    }

    setShowEditCustomerForm(false);
    setEditCustDuplicateWarning(null);
    setFormError(null);
  };

  const handleCreateNewCustomer = () => {
    const trimmedName = newCustName.trim();
    const trimmedPhone = newCustPhone.trim();
    const trimmedAddress = newCustAddress.trim();
    const trimmedShipping = newCustShippingAddress.trim();
    const resolvedShipping = trimmedShipping && trimmedShipping !== trimmedAddress ? trimmedShipping : undefined;
    if (!trimmedName) {
      setFormError('New customer name is required.');
      return;
    }

    const dup = findCustomerDuplicateWarning(customers, undefined, trimmedName, trimmedPhone);
    if (dup && newCustDuplicateWarning !== dup) {
      setNewCustDuplicateWarning(dup);
      return;
    }

    const created = addCustomer({
      name: trimmedName,
      phone: trimmedPhone,
      address: trimmedAddress,
      shipping_address: resolvedShipping,
      tag: 'regular',
    });
    handleSelectCustomer(created.id);
    setNewCustName('');
    setNewCustPhone('');
    setNewCustAddress('');
    setNewCustShippingAddress('');
    setNewCustDuplicateWarning(null);
    setShowNewCustomerForm(false);
  };

  // Apply combo package expansion
  const handleApplyPackage = () => {
    const pkg = packages.find((p) => p.id === selectedPackageId);
    if (!pkg) return;

    const expandedLines: EditableBookingLine[] = [];
    for (const pi of pkg.items) {
      const catalogItem = masterItems.find((m) => m.id === pi.item_id);
      if (!catalogItem) continue;
      const bufferMultiplier = 1 + pi.buffer_percent / 100;
      const count = Math.ceil(guestCount * pi.ratio_per_guest * bufferMultiplier);
      expandedLines.push(
        buildBookingLineFromCatalog(
          catalogItem,
          { customerId: selectedCustomerId, customerRates },
          count
        )
      );
    }
    setSelectedLines(expandedLines);
    setEditingLineId(null);
    setFormError(null);
  };

  const handleAddCatalogItem = (catalogItem: Item) => {
    const existing = selectedLines.find((l) => !l.isCustom && l.itemId === catalogItem.id);
    if (existing) {
      setEditingLineId(existing.lineId);
      setProductSearch('');
      setShowProductDropdown(false);
      return;
    }

    const newLine = buildBookingLineFromCatalog(catalogItem, {
      customerId: selectedCustomerId,
      customerRates,
    });
    setSelectedLines((prev) => [...prev, newLine]);
    setProductSearch('');
    setShowProductDropdown(false);
    setFormError(null);
  };

  const handleOpenCustomForm = (prefillName = '') => {
    if (!canManageCustomAndRates) return;
    setCustomName(prefillName.trim());
    setCustomCategory('other');
    setCustomPackSize(1);
    setCustomQty(1);
    setCustomRate(0);
    setCustomBasis('per_day');
    setShowCustomForm(true);
    setShowProductDropdown(false);
    setProductSearch('');
    setFormError(null);
  };

  const handleAddCustomItem = () => {
    if (!canManageCustomAndRates) return;
    if (!customName.trim()) {
      setFormError('Please enter a name for the custom item.');
      return;
    }
    const newLine = buildCustomBookingLine({
      itemName: customName.trim(),
      category: customCategory,
      packSize: customPackSize,
      quantity: customQty,
      unitRate: customRate,
      rentBasis: customBasis,
    });
    setSelectedLines((prev) => [...prev, newLine]);
    setShowCustomForm(false);
    setCustomName('');
    setFormError(null);
  };

  const handleUpdateLine = (
    lineId: string,
    updates: Partial<Pick<EditableBookingLine, 'itemName' | 'quantity' | 'unitRate' | 'rentBasis' | 'hasManualRateOverride'>>
  ) => {
    setSelectedLines((prev) =>
      prev.map((l) => (l.lineId === lineId ? applyBookingLineUpdates(l, updates) : l))
    );
  };

  const handleResetLineToCustomerRate = (lineId: string) => {
    setSelectedLines((prev) =>
      prev.map((l) => {
        if (l.lineId !== lineId || l.isCustom) return l;
        const resolved = resolveCustomerRateForItem(customerRates, selectedCustomerId, l.itemId);
        return {
          ...l,
          unitRate: resolved.rate,
          hasCustomerRate: resolved.hasCustomerRate,
          hasManualRateOverride: false,
        };
      })
    );
  };

  const handleSwapRowProduct = (lineId: string, newCatalogItem: Item) => {
    if (!canManageCustomAndRates) return;
    setSelectedLines((prev) =>
      prev.map((l) =>
        l.lineId === lineId
          ? swapBookingLineWithCatalog(l, newCatalogItem, {
              customerId: selectedCustomerId,
              customerRates,
            })
          : l
      )
    );
    setSwapSearch('');
    setShowSwapDropdown(false);
  };

  const handleRemoveLine = (lineId: string) => {
    setSelectedLines((prev) => prev.filter((l) => l.lineId !== lineId));
    if (editingLineId === lineId) setEditingLineId(null);
  };

  // Precompute item availability map for date range
  const itemAvailabilityMap = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < masterItems.length; i++) {
      const it = masterItems[i];
      if (!it) continue;
      map.set(it.id, getAvailableStock(it.id, deliveryDate || '', expectedReturnDate || ''));
    }
    return map;
  }, [masterItems, deliveryDate, expectedReturnDate, getAvailableStock]);

  // Pricing & overbooking memoized (custom items do not trigger godown overbooking errors)
  const { linesWithMeta, estimatedRent, hasOverbookedLine, hasZeroRateLine, grandTotal } = useMemo(() => {
    let rent = 0;
    let overbooked = false;
    let zeroRate = false;

    const list = selectedLines.map((line) => {
      const available = line.isCustom ? Infinity : (itemAvailabilityMap.get(line.itemId) ?? 0);
      const isOver = !line.isCustom && line.quantity > available;
      if (isOver) overbooked = true;
      if (line.unitRate <= 0) zeroRate = true;

      const days = line.rentBasis === 'per_day' ? rentDays : 1;
      const lineTotal = Math.round(line.quantity * line.unitRate * days * 100) / 100;
      rent += lineTotal;

      return {
        ...line,
        available,
        isOver,
        lineTotal,
      };
    });

    const sub = rent + transportCharge - discount;
    const total = Math.max(0, Math.round(sub * 100) / 100);

    return {
      linesWithMeta: list,
      estimatedRent: Math.round(rent * 100) / 100,
      hasOverbookedLine: overbooked,
      hasZeroRateLine: zeroRate,
      grandTotal: total,
    };
  }, [selectedLines, itemAvailabilityMap, rentDays, transportCharge, discount]);

  const rateSyncDiff = useMemo(() => {
    const candidates = selectedLines
      .filter((l) => !l.isCustom && Number.isFinite(l.unitRate) && l.unitRate >= 0)
      .map((l) => ({
        itemId: l.itemId,
        itemName: l.itemName,
        rate: l.unitRate,
      }));
    return computeMergeRateDiff(customerRates, currentCustomer?.id, candidates, masterItems);
  }, [selectedLines, customerRates, currentCustomer?.id, masterItems]);

  useEffect(() => {
    setConfirmRateOverwrite(false);
    setConfirmZeroRateBooking(false);
  }, [rateSyncDiff, saveRatesToCard, selectedLines, selectedCustomerId]);

  const handleSaveBooking = async (status: 'Quotation' | 'Confirmed') => {
    if (isSavingBooking) return;
    setFormError(null);

    if (!currentCustomer) {
      setFormError('Please select or create a customer.');
      return;
    }

    if (selectedLines.length === 0) {
      setFormError('Please add at least one item (from search or Custom Product).');
      return;
    }

    if (selectedLines.some((l) => !l.itemName.trim())) {
      setFormError('Every booked item row must have a valid product name.');
      return;
    }

    if (hasOverbookedLine && status === 'Confirmed' && !allowOverbooking) {
      setFormError('Cannot confirm booking: catalog items exceed available stock. Reduce qty, override as manager, or save as Quotation.');
      return;
    }

    if (status === 'Confirmed' && hasZeroRateLine && !confirmZeroRateBooking) {
      setConfirmZeroRateBooking(true);
      setFormError('Some items have ₹0 rate. Review rates or click "Confirm Booking" again if ₹0 is intentional.');
      return;
    }

    if (
      saveRatesToCard &&
      canManageCustomAndRates &&
      rateSyncDiff.modified.length > 0 &&
      !confirmRateOverwrite
    ) {
      setConfirmRateOverwrite(true);
      setFormError(
        `Please review & confirm overwriting ${rateSyncDiff.modified.length} saved Rate Card price(s) before saving.`
      );
      return;
    }

    if (saveRatesToCard && canManageCustomAndRates && rateSyncDiff.effectiveRates.length > 0) {
      setIsSavingBooking(true);
      const rateRes = await saveCustomerRates(currentCustomer.id, rateSyncDiff.effectiveRates, 'merge');
      setIsSavingBooking(false);
      if (!rateRes.ok) {
        setFormError(rateRes.error || 'Could not update customer Rate Card. Booking not saved yet.');
        return;
      }
    }

    const nowTs = Date.now();
    const bookingItems: BookingItem[] = selectedLines.map((line, idx) => ({
      id: `bi-${nowTs}-${idx}-${line.isCustom ? 'custom' : line.itemId}`,
      item_id: line.itemId,
      is_custom: line.isCustom,
      item_name: line.itemName.trim(),
      category: line.category,
      pack_size: line.packSize,
      quantity: line.quantity,
      dispatched_quantity: 0,
      returned_good: 0,
      returned_broken: 0,
      returned_missing: 0,
      rate_snapshot: line.unitRate,
      rent_basis: line.rentBasis,
      replacement_cost_snapshot: line.replacementCostSnapshot,
    }));

    const newBooking = createBooking({
      customer_id: currentCustomer.id,
      customer_name: currentCustomer.name,
      customer_phone: currentCustomer.phone || '',
      customer_address: currentCustomer.address || '',
      event_type: eventType,
      event_date: eventDate || '',
      delivery_date: deliveryDate || '',
      expected_return_date: expectedReturnDate || '',
      venue_name: venueName || 'Venue TBD',
      venue_address: venueAddress.trim() || currentCustomer.shipping_address || currentCustomer.address || '',
      contact_person: contactPerson || currentCustomer.name,
      status,
      items: bookingItems,
      transport_charge: transportCharge,
      discount,
      advance_paid: status === 'Confirmed' ? advancePaid : 0,
      security_deposit: securityDeposit,
      damage_charge: 0,
      late_fee: 0,
      notes: allowOverbooking
        ? `${notes}\n[MANAGER OVERBOOKING OVERRIDE: ${overbookingReason}]`
        : notes,
    });

    onSuccess(newBooking);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="relative w-full max-w-4xl rounded-2xl border border-border bg-card shadow-2xl overflow-hidden my-6">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-border bg-muted/40 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 text-white shadow-xs">
              <CalendarPlus className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-foreground">
                Create New Booking or Quotation
              </h2>
              <p className="text-xs text-muted-foreground">
                Searchable customer &amp; items • Custom products • Customer Rate Card sync
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 max-h-[78vh] overflow-y-auto text-xs">
          {/* Section 1: Customer Search, Selection & Inline Edit */}
          <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                1. Customer Information
              </span>
              <div className="flex items-center gap-3">
                {canManageCustomAndRates && currentCustomer && !showNewCustomerForm && (
                  <button
                    type="button"
                    onClick={() =>
                      showEditCustomerForm ? setShowEditCustomerForm(false) : handleOpenEditCustomer()
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:underline cursor-pointer"
                  >
                    <Edit2 className="h-3 w-3" />
                    <span>{showEditCustomerForm ? 'Close Edit' : 'Edit Customer Name/Details'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowNewCustomerForm(!showNewCustomerForm);
                    setShowEditCustomerForm(false);
                    setNewCustDuplicateWarning(null);
                  }}
                  className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                >
                  {showNewCustomerForm ? '← Pick Existing' : '+ Add New Customer'}
                </button>
              </div>
            </div>

            {showNewCustomerForm ? (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[10px] font-semibold text-muted-foreground uppercase">Name *</label>
                    <input
                      type="text"
                      placeholder="e.g. Verma Caterers"
                      value={newCustName}
                      onChange={(e) => {
                        setNewCustName(e.target.value);
                        setNewCustDuplicateWarning(null);
                      }}
                      className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-muted-foreground uppercase">Phone (Optional)</label>
                    <input
                      type="tel"
                      placeholder="Optional (e.g. 9811223344)"
                      value={newCustPhone}
                      onChange={(e) => {
                        setNewCustPhone(e.target.value);
                        setNewCustDuplicateWarning(null);
                      }}
                      className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-muted-foreground uppercase">Billing Address</label>
                    <input
                      type="text"
                      placeholder="e.g. Office / Registered Billing Address"
                      value={newCustAddress}
                      onChange={(e) => setNewCustAddress(e.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-semibold text-muted-foreground uppercase">Shipping Address (Optional)</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="If different from Billing Address"
                        value={newCustShippingAddress}
                        onChange={(e) => setNewCustShippingAddress(e.target.value)}
                        className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium"
                      />
                      <button
                        type="button"
                        onClick={handleCreateNewCustomer}
                        className="rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90 cursor-pointer shrink-0"
                      >
                        {newCustDuplicateWarning ? 'Confirm Save' : 'Save'}
                      </button>
                    </div>
                  </div>
                </div>
                {newCustDuplicateWarning && (
                  <p className="text-[11px] font-bold text-amber-700">
                    ⚠️ {newCustDuplicateWarning} Click &quot;Confirm Save&quot; again to add anyway.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  {/* Searchable Customer Picker */}
                  <div ref={customerPickerRef} className="relative w-full sm:w-96">
                    <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    <input
                      type="text"
                      value={
                        showCustomerDropdown
                          ? customerSearch
                          : currentCustomer
                          ? `${currentCustomer.name}${currentCustomer.phone ? ` (${currentCustomer.phone})` : ''}`
                          : customerSearch
                      }
                      onFocus={() => {
                        setCustomerSearch('');
                        setShowCustomerDropdown(true);
                      }}
                      onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        setShowCustomerDropdown(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setShowCustomerDropdown(false);
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (filteredCustomers[0]) handleSelectCustomer(filteredCustomers[0].id);
                        }
                      }}
                      placeholder="Search customer by name, phone, GSTIN..."
                      className="w-full rounded-lg border border-input bg-background pl-8 pr-8 py-2 text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                    />
                    {showCustomerDropdown && (
                      <button
                        type="button"
                        onClick={() => setShowCustomerDropdown(false)}
                        className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {showCustomerDropdown && (
                      <div className="absolute left-0 mt-1 w-full rounded-xl border border-border bg-card shadow-2xl z-30 max-h-56 overflow-y-auto divide-y divide-border/60">
                        {filteredCustomers.length === 0 ? (
                          <div className="p-3 text-center text-[11px] text-muted-foreground">
                            No saved customer matches &quot;{customerSearch}&quot;.
                          </div>
                        ) : (
                          filteredCustomers.map((c) => {
                            const rCount = rateCountByCustomer.get(c.id) || 0;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => handleSelectCustomer(c.id)}
                                className={`w-full text-left px-3 py-2 hover:bg-amber-500/10 transition flex items-center justify-between gap-2 cursor-pointer ${
                                  c.id === selectedCustomerId ? 'bg-amber-500/5' : ''
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-foreground truncate">{c.name}</div>
                                  <div className="text-[10px] text-muted-foreground truncate">
                                    {[c.phone, c.address, c.shipping_address].filter(Boolean).join(' • ') || 'No phone or address saved'}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {rCount > 0 && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 text-[10px] font-bold">
                                      {rCount} rates
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-bold uppercase text-muted-foreground">
                                    {c.tag}
                                  </span>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>

                  {currentCustomer && (
                    <div className="text-xs text-muted-foreground min-w-0 space-y-0.5">
                      <div>
                        Billing: <strong className="text-foreground">{currentCustomer.address || '—'}</strong>
                        {(rateCountByCustomer.get(currentCustomer.id) || 0) > 0 && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 text-[10px] font-bold">
                            {rateCountByCustomer.get(currentCustomer.id)} Rate Card item(s) active
                          </span>
                        )}
                      </div>
                      {currentCustomer.shipping_address && currentCustomer.shipping_address !== currentCustomer.address && (
                        <div>
                          Shipping: <strong className="text-foreground">{currentCustomer.shipping_address}</strong>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Inline Edit Selected Customer Name / Phone / Address */}
                {showEditCustomerForm && currentCustomer && canManageCustomAndRates && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 space-y-2.5">
                    <div className="text-[11px] font-black text-amber-800 uppercase">
                      Quick Edit Customer Profile ({currentCustomer.name})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[10px] font-semibold text-muted-foreground uppercase">Customer Name *</label>
                        <input
                          type="text"
                          value={editCustName}
                          onChange={(e) => {
                            setEditCustName(e.target.value);
                            setEditCustDuplicateWarning(null);
                          }}
                          className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-bold"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-muted-foreground uppercase">Phone (Optional)</label>
                        <input
                          type="tel"
                          placeholder="Optional"
                          value={editCustPhone}
                          onChange={(e) => {
                            setEditCustPhone(e.target.value);
                            setEditCustDuplicateWarning(null);
                          }}
                          className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-semibold"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-muted-foreground uppercase">Billing Address</label>
                        <input
                          type="text"
                          value={editCustAddress}
                          onChange={(e) => setEditCustAddress(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-semibold text-muted-foreground uppercase">Shipping Address (Optional)</label>
                        <input
                          type="text"
                          placeholder="If different from Billing Address"
                          value={editCustShippingAddress}
                          onChange={(e) => setEditCustShippingAddress(e.target.value)}
                          className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                    {editCustDuplicateWarning && (
                      <p className="text-[11px] font-bold text-amber-800">
                        ⚠️ {editCustDuplicateWarning} Click &quot;Confirm Update&quot; to proceed anyway.
                      </p>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowEditCustomerForm(false)}
                        className="rounded-lg border border-border bg-background px-3 py-1 text-[11px] font-semibold hover:bg-muted cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveInlineCustomerEdit}
                        disabled={isSavingCustomerEdit}
                        className="rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 px-3.5 py-1 text-[11px] font-bold text-white cursor-pointer"
                      >
                        {isSavingCustomerEdit
                          ? 'Saving...'
                          : editCustDuplicateWarning
                          ? 'Confirm Update'
                          : 'Save Customer Changes'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {isBlacklisted && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 flex items-center gap-2.5 text-rose-700">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  <strong>Blacklisted Customer Warning:</strong> Past damage dispute. Manager approval &amp; full security deposit required.
                </span>
              </div>
            )}
          </div>

          {/* Section 2: Dates & Venue Details */}
          <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
            <span className="font-bold text-foreground uppercase tracking-wider text-[11px]">
              2. Event Dates &amp; Venue
            </span>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Event Type</label>
                <select
                  value={eventType}
                  onChange={(e) => setEventType(e.target.value as any)}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
                >
                  <option value="Wedding">Wedding</option>
                  <option value="Reception">Reception</option>
                  <option value="Birthday">Birthday Party</option>
                  <option value="Corporate">Corporate Gala</option>
                  <option value="Catering">Outdoor Catering</option>
                  <option value="Religious">Religious Feast</option>
                  <option value="Other">Other Event</option>
                </select>
              </div>

              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Event Date</label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
                />
              </div>

              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Delivery Date</label>
                <input
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
                />
              </div>

              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Return Date</label>
                <input
                  type="date"
                  value={expectedReturnDate}
                  onChange={(e) => setExpectedReturnDate(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Venue Name</label>
                <input
                  type="text"
                  placeholder="e.g. Oberoi Banquet & Lawns"
                  value={venueName}
                  onChange={(e) => setVenueName(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[10px] font-semibold text-muted-foreground uppercase">Shipping / Venue Address &amp; On-site Contact</label>
                <input
                  type="text"
                  placeholder="e.g. Gate 2, Golf Course Road (Contact: Ramesh 9811223344)"
                  value={venueAddress}
                  onChange={(e) => setVenueAddress(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-medium"
                />
              </div>
            </div>
          </div>

          {/* Section 3: Package Combo Fast Expander */}
          <div className="rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-bold text-amber-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-amber-600" />
                Quick Combo Package Expander (Optional)
              </span>
              <span className="text-[11px] text-amber-700 font-medium">
                Auto-multiplies items per guest with 5% safety buffer
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-3">
              <select
                value={selectedPackageId}
                onChange={(e) => setSelectedPackageId(e.target.value)}
                className="w-full sm:w-72 rounded-md border border-input bg-background px-3 py-1.5 text-xs"
              >
                <option value="">-- Choose Combo Package --</option>
                {packages.map((pkg) => (
                  <option key={pkg.id} value={pkg.id}>
                    {pkg.name} ({pkg.description.slice(0, 40)}...)
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <span className="text-xs text-muted-foreground">Guests:</span>
                <input
                  type="number"
                  min="20"
                  step="25"
                  value={guestCount}
                  onChange={(e) => setGuestCount(parseInt(e.target.value) || 0)}
                  className="w-24 rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-bold font-mono"
                />
                <button
                  type="button"
                  onClick={handleApplyPackage}
                  disabled={!selectedPackageId}
                  className="rounded-md bg-amber-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  Expand into Items
                </button>
              </div>
            </div>
          </div>

          {/* Section 4: Booked Items (Search Catalog + Custom Product + Row Name/Rate Edit) */}
          <div className="space-y-3 rounded-xl border border-border p-4 bg-card">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <span className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                  3. Booked Items ({selectedLines.length} item types)
                </span>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Search catalog items, add custom products, or edit any item&apos;s custom name &amp; rate inline.
                </p>
              </div>

              {canManageCustomAndRates && (
                <button
                  type="button"
                  onClick={() => (showCustomForm ? setShowCustomForm(false) : handleOpenCustomForm(''))}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer shrink-0 ${
                    showCustomForm
                      ? 'border border-border bg-muted text-foreground'
                      : 'bg-amber-600 hover:bg-amber-700 text-white shadow-2xs'
                  }`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{showCustomForm ? 'Close Custom Form' : 'Custom Product'}</span>
                </button>
              )}
            </div>

            {/* Product Search Bar */}
            <div ref={productPickerRef} className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                value={productSearch}
                onFocus={() => setShowProductDropdown(true)}
                onChange={(e) => {
                  setProductSearch(e.target.value);
                  setShowProductDropdown(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setShowProductDropdown(false);
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (filteredCatalogItems[0]) {
                      handleAddCatalogItem(filteredCatalogItems[0]);
                    } else if (productSearch.trim() && canManageCustomAndRates) {
                      handleOpenCustomForm(productSearch);
                    }
                  }
                }}
                placeholder="Search catalog product by name or category (e.g. Chole handi, Mug, Plates)..."
                className="w-full rounded-xl border border-input bg-background pl-8 pr-8 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/30"
              />
              {productSearch && (
                <button
                  type="button"
                  onClick={() => setProductSearch('')}
                  className="absolute right-2.5 top-2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}

              {showProductDropdown && (
                <div className="absolute left-0 mt-1 w-full rounded-xl border border-border bg-card shadow-2xl z-30 max-h-60 overflow-y-auto divide-y divide-border/60">
                  {filteredCatalogItems.length === 0 ? (
                    <div className="p-3.5 text-center space-y-2">
                      <p className="text-[11px] text-muted-foreground">
                        No catalog product matches &quot;{productSearch}&quot;.
                      </p>
                      {canManageCustomAndRates && productSearch.trim() && (
                        <button
                          type="button"
                          onClick={() => handleOpenCustomForm(productSearch)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Add &quot;{productSearch.trim()}&quot; as Custom Product</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <>
                      {filteredCatalogItems.map((it) => {
                        const avail = itemAvailabilityMap.get(it.id) ?? 0;
                        const custRate = resolveCustomerRateForItem(customerRates, selectedCustomerId, it.id);
                        return (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => handleAddCatalogItem(it)}
                            className="w-full text-left px-3.5 py-2 hover:bg-amber-500/10 transition flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Package className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                              <div className="min-w-0">
                                <div className="font-bold text-foreground truncate">{it.name}</div>
                                <div className="text-[10px] text-muted-foreground capitalize">
                                  {it.category} • Pack {it.pack_size} • Free: {avail} pcs
                                </div>
                              </div>
                            </div>
                            <span
                              className={`font-mono text-[11px] font-bold shrink-0 ${
                                custRate.hasCustomerRate ? 'text-emerald-600' : 'text-amber-700'
                              }`}
                            >
                              {custRate.hasCustomerRate
                                ? `₹${custRate.rate}/${it.rent_basis === 'per_event' ? 'event' : 'day'}`
                                : 'Set rate'}
                            </span>
                          </button>
                        );
                      })}
                      {canManageCustomAndRates && productSearch.trim() && (
                        <button
                          type="button"
                          onClick={() => handleOpenCustomForm(productSearch)}
                          className="w-full text-left px-3.5 py-2 bg-amber-500/5 hover:bg-amber-500/10 text-amber-700 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>Or add &quot;{productSearch.trim()}&quot; as Custom Product</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Inline Add Custom Product Form */}
            {showCustomForm && canManageCustomAndRates && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black uppercase text-amber-800">
                    Add Custom Booking Item
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCustomForm(false)}
                    className="text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                  <div className="col-span-2">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Custom Item Name *
                    </label>
                    <input
                      type="text"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="e.g. Maharaja Brass Chafing Set"
                      className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Category
                    </label>
                    <select
                      value={customCategory}
                      onChange={(e) => setCustomCategory(e.target.value as ItemCategory)}
                      className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-semibold"
                    >
                      {BOOKING_CATEGORIES.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Qty *
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={customQty}
                      onChange={(e) => setCustomQty(Math.max(1, parseInt(e.target.value) || 1))}
                      className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Rate (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={customRate}
                      onChange={(e) => setCustomRate(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                      Basis
                    </label>
                    <select
                      value={customBasis}
                      onChange={(e) => setCustomBasis(e.target.value as RentBasis)}
                      className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-semibold"
                    >
                      <option value="per_day">Per Day</option>
                      <option value="per_event">Per Event</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAddCustomItem}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white px-4 py-1.5 text-xs font-bold cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Custom Item to Booking</span>
                  </button>
                </div>
              </div>
            )}

            {selectedLines.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground text-xs">
                No items added yet. Search a catalog product above, pick a Combo Package, or add a Custom Product.
              </div>
            ) : (
              <div className="space-y-2">
                {linesWithMeta.map((line) => {
                  const isEditing = editingLineId === line.lineId;
                  const custRateInfo = !line.isCustom
                    ? resolveCustomerRateForItem(customerRates, selectedCustomerId, line.itemId)
                    : { rate: 0, hasCustomerRate: false };

                  return (
                    <div
                      key={line.lineId}
                      className={`rounded-xl border p-3 space-y-2.5 ${
                        line.isOver
                          ? 'border-rose-500/40 bg-rose-500/5'
                          : isEditing
                          ? 'border-amber-500/50 bg-amber-500/[0.03]'
                          : 'border-border bg-card'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-foreground text-xs">
                              {line.itemName}
                            </span>
                            {line.isCustom ? (
                              <span className="rounded bg-indigo-500/10 border border-indigo-500/20 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700">
                                Custom Item
                              </span>
                            ) : (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                Pack: {line.packSize}
                              </span>
                            )}
                            {line.hasManualRateOverride && !line.isCustom && (
                              <span className="rounded bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">
                                Edited Rate/Name
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground mt-0.5">
                            <span>
                              Rate: ₹{line.unitRate}/{line.rentBasis === 'per_day' ? 'day' : 'event'}
                              {!line.isCustom && !line.hasManualRateOverride && line.hasCustomerRate && (
                                <span className="ml-1 text-emerald-600 font-semibold">(Customer Rate)</span>
                              )}
                              {!line.isCustom && line.unitRate <= 0 && (
                                <span className="ml-1 text-amber-700 font-bold">(Set Rate)</span>
                              )}
                            </span>
                            {!line.isCustom && (
                              <span className={line.isOver ? 'text-rose-600 font-bold' : 'text-emerald-600 font-medium'}>
                                Free on these dates: {line.available} pcs
                              </span>
                            )}
                            {line.isOver && (
                              <span className="text-rose-600 font-bold flex items-center gap-1">
                                <AlertCircle className="h-3 w-3" />
                                Overbooked by {line.quantity - line.available} pcs!
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] text-muted-foreground">Qty:</span>
                            <input
                              type="number"
                              min="1"
                              step={line.packSize || 1}
                              value={line.quantity}
                              onChange={(e) =>
                                handleUpdateLine(line.lineId, { quantity: parseInt(e.target.value) || 1 })
                              }
                              className="w-20 rounded-md border border-input bg-background px-2 py-1 text-xs font-bold font-mono"
                            />
                          </div>

                          <div className="w-24 text-right font-mono font-bold text-xs text-foreground">
                            ₹{line.lineTotal.toLocaleString('en-IN')}
                          </div>

                          {canManageCustomAndRates && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLineId(isEditing ? null : line.lineId);
                                setSwapSearch('');
                                setShowSwapDropdown(false);
                              }}
                              title="Edit item custom name, rate, or swap catalog product"
                              className={`rounded-md p-1.5 transition cursor-pointer ${
                                isEditing
                                  ? 'bg-amber-600 text-white'
                                  : 'text-muted-foreground hover:bg-muted hover:text-amber-700'
                              }`}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleRemoveLine(line.lineId)}
                            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-rose-600 transition cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Edit Panel for Custom Name, Rate, Basis & Swap Product */}
                      {isEditing && canManageCustomAndRates && (
                        <div className="pt-2.5 border-t border-border/80 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[10px] font-black uppercase text-amber-800">
                              Edit Booking Item (Custom Name &amp; Rate)
                            </span>

                            <div className="flex items-center gap-2">
                              {!line.isCustom && line.hasManualRateOverride && custRateInfo.hasCustomerRate && (
                                <button
                                  type="button"
                                  onClick={() => handleResetLineToCustomerRate(line.lineId)}
                                  className="inline-flex items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-500/20 cursor-pointer"
                                >
                                  <RefreshCw className="h-3 w-3" />
                                  <span>Reset to Rate Card (₹{custRateInfo.rate})</span>
                                </button>
                              )}

                              <div ref={swapPickerRef} className="relative w-56">
                                <input
                                  type="text"
                                  value={swapSearch}
                                  onFocus={() => setShowSwapDropdown(true)}
                                  onChange={(e) => {
                                    setSwapSearch(e.target.value);
                                    setShowSwapDropdown(true);
                                  }}
                                  placeholder="Swap with catalog item..."
                                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1 text-[11px] text-foreground"
                                />
                                {showSwapDropdown && (
                                  <div className="absolute right-0 mt-1 w-full rounded-xl border border-border bg-card shadow-xl z-40 max-h-44 overflow-y-auto divide-y divide-border/60">
                                    {filteredSwapItems.length === 0 ? (
                                      <div className="p-2 text-center text-[11px] text-muted-foreground">
                                        No catalog item match
                                      </div>
                                    ) : (
                                      filteredSwapItems.map((si) => {
                                        const scRate = resolveCustomerRateForItem(customerRates, selectedCustomerId, si.id);
                                        return (
                                          <button
                                            key={si.id}
                                            type="button"
                                            onClick={() => handleSwapRowProduct(line.lineId, si)}
                                            className="w-full text-left px-2.5 py-1.5 hover:bg-amber-500/10 flex items-center justify-between gap-2 cursor-pointer"
                                          >
                                            <span className="text-[11px] font-semibold truncate">{si.name}</span>
                                            <span className="font-mono text-[10px] font-bold text-emerald-700 shrink-0">
                                              {scRate.hasCustomerRate ? `₹${scRate.rate}` : 'Set rate'}
                                            </span>
                                          </button>
                                        );
                                      })
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                            <div className="sm:col-span-2">
                              <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                Item / Custom Display Name *
                              </label>
                              <input
                                type="text"
                                value={line.itemName}
                                onChange={(e) => handleUpdateLine(line.lineId, { itemName: e.target.value })}
                                className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-bold"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                Rate (₹)
                              </label>
                              <input
                                type="number"
                                min="0"
                                step="0.5"
                                value={line.unitRate}
                                onChange={(e) =>
                                  handleUpdateLine(line.lineId, {
                                    unitRate: Math.max(0, Number(e.target.value) || 0),
                                    hasManualRateOverride: true,
                                  })
                                }
                                className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-bold font-mono"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                Rent Basis
                              </label>
                              <select
                                value={line.rentBasis}
                                onChange={(e) =>
                                  handleUpdateLine(line.lineId, { rentBasis: e.target.value as RentBasis })
                                }
                                className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-semibold"
                              >
                                <option value="per_day">Per Day</option>
                                <option value="per_event">Per Event</option>
                              </select>
                            </div>
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setEditingLineId(null)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1 text-[11px] font-bold cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              <span>Done</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Overbooking Override Warning if needed */}
            {hasOverbookedLine && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 space-y-2">
                <div className="flex items-center gap-2 text-rose-700 font-bold text-xs">
                  <ShieldAlert className="h-4 w-4" />
                  <span>Stock Collision Detected! Catalog quantities exceed owned available pieces.</span>
                </div>
                <p className="text-[11px] text-rose-600">
                  Save as <strong>Quotation</strong> (does not hold stock), or Owner/Manager can override with a logged reason.
                </p>

                {canManageCustomAndRates && (
                  <div className="pt-2 border-t border-rose-500/20 flex flex-col sm:flex-row items-center gap-3">
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-rose-800 text-xs">
                      <input
                        type="checkbox"
                        checked={allowOverbooking}
                        onChange={(e) => setAllowOverbooking(e.target.checked)}
                        className="rounded text-rose-600"
                      />
                      Override &amp; Confirm Anyway
                    </label>
                    {allowOverbooking && (
                      <input
                        type="text"
                        placeholder="Mandatory reason (e.g. Sub-renting from vendor)"
                        value={overbookingReason}
                        onChange={(e) => setOverbookingReason(e.target.value)}
                        className="flex-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 5: Commercials & Advance Payment */}
          <div className="rounded-xl border border-border bg-muted/20 p-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <label className="text-[10px] font-semibold text-muted-foreground uppercase">Estimated Rent</label>
              <div className="text-base font-bold font-mono text-foreground mt-1">
                ₹{estimatedRent.toLocaleString('en-IN')}
              </div>
            </div>

            <div>
              <label className="text-[10px] font-semibold text-muted-foreground uppercase">Transport Charge (₹)</label>
              <input
                type="number"
                min="0"
                value={transportCharge}
                onChange={(e) => setTransportCharge(parseFloat(e.target.value) || 0)}
                className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-mono font-bold mt-1"
              />
            </div>

            <div>
              <label className="text-[10px] font-semibold text-muted-foreground uppercase">Discount (₹)</label>
              <input
                type="number"
                min="0"
                value={discount}
                onChange={(e) => setDiscount(parseFloat(e.target.value) || 0)}
                className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs font-mono font-bold mt-1"
              />
            </div>

            <div>
              <label className="text-[10px] font-semibold text-muted-foreground uppercase">Grand Total (₹)</label>
              <div className="text-lg font-black font-mono text-primary mt-0.5">
                ₹{grandTotal.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-[10px] font-semibold text-muted-foreground uppercase">
                Advance Amount Collected (₹)
              </label>
              <input
                type="number"
                min="0"
                value={advancePaid}
                onChange={(e) => setAdvancePaid(parseFloat(e.target.value) || 0)}
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs font-mono font-bold mt-1 text-emerald-600"
              />
              <span className="text-[10px] text-muted-foreground mt-0.5 block">
                Recorded automatically to payments ledger upon confirmation.
              </span>
            </div>

            <div>
              <label className="text-[10px] font-semibold text-muted-foreground uppercase">
                Booking / Event Special Notes
              </label>
              <input
                type="text"
                placeholder="e.g. Needs delivery by 1:00 PM; Gold rim plates for VIP head table"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-xs mt-1"
              />
            </div>
          </div>

          {/* Opt-In Safe Rate Card Sync Panel */}
          {canManageCustomAndRates && currentCustomer && rateSyncDiff.effectiveRates.length > 0 && (
            <div
              className={`rounded-xl border px-4 py-2.5 space-y-2 text-xs ${
                confirmRateOverwrite
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : 'border-emerald-500/25 bg-emerald-500/5'
              }`}
            >
              <label className="flex items-start sm:items-center gap-2 cursor-pointer font-semibold text-foreground">
                <input
                  type="checkbox"
                  checked={saveRatesToCard}
                  onChange={(e) => setSaveRatesToCard(e.target.checked)}
                  className="mt-0.5 sm:mt-0 rounded text-emerald-600"
                />
                <span>
                  Save catalog item rates to <strong>{currentCustomer.name}&apos;s Rate Card</strong>{' '}
                  <span className="text-[11px] font-bold text-emerald-700">
                    ({rateSyncDiff.added.length} new
                    {rateSyncDiff.modified.length > 0 ? `, ${rateSyncDiff.modified.length} overwrite` : ''})
                  </span>
                </span>
              </label>

              {saveRatesToCard && rateSyncDiff.modified.length > 0 && (
                <div className="pl-6 space-y-1 text-[11px] text-amber-800">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    <span>Existing Rate Card prices that will be overwritten:</span>
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 font-medium">
                    {rateSyncDiff.modified.map((m) => (
                      <li key={m.itemId}>
                        {m.itemName}: ₹{m.oldRate} → <strong>₹{m.newRate}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {formError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-bold text-rose-600">
              {formError}
            </div>
          )}

          {/* Action Footer */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-border">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border px-4 py-2 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
            >
              Cancel
            </button>

            <div className="flex items-center gap-2.5">
              {/* Save as Quotation */}
              <button
                type="button"
                disabled={isSavingBooking}
                onClick={() => void handleSaveBooking('Quotation')}
                className="rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground hover:bg-muted disabled:opacity-50 cursor-pointer"
              >
                Save as Quotation (Hold No Stock)
              </button>

              {/* Confirm Booking */}
              <button
                type="button"
                onClick={() => void handleSaveBooking('Confirmed')}
                disabled={isSavingBooking || (hasOverbookedLine && !allowOverbooking)}
                className="rounded-lg bg-amber-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50 active:scale-95 cursor-pointer"
              >
                {isSavingBooking
                  ? 'Saving...'
                  : confirmRateOverwrite
                  ? 'Confirm Overwrite & Save Booking'
                  : confirmZeroRateBooking
                  ? 'Confirm with ₹0 Rate(s)'
                  : 'Confirm Booking & Reserve Stock'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
