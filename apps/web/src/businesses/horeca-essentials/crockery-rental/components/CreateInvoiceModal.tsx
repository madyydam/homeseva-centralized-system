import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useInventory } from '../InventoryContext';
import { Customer, Invoice, InvoiceLine, InvoiceFirm, Item } from '../types';
import { getFirmConfig, getHomesevaShortFy, getHomesevaYearLabel } from '../firms';
import { UploadInvoiceModal } from './UploadInvoiceModal';
import {
  EditableInvoiceLine,
  INVOICE_UNIT_OPTIONS,
  RENTAL_SAC_CODE,
  TRANSPORT_SAC_CODE,
  applyLineUpdates,
  buildCustomInvoiceLine,
  buildLineFromCatalogItem,
  calculateInvoiceFinancials,
  canManagerOrOwnerAccess,
  computeLineAmount,
  computeMergeRateDiff,
  filterCatalogItems,
  filterSavedCustomers,
  findCustomerDuplicateWarning,
  reapplyCustomerRatesToLines,
  resolveCustomerRateForItem,
  resolveLineHsnSac,
  swapLineWithCatalogItem,
  toPersistedInvoiceLines,
} from '../invoiceLineLogic';
import {
  DAMAGE_GRADE_OPTIONS,
  DamageGrade,
  buildDamageInvoiceLinesFromRates,
} from '../damageLineLogic';
import {
  AlertTriangle,
  FileText,
  Plus,
  Trash2,
  X,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  UploadCloud,
  Search,
  Edit2,
  Package,
  Check,
  RefreshCw,
} from 'lucide-react';

interface CreateInvoiceModalProps {
  onClose: () => void;
  onInvoiceCreated: (invoice: Invoice) => void;
  initialBookingId?: string | undefined;
  initialData?: Partial<Invoice> | undefined;
}

interface DamageRowDraft {
  rowId: string;
  itemId: string;
  itemName: string;
  quantity: number;
  grade: DamageGrade;
  rate: number;
}

function getDamageGradeMultiplier(grade: DamageGrade): number {
  return DAMAGE_GRADE_OPTIONS.find((option) => option.value === grade)?.multiplier ?? 1;
}

function roundMoneyLocal(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export const CreateInvoiceModal: React.FC<CreateInvoiceModalProps> = ({
  onClose,
  onInvoiceCreated,
  initialBookingId,
  initialData,
}) => {
  const { bookings, items, invoices, customers, customerRates, saveCustomerRates, addCustomer, createInvoiceAsync, role } = useInventory();
  const canCustomizeOrEditItems = canManagerOrOwnerAccess(role);

  // Step state: 1 = Firm Selection, 2 = Form Details
  const [step, setStep] = useState<1 | 2>(initialData ? 2 : 1);
  const [selectedFirm, setSelectedFirm] = useState<InvoiceFirm>(initialData?.firm || 'someshwar');
  const [creationMode, setCreationMode] = useState<'booking' | 'direct'>(
    initialData ? 'direct' : (initialBookingId || bookings.length > 0 ? 'booking' : 'direct')
  );
  const [showUploadScanner, setShowUploadScanner] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [selectedBookingId, setSelectedBookingId] = useState<string>(initialBookingId || '');

  // Form Fields
  const todayYmd = new Date().toISOString().split('T')[0] || '';
  const [invoiceNumber, setInvoiceNumber] = useState<string>('');
  const [invoiceDate, setInvoiceDate] = useState<string>(todayYmd);
  const [deliveryDate, setDeliveryDate] = useState<string>(todayYmd);
  const [returnDate, setReturnDate] = useState<string>(todayYmd);
  const [eventDate, setEventDate] = useState<string>(todayYmd);
  const [rentDays, setRentDays] = useState<number>(1);

  // Customer / Buyer
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState<string>('');
  const [customerPhone, setCustomerPhone] = useState<string>('');
  const [customerAddress, setCustomerAddress] = useState<string>('');
  const [customerGstin, setCustomerGstin] = useState<string>('');
  const [customerSearch, setCustomerSearch] = useState<string>('');
  const [showCustomerDropdown, setShowCustomerDropdown] = useState<boolean>(false);
  const [saveRatesToCustomerCard, setSaveRatesToCustomerCard] = useState<boolean>(false);
  const [confirmOverwriteRates, setConfirmOverwriteRates] = useState<boolean>(false);
  const [isSubmittingInvoice, setIsSubmittingInvoice] = useState<boolean>(false);
  const customerPickerRef = useRef<HTMLDivElement>(null);

  // Inline "Add New Customer" form
  const [showNewCustomerForm, setShowNewCustomerForm] = useState<boolean>(false);
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newCustomerPhone, setNewCustomerPhone] = useState<string>('');
  const [newCustomerAddress, setNewCustomerAddress] = useState<string>('');
  const [newCustomerGstin, setNewCustomerGstin] = useState<string>('');
  const [newCustomerWarning, setNewCustomerWarning] = useState<string | null>(null);
  const [saveBuyerToCustomers, setSaveBuyerToCustomers] = useState<boolean>(true);
  const saveStartedRef = useRef<boolean>(false);

  const effectiveCustomerId = useMemo(() => {
    const cleanName = customerName.trim().toLowerCase();
    if (selectedCustomerId) {
      const linked = customers.find((c) => c.id === selectedCustomerId);
      if (linked && (!cleanName || linked.name.trim().toLowerCase() === cleanName)) {
        return linked.id;
      }
    }
    if (cleanName) {
      const matched = customers.find((c) => c.name.trim().toLowerCase() === cleanName);
      if (matched) return matched.id;
    }
    return undefined;
  }, [selectedCustomerId, customers, customerName]);

  // Consignee (Ship To)
  const [sameAsBuyer, setSameAsBuyer] = useState<boolean>(true);
  const [consigneeName, setConsigneeName] = useState<string>('');
  const [consigneeAddress, setConsigneeAddress] = useState<string>('');
  const [consigneeGstin, setConsigneeGstin] = useState<string>('');

  // Logistics
  const [dispatchDocNo, setDispatchDocNo] = useState<string>(`DC NO-${invoices.length + 352}`);
  const [deliveryNote, setDeliveryNote] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');

  // Charges
  const [transportCharge, setTransportCharge] = useState<number>(0);
  const [lateFee, setLateFee] = useState<number>(0);
  const [damageAmount, setDamageAmount] = useState<number>(0);
  const [discountAmount, setDiscountAmount] = useState<number>(0);
  const [taxRate, setTaxRate] = useState<number>(18);
  const [advancePaid, setAdvancePaid] = useState<number>(0);

  // Optional item-wise breakage rows (manual invoice)
  const [damageRows, setDamageRows] = useState<DamageRowDraft[]>([]);
  const damageRowCounterRef = useRef<number>(0);

  const damageRowsTotal = useMemo(
    () =>
      buildDamageInvoiceLinesFromRates(
        damageRows.map((row) => ({
          itemId: row.itemId || undefined,
          itemName: row.itemName,
          quantity: row.quantity,
          grade: row.grade,
          rate: row.rate,
        })),
        { idPrefix: 'draft' }
      ).total,
    [damageRows]
  );
  const effectiveDamageAmount = damageRows.length > 0 ? damageRowsTotal : damageAmount;

  // Line items
  const [lineItems, setLineItems] = useState<EditableInvoiceLine[]>([]);

  // Product Search / Custom Product / Row Edit states
  const [productSearch, setProductSearch] = useState<string>('');
  const [showProductDropdown, setShowProductDropdown] = useState<boolean>(false);
  const productPickerRef = useRef<HTMLDivElement>(null);

  const [showCustomForm, setShowCustomForm] = useState<boolean>(false);
  const [customName, setCustomName] = useState<string>('');
  const [customHsn, setCustomHsn] = useState<string>('997319');
  const [customPer, setCustomPer] = useState<string>('Nos');
  const [customQty, setCustomQty] = useState<number>(1);
  const [customRate, setCustomRate] = useState<number>(0);
  const [customDays, setCustomDays] = useState<number>(1);

  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const [swapSearch, setSwapSearch] = useState<string>('');
  const [showSwapDropdown, setShowSwapDropdown] = useState<boolean>(false);
  const swapPickerRef = useRef<HTMLDivElement>(null);

  const filteredCatalogItems = useMemo(
    () => filterCatalogItems(items, productSearch),
    [items, productSearch]
  );

  const filteredSwapItems = useMemo(
    () => filterCatalogItems(items, swapSearch),
    [items, swapSearch]
  );

  const filteredCustomers = useMemo(
    () => filterSavedCustomers(customers, customerSearch),
    [customers, customerSearch]
  );

  // Close dropdowns on outside click
  useEffect(() => {
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (productPickerRef.current && !productPickerRef.current.contains(target)) {
        setShowProductDropdown(false);
      }
      if (customerPickerRef.current && !customerPickerRef.current.contains(target)) {
        setShowCustomerDropdown(false);
      }
      if (swapPickerRef.current && !swapPickerRef.current.contains(target)) {
        setShowSwapDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, []);

  // Apply parsed / uploaded invoice data
  const applyInvoiceData = (data: Partial<Invoice>) => {
    if (data.firm) {
      setSelectedFirm(data.firm);
    }
    if (data.invoice_number) {
      setInvoiceNumber(data.invoice_number);
    } else {
      const firm = data.firm || selectedFirm;
      const maxFirmSeq = invoices
        .filter((i) => i.firm === firm)
        .reduce((max, i) => {
          const m = /(\d+)$/.exec((i.invoice_number || '').trim());
          const n = m ? parseInt(m[1] || '0', 10) : 0;
          return Number.isFinite(n) && n > max ? n : max;
        }, firm === 'someshwar' ? 27 : 376);
      if (firm === 'someshwar') {
        setInvoiceNumber(String(maxFirmSeq + 1));
      } else {
        setInvoiceNumber(`${getHomesevaShortFy(data.issued_at || invoiceDate)}/CCG/${String(maxFirmSeq + 1)}`);
      }
    }
    if (data.issued_at) setInvoiceDate(data.issued_at.slice(0, 10));
    if (data.delivery_date) setDeliveryDate(data.delivery_date.slice(0, 10));
    if (data.return_date) setReturnDate(data.return_date.slice(0, 10));
    if (data.event_date) {
      setEventDate(data.event_date.slice(0, 10));
    } else if (data.delivery_date) {
      setEventDate(data.delivery_date.slice(0, 10));
    }
    if (data.rent_days) setRentDays(data.rent_days);

    if (data.customer_name) setCustomerName(data.customer_name);
    const trimmedCustName = (data.customer_name || '').trim().toLowerCase();
    const trimmedCustGstin = (data.customer_gstin || '').trim().toUpperCase();
    const matchedSavedCustomer =
      trimmedCustName || trimmedCustGstin
        ? customers.find(
            (c) =>
              (trimmedCustName && c.name.trim().toLowerCase() === trimmedCustName) ||
              (trimmedCustGstin && c.gstin && c.gstin.trim().toUpperCase() === trimmedCustGstin)
          )
        : undefined;
    setSelectedCustomerId(matchedSavedCustomer?.id || '');
    if (data.customer_phone) {
      setCustomerPhone(data.customer_phone);
    } else if (matchedSavedCustomer?.phone) {
      setCustomerPhone(matchedSavedCustomer.phone);
    } else if (data.customer_phone !== undefined) {
      setCustomerPhone('');
    }
    if (data.customer_address) setCustomerAddress(data.customer_address);
    if (data.customer_gstin) {
      setCustomerGstin(data.customer_gstin);
    } else if (matchedSavedCustomer?.gstin) {
      setCustomerGstin(matchedSavedCustomer.gstin);
    }

    const hasSeparateConsignee = Boolean(
      (data.consignee_name && data.consignee_name.trim() !== (data.customer_name || '').trim()) ||
        (data.consignee_address && data.consignee_address.trim() !== (data.customer_address || '').trim())
    );
    if (hasSeparateConsignee) {
      setConsigneeName(data.consignee_name || '');
      setConsigneeAddress(data.consignee_address || '');
      setConsigneeGstin(data.consignee_gstin || '');
      setSameAsBuyer(false);
    } else {
      setConsigneeName('');
      setConsigneeAddress('');
      setConsigneeGstin('');
      setSameAsBuyer(true);
    }

    if (data.dispatch_doc_no) setDispatchDocNo(data.dispatch_doc_no);
    if (data.delivery_note) setDeliveryNote(data.delivery_note);
    if (data.remarks) setRemarks(data.remarks);

    if (typeof data.transport_charge === 'number') setTransportCharge(data.transport_charge);
    if (typeof data.late_fee === 'number') setLateFee(data.late_fee);
    if (typeof data.damage_amount === 'number') setDamageAmount(data.damage_amount);
    if (typeof data.discount === 'number') setDiscountAmount(data.discount);
    if (typeof data.tax_rate === 'number') setTaxRate(data.tax_rate);
    if (typeof data.advance_paid === 'number') setAdvancePaid(data.advance_paid);

    if (data.lines && data.lines.length > 0) {
      const catalogByName = new Map<string, Item>();
      for (const it of items) {
        const key = it.name.trim().toLowerCase();
        if (key && !catalogByName.has(key)) {
          catalogByName.set(key, it);
        }
      }
      const lineBaseTs = Date.now();
      setLineItems(
        data.lines.map((l, idx) => {
          const descText = (l.description || 'Rental Item').trim() || 'Rental Item';
          const matchedCatalog = catalogByName.get(descText.toLowerCase());
          const qty = l.quantity ?? 1;
          const rate = l.rate ?? 0;
          const days = l.days ?? 1;
          const computedAmt = computeLineAmount(qty, rate, days);
          return {
            id: l.id || `item-${lineBaseTs}-${idx + 1}`,
            description: descText,
            particulars: l.particulars || descText,
            hsn_sac: resolveLineHsnSac({
              hsn_sac: l.hsn_sac || RENTAL_SAC_CODE,
              type: (l.type as EditableInvoiceLine['type']) || 'rent',
              description: descText,
              particulars: l.particulars || descText,
            }),
            quantity: qty,
            rate,
            per: l.per || 'Nos',
            days,
            amount:
              l.amount !== undefined && l.amount !== null && Number.isFinite(Number(l.amount))
                ? Number(l.amount)
                : computedAmt,
            type: (l.type as EditableInvoiceLine['type']) || 'rent',
            isCustom: !matchedCatalog,
            catalogItemId: matchedCatalog?.id,
          };
        })
      );
    }
    setCreationMode('direct');
    setFormError(null);
    setStep(2);
  };

  useEffect(() => {
    if (initialData) {
      applyInvoiceData(initialData);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialData]);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !isSubmittingInvoice && !showUploadScanner) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [isSubmittingInvoice, showUploadScanner, onClose]);

  // When firm is selected, initialize invoice numbering pattern
  const handleSelectFirm = (firm: InvoiceFirm) => {
    setSelectedFirm(firm);
    const firmCount = invoices.filter((i) => i.firm === firm).length;
    if (firm === 'someshwar') {
      setInvoiceNumber(String(firmCount + 28));
    } else {
      setInvoiceNumber(`${getHomesevaShortFy(invoiceDate)}/CCG/${String(firmCount + 377)}`);
    }
    setStep(2);
  };

  // Populate from booking if chosen
  const handleLoadBooking = useCallback(
    (bookingId: string) => {
      setSelectedBookingId(bookingId);
      const b = bookings.find((bk) => bk.id === bookingId);
      if (!b) return;

      setCustomerName(b.customer_name);
      setCustomerPhone(b.customer_phone || '');
      setCustomerAddress(b.customer_address || '');
      const matchedCustomer = customers.find((c) => c.id === b.customer_id);
      setSelectedCustomerId(b.customer_id || matchedCustomer?.id || '');
      setCustomerGstin(matchedCustomer?.gstin || '');
      const bookingShipping = (b.venue_address || matchedCustomer?.shipping_address || '').trim();
      const bookingShipName =
        b.venue_name && b.venue_name !== 'Venue TBD' ? b.venue_name.trim() : b.customer_name;
      if (
        (bookingShipping && bookingShipping !== (b.customer_address || '').trim()) ||
        (b.venue_name && b.venue_name !== 'Venue TBD' && bookingShipName !== b.customer_name.trim())
      ) {
        setSameAsBuyer(false);
        setConsigneeName(bookingShipName);
        setConsigneeAddress(bookingShipping || b.customer_address || '');
        setConsigneeGstin(matchedCustomer?.gstin || '');
      } else {
        setSameAsBuyer(true);
        setConsigneeName('');
        setConsigneeAddress('');
        setConsigneeGstin('');
      }
      setDeliveryDate(b.delivery_date);
      setReturnDate(b.actual_return_date || b.expected_return_date);
      setEventDate(b.event_date || b.delivery_date);
      setTransportCharge(b.transport_charge || 0);
      setLateFee(b.late_fee || 0);
      setDamageAmount(b.damage_charge || 0);
      setDiscountAmount(b.discount || 0);
      setAdvancePaid(b.advance_paid || 0);

      const d1 = new Date(b.delivery_date);
      const d2 = new Date(b.actual_return_date || b.expected_return_date);
      const diff = Number.isFinite(d1.getTime()) && Number.isFinite(d2.getTime())
        ? Math.max(1, Math.round((d2.getTime() - d1.getTime()) / 86400000) + 1)
        : 1;
      setRentDays(diff);

      if (b.items && b.items.length > 0) {
        const generated: EditableInvoiceLine[] = b.items.map((it, idx) => {
          const count = it.dispatched_quantity || it.quantity;
          const days = it.rent_basis === 'per_day' ? diff : 1;
          const total = Math.round(count * it.rate_snapshot * days * 100) / 100;
          const isCustomBookingItem = Boolean(it.is_custom || it.item_id?.startsWith('custom-'));
          return {
            id: `item-${Date.now()}-${idx}`,
            description: it.item_name,
            particulars: it.item_name,
            hsn_sac: '997319',
            quantity: count,
            rate: it.rate_snapshot,
            per: 'Nos',
            days,
            amount: total,
            type: 'rent',
            isCustom: isCustomBookingItem,
            catalogItemId: isCustomBookingItem ? undefined : it.item_id,
          };
        });
        setLineItems(generated);
        setEditingRowId(null);
        setFormError(null);
      }
    },
    [bookings, customers]
  );

  // Auto-load booking when initialBookingId is explicitly passed
  useEffect(() => {
    if (initialBookingId) {
      handleLoadBooking(initialBookingId);
    }
  }, [initialBookingId, handleLoadBooking]);

  const handlePickSavedCustomer = (cust: Customer) => {
    setSelectedCustomerId(cust.id);
    setCustomerName(cust.name);
    setCustomerPhone(cust.phone || '');
    setCustomerGstin(cust.gstin || '');
    setCustomerAddress(cust.address || '');
    const custShipping = (cust.shipping_address || '').trim();
    if (custShipping && custShipping !== (cust.address || '').trim()) {
      setSameAsBuyer(false);
      setConsigneeName(cust.name);
      setConsigneeAddress(custShipping);
      setConsigneeGstin(cust.gstin || '');
    } else {
      setSameAsBuyer(true);
      setConsigneeName('');
      setConsigneeAddress('');
      setConsigneeGstin('');
    }
    setLineItems((prev) => reapplyCustomerRatesToLines(prev, customerRates, cust.id));
    setCustomerSearch('');
    setShowCustomerDropdown(false);
    setFormError(null);
  };

  const handleOpenNewCustomerForm = () => {
    setNewCustomerName(customerSearch.trim() || customerName.trim());
    setNewCustomerPhone(customerPhone.trim());
    setNewCustomerAddress(customerAddress.trim());
    setNewCustomerGstin(customerGstin.trim());
    setNewCustomerWarning(null);
    setShowNewCustomerForm(true);
    setShowCustomerDropdown(false);
    setFormError(null);
  };

  const handleCreateNewCustomer = () => {
    const trimmedName = newCustomerName.trim();
    if (!trimmedName) {
      setFormError('New customer name is required.');
      return;
    }

    const duplicateWarning = findCustomerDuplicateWarning(
      customers,
      undefined,
      trimmedName,
      newCustomerPhone
    );
    if (duplicateWarning && newCustomerWarning !== duplicateWarning) {
      setNewCustomerWarning(duplicateWarning);
      return;
    }

    const created = addCustomer({
      name: trimmedName,
      phone: newCustomerPhone.trim(),
      address: newCustomerAddress.trim(),
      gstin: newCustomerGstin.trim().toUpperCase() || undefined,
      tag: 'regular',
    });
    handlePickSavedCustomer(created);

    setShowNewCustomerForm(false);
    setNewCustomerName('');
    setNewCustomerPhone('');
    setNewCustomerAddress('');
    setNewCustomerGstin('');
    setNewCustomerWarning(null);
    setFormError(null);
  };

  const handleAddDamageRow = () => {
    damageRowCounterRef.current += 1;
    const rowId = `dmg-row-${damageRowCounterRef.current}`;
    setDamageRows((prev) => [
      ...prev,
      {
        rowId,
        itemId: '',
        itemName: '',
        quantity: 1,
        grade: 'broken',
        rate: 0,
      },
    ]);
    setFormError(null);
  };

  const handleUpdateDamageRow = (rowId: string, updates: Partial<DamageRowDraft>) => {
    setDamageRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, ...updates } : row))
    );
    setFormError(null);
  };

  const handleRemoveDamageRow = (rowId: string) => {
    setDamageRows((prev) => prev.filter((row) => row.rowId !== rowId));
    setFormError(null);
  };

  const handleDamageItemChange = (rowId: string, itemId: string) => {
    const selectedItem = items.find((it) => it.id === itemId);
    setDamageRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        if (itemId === '__custom__') {
          return { ...row, itemId, itemName: '', rate: row.rate };
        }
        if (!selectedItem) {
          return { ...row, itemId: '', itemName: '', rate: 0 };
        }
        const baseCost = Math.max(0, Number(selectedItem.replacement_cost) || 0);
        return {
          ...row,
          itemId,
          itemName: selectedItem.name,
          rate: roundMoneyLocal(baseCost * getDamageGradeMultiplier(row.grade)),
        };
      })
    );
    setFormError(null);
  };

  const handleDamageGradeChange = (rowId: string, grade: DamageGrade) => {
    setDamageRows((prev) =>
      prev.map((row) => {
        if (row.rowId !== rowId) return row;
        const selectedItem = items.find((it) => it.id === row.itemId);
        if (!selectedItem) return { ...row, grade };
        const baseCost = Math.max(0, Number(selectedItem.replacement_cost) || 0);
        return {
          ...row,
          grade,
          rate: roundMoneyLocal(baseCost * getDamageGradeMultiplier(grade)),
        };
      })
    );
    setFormError(null);
  };

  // Add catalog product from search (auto-applies selected customer's Rate Card price)
  const handleAddCatalogProduct = (catalogItem: Item) => {
    const newLine = buildLineFromCatalogItem(catalogItem, rentDays, undefined, {
      customerRates,
      customerId: effectiveCustomerId,
    });
    setLineItems((prev) => [...prev, newLine]);
    setProductSearch('');
    setShowProductDropdown(false);
    setFormError(null);
  };

  // Open custom form (optionally pre-filled from search query)
  const handleOpenCustomForm = (prefillName = '') => {
    if (!canCustomizeOrEditItems) return;
    setCustomName(prefillName.trim());
    setCustomHsn('997319');
    setCustomPer('Nos');
    setCustomQty(1);
    setCustomRate(0);
    setCustomDays(Math.max(1, rentDays || 1));
    setShowCustomForm(true);
    setShowProductDropdown(false);
    setProductSearch('');
    setFormError(null);
  };

  const handleAddCustomProduct = () => {
    if (!canCustomizeOrEditItems) return;
    const trimmed = customName.trim();
    if (!trimmed) {
      setFormError('Please enter a name for the custom product.');
      return;
    }
    const newLine = buildCustomInvoiceLine(
      {
        description: trimmed,
        hsn_sac: customHsn,
        per: customPer,
        quantity: customQty,
        rate: customRate,
        days: customDays,
      },
      rentDays
    );
    setLineItems((prev) => [...prev, newLine]);
    setShowCustomForm(false);
    setCustomName('');
    setCustomRate(0);
    setCustomQty(1);
    setFormError(null);
  };

  const handleRemoveItemRow = (id: string) => {
    setLineItems((prev) => prev.filter((item) => item.id !== id));
    if (editingRowId === id) {
      setEditingRowId(null);
      setSwapSearch('');
      setShowSwapDropdown(false);
    }
  };

  const handleUpdateItemRow = (id: string, updates: Partial<EditableInvoiceLine>) => {
    setLineItems((prev) => prev.map((item) => (item.id === id ? applyLineUpdates(item, updates) : item)));
    if (formError) setFormError(null);
  };

  const handleSwapRowProduct = (rowId: string, catalogItem: Item) => {
    setLineItems((prev) =>
      prev.map((item) =>
        item.id === rowId
          ? swapLineWithCatalogItem(item, catalogItem, rentDays, {
              customerRates,
              customerId: effectiveCustomerId,
            })
          : item
      )
    );
    setSwapSearch('');
    setShowSwapDropdown(false);
    if (formError) setFormError(null);
  };

  const handleSyncAllRowDays = () => {
    const safeDays = Math.max(1, Number(rentDays) || 1);
    setLineItems((prev) => prev.map((item) => applyLineUpdates(item, { days: safeDays })));
  };

  const hasMismatchedDays = useMemo(
    () => lineItems.some((item) => item.days !== Math.max(1, Number(rentDays) || 1)),
    [lineItems, rentDays]
  );

  const customItemsCount = useMemo(
    () => lineItems.filter((item) => item.isCustom).length,
    [lineItems]
  );

  const rateSyncDiff = useMemo(() => {
    const candidates = lineItems
      .filter((li) => !li.isCustom && li.catalogItemId && Number.isFinite(Number(li.rate)) && Number(li.rate) >= 0)
      .map((li) => ({
        itemId: li.catalogItemId as string,
        itemName: li.description,
        rate: Math.round(Number(li.rate) * 100) / 100,
      }));
    return computeMergeRateDiff(customerRates, effectiveCustomerId, candidates, items);
  }, [lineItems, customerRates, effectiveCustomerId, items]);

  useEffect(() => {
    setConfirmOverwriteRates(false);
  }, [rateSyncDiff, saveRatesToCustomerCard, effectiveCustomerId]);

  // Financial Summary
  const { itemsTotal, subtotal, gstAmount, roundOff, grandTotal, balanceDue } = useMemo(
    () =>
      calculateInvoiceFinancials({
        lineItems,
        transportCharge,
        lateFee,
        damageAmount: effectiveDamageAmount,
        discountAmount,
        taxRate,
        advancePaid,
      }),
    [lineItems, transportCharge, lateFee, effectiveDamageAmount, discountAmount, taxRate, advancePaid]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingInvoice || saveStartedRef.current) return;
    setFormError(null);
    if (!customerName.trim()) {
      setFormError('Please enter customer / buyer name.');
      return;
    }
    if (!invoiceNumber.trim()) {
      setFormError('Please enter invoice number.');
      return;
    }
    const cleanInvNum = invoiceNumber.trim().toLowerCase();
    const duplicateInv = invoices.find(
      (existing) => existing.invoice_number.trim().toLowerCase() === cleanInvNum
    );
    if (duplicateInv) {
      setFormError(
        `Invoice #${duplicateInv.invoice_number} already exists (${duplicateInv.customer_name}). Please change the invoice number or delete the old bill first.`
      );
      return;
    }
    if (lineItems.length === 0) {
      setFormError('Please add at least one product or custom item to the invoice.');
      return;
    }
    const hasEmptyDesc = lineItems.some((li) => !li.description.trim());
    if (hasEmptyDesc) {
      setFormError('Every product row must have a product / service name.');
      return;
    }

    if (damageRows.length > 0) {
      const invalidDamageRow = damageRows.find(
        (row) => !row.itemName.trim() || row.quantity <= 0 || row.rate <= 0
      );
      if (invalidDamageRow) {
        setFormError('Complete every item-wise breakage row (item, quantity > 0, rate > 0).');
        return;
      }
    }

    if (
      saveRatesToCustomerCard &&
      effectiveCustomerId &&
      canCustomizeOrEditItems &&
      rateSyncDiff.modified.length > 0 &&
      !confirmOverwriteRates
    ) {
      setConfirmOverwriteRates(true);
      setFormError(
        `Please review & confirm overwriting ${rateSyncDiff.modified.length} existing Rate Card price(s) below before saving.`
      );
      return;
    }

    const newInvoiceId = `inv-${Date.now()}`;
    const finalLines: InvoiceLine[] = [...toPersistedInvoiceLines(lineItems)];

    if (transportCharge > 0) {
      finalLines.push({
        id: `il-${Date.now()}-transport`,
        description: 'Transport & Logistics Delivery Charges',
        particulars: 'Transport & Logistics Delivery Charges',
        hsn_sac: TRANSPORT_SAC_CODE,
        quantity: 1,
        rate: transportCharge,
        per: 'Trip',
        days: 1,
        amount: transportCharge,
        type: 'transport',
      });
    }

    if (lateFee > 0) {
      finalLines.push({
        id: `il-${Date.now()}-late`,
        description: 'Overdue / Late Return Fee',
        particulars: 'Overdue / Late Return Fee',
        hsn_sac: '997319',
        quantity: 1,
        rate: lateFee,
        per: 'Day',
        days: 1,
        amount: lateFee,
        type: 'late_fee',
      });
    }

    if (damageRows.length > 0) {
      const itemizedDamage = buildDamageInvoiceLinesFromRates(
        damageRows.map((row) => ({
          itemId: row.itemId || undefined,
          itemName: row.itemName,
          quantity: row.quantity,
          grade: row.grade,
          rate: row.rate,
        })),
        { idPrefix: newInvoiceId }
      );
      finalLines.push(...itemizedDamage.lines);
    } else if (damageAmount > 0) {
      finalLines.push({
        id: `il-${Date.now()}-damage`,
        description: 'Breakage / Missing Items Replacement Charges',
        particulars: 'Breakage / Missing Items Replacement Charges',
        hsn_sac: '997319',
        quantity: 1,
        rate: damageAmount,
        per: 'Nos',
        days: 1,
        amount: damageAmount,
        type: 'damage',
      });
    }

    if (discountAmount > 0) {
      finalLines.push({
        id: `il-${Date.now()}-discount`,
        description: 'Customer Discount Allowance',
        particulars: 'Customer Discount Allowance',
        hsn_sac: '997319',
        quantity: 1,
        rate: -discountAmount,
        per: 'Ls',
        days: 1,
        amount: -discountAmount,
        type: 'discount',
      });
    }

    const parsedIssueDate = invoiceDate ? new Date(invoiceDate) : new Date();
    const safeIssuedAtIso = Number.isFinite(parsedIssueDate.getTime())
      ? parsedIssueDate.toISOString()
      : new Date().toISOString();

    const created: Invoice = {
      id: newInvoiceId,
      firm: selectedFirm,
      invoice_number: invoiceNumber.trim(),
      financial_year: getHomesevaYearLabel(safeIssuedAtIso),
      booking_id: creationMode === 'booking' && selectedBookingId ? selectedBookingId : `direct-${Date.now()}`,
      booking_number:
        creationMode === 'booking' && selectedBookingId
          ? bookings.find((b) => b.id === selectedBookingId)?.booking_number || 'DIR-001'
          : 'DIRECT',
      customer_name: customerName.trim(),
      customer_phone: customerPhone.trim(),
      customer_address: customerAddress.trim(),
      customer_gstin: customerGstin.trim(),
      consignee_name: sameAsBuyer ? customerName.trim() : consigneeName.trim() || customerName.trim(),
      consignee_address: sameAsBuyer ? customerAddress.trim() : consigneeAddress.trim(),
      consignee_gstin: sameAsBuyer ? customerGstin.trim() : consigneeGstin.trim() || customerGstin.trim(),
      delivery_note: deliveryNote.trim(),
      dispatch_doc_no: dispatchDocNo.trim(),
      delivery_date: deliveryDate,
      return_date: returnDate,
      event_date: eventDate,
      rent_days: rentDays,
      rent_amount: itemsTotal,
      transport_charge: transportCharge,
      damage_amount: effectiveDamageAmount,
      late_fee: lateFee,
      discount: discountAmount,
      round_off: roundOff,
      tax_amount: gstAmount,
      tax_rate: taxRate,
      total_amount: grandTotal,
      advance_paid: advancePaid,
      balance_due: balanceDue,
      status: balanceDue <= 0 ? 'paid' : 'final',
      issued_at: safeIssuedAtIso,
      issued_by: 'Staff',
      remarks: remarks.trim() || `${invoiceNumber} / ${new Date(safeIssuedAtIso).toLocaleDateString('en-IN')}`,
      lines: finalLines,
    };

    try {
      if (saveRatesToCustomerCard && effectiveCustomerId && canCustomizeOrEditItems && rateSyncDiff.effectiveRates.length > 0) {
        setIsSubmittingInvoice(true);
        const rateRes = await saveCustomerRates(effectiveCustomerId, rateSyncDiff.effectiveRates, 'merge');
        if (!rateRes.ok) {
          setFormError(rateRes.error || 'Failed to update customer Rate Card. Invoice not saved yet.');
          return;
        }
      }

      saveStartedRef.current = true;
      setIsSubmittingInvoice(true);
      const saveRes = await createInvoiceAsync(created);
      if (!saveRes.ok) {
        saveStartedRef.current = false;
        setFormError(saveRes.error || 'Failed to save invoice to server. Please check and retry.');
        return;
      }
    } catch (err: any) {
      saveStartedRef.current = false;
      setFormError(err?.message || 'Unexpected error while saving invoice. Please retry.');
      return;
    } finally {
      setIsSubmittingInvoice(false);
    }

    const shouldAutoSaveBuyer =
      saveBuyerToCustomers &&
      !effectiveCustomerId &&
      customerName.trim().length > 0 &&
      !findCustomerDuplicateWarning(customers, undefined, customerName, customerPhone);

    if (shouldAutoSaveBuyer) {
      try {
        addCustomer({
          name: customerName.trim(),
          phone: customerPhone.trim(),
          address: customerAddress.trim(),
          gstin: customerGstin.trim().toUpperCase() || undefined,
          tag: 'regular',
        });
      } catch {
        // Customer auto-save must never block invoice creation.
      }
    }

    onInvoiceCreated(created);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Top Header */}
        <div className="flex items-center justify-between border-b border-border bg-muted/40 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 text-white shadow-sm">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-foreground">
                {step === 1 ? 'Step 1: Select Billing Firm' : 'Step 2: Generate Tax Invoice'}
              </h2>
              <p className="text-xs text-muted-foreground">
                {step === 1
                  ? 'Choose the company entity and template for this commercial invoice'
                  : `Drafting invoice for ${getFirmConfig(selectedFirm, invoiceDate).name}`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* STEP 1: FIRM SELECTION */}
        {step === 1 && (
          <div className="p-6 space-y-6 overflow-y-auto">
            <div className="text-center max-w-md mx-auto space-y-1">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/10 text-amber-600 border border-amber-500/20">
                <Sparkles className="h-3.5 w-3.5" />
                Dual-Entity Multi-Firm Billing
              </span>
              <h3 className="text-xl font-black text-foreground">Select Company / Firm</h3>
              <p className="text-xs text-muted-foreground">
                Items and rate calculations remain unified; only header branding, tax layout, bank accounts and numbering change.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowUploadScanner(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold shadow-sm hover:opacity-90 transition cursor-pointer"
                >
                  <UploadCloud className="h-4 w-4" />
                  <span>Upload Existing Invoice to Auto-Fill (Photo / PDF / Excel)</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
              {/* Option 1: Someshwar Enterprises */}
              <div
                onClick={() => handleSelectFirm('someshwar')}
                className={`group relative rounded-2xl border-2 p-5 cursor-pointer transition-all duration-200 hover:shadow-lg ${
                  selectedFirm === 'someshwar'
                    ? 'border-lime-500 bg-lime-500/5 ring-4 ring-lime-500/10'
                    : 'border-border hover:border-lime-400 bg-card'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="h-10 w-10 rounded-xl bg-lime-600 text-white flex items-center justify-center font-black text-base shadow-sm">
                      SE
                    </div>
                    <div>
                      <h4 className="font-black text-sm text-foreground group-hover:text-lime-600 transition">
                        Someshwar Enterprises
                      </h4>
                      <span className="text-[10px] font-semibold text-muted-foreground">
                        Modern Angular Lime-Green Format
                      </span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-lime-100 text-lime-800 border border-lime-200">
                    Proprietor Firm
                  </span>
                </div>

                <div className="mt-4 pt-3 border-t border-border space-y-1.5 text-xs text-muted-foreground">
                  <p className="font-semibold text-foreground">Baramati, Pune-412306</p>
                  <p>GSTIN: <span className="font-mono font-bold text-foreground">27CFMPK7012M1Z2</span></p>
                  <p>Bank: <span className="font-medium text-foreground">Union Bank of India-0022</span></p>
                  <p>Account No: <span className="font-mono font-bold text-foreground">324921010000022</span></p>
                  <p className="text-[11px] pt-1 text-slate-500 italic">
                    Includes clean From/To box, rate/day calculation & signature stamp.
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs font-bold text-lime-600 group-hover:translate-x-1 transition-transform">
                  <span>Select Someshwar Format</span>
                  <ArrowRight className="h-4 w-4" />
                </div>
              </div>

              {/* Option 2: Homeseva 2024-2025 */}
              <div
                onClick={() => handleSelectFirm('homeseva')}
                className={`group relative rounded-2xl border-2 p-5 cursor-pointer transition-all duration-200 hover:shadow-lg ${
                  selectedFirm === 'homeseva'
                    ? 'border-blue-600 bg-blue-600/5 ring-4 ring-blue-600/10'
                    : 'border-border hover:border-blue-500 bg-card'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black text-base shadow-sm">
                      HS
                    </div>
                    <div>
                      <h4 className="font-black text-sm text-foreground group-hover:text-blue-600 transition">
                        {getFirmConfig('homeseva', invoiceDate).name}
                      </h4>
                      <span className="text-[10px] font-semibold text-muted-foreground">
                        Corporate Tally Grid & GST HSN Format
                      </span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                    Corporate Entity
                  </span>
                </div>

                <div className="mt-4 pt-3 border-t border-border space-y-1.5 text-xs text-muted-foreground">
                  <p className="font-semibold text-foreground">Kothrud, Pune 411038</p>
                  <p>GSTIN: <span className="font-mono font-bold text-foreground">27AAJFH4134K1Z8</span></p>
                  <p>Bank: <span className="font-medium text-foreground">Yes Bank Ltd - 0893</span></p>
                  <p>Account No: <span className="font-mono font-bold text-foreground">000861900000893</span></p>
                  <p className="text-[11px] pt-1 text-slate-500 italic">
                    Includes Consignee, Delivery Note, DC No, CCG breakdown & HSN 997319 table.
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs font-bold text-blue-600 group-hover:translate-x-1 transition-transform">
                  <span>Select HomeSeva Format</span>
                  <ArrowRight className="h-4 w-4" />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: INVOICE DETAILS FORM */}
        {step === 2 && (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Active Firm Banner & Switcher */}
            <div className="rounded-xl border border-border bg-muted/40 p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`h-9 w-9 rounded-lg flex items-center justify-center font-black text-white text-sm shadow-xs ${
                    selectedFirm === 'someshwar' ? 'bg-lime-600' : 'bg-blue-600'
                  }`}
                >
                  {selectedFirm === 'someshwar' ? 'SE' : 'HS'}
                </div>
                <div>
                  <h4 className="font-black text-xs text-foreground">
                    Selected Entity: {getFirmConfig(selectedFirm, invoiceDate).name}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    GSTIN: {getFirmConfig(selectedFirm, invoiceDate).gstin} • Bank: {getFirmConfig(selectedFirm, invoiceDate).bank.bankName}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowUploadScanner(true)}
                  className="px-3 py-1 rounded-lg text-xs font-bold border border-primary/30 bg-primary/10 hover:bg-primary/20 text-primary cursor-pointer transition flex items-center gap-1.5"
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>Upload & Auto-fill</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-3 py-1 rounded-lg text-xs font-bold border border-border hover:bg-muted text-muted-foreground cursor-pointer transition"
                >
                  Change Firm
                </button>
              </div>
            </div>

            {/* Source Selection: From Booking vs Direct */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                  Invoice Source
                </span>
                <div className="flex items-center gap-2 bg-muted p-1 rounded-xl text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setCreationMode('booking')}
                    className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                      creationMode === 'booking'
                        ? 'bg-card text-foreground shadow-xs font-extrabold'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    From Booking
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreationMode('direct')}
                    className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                      creationMode === 'direct'
                        ? 'bg-card text-foreground shadow-xs font-extrabold'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    Direct Invoice
                  </button>
                </div>
              </div>

              {creationMode === 'booking' && (
                <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-500/5 space-y-2">
                  <label className="text-xs font-bold text-foreground block">
                    Select Event Booking to Auto-Fill Items & Rates
                  </label>
                  {bookings.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No active bookings found. Switch to "Direct Invoice" to create a fresh invoice manually.
                    </p>
                  ) : (
                    <select
                      value={selectedBookingId}
                      onChange={(e) => handleLoadBooking(e.target.value)}
                      className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-bold text-foreground focus:ring-2 focus:ring-amber-500 cursor-pointer"
                    >
                      <option value="">-- Choose Booking --</option>
                      {bookings.map((b) => (
                        <option key={b.id} value={b.id}>
                          #{b.booking_number} • {b.customer_name} • {b.event_type || 'Event'} ({b.items?.length || 0} items)
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* Row 1: Invoice Meta & Numbers */}
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Invoice No. *
                </label>
                <input
                  type="text"
                  required
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder={`e.g. 28 or ${getHomesevaShortFy(invoiceDate)}/CCG/377`}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-mono font-bold text-foreground"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Invoice Date *
                </label>
                <input
                  type="date"
                  required
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground font-semibold"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Delivery Date
                </label>
                <input
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground font-semibold"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Event Date
                </label>
                <input
                  type="date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground font-semibold"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-bold text-muted-foreground">
                    Rent Days
                  </label>
                  {hasMismatchedDays && (
                    <button
                      type="button"
                      onClick={handleSyncAllRowDays}
                      title="Apply these rent days to all line items"
                      className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 hover:underline cursor-pointer"
                    >
                      <RefreshCw className="h-2.5 w-2.5" />
                      <span>Sync items</span>
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  min="1"
                  value={rentDays}
                  onChange={(e) => setRentDays(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-bold text-foreground"
                />
              </div>
            </div>

            {/* Row 2: Customer / Buyer Details */}
            <div className="rounded-xl border border-border p-4 space-y-3 bg-card">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-muted-foreground block">
                  Buyer (Bill To)
                </span>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <div ref={customerPickerRef} className="relative flex-1 sm:w-72">
                    <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    <input
                      type="text"
                      value={customerSearch}
                      onFocus={() => setShowCustomerDropdown(true)}
                      onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        setShowCustomerDropdown(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setShowCustomerDropdown(false);
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (filteredCustomers[0]) {
                            handlePickSavedCustomer(filteredCustomers[0]);
                          }
                        }
                      }}
                      placeholder="Quick-fill saved customer (name / phone)..."
                      className="w-full rounded-lg border border-input bg-background pl-8 pr-7 py-1.5 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                    />
                    {customerSearch && (
                      <button
                        type="button"
                        onClick={() => setCustomerSearch('')}
                        className="absolute right-2 top-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {showCustomerDropdown && (
                      <div className="absolute right-0 mt-1 w-full rounded-xl border border-border bg-card shadow-xl z-30 max-h-52 overflow-y-auto divide-y divide-border/60">
                        {filteredCustomers.length === 0 ? (
                          <div className="p-3 text-[11px] text-muted-foreground text-center">
                            {customers.length === 0
                              ? 'No saved customers yet. Click + New or type the buyer details below.'
                              : `No saved customer matches "${customerSearch}". Type manually below.`}
                          </div>
                        ) : (
                          filteredCustomers.map((cust) => (
                            <button
                              key={cust.id}
                              type="button"
                              onClick={() => handlePickSavedCustomer(cust)}
                              className="w-full text-left px-3 py-2 hover:bg-amber-500/10 transition cursor-pointer flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-foreground truncate">{cust.name}</p>
                                <p className="text-[10px] text-muted-foreground truncate">
                                  {[cust.phone, cust.gstin].filter(Boolean).join(' • ') || 'No phone / GSTIN'}
                                </p>
                              </div>
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                                {cust.tag}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleOpenNewCustomerForm}
                    className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition cursor-pointer"
                    title="Add a new customer to the Customers tab"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New
                  </button>
                </div>
              </div>
              {showNewCustomerForm && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">
                      Add New Customer
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewCustomerForm(false);
                        setNewCustomerWarning(null);
                      }}
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                      aria-label="Close new customer form"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={newCustomerName}
                      onChange={(e) => {
                        setNewCustomerName(e.target.value);
                        setNewCustomerWarning(null);
                      }}
                      placeholder="Customer / Company Name *"
                      className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] font-bold text-foreground"
                    />
                    <input
                      type="text"
                      value={newCustomerPhone}
                      onChange={(e) => {
                        setNewCustomerPhone(e.target.value);
                        setNewCustomerWarning(null);
                      }}
                      placeholder="Phone (optional)"
                      className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] text-foreground"
                    />
                    <input
                      type="text"
                      value={newCustomerGstin}
                      onChange={(e) => {
                        setNewCustomerGstin(e.target.value.toUpperCase());
                        setNewCustomerWarning(null);
                      }}
                      placeholder="GSTIN (optional)"
                      className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] font-mono text-foreground"
                    />
                    <input
                      type="text"
                      value={newCustomerAddress}
                      onChange={(e) => {
                        setNewCustomerAddress(e.target.value);
                        setNewCustomerWarning(null);
                      }}
                      placeholder="Billing Address (optional)"
                      className="sm:col-span-2 rounded-lg border border-input bg-background px-2.5 py-1.5 text-[11px] text-foreground"
                    />
                    <button
                      type="button"
                      onClick={handleCreateNewCustomer}
                      className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-[11px] font-bold text-white transition cursor-pointer"
                    >
                      Save Customer
                    </button>
                  </div>
                  {newCustomerWarning && (
                    <p className="text-[10px] font-bold text-amber-700">
                      {newCustomerWarning} Click Save Customer again to create anyway.
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                    Customer / Company Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setCustomerName(nextName);
                      if (selectedCustomerId) {
                        const linked = customers.find((c) => c.id === selectedCustomerId);
                        if (linked && linked.name.trim().toLowerCase() !== nextName.trim().toLowerCase()) {
                          setSelectedCustomerId('');
                        }
                      }
                    }}
                    placeholder="e.g. CLASSIC CITI INVESTMENTS PVT LTD"
                    className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-bold text-foreground"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                    Phone Number (Optional)
                  </label>
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="Optional (+91 98000 00000)"
                    className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                    GSTIN / UIN
                  </label>
                  <input
                    type="text"
                    value={customerGstin}
                    onChange={(e) => setCustomerGstin(e.target.value.toUpperCase())}
                    placeholder="e.g. 27AABCC7550P1Z7"
                    className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-mono font-bold text-foreground"
                  />
                </div>

                <div className="sm:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                      Billing Address (Bill To)
                    </label>
                    <textarea
                      rows={2}
                      value={customerAddress}
                      onChange={(e) => setCustomerAddress(e.target.value)}
                      placeholder="Registered Office / Billing Street, Area, City, Pin Code"
                      className="w-full rounded-xl border border-input bg-background p-2.5 text-xs text-foreground"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-bold text-muted-foreground">
                        Shipping Address (Ship To / Venue)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-bold text-foreground">
                        <input
                          type="checkbox"
                          checked={sameAsBuyer}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setSameAsBuyer(checked);
                            if (!checked && !consigneeAddress.trim()) {
                              setConsigneeAddress(customerAddress);
                            }
                          }}
                          className="rounded text-amber-600 focus:ring-amber-500"
                        />
                        <span>Same as Billing</span>
                      </label>
                    </div>
                    <textarea
                      rows={2}
                      disabled={sameAsBuyer}
                      value={sameAsBuyer ? customerAddress : consigneeAddress}
                      onChange={(e) => setConsigneeAddress(e.target.value)}
                      placeholder="Delivery Venue / Shipping Street, Area, City, Pin Code"
                      className="w-full rounded-xl border border-input bg-background p-2.5 text-xs text-foreground disabled:opacity-60"
                    />
                  </div>
                </div>
              </div>

              {/* Consignee Name & GSTIN when Ship To differs from Buyer */}
              {!sameAsBuyer && (
                <div className="pt-2 border-t border-border space-y-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground block">
                    Consignee (Ship To) Recipient &amp; GSTIN
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                        Consignee Name
                      </label>
                      <input
                        type="text"
                        value={consigneeName}
                        onChange={(e) => setConsigneeName(e.target.value)}
                        placeholder="Venue / Hotel / Recipient Name"
                        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                        Consignee GSTIN
                      </label>
                      <input
                        type="text"
                        value={consigneeGstin}
                        onChange={(e) => setConsigneeGstin(e.target.value.toUpperCase())}
                        placeholder="GSTIN (Optional)"
                        className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-mono text-foreground"
                      />
                    </div>
                  </div>
                </div>
              )}
              {!effectiveCustomerId && customerName.trim().length > 0 && (
                <label className="inline-flex items-center gap-2 text-[11px] font-bold text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveBuyerToCustomers}
                    onChange={(e) => setSaveBuyerToCustomers(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Save this buyer to Customers for future invoices</span>
                </label>
              )}
            </div>

            {/* Row 3: Dispatch & Logistics Details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Dispatch Doc No.
                </label>
                <input
                  type="text"
                  value={dispatchDocNo}
                  onChange={(e) => setDispatchDocNo(e.target.value)}
                  placeholder="DC NO-352"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs font-mono text-foreground"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Delivery Note
                </label>
                <input
                  type="text"
                  value={deliveryNote}
                  onChange={(e) => setDeliveryNote(e.target.value)}
                  placeholder="Optional delivery note ref"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                  Remarks
                </label>
                <input
                  type="text"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="e.g. Wedding Banquet / Corporate Event"
                  className="w-full rounded-xl border border-input bg-background px-3 py-2 text-xs text-foreground"
                />
              </div>
            </div>

            {/* Row 4: Line Items Table (Search Catalog + Custom Product + Inline Edit) */}
            <div className="rounded-xl border border-border p-4 space-y-3.5 bg-card">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="text-xs font-black uppercase tracking-wider text-muted-foreground">
                      Crockery & Hire Items ({lineItems.length})
                    </h4>
                    {customItemsCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 border border-indigo-500/20 text-[10px] font-bold">
                        {customItemsCount} Custom
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Search catalog items, add custom products, or edit any row inline. Total = Qty × Rate × Days.
                  </p>
                </div>

                {canCustomizeOrEditItems && (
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

              {/* Search Catalog Product Bar */}
              <div ref={productPickerRef} className="relative">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
                <input
                  type="text"
                  value={productSearch}
                  onFocus={() => setShowProductDropdown(true)}
                  onChange={(e) => {
                    setProductSearch(e.target.value);
                    setShowProductDropdown(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setShowProductDropdown(false);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      if (filteredCatalogItems[0]) {
                        handleAddCatalogProduct(filteredCatalogItems[0]);
                      } else if (canCustomizeOrEditItems && productSearch.trim()) {
                        handleOpenCustomForm(productSearch);
                      }
                    }
                  }}
                  placeholder={`Search catalog products by name or category (${items.filter((i) => i.active !== false).length} items available)...`}
                  className="w-full rounded-xl border border-input bg-background pl-9 pr-9 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/30"
                />
                {productSearch && (
                  <button
                    type="button"
                    onClick={() => setProductSearch('')}
                    title="Clear product search"
                    className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}

                {showProductDropdown && (
                  <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-border bg-card shadow-2xl z-30 overflow-hidden">
                    <div className="max-h-60 overflow-y-auto divide-y divide-border/60">
                      {filteredCatalogItems.length === 0 ? (
                        <div className="p-4 text-center text-xs text-muted-foreground">
                          {items.length === 0
                            ? 'No catalog products found.'
                            : `No catalog product matches "${productSearch}".`}
                        </div>
                      ) : (
                        filteredCatalogItems.map((catItem) => {
                          const alreadyAdded = lineItems.some((li) => li.catalogItemId === catItem.id);
                          const custRate = resolveCustomerRateForItem(customerRates, effectiveCustomerId, catItem.id);
                          return (
                            <button
                              key={catItem.id}
                              type="button"
                              onClick={() => handleAddCatalogProduct(catItem)}
                              className="w-full text-left px-3.5 py-2.5 hover:bg-amber-500/10 transition cursor-pointer flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold text-foreground truncate">
                                    {catItem.name}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded bg-muted text-[10px] font-semibold uppercase text-muted-foreground">
                                    {catItem.category}
                                  </span>
                                  {alreadyAdded && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 text-[10px] font-bold">
                                      In Bill
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 text-[11px] text-muted-foreground mt-0.5">
                                  <span>Pack: {catItem.pack_size || 1}</span>
                                  <span className={catItem.in_godown > 0 ? 'text-emerald-600 font-medium' : 'text-amber-600 font-medium'}>
                                    Godown Stock: {catItem.in_godown} pcs
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-3 shrink-0">
                                <div className="text-right">
                                  {custRate.hasCustomerRate ? (
                                    <>
                                      <span className="font-mono font-bold text-xs text-emerald-600 block">
                                        ₹{custRate.rate}
                                      </span>
                                      <span className="text-[10px] text-emerald-700 font-semibold">
                                        Customer /{catItem.rent_basis === 'per_event' ? 'event' : 'day'}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <span className="font-mono font-semibold text-[11px] text-amber-600 block">
                                        {effectiveCustomerId ? 'Rate not set' : 'Select buyer'}
                                      </span>
                                      <span className="text-[10px] text-muted-foreground">
                                        /{catItem.rent_basis === 'per_event' ? 'event' : 'day'}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-600 text-white px-2.5 py-1 text-[11px] font-bold">
                                  <Plus className="h-3 w-3" />
                                  Add
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>

                    {/* Quick Custom Product Option at Bottom of Search (Owner & Manager) */}
                    {canCustomizeOrEditItems && (
                      <div className="border-t border-border bg-muted/40 p-2 flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground pl-1.5">
                          Need an unlisted or custom item?
                        </span>
                        <button
                          type="button"
                          onClick={() => handleOpenCustomForm(productSearch)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-[11px] font-bold transition cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>
                            {productSearch.trim()
                              ? `Add "${productSearch.trim()}" as Custom Product`
                              : 'Create Custom Product'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Inline Custom Product Creator (Owner & Manager) */}
              {canCustomizeOrEditItems && showCustomForm && (
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-3.5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-indigo-700 dark:text-indigo-400 flex items-center gap-1.5">
                      <Package className="h-3.5 w-3.5" />
                      Add Custom Product / Service Line
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCustomForm(false)}
                      className="text-muted-foreground hover:text-foreground cursor-pointer p-0.5"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-12 gap-2.5 items-end text-xs">
                    <div className="col-span-12 sm:col-span-4">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                        Product / Service Name *
                      </label>
                      <input
                        type="text"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomProduct();
                          }
                        }}
                        placeholder="e.g. Brass Chafing Dish / Event Setup"
                        className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-bold text-foreground"
                        autoFocus
                      />
                    </div>

                    <div className="col-span-6 sm:col-span-2">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                        HSN / SAC
                      </label>
                      <input
                        type="text"
                        value={customHsn}
                        onChange={(e) => setCustomHsn(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomProduct();
                          }
                        }}
                        placeholder="997319"
                        className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-mono text-foreground"
                      />
                    </div>

                    <div className="col-span-6 sm:col-span-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                        Unit
                      </label>
                      <select
                        value={customPer}
                        onChange={(e) => setCustomPer(e.target.value)}
                        className="w-full rounded-lg border border-input bg-background px-1.5 py-1.5 text-xs font-semibold text-foreground"
                      >
                        {INVOICE_UNIT_OPTIONS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-span-4 sm:col-span-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                        Qty
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={customQty}
                        onChange={(e) => setCustomQty(Math.max(0, Number(e.target.value) || 0))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomProduct();
                          }
                        }}
                        className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs text-center font-bold text-foreground"
                      />
                    </div>

                    <div className="col-span-4 sm:col-span-2">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                        Rate (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={customRate}
                        onChange={(e) => setCustomRate(Math.max(0, Number(e.target.value) || 0))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomProduct();
                          }
                        }}
                        className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs text-center font-bold text-foreground"
                      />
                    </div>

                    <div className="col-span-4 sm:col-span-2">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                        Days
                      </label>
                      <input
                        type="number"
                        min="1"
                        value={customDays}
                        onChange={(e) => setCustomDays(Math.max(1, Number(e.target.value) || 1))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomProduct();
                          }
                        }}
                        className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs text-center font-bold text-foreground"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs font-semibold text-muted-foreground">
                      Line Amount:{' '}
                      <strong className="font-mono text-foreground">
                        ₹{(Math.round(customQty * customRate * customDays * 100) / 100).toLocaleString('en-IN')}
                      </strong>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCustomForm(false)}
                        className="px-3 py-1 rounded-lg border border-border text-xs font-semibold text-muted-foreground hover:bg-muted cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleAddCustomProduct}
                        className="inline-flex items-center gap-1 px-3.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Add Custom Item
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Added Line Items List */}
              {lineItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground space-y-1.5">
                  <Package className="h-7 w-7 mx-auto text-muted-foreground/40" />
                  <p className="font-semibold text-foreground">No items added to this bill yet.</p>
                  <p>Search catalog items above or click &quot;Custom Product&quot; to add an unlisted item.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Column Headers (Desktop) */}
                  <div className="hidden sm:grid grid-cols-12 gap-2 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                    <div className="col-span-5">Product / Description</div>
                    <div className="col-span-2 text-center">Qty</div>
                    <div className="col-span-2 text-center">Rate (₹)</div>
                    <div className="col-span-1 text-center">Days</div>
                    <div className="col-span-1 text-right">Amount</div>
                    <div className="col-span-1 text-right">Edit</div>
                  </div>

                  {lineItems.map((item, idx) => {
                    const isEditing = editingRowId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border transition ${
                          isEditing
                            ? 'border-amber-500/50 bg-amber-500/5 p-3 space-y-3'
                            : 'border-border bg-muted/35 p-2.5'
                        }`}
                      >
                        {/* Main Row */}
                        <div className="grid grid-cols-12 gap-2 items-center text-xs">
                          <div className="col-span-12 sm:col-span-5 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono font-bold text-muted-foreground shrink-0">
                                #{idx + 1}
                              </span>
                              <input
                                type="text"
                                value={item.description}
                                readOnly={!canCustomizeOrEditItems}
                                onChange={(e) => {
                                  if (canCustomizeOrEditItems) {
                                    handleUpdateItemRow(item.id, { description: e.target.value });
                                  }
                                }}
                                placeholder="Product / Item Description"
                                className={`w-full rounded-lg border border-input px-2.5 py-1.5 text-xs font-bold text-foreground min-w-0 ${
                                  canCustomizeOrEditItems ? 'bg-background' : 'bg-muted/50 cursor-default'
                                }`}
                              />
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${
                                  item.isCustom
                                    ? 'bg-indigo-500/15 text-indigo-600 border border-indigo-500/20'
                                    : item.hasCustomerRate
                                    ? 'bg-emerald-500/15 text-emerald-700 border border-emerald-500/20'
                                    : item.rate === 0
                                    ? 'bg-amber-500/15 text-amber-700 border border-amber-500/20'
                                    : 'bg-amber-500/15 text-amber-700 border border-amber-500/20'
                                }`}
                              >
                                {item.isCustom
                                  ? 'Custom'
                                  : item.hasCustomerRate
                                  ? 'Customer Rate'
                                  : item.rate === 0
                                  ? 'Set Rate'
                                  : 'Catalog'}
                              </span>
                            </div>
                            <div className="text-[10px] text-muted-foreground pl-6 mt-0.5 flex items-center gap-2">
                              <span>HSN: {item.hsn_sac || '997319'}</span>
                              <span>•</span>
                              <span>Unit: {item.per || 'Nos'}</span>
                            </div>
                          </div>

                          <div className="col-span-4 sm:col-span-2">
                            <span className="block sm:hidden text-[9px] font-bold uppercase text-muted-foreground mb-0.5">
                              Qty
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.quantity}
                              onChange={(e) =>
                                handleUpdateItemRow(item.id, { quantity: Math.max(0, Number(e.target.value) || 0) })
                              }
                              title="Quantity"
                              className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs text-center font-bold text-foreground"
                            />
                          </div>

                          <div className="col-span-4 sm:col-span-2">
                            <span className="block sm:hidden text-[9px] font-bold uppercase text-muted-foreground mb-0.5">
                              Rate (₹)
                            </span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.rate}
                              readOnly={!canCustomizeOrEditItems}
                              onChange={(e) => {
                                if (canCustomizeOrEditItems) {
                                  handleUpdateItemRow(item.id, { rate: Math.max(0, Number(e.target.value) || 0) });
                                }
                              }}
                              title="Rate per unit/day"
                              className={`w-full rounded-lg border border-input px-2 py-1.5 text-xs text-center font-bold text-foreground ${
                                canCustomizeOrEditItems ? 'bg-background' : 'bg-muted/50 cursor-default'
                              }`}
                            />
                          </div>

                          <div className="col-span-4 sm:col-span-1">
                            <span className="block sm:hidden text-[9px] font-bold uppercase text-muted-foreground mb-0.5">
                              Days
                            </span>
                            <input
                              type="number"
                              min="1"
                              value={item.days}
                              onChange={(e) =>
                                handleUpdateItemRow(item.id, { days: Math.max(1, Number(e.target.value) || 1) })
                              }
                              title="Rental Days"
                              className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs text-center font-bold text-foreground"
                            />
                          </div>

                          <div className="col-span-7 sm:col-span-1 text-left sm:text-right font-mono font-bold text-foreground">
                            ₹{item.amount.toLocaleString('en-IN')}
                          </div>

                          <div className="col-span-5 sm:col-span-1 flex items-center justify-end gap-1">
                            {canCustomizeOrEditItems && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingRowId(null);
                                    setSwapSearch('');
                                    setShowSwapDropdown(false);
                                  } else {
                                    setEditingRowId(item.id);
                                    setSwapSearch('');
                                    setShowSwapDropdown(false);
                                  }
                                }}
                                title={isEditing ? 'Close editor' : 'Edit product details or swap item'}
                                className={`p-1.5 rounded-lg border transition cursor-pointer ${
                                  isEditing
                                    ? 'bg-amber-600 text-white border-amber-600'
                                    : 'border-border bg-background text-muted-foreground hover:text-amber-600 hover:border-amber-500/40'
                                }`}
                              >
                                <Edit2 className="h-3.5 w-3.5" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => handleRemoveItemRow(item.id)}
                              title="Remove item"
                              className="p-1.5 rounded-lg border border-border bg-background text-rose-500 hover:bg-rose-500/10 hover:border-rose-500/30 transition cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Expanded Row Product Editor (Owner & Manager) */}
                        {canCustomizeOrEditItems && isEditing && (
                          <div className="rounded-lg border border-border bg-card p-3 space-y-3 text-xs">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border">
                              <span className="font-bold text-foreground flex items-center gap-1.5">
                                <Edit2 className="h-3.5 w-3.5 text-amber-600" />
                                Edit Product #{idx + 1} Details
                              </span>

                              {/* Mini Catalog Swap Search */}
                              {items.length > 0 && (
                                <div ref={swapPickerRef} className="relative w-full sm:w-64">
                                  <Search className="absolute left-2.5 top-2 h-3 w-3 text-muted-foreground pointer-events-none" />
                                  <input
                                    type="text"
                                    value={swapSearch}
                                    onFocus={() => setShowSwapDropdown(true)}
                                    onChange={(e) => {
                                      setSwapSearch(e.target.value);
                                      setShowSwapDropdown(true);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') setShowSwapDropdown(false);
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (filteredSwapItems[0]) {
                                          handleSwapRowProduct(item.id, filteredSwapItems[0]);
                                        }
                                      }
                                    }}
                                    placeholder="Swap with catalog product..."
                                    className="w-full rounded-lg border border-input bg-background pl-7 pr-6 py-1 text-[11px] text-foreground placeholder:text-muted-foreground"
                                  />
                                  {showSwapDropdown && (
                                    <div className="absolute right-0 mt-1 w-full rounded-xl border border-border bg-card shadow-xl z-30 max-h-44 overflow-y-auto divide-y divide-border/60">
                                      {filteredSwapItems.length === 0 ? (
                                        <div className="p-2.5 text-[11px] text-muted-foreground text-center">
                                          No matching catalog items
                                        </div>
                                      ) : (
                                        filteredSwapItems.map((si) => {
                                          const swapCustRate = resolveCustomerRateForItem(
                                            customerRates,
                                            effectiveCustomerId,
                                            si.id
                                          );
                                          return (
                                            <button
                                              key={si.id}
                                              type="button"
                                              onClick={() => handleSwapRowProduct(item.id, si)}
                                              className="w-full text-left px-3 py-2 hover:bg-amber-500/10 transition cursor-pointer flex items-center justify-between gap-2"
                                            >
                                              <span className="font-semibold text-[11px] text-foreground truncate">
                                                {si.name}
                                              </span>
                                              <span className={`font-mono text-[10px] font-bold shrink-0 ${swapCustRate.hasCustomerRate ? 'text-emerald-600' : 'text-amber-700'}`}>
                                                {swapCustRate.hasCustomerRate ? `₹${swapCustRate.rate}` : 'Set rate'}
                                              </span>
                                            </button>
                                          );
                                        })
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                              <div className="col-span-2 sm:col-span-2">
                                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                  Product Name / Description *
                                </label>
                                <input
                                  type="text"
                                  value={item.description}
                                  onChange={(e) => handleUpdateItemRow(item.id, { description: e.target.value })}
                                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-bold text-foreground"
                                />
                              </div>

                              <div>
                                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                  HSN / SAC
                                </label>
                                <input
                                  type="text"
                                  value={item.hsn_sac}
                                  onChange={(e) => handleUpdateItemRow(item.id, { hsn_sac: e.target.value })}
                                  className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-mono text-foreground"
                                />
                              </div>

                              <div>
                                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                  Unit (Per)
                                </label>
                                <select
                                  value={item.per}
                                  onChange={(e) => handleUpdateItemRow(item.id, { per: e.target.value })}
                                  className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-semibold text-foreground"
                                >
                                  {!INVOICE_UNIT_OPTIONS.includes(item.per as (typeof INVOICE_UNIT_OPTIONS)[number]) && (
                                    <option value={item.per}>{item.per}</option>
                                  )}
                                  {INVOICE_UNIT_OPTIONS.map((u) => (
                                    <option key={u} value={u}>
                                      {u}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div>
                                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                  Rate (₹)
                                </label>
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={item.rate}
                                  onChange={(e) =>
                                    handleUpdateItemRow(item.id, { rate: Math.max(0, Number(e.target.value) || 0) })
                                  }
                                  className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-bold text-foreground"
                                />
                              </div>

                              <div>
                                <label className="text-[10px] font-bold uppercase text-muted-foreground block mb-1">
                                  Days
                                </label>
                                <input
                                  type="number"
                                  min="1"
                                  value={item.days}
                                  onChange={(e) =>
                                    handleUpdateItemRow(item.id, { days: Math.max(1, Number(e.target.value) || 1) })
                                  }
                                  className="w-full rounded-lg border border-input bg-background px-2 py-1.5 text-xs font-bold text-foreground"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between pt-1">
                              <span className="text-[11px] text-muted-foreground">
                                Calculated Total: {item.quantity} {item.per} × ₹{item.rate} × {item.days}d ={' '}
                                <strong className="font-mono text-foreground">
                                  ₹{item.amount.toLocaleString('en-IN')}
                                </strong>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRowId(null);
                                  setSwapSearch('');
                                  setShowSwapDropdown(false);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1 text-[11px] font-bold cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Done
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Row 5: Charges, Discounts & Tax Summary */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-2">
              {/* Other Surcharges Left */}
              <div className="rounded-xl border border-border p-4 space-y-3 bg-card">
                <span className="text-xs font-black uppercase tracking-wider text-muted-foreground block">
                  Other Logistics & Charges
                </span>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                      Transport / Logistics (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={transportCharge}
                      onChange={(e) => setTransportCharge(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl border border-input bg-background px-3 py-1.5 text-xs text-foreground font-semibold"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                      Breakage / Damage (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={effectiveDamageAmount}
                      onChange={(e) => setDamageAmount(Math.max(0, Number(e.target.value) || 0))}
                      disabled={damageRows.length > 0}
                      className="w-full rounded-xl border border-input bg-background px-3 py-1.5 text-xs text-foreground font-semibold disabled:opacity-60"
                    />
                    {damageRows.length > 0 && (
                      <p className="text-[10px] text-muted-foreground mt-1">
                        Auto-calculated from item-wise rows below.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                      Discount / Promo (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={discountAmount}
                      onChange={(e) => setDiscountAmount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl border border-input bg-background px-3 py-1.5 text-xs text-foreground font-semibold text-rose-600"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-muted-foreground block mb-1">
                      Advance Paid (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={advancePaid}
                      onChange={(e) => setAdvancePaid(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full rounded-xl border border-input bg-background px-3 py-1.5 text-xs text-foreground font-semibold text-emerald-600"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-border space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                      Item-wise breakage (optional)
                    </span>
                    <button
                      type="button"
                      onClick={handleAddDamageRow}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 hover:text-amber-800 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      Add item
                    </button>
                  </div>

                  {damageRows.length === 0 ? (
                    <p className="text-[10px] text-muted-foreground">
                      Add rows to print item, quantity, rate and amount on the invoice. Leave empty to use the total above.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {damageRows.map((row) => {
                        const lineAmount = roundMoneyLocal(row.quantity * row.rate);
                        return (
                          <div
                            key={row.rowId}
                            className="rounded-lg border border-border p-2 space-y-1.5 bg-background"
                          >
                            <div className="flex items-center gap-1.5">
                              <select
                                value={row.itemId}
                                onChange={(e) => handleDamageItemChange(row.rowId, e.target.value)}
                                className="flex-1 rounded-lg border border-input bg-background px-2 py-1 text-[11px] font-bold text-foreground"
                              >
                                <option value="">Select item...</option>
                                {items
                                  .filter((it) => it.active)
                                  .map((it) => (
                                    <option key={it.id} value={it.id}>
                                      {it.name}
                                    </option>
                                  ))}
                                <option value="__custom__">Other / Custom item</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleRemoveDamageRow(row.rowId)}
                                className="rounded p-1 text-muted-foreground hover:text-rose-600 cursor-pointer"
                                aria-label="Remove breakage row"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            {row.itemId === '__custom__' && (
                              <input
                                type="text"
                                value={row.itemName}
                                onChange={(e) =>
                                  handleUpdateDamageRow(row.rowId, { itemName: e.target.value })
                                }
                                placeholder="Custom item name *"
                                className="w-full rounded-lg border border-input bg-background px-2 py-1 text-[11px] text-foreground"
                              />
                            )}

                            <div className="grid grid-cols-3 gap-1.5">
                              <label className="text-[10px] font-bold text-muted-foreground">
                                Qty
                                <input
                                  type="number"
                                  min="1"
                                  step="1"
                                  value={row.quantity}
                                  onChange={(e) =>
                                    handleUpdateDamageRow(row.rowId, {
                                      quantity: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="mt-0.5 w-full rounded-lg border border-input bg-background px-2 py-1 text-[11px] font-semibold text-foreground"
                                />
                              </label>
                              <label className="text-[10px] font-bold text-muted-foreground">
                                Grade
                                <select
                                  value={row.grade}
                                  onChange={(e) =>
                                    handleDamageGradeChange(row.rowId, e.target.value as DamageGrade)
                                  }
                                  className="mt-0.5 w-full rounded-lg border border-input bg-background px-1.5 py-1 text-[11px] font-semibold text-foreground"
                                >
                                  {DAMAGE_GRADE_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                      {option.label}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="text-[10px] font-bold text-muted-foreground">
                                Rate (₹)
                                <input
                                  type="number"
                                  min="0"
                                  step="any"
                                  value={row.rate}
                                  onChange={(e) =>
                                    handleUpdateDamageRow(row.rowId, {
                                      rate: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="mt-0.5 w-full rounded-lg border border-input bg-background px-2 py-1 text-[11px] font-semibold text-foreground"
                                />
                              </label>
                            </div>

                            <div className="flex items-center justify-between text-[10px] font-bold text-muted-foreground">
                              <span>Line amount</span>
                              <span className="font-mono text-foreground">
                                ₹{lineAmount.toLocaleString('en-IN')}
                              </span>
                            </div>
                          </div>
                        );
                      })}

                      <div className="flex items-center justify-between rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-black text-amber-800">
                        <span>Item-wise breakage total</span>
                        <span className="font-mono">₹{damageRowsTotal.toLocaleString('en-IN')}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div className="rounded-xl border border-border p-4 space-y-2.5 bg-muted/30">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground font-medium">Sub-total:</span>
                  <span className="font-mono font-bold text-foreground">₹{subtotal.toLocaleString('en-IN')}</span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground font-medium">GST Tax:</span>
                    <select
                      value={taxRate}
                      onChange={(e) => setTaxRate(Number(e.target.value) || 0)}
                      className="rounded border border-input bg-background px-1.5 py-0.5 text-[11px] font-bold text-foreground"
                    >
                      <option value={18}>18% (CGST 9% + SGST 9%)</option>
                      <option value={12}>12%</option>
                      <option value={5}>5%</option>
                      <option value={0}>0% (Tax Exempt)</option>
                    </select>
                  </div>
                  <span className="font-mono font-bold text-foreground">₹{gstAmount.toFixed(1)}</span>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground font-medium">Round Off:</span>
                  <span className="font-mono font-bold text-foreground">
                    {roundOff >= 0 ? `+${roundOff.toFixed(2)}` : roundOff.toFixed(2)}
                  </span>
                </div>

                <div className="pt-2 border-t border-border flex items-center justify-between text-sm">
                  <span className="font-black text-foreground uppercase tracking-wide">Grand Total:</span>
                  <span className="font-mono font-black text-base text-foreground">
                    ₹{grandTotal.toLocaleString('en-IN')}/-
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs font-bold pt-1 border-t border-dashed border-border">
                  <span className="text-muted-foreground">Net Balance Due:</span>
                  <span className={`font-mono font-black ${balanceDue > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                    ₹{balanceDue.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
            </div>

            {canCustomizeOrEditItems &&
              effectiveCustomerId &&
              rateSyncDiff.effectiveRates.length > 0 && (
                <div
                  className={`rounded-xl border px-4 py-2.5 space-y-2 text-xs ${
                    confirmOverwriteRates
                      ? 'border-amber-500/50 bg-amber-500/10'
                      : 'border-emerald-500/25 bg-emerald-500/5'
                  }`}
                >
                  <label className="flex items-start sm:items-center gap-2 cursor-pointer font-semibold text-foreground">
                    <input
                      type="checkbox"
                      checked={saveRatesToCustomerCard}
                      onChange={(e) => setSaveRatesToCustomerCard(e.target.checked)}
                      className="mt-0.5 sm:mt-0 rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      Save catalog item rates to{' '}
                      <strong>{customerName.trim() || 'this customer'}&apos;s Rate Card</strong>{' '}
                      <span className="text-[11px] font-bold text-emerald-700">
                        ({rateSyncDiff.added.length} new
                        {rateSyncDiff.modified.length > 0 ? `, ${rateSyncDiff.modified.length} overwrite` : ''})
                      </span>
                    </span>
                  </label>

                  {saveRatesToCustomerCard && rateSyncDiff.modified.length > 0 && (
                    <div className="pl-6 space-y-1 text-[11px] text-amber-800">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>Existing Rate Card prices that will change if saved:</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 font-medium">
                        {rateSyncDiff.modified.map((m) => (
                          <li key={m.itemId}>
                            {m.itemName}: ₹{m.oldRate} → <strong>₹{m.newRate}</strong>
                          </li>
                        ))}
                      </ul>
                      {confirmOverwriteRates && (
                        <label className="inline-flex items-center gap-2 pt-1 font-black text-amber-900 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmOverwriteRates}
                            onChange={(e) => setConfirmOverwriteRates(e.target.checked)}
                            className="rounded text-amber-600"
                          />
                          <span>Confirmed — overwrite these {rateSyncDiff.modified.length} saved rate(s)</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              )}

            {formError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-bold text-rose-600">
                {formError}
              </div>
            )}

            {/* Actions Bar Bottom */}
            <div className="pt-4 border-t border-border flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-border hover:bg-muted text-muted-foreground cursor-pointer transition"
              >
                Back to Firm Selection
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-muted-foreground hover:bg-muted transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingInvoice}
                  className="px-6 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-black text-xs shadow-md shadow-amber-500/25 transition cursor-pointer flex items-center gap-2"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {isSubmittingInvoice
                      ? 'Saving...'
                      : confirmOverwriteRates
                      ? 'Confirm Overwrite & Save Invoice'
                      : 'Save & Preview Invoice'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Quick Upload Invoice Modal */}
      <UploadInvoiceModal
        isOpen={showUploadScanner}
        onClose={() => setShowUploadScanner(false)}
        onInvoiceExtracted={(data) => {
          applyInvoiceData(data);
          setShowUploadScanner(false);
        }}
      />
    </div>
  );
};
