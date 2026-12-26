import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef, ReactNode } from 'react';
import { getHomesevaShortFy, getHomesevaYearLabel } from './firms';
import {
  Item,
  Customer,
  CustomerItemRate,
  Booking,
  BookingItem,
  StockMovement,
  Invoice,
  InvoiceLine,
  Payment,
  PackageCombo,
  BusinessProfile,
  UserRole,
  StockMovementType,
} from './types';
import {
  initialBusinessProfile,
  initialItems,
  initialCustomers,
  initialBookings,
  initialLedger,
  initialInvoices,
  initialPayments,
  initialPackages,
} from './mockData';
import {
  createItemWithOpeningStock,
  applyStockMovement,
  processStockExcelImport,
  ParsedStockExcelRow,
} from './stockLogic';
import { TRANSPORT_SAC_CODE } from './invoiceLineLogic';
import { buildReturnDamageInvoiceLines } from './damageLineLogic';
import { applyPaymentToInvoices } from './customerLedgerLogic';

interface InventoryContextType {
  role: UserRole;
  setRole: (role: UserRole) => void;
  profile: BusinessProfile;
  updateProfile: (updates: Partial<BusinessProfile>) => void;
  items: Item[];
  customers: Customer[];
  customerRates: CustomerItemRate[];
  bookings: Booking[];
  ledger: StockMovement[];
  invoices: Invoice[];
  payments: Payment[];
  packages: PackageCombo[];
  syncError: string | null;
  isLoading: boolean;
  ledgerTotal: number;
  ledgerTruncated: boolean;
  getAvailableStock: (itemId: string, startDate: string, endDate: string, excludeBookingId?: string) => number;
  createBooking: (booking: Omit<Booking, 'id' | 'booking_number' | 'created_at' | 'status'> & { status?: Booking['status'] }) => Booking;
  updateBooking: (id: string, updates: Partial<Booking>) => void;
  dispatchBooking: (
    bookingId: string,
    dispatches: { bookingItemId?: string; itemId: string; quantity: number }[],
    vehicleDetails: string,
    signature: string,
    driverName: string
  ) => Promise<{ ok: boolean; error?: string }>;
  returnBooking: (
    bookingId: string,
    returns: {
      bookingItemId?: string;
      itemId: string;
      returnedGood: number;
      returnedBroken: number;
      damageGrade?: 'broken' | 'chipped' | 'none';
    }[],
    signature: string,
    photosNote?: string
  ) => Promise<{ ok: boolean; invoice?: Invoice; error?: string }>;
  generateInvoice: (
    bookingId: string,
    taxRate?: number,
    damageWaiverAmount?: number,
    discountAmount?: number,
    firm?: 'someshwar' | 'homeseva'
  ) => Invoice;
  createInvoice: (invoice: Invoice) => Invoice;
  createInvoiceAsync: (invoice: Invoice) => Promise<{ ok: boolean; invoice: Invoice; error?: string }>;
  updateInvoice: (id: string, updates: Partial<Invoice>) => void;
  deleteInvoice: (id: string) => Promise<{ ok: boolean; error?: string }>;
  recordPayment: (payment: Omit<Payment, 'id'>) => Promise<{ ok: boolean; error?: string }>;
  addItem: (item: Omit<Item, 'id' | 'in_godown' | 'out_on_rent' | 'in_cleaning' | 'written_off'> & { opening_quantity?: number }) => void;
  bulkAddItems: (newItemsData: Omit<Item, 'id' | 'in_godown' | 'out_on_rent' | 'in_cleaning' | 'written_off'>[]) => void;
  importStockFromExcel: (parsedRows: ParsedStockExcelRow[]) => {
    createdCount: number;
    updatedCount: number;
    movementsCount: number;
    errors: string[];
  };
  updateItem: (item: Item) => void;
  deleteItem: (itemId: string) => Promise<{ ok: boolean; error?: string }>;
  addStockAdjustment: (itemId: string, type: StockMovementType, quantity: number, reason: string) => { ok: boolean; error?: string };
  markWashed: (itemId: string, quantity: number) => void;
  markAllWashed: (entries?: { itemId: string; quantity: number }[]) => void;
  addCustomer: (customer: Omit<Customer, 'id' | 'created_at'>) => Customer;
  updateCustomer: (customer: Customer) => Promise<{ ok: boolean; error?: string }>;
  deleteCustomer: (customerId: string) => Promise<{ ok: boolean; error?: string }>;
  bulkAddCustomers: (newCustomersData: Omit<Customer, 'id' | 'created_at'>[]) => void;
  getCustomerItemRate: (customerId: string | undefined, itemId: string) => number | undefined;
  saveCustomerRates: (
    customerId: string,
    rates: { itemId: string; rate: number }[],
    mode?: 'replace' | 'merge'
  ) => Promise<{ ok: boolean; error?: string }>;
  resetAllData: () => void;
}

const InventoryContext = createContext<InventoryContextType | undefined>(undefined);

// v3 storage keys ensure any legacy mock data in browser localStorage is discarded
const STORAGE_KEYS = {
  ROLE: 'crockery_role_v3',
  PROFILE: 'crockery_profile_v3',
  ITEMS: 'crockery_items_v3',
  CUSTOMERS: 'crockery_customers_v3',
  CUSTOMER_RATES: 'crockery_customer_rates_v3',
  BOOKINGS: 'crockery_bookings_v3',
  LEDGER: 'crockery_ledger_v3',
  INVOICES: 'crockery_invoices_v3',
  PAYMENTS: 'crockery_payments_v3',
  PACKAGES: 'crockery_packages_v3',
};

// Asynchronous helper to sync changes with PostgreSQL backend
const syncToPostgres = async (
  action: string,
  payload: any
): Promise<{ ok: boolean; error?: string; data?: any }> => {
  if (typeof window === 'undefined') return { ok: true };
  try {
    const res = await fetch('/api/crockery-rental/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      const errorMsg = json?.error || `PostgreSQL sync failed (HTTP ${res.status})`;
      console.error(`[PostgreSQL Sync Error] Action ${action}:`, errorMsg);
      return { ok: false, error: errorMsg };
    }
    return { ok: true, data: json };
  } catch (err: any) {
    const errorMsg = err?.message || 'Network error during PostgreSQL sync';
    console.error(`[PostgreSQL Sync Error] Action ${action}:`, err);
    return { ok: false, error: errorMsg };
  }
};

const makeEntityId = (prefix: string): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const getIstTodayYmd = (): string => {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

export const InventoryProvider: React.FC<{ children: ReactNode; initialRole?: UserRole }> = ({ children, initialRole }) => {
  const [role, setRoleState] = useState<UserRole>(() => {
    // Authoritative session role strictly takes priority (fail closed — B46)
    if (initialRole) return initialRole;
    return 'godown';
  });

  useEffect(() => {
    if (initialRole) {
      setRoleState(initialRole);
    }
  }, [initialRole]);

  // Server-first initial state: start clean so stale localStorage is never treated as truth on mount
  const [profile, setProfileState] = useState<BusinessProfile>(initialBusinessProfile);
  const [items, setItemsState] = useState<Item[]>(initialItems);
  const [customers, setCustomersState] = useState<Customer[]>(initialCustomers);
  const [customerRates, setCustomerRatesState] = useState<CustomerItemRate[]>([]);
  const [bookings, setBookingsState] = useState<Booking[]>(initialBookings);
  const [ledger, setLedgerState] = useState<StockMovement[]>(initialLedger);
  const [invoices, setInvoicesState] = useState<Invoice[]>(initialInvoices);
  const [payments, setPaymentsState] = useState<Payment[]>(initialPayments);
  const [packages, setPackagesState] = useState<PackageCombo[]>(initialPackages);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [ledgerTotal, setLedgerTotal] = useState<number>(0);
  const [ledgerTruncated, setLedgerTruncated] = useState<boolean>(false);

  // Refs prevent stale-closure overwrites when multiple mutations occur in the same tick
  const profileRef = useRef<BusinessProfile>(profile);
  const itemsRef = useRef<Item[]>(items);
  const customersRef = useRef<Customer[]>(customers);
  const bookingsRef = useRef<Booking[]>(bookings);
  const ledgerRef = useRef<StockMovement[]>(ledger);
  const invoicesRef = useRef<Invoice[]>(invoices);
  const paymentsRef = useRef<Payment[]>(payments);

  const reportSyncFailure = useCallback((fallbackMsg: string, res: { ok: boolean; error?: string }) => {
    if (!res.ok) {
      setSyncError(res.error || fallbackMsg);
    }
  }, []);

  // Authoritative PostgreSQL initial synchronization
  useEffect(() => {
    // 1. Wipe legacy mock localStorage entries from v1 and v2
    if (typeof window !== 'undefined') {
      try {
        const legacyKeys = [
          'crockery_role_v1',
          'crockery_profile_v1',
          'crockery_items_v1',
          'crockery_customers_v1',
          'crockery_bookings_v1',
          'crockery_ledger_v1',
          'crockery_invoices_v1',
          'crockery_payments_v1',
          'crockery_packages_v1',
          'crockery_role_v2',
          'crockery_profile_v2',
          'crockery_items_v2',
          'crockery_customers_v2',
          'crockery_bookings_v2',
          'crockery_ledger_v2',
          'crockery_invoices_v2',
          'crockery_payments_v2',
          'crockery_packages_v2',
        ];
        legacyKeys.forEach((k) => localStorage.removeItem(k));
      } catch (_) {}
    }

    // 2. Fetch authoritative live data from PostgreSQL (never auto-push stale localStorage on empty DB)
    const controller = new AbortController();
    let cancelled = false;
    setIsLoading(true);
    fetch('/api/crockery-rental/sync', { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !json?.data) {
          throw new Error(json?.error || `Failed to load Crockery Rental data (HTTP ${res.status})`);
        }
        return json;
      })
      .then((res) => {
        if (cancelled) return;
        const d = res.data;
        setSyncError(null);
        setLedgerTotal(typeof d.ledgerTotal === 'number' ? d.ledgerTotal : (Array.isArray(d.ledger) ? d.ledger.length : 0));
        setLedgerTruncated(Boolean(d.ledgerTruncated));

        const nextItems: Item[] = Array.isArray(d.items) ? d.items : [];
        const nextCustomers: Customer[] = Array.isArray(d.customers) ? d.customers : [];
        const nextCustomerRates: CustomerItemRate[] = Array.isArray(d.customerRates) ? d.customerRates : [];
        const nextBookings: Booking[] = Array.isArray(d.bookings) ? d.bookings : [];
        const nextLedger: StockMovement[] = Array.isArray(d.ledger) ? d.ledger : [];
        const nextInvoices: Invoice[] = Array.isArray(d.invoices) ? d.invoices : [];
        const nextPayments: Payment[] = Array.isArray(d.payments) ? d.payments : [];
        const nextProfile: BusinessProfile = d.profile || initialBusinessProfile;

        profileRef.current = nextProfile;
        itemsRef.current = nextItems;
        customersRef.current = nextCustomers;
        bookingsRef.current = nextBookings;
        ledgerRef.current = nextLedger;
        invoicesRef.current = nextInvoices;
        paymentsRef.current = nextPayments;

        setItemsState(nextItems);
        setCustomersState(nextCustomers);
        setCustomerRatesState(nextCustomerRates);
        setBookingsState(nextBookings);
        setLedgerState(nextLedger);
        setInvoicesState(nextInvoices);
        setPaymentsState(nextPayments);
        setProfileState(nextProfile);

        if (Array.isArray(d.packages)) {
          setPackagesState(d.packages);
        }

        // Align localStorage cache strictly to authoritative server state
        try {
          localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(nextItems));
          localStorage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(nextCustomers));
          localStorage.setItem(STORAGE_KEYS.CUSTOMER_RATES, JSON.stringify(nextCustomerRates));
          localStorage.setItem(STORAGE_KEYS.BOOKINGS, JSON.stringify(nextBookings));
          localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(nextLedger));
          localStorage.setItem(STORAGE_KEYS.INVOICES, JSON.stringify(nextInvoices));
          localStorage.setItem(STORAGE_KEYS.PAYMENTS, JSON.stringify(nextPayments));
          localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(nextProfile));
        } catch (_) {}
      })
      .catch((err: any) => {
        if (cancelled || err?.name === 'AbortError') return;
        const msg = err?.message || 'Could not connect to PostgreSQL backend API';
        console.error('[PostgreSQL Initial Sync Error]:', msg);
        setSyncError(msg);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  // Role is authoritative and locked to authenticated user session
  const setRole = (_newRole: UserRole) => {
    console.warn('Role changes are locked to authenticated user session.');
  };

  const updateProfile = (updates: Partial<BusinessProfile>) => {
    const next = { ...profileRef.current, ...updates };
    profileRef.current = next;
    setProfileState(next);
    try {
      localStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(next));
    } catch (_) {}
    void syncToPostgres('update_profile', next).then((res) =>
      reportSyncFailure('Failed to update business profile in PostgreSQL', res)
    );
  };

  const saveItems = (newItems: Item[]) => {
    itemsRef.current = newItems;
    setItemsState(newItems);
    try {
      localStorage.setItem(STORAGE_KEYS.ITEMS, JSON.stringify(newItems));
    } catch (_) {}
  };

  const saveCustomers = (newCustomers: Customer[]) => {
    customersRef.current = newCustomers;
    setCustomersState(newCustomers);
    try {
      localStorage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(newCustomers));
    } catch (_) {}
  };

  const saveBookings = (newBookings: Booking[]) => {
    bookingsRef.current = newBookings;
    setBookingsState(newBookings);
    try {
      localStorage.setItem(STORAGE_KEYS.BOOKINGS, JSON.stringify(newBookings));
    } catch (_) {}
  };

  const saveLedger = (newLedger: StockMovement[]) => {
    ledgerRef.current = newLedger;
    setLedgerState(newLedger);
    try {
      localStorage.setItem(STORAGE_KEYS.LEDGER, JSON.stringify(newLedger));
    } catch (_) {}
  };

  const saveInvoices = (newInvoices: Invoice[]) => {
    invoicesRef.current = newInvoices;
    setInvoicesState(newInvoices);
    try {
      localStorage.setItem(STORAGE_KEYS.INVOICES, JSON.stringify(newInvoices));
    } catch (_) {}
  };

  const savePayments = (newPayments: Payment[]) => {
    paymentsRef.current = newPayments;
    setPaymentsState(newPayments);
    try {
      localStorage.setItem(STORAGE_KEYS.PAYMENTS, JSON.stringify(newPayments));
    } catch (_) {}
  };

  // Availability calculation
  const getAvailableStock = useCallback(
    (
      itemId: string,
      startDate: string,
      endDate: string,
      excludeBookingId?: string
    ): number => {
      const item = items.find((i) => i.id === itemId);
      if (!item) return 0;

      const reqStart = new Date(startDate || '').getTime();
      const reqEnd = new Date(endDate || '').getTime();
      if (isNaN(reqStart) || isNaN(reqEnd)) return item.total_quantity;

      let reservedCount = 0;
      const bufferDays = profile.return_buffer_days ?? 1;
      const bufferMs = Math.max(0, Number.isFinite(bufferDays) ? bufferDays : 1) * 86400000;

      bookings.forEach((b) => {
        if (excludeBookingId && b.id === excludeBookingId) return;
        if (['Confirmed', 'Dispatched', 'Overdue'].includes(b.status)) {
          const bStart = new Date(b.delivery_date).getTime();
          const bEnd = new Date(b.expected_return_date).getTime() + bufferMs;
          if (!Number.isFinite(bStart) || !Number.isFinite(bEnd)) return;

          if (bStart <= reqEnd && bEnd >= reqStart) {
            const qtyForItem = b.items
              .filter((bi) => bi.item_id === itemId)
              .reduce((sum, bi) => sum + (Number(bi.quantity) || 0), 0);
            reservedCount += qtyForItem;
          }
        }
      });

      const owned = item.total_quantity;
      return Math.max(0, owned - reservedCount);
    },
    [items, bookings, profile.return_buffer_days]
  );

  // Create booking (UUID + collision-free FY booking number — B55)
  const createBooking = (
    data: Omit<Booking, 'id' | 'booking_number' | 'created_at' | 'status'> & { status?: Booking['status'] }
  ): Booking => {
    const currentBookings = bookingsRef.current;
    const fyShort = getHomesevaShortFy(new Date()).split('-')[0] || String(new Date().getFullYear()).slice(-2);
    const maxSeq = currentBookings.reduce((max, b) => {
      const m = /(\d+)$/.exec(b.booking_number || '');
      const n = m ? parseInt(m[1] || '0', 10) : 0;
      return Number.isFinite(n) && n > max ? n : max;
    }, 100);
    const num = String(maxSeq + 1).padStart(4, '0');
    const bookingNumber = `BKG-${fyShort}-${num}`;
    const newBooking: Booking = {
      ...data,
      id: makeEntityId('bkg'),
      booking_number: bookingNumber,
      status: data.status || 'Confirmed',
      created_at: new Date().toISOString(),
    };

    const nextBookings = [newBooking, ...currentBookings];
    saveBookings(nextBookings);
    void syncToPostgres('upsert_booking', newBooking).then((res) => {
      reportSyncFailure('Failed to save booking to PostgreSQL', res);
      if (res.ok && newBooking.advance_paid > 0) {
        void recordPaymentInternal(
          {
            booking_id: newBooking.id,
            booking_number: newBooking.booking_number,
            customer_id: newBooking.customer_id,
            customer_name: newBooking.customer_name,
            amount: newBooking.advance_paid,
            method: 'UPI',
            reference: `ADV-${newBooking.booking_number}`,
            notes: 'Initial booking advance deposit',
            date: new Date().toISOString(),
            received_by: role === 'owner' ? 'Owner' : 'Counter Staff',
            direction: 'received',
          },
          true
        );
      }
    });

    return newBooking;
  };

  const updateBooking = (id: string, updates: Partial<Booking>) => {
    const nextBookings = bookingsRef.current.map((b) => (b.id === id ? { ...b, ...updates } : b));
    saveBookings(nextBookings);
    const updated = nextBookings.find((b) => b.id === id);
    if (updated) {
      void syncToPostgres('upsert_booking', updated).then((res) =>
        reportSyncFailure('Failed to update booking in PostgreSQL', res)
      );
    }
  };

  // Atomic Dispatch Booking via single PostgreSQL transaction (B47, B57)
  const dispatchBooking = async (
    bookingId: string,
    dispatches: { bookingItemId?: string; itemId: string; quantity: number }[],
    vehicleDetails: string,
    signature: string,
    driverName: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const targetBooking = bookingsRef.current.find((b) => b.id === bookingId);
    if (!targetBooking) return { ok: false, error: 'Booking not found.' };
    if (!['Confirmed', 'Quotation', 'Enquiry'].includes(targetBooking.status)) {
      return { ok: false, error: `Cannot dispatch booking in status "${targetBooking.status}".` };
    }

    const lines = targetBooking.items.map((bi) => {
      const match = dispatches.find((d) =>
        d.bookingItemId ? d.bookingItemId === bi.id : d.itemId === bi.item_id
      );
      const qty = Math.max(0, Math.floor(Number(match ? match.quantity : bi.quantity) || 0));
      return { bookingItemId: bi.id, dispatchQty: qty };
    });

    const res = await syncToPostgres('dispatch_booking', {
      bookingId,
      lines,
      vehicleDetails: driverName ? `${vehicleDetails} (${driverName})` : vehicleDetails,
      signatureDispatch: signature || null,
    });
    if (!res.ok) {
      setSyncError(res.error || 'Dispatch failed.');
      return { ok: false, error: res.error || 'Dispatch failed.' };
    }

    // Refresh authoritative items, ledger, and bookings from server response
    const refreshRes = await fetch('/api/crockery-rental/sync', { cache: 'no-store' }).catch(() => null);
    const refreshJson = refreshRes ? await refreshRes.json().catch(() => null) : null;
    if (refreshJson?.success && refreshJson?.data) {
      const d = refreshJson.data;
      if (Array.isArray(d.items)) saveItems(d.items);
      if (Array.isArray(d.bookings)) saveBookings(d.bookings);
      if (Array.isArray(d.ledger)) saveLedger(d.ledger);
      setLedgerTotal(typeof d.ledgerTotal === 'number' ? d.ledgerTotal : ledgerTotal);
      setLedgerTruncated(Boolean(d.ledgerTruncated));
    } else if (res.data?.booking) {
      saveBookings(bookingsRef.current.map((b) => (b.id === bookingId ? res.data.booking : b)));
    }
    setSyncError(null);
    return { ok: true };
  };

  // Atomic Return Booking via single PostgreSQL transaction (B47, B54, B57)
  const returnBooking = async (
    bookingId: string,
    returns: {
      bookingItemId?: string;
      itemId: string;
      returnedGood: number;
      returnedBroken: number;
      damageGrade?: 'broken' | 'chipped' | 'none';
    }[],
    signature: string,
    photosNote?: string
  ): Promise<{ ok: boolean; invoice?: Invoice; error?: string }> => {
    const targetBooking = bookingsRef.current.find((b) => b.id === bookingId);
    if (!targetBooking) return { ok: false, error: 'Booking not found.' };
    if (targetBooking.status !== 'Dispatched' && targetBooking.status !== 'Overdue') {
      return { ok: false, error: `Cannot return booking in status "${targetBooking.status}".` };
    }

    let calculatedDamageTotal = 0;
    const returnLinesPayload = targetBooking.items.map((bi) => {
      const ret = returns.find((r) =>
        r.bookingItemId ? r.bookingItemId === bi.id : r.itemId === bi.item_id
      );
      const dispatched = bi.dispatched_quantity ?? bi.quantity;
      const good = Math.min(dispatched, Math.max(0, Math.floor(Number(ret ? ret.returnedGood : dispatched) || 0)));
      const broken = Math.min(dispatched - good, Math.max(0, Math.floor(Number(ret ? ret.returnedBroken : 0) || 0)));
      const missing = Math.max(0, dispatched - good - broken);
      const damageGrade = ret?.damageGrade || (broken > 0 ? 'broken' : 'none');

      const unitCost = Number(bi.replacement_cost_snapshot) || 0;
      const brokenMultiplier = damageGrade === 'chipped' ? 0.5 : 1.0;
      calculatedDamageTotal += broken * (unitCost * brokenMultiplier) + missing * unitCost;

      return { bookingItemId: bi.id, good, broken, missing, damageGrade };
    });

    const todayIst = getIstTodayYmd();
    let lateFee = 0;
    const expectedReturnMs = new Date(targetBooking.expected_return_date || '').getTime();
    const actualReturnMs = new Date(todayIst).getTime();
    if (Number.isFinite(expectedReturnMs) && Number.isFinite(actualReturnMs) && actualReturnMs > expectedReturnMs) {
      const extraDays = Math.ceil((actualReturnMs - expectedReturnMs) / 86400000);
      const dailyRentSum = targetBooking.items.reduce((sum, i) => {
        const q = i.dispatched_quantity ?? i.quantity;
        return sum + (i.rent_basis === 'per_day' ? q * (Number(i.rate_snapshot) || 0) : 0);
      }, 0);
      const mult = profileRef.current.late_fee_multiplier ?? 1.0;
      lateFee = Math.round(extraDays * dailyRentSum * (Number.isFinite(mult) ? mult : 1.0));
    }

    const updatedNotes = photosNote ? `${targetBooking.notes || ''}\nReturn Note: ${photosNote}`.trim() : targetBooking.notes;

    const res = await syncToPostgres('return_booking', {
      bookingId,
      lines: returnLinesPayload,
      actualReturnDate: todayIst,
      damageCharge: Math.round(calculatedDamageTotal * 100) / 100,
      lateFee,
      signatureReturn: signature || null,
      notes: updatedNotes ?? null,
    });
    if (!res.ok) {
      setSyncError(res.error || 'Return failed.');
      return { ok: false, error: res.error || 'Return failed.' };
    }

    const serverBooking: Booking = res.data?.booking || {
      ...targetBooking,
      status: 'Returned',
      actual_return_date: todayIst,
      damage_charge: Math.round(calculatedDamageTotal * 100) / 100,
      late_fee: lateFee,
    };

    const refreshRes = await fetch('/api/crockery-rental/sync', { cache: 'no-store' }).catch(() => null);
    const refreshJson = refreshRes ? await refreshRes.json().catch(() => null) : null;
    if (refreshJson?.success && refreshJson?.data) {
      const d = refreshJson.data;
      if (Array.isArray(d.items)) saveItems(d.items);
      if (Array.isArray(d.bookings)) saveBookings(d.bookings);
      if (Array.isArray(d.ledger)) saveLedger(d.ledger);
      setLedgerTotal(typeof d.ledgerTotal === 'number' ? d.ledgerTotal : ledgerTotal);
      setLedgerTruncated(Boolean(d.ledgerTruncated));
    } else {
      saveBookings(bookingsRef.current.map((b) => (b.id === bookingId ? serverBooking : b)));
    }
    setSyncError(null);

    const nowDate = new Date();
    const shortFy = getHomesevaShortFy(nowDate);
    const localMaxSomeshwar = invoicesRef.current
      .filter((i) => i.firm === 'someshwar')
      .reduce((max, i) => {
        const m = /(\d+)$/.exec((i.invoice_number || '').trim());
        const n = m ? parseInt(m[1] || '0', 10) : 0;
        return Number.isFinite(n) && n > max ? n : max;
      }, 27);
    const seqRes = await syncToPostgres('next_sequence', {
      scopeKey: `invoice:someshwar:${shortFy}`,
      minStart: localMaxSomeshwar + 1,
    });
    const atomicInvoiceNumber =
      seqRes.ok && typeof seqRes.data?.value === 'number' && Number.isFinite(seqRes.data.value)
        ? String(seqRes.data.value)
        : undefined;

    const invoice = buildAndSaveInvoice(
      serverBooking,
      18,
      0,
      targetBooking.discount,
      'someshwar',
      false,
      atomicInvoiceNumber
    );
    const invRes = await syncToPostgres('upsert_invoice', invoice);
    if (!invRes.ok) {
      const errMsg = invRes.error || 'Booking returned, but failed to persist the return invoice.';
      setSyncError(errMsg);
      return { ok: false, invoice, error: errMsg };
    }
    return { ok: true, invoice };
  };

  // Internal helper so returnBooking and generateInvoice share identical invoice calculation
  const buildAndSaveInvoice = (
    booking: Booking,
    taxRate: number = 18,
    damageWaiverAmount: number = 0,
    discountAmount?: number,
    firm: 'someshwar' | 'homeseva' = 'someshwar',
    syncImmediately: boolean = true,
    overrideInvoiceNumber?: string
  ): Invoice => {

    const delDate = new Date(booking.delivery_date);
    const retDate = new Date(booking.actual_return_date || booking.expected_return_date);
    const diffDays =
      Number.isFinite(delDate.getTime()) && Number.isFinite(retDate.getTime())
        ? Math.max(1, Math.round((retDate.getTime() - delDate.getTime()) / 86400000) + 1)
        : 1;

    const invoiceId = makeEntityId('inv');
    const invoiceLines: InvoiceLine[] = [];
    let rentTotal = 0;

    booking.items.forEach((item) => {
      const count = item.dispatched_quantity ?? item.quantity;
      const days = item.rent_basis === 'per_day' ? diffDays : 1;
      const lineAmount = Math.round(count * (Number(item.rate_snapshot) || 0) * days * 100) / 100;
      rentTotal += lineAmount;

      invoiceLines.push({
        id: makeEntityId('il'),
        description: item.item_name,
        particulars: item.item_name,
        hsn_sac: '997319',
        quantity: count,
        rate: item.rate_snapshot,
        per: 'Nos',
        days: days,
        amount: lineAmount,
        type: 'rent',
      });
    });

    if (booking.transport_charge > 0) {
      invoiceLines.push({
        id: makeEntityId('il-tr'),
        description: 'Transport & Delivery Logistics Charge',
        particulars: 'Transport & Delivery Logistics Charge',
        hsn_sac: TRANSPORT_SAC_CODE,
        quantity: 1,
        rate: booking.transport_charge,
        per: 'Trip',
        days: 1,
        amount: booking.transport_charge,
        type: 'transport',
      });
    }

    if (booking.late_fee > 0) {
      invoiceLines.push({
        id: makeEntityId('il-lt'),
        description: 'Overdue / Late Return Surcharge Fee',
        particulars: 'Overdue / Late Return Surcharge Fee',
        hsn_sac: '997319',
        quantity: 1,
        rate: booking.late_fee,
        per: 'Day',
        days: 1,
        amount: booking.late_fee,
        type: 'late_fee',
      });
    }

    const netDamage = Math.max(0, (booking.damage_charge || 0) - (damageWaiverAmount || 0));
    if (netDamage > 0) {
      const itemizedDamage = buildReturnDamageInvoiceLines(
        booking.items,
        booking.damage_charge || 0,
        damageWaiverAmount || 0,
        invoiceId
      );

      if (itemizedDamage.mode === 'itemized') {
        invoiceLines.push(...itemizedDamage.lines);
      } else {
        invoiceLines.push({
          id: makeEntityId('il-dm'),
          description: `Breakage & Missing Items Replacement${damageWaiverAmount > 0 ? ` (after waiver ₹${damageWaiverAmount})` : ''}`,
          particulars: `Breakage & Missing Items Replacement`,
          hsn_sac: '997319',
          quantity: 1,
          rate: netDamage,
          per: 'Nos',
          days: 1,
          amount: netDamage,
          type: 'damage',
        });
      }
    }

    const disc = discountAmount !== undefined ? discountAmount : booking.discount || 0;
    if (disc > 0) {
      invoiceLines.push({
        id: makeEntityId('il-ds'),
        description: 'Customer Discount / Promotional Allowance',
        particulars: 'Customer Discount / Promotional Allowance',
        quantity: 1,
        rate: -disc,
        per: 'Ls',
        days: 1,
        amount: -disc,
        type: 'discount',
      });
    }

    const subtotal = Math.max(0, rentTotal + (booking.transport_charge || 0) + (booking.late_fee || 0) + netDamage - disc);
    const taxAmount = taxRate > 0 ? Math.round((subtotal * taxRate) / 100 * 100) / 100 : 0;
    const rawTotal = subtotal + taxAmount;
    const roundedTotal = Math.round(rawTotal);
    const roundOff = Math.round((roundedTotal - rawTotal) * 100) / 100;
    const totalAmount = Math.max(0, roundedTotal);
    const balanceDue = Math.max(0, totalAmount - (booking.advance_paid || 0));

    const currentInvoices = invoicesRef.current;
    const nowDate = new Date();
    const shortFy = getHomesevaShortFy(nowDate);
    const fyLabel = getHomesevaYearLabel(nowDate);
    const maxFirmSeq = currentInvoices
      .filter((i) => i.firm === firm)
      .reduce((max, i) => {
        const m = /(\d+)$/.exec((i.invoice_number || '').trim());
        const n = m ? parseInt(m[1] || '0', 10) : 0;
        return Number.isFinite(n) && n > max ? n : max;
      }, firm === 'someshwar' ? 27 : 376);
    const invNum = overrideInvoiceNumber
      ? overrideInvoiceNumber
      : firm === 'someshwar'
        ? `${maxFirmSeq + 1}`
        : `${shortFy}/CCG/${maxFirmSeq + 1}`;
    const matchedCust = customersRef.current.find(
      (c) => (booking.customer_id && c.id === booking.customer_id) ||
        c.name.trim().toLowerCase() === (booking.customer_name || '').trim().toLowerCase()
    );

    const newInvoice: Invoice = {
      id: invoiceId,
      firm,
      invoice_number: invNum,
      financial_year: fyLabel,
      booking_id: booking.id,
      booking_number: booking.booking_number,
      customer_id: booking.customer_id || matchedCust?.id || undefined,
      customer_name: booking.customer_name,
      customer_phone: booking.customer_phone,
      customer_address: booking.customer_address,
      customer_gstin: matchedCust?.gstin || '',
      consignee_name:
        booking.venue_name && booking.venue_name !== 'Venue TBD'
          ? booking.venue_name
          : booking.customer_name,
      consignee_address: booking.venue_address || booking.customer_address,
      consignee_gstin: '',
      delivery_note: '',
      dispatch_doc_no: '',
      delivery_date: booking.delivery_date,
      return_date: booking.actual_return_date || booking.expected_return_date,
      event_date: booking.event_date || booking.delivery_date,
      rent_days: diffDays,
      rent_amount: rentTotal,
      transport_charge: booking.transport_charge,
      damage_amount: netDamage,
      late_fee: booking.late_fee,
      discount: disc,
      round_off: roundOff,
      tax_amount: taxAmount,
      tax_rate: taxRate,
      total_amount: totalAmount,
      advance_paid: booking.advance_paid || 0,
      balance_due: balanceDue,
      status: balanceDue === 0 ? 'paid' : 'final',
      issued_at: nowDate.toISOString(),
      issued_by: role === 'owner' ? 'Owner' : 'Manager',
      remarks: `${invNum} / ${nowDate.toLocaleDateString('en-IN')}`,
      lines: invoiceLines,
    };

    saveInvoices([newInvoice, ...currentInvoices]);
    if (syncImmediately) {
      void syncToPostgres('upsert_invoice', newInvoice).then((res) =>
        reportSyncFailure('Failed to save invoice to PostgreSQL', res)
      );
    }
    return newInvoice;
  };

  // Generate sequential FY invoice
  const generateInvoice = (
    bookingId: string,
    taxRate: number = 18,
    damageWaiverAmount: number = 0,
    discountAmount?: number,
    firm: 'someshwar' | 'homeseva' = 'someshwar'
  ): Invoice => {
    const booking = bookingsRef.current.find((b) => b.id === bookingId);
    if (!booking) throw new Error('Booking not found');
    return buildAndSaveInvoice(booking, taxRate, damageWaiverAmount, discountAmount, firm);
  };

  const createInvoice = (inv: Invoice): Invoice => {
    const next = [inv, ...invoicesRef.current.filter((i) => i.id !== inv.id)];
    saveInvoices(next);
    void syncToPostgres('upsert_invoice', inv).then((res) => {
      reportSyncFailure('Failed to save invoice to PostgreSQL', res);
    });
    return inv;
  };

  const createInvoiceAsync = async (
    inv: Invoice
  ): Promise<{ ok: boolean; invoice: Invoice; error?: string }> => {
    const res = await syncToPostgres('upsert_invoice', inv);
    if (!res.ok) {
      const errMsg = res.error || 'Failed to save invoice to PostgreSQL';
      setSyncError(errMsg);
      return { ok: false, invoice: inv, error: errMsg };
    }
    setSyncError(null);
    const next = [inv, ...invoicesRef.current.filter((i) => i.id !== inv.id)];
    saveInvoices(next);
    return { ok: true, invoice: inv };
  };

  const updateInvoice = (id: string, updates: Partial<Invoice>) => {
    const currentInvoices = invoicesRef.current;
    const existing = currentInvoices.find((i) => i.id === id);
    if (!existing) return;
    const updated: Invoice = { ...existing, ...updates };
    const next = currentInvoices.map((i) => (i.id === id ? updated : i));
    saveInvoices(next);
    void syncToPostgres('upsert_invoice', updated).then((res) =>
      reportSyncFailure('Failed to update invoice in PostgreSQL', res)
    );
  };

  const deleteInvoice = async (id: string): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncToPostgres('delete_invoice', { id });
    if (!res.ok) {
      const errMsg = res.error || 'Failed to delete invoice in PostgreSQL';
      setSyncError(errMsg);
      return { ok: false, error: errMsg };
    }
    setSyncError(null);
    const next = invoicesRef.current.filter((i) => i.id !== id);
    saveInvoices(next);
    return { ok: true };
  };

  // Record payment — awaits server confirmation before mutating local state (B04, B55, B56)
  const recordPaymentInternal = async (
    paymentData: Omit<Payment, 'id'>,
    skipBookingAdvanceIncrement: boolean = false
  ): Promise<{ ok: boolean; error?: string }> => {
    const newPayment: Payment = {
      ...paymentData,
      id: makeEntityId('pay'),
    };

    const res = await syncToPostgres('record_payment', newPayment);
    if (!res.ok) {
      const errMsg = res.error || 'Failed to record payment in PostgreSQL';
      setSyncError(errMsg);
      return { ok: false, error: errMsg };
    }
    setSyncError(null);

    const savedPayment: Payment = res.data?.payment || newPayment;
    const nextPayments = [savedPayment, ...paymentsRef.current];
    savePayments(nextPayments);

    // Only increment booking.advance_paid for actual booking advances (not final invoice settlements — B56)
    if (savedPayment.direction === 'received') {
      const isAdvancePayment = !savedPayment.invoice_id && (savedPayment.notes || '').toLowerCase().includes('advance');
      if (!skipBookingAdvanceIncrement && isAdvancePayment) {
        const b = bookingsRef.current.find((bk) => bk.id === savedPayment.booking_id);
        if (b) {
          updateBooking(b.id, {
            advance_paid: (b.advance_paid || 0) + savedPayment.amount,
          });
        }
      }

      // Update invoice balance_due (supports booking-backed, direct invoice #, or FIFO on-account)
      const previousInvoices = invoicesRef.current;
      const { nextInvoices, updatedInvoices } = applyPaymentToInvoices(
        previousInvoices,
        savedPayment
      );
      if (updatedInvoices.length > 0) {
        saveInvoices(nextInvoices);
        const failedIds = new Set<string>();
        let firstError = '';
        for (const updatedInvoice of updatedInvoices) {
          const invRes = await syncToPostgres('upsert_invoice', updatedInvoice);
          if (!invRes.ok) {
            failedIds.add(updatedInvoice.id);
            if (!firstError) firstError = invRes.error || 'Failed to update invoice balance in PostgreSQL';
          }
        }
        if (failedIds.size > 0) {
          const prevById = new Map(previousInvoices.map((i) => [i.id, i]));
          saveInvoices(
            invoicesRef.current.map((i) => (failedIds.has(i.id) && prevById.has(i.id) ? prevById.get(i.id)! : i))
          );
          setSyncError(firstError);
          return { ok: false, error: `Payment saved, but invoice balance update failed: ${firstError}` };
        }
      }
    }
    return { ok: true };
  };

  const recordPayment = (paymentData: Omit<Payment, 'id'>): Promise<{ ok: boolean; error?: string }> => {
    return recordPaymentInternal(paymentData, false);
  };

  // Add Item (with optional Opening Quantity defaulting to 0)
  const addItem = (
    itemData: Omit<Item, 'id' | 'in_godown' | 'out_on_rent' | 'in_cleaning' | 'written_off'> & {
      opening_quantity?: number | undefined;
    }
  ) => {
    const { item: newItem, openingMovement } = createItemWithOpeningStock(itemData, role);

    saveItems([...itemsRef.current, newItem]);
    if (openingMovement) {
      saveLedger([openingMovement, ...ledgerRef.current]);
    }

    void syncToPostgres('upsert_item_with_movement', {
      item: newItem,
      movement: openingMovement,
    }).then((res) => {
      reportSyncFailure('Failed to save item to PostgreSQL', res);
    });
  };

  // Bulk Add Items from Excel (legacy signature backed by stockLogic + atomic batch endpoint)
  const bulkAddItems = (
    newItemsData: Omit<Item, 'id' | 'in_godown' | 'out_on_rent' | 'in_cleaning' | 'written_off'>[]
  ) => {
    if (!newItemsData || newItemsData.length === 0) return;
    const now = Date.now();
    const createdItems: Item[] = [];
    const movements: StockMovement[] = [];

    newItemsData.forEach((itemData, idx) => {
      const { item: newItem, openingMovement } = createItemWithOpeningStock(
        { ...itemData, id: makeEntityId('item') },
        role,
        now + idx
      );
      createdItems.push(newItem);
      if (openingMovement) {
        movements.push(openingMovement);
      }
    });

    saveItems([...itemsRef.current, ...createdItems]);
    if (movements.length > 0) {
      saveLedger([...movements, ...ledgerRef.current]);
    }

    void syncToPostgres('batch_stock_import', {
      items: createdItems,
      movements,
    }).then((res) => {
      reportSyncFailure('Failed to bulk import items', res);
    });
  };

  // Stock Ledger Excel Import (auto-creates missing items or updates existing items + appends ledger)
  const importStockFromExcel = (parsedRows: ParsedStockExcelRow[]) => {
    const result = processStockExcelImport(itemsRef.current, parsedRows, role);
    if (result.upsertedItems.length > 0) {
      saveItems(result.nextItems);
    }
    if (result.movements.length > 0) {
      saveLedger([...result.movements, ...ledgerRef.current]);
    }
    if (result.upsertedItems.length > 0 || result.movements.length > 0) {
      void syncToPostgres('batch_stock_import', {
        items: result.upsertedItems,
        movements: result.movements,
      }).then((res) => {
        reportSyncFailure('Failed to sync Excel import to PostgreSQL', res);
      });
    }
    return {
      createdCount: result.createdCount,
      updatedCount: result.updatedCount,
      movementsCount: result.movements.length,
      errors: result.errors,
    };
  };

  const updateItem = (item: Item) => {
    const nextItems = itemsRef.current.map((i) => (i.id === item.id ? item : i));
    saveItems(nextItems);
    void syncToPostgres('upsert_item', item).then((res) => {
      reportSyncFailure('Failed to update item', res);
    });
  };

  const deleteItem = async (itemId: string): Promise<{ ok: boolean; error?: string }> => {
    const hasBookingRef = bookingsRef.current.some((b) => b.items.some((bi) => bi.item_id === itemId));
    if (hasBookingRef) {
      return {
        ok: false,
        error: 'Cannot delete this item because it is referenced in existing bookings.',
      };
    }

    const res = await syncToPostgres('delete_item', { id: itemId });
    if (!res.ok) {
      const errMsg = res.error || 'Failed to delete item from PostgreSQL';
      setSyncError(errMsg);
      return { ok: false, error: errMsg };
    }

    saveItems(itemsRef.current.filter((i) => i.id !== itemId));
    saveLedger(ledgerRef.current.filter((m) => m.item_id !== itemId));
    return { ok: true };
  };

  // Stock Adjustment / Purchase / Breakage / Missing
  const addStockAdjustment = (
    itemId: string,
    type: StockMovementType,
    quantity: number,
    reason: string
  ): { ok: boolean; error?: string } => {
    const currentItems = itemsRef.current;
    const item = currentItems.find((i) => i.id === itemId);
    if (!item) {
      return { ok: false, error: 'Selected item was not found.' };
    }

    const result = applyStockMovement(item, { type, quantity, reason }, role);
    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const nextItems = currentItems.map((i) => (i.id === itemId ? result.item : i));
    saveItems(nextItems);
    saveLedger([result.movement, ...ledgerRef.current]);

    void syncToPostgres('upsert_item_with_movement', {
      item: result.item,
      movement: result.movement,
    }).then((res) => {
      reportSyncFailure('Failed to sync stock movement', res);
    });

    return { ok: true };
  };

  // Wash done: moves from In Cleaning to In Godown (integer-bounded — B57)
  const markWashed = (itemId: string, quantity: number) => {
    const currentItems = itemsRef.current;
    const item = currentItems.find((i) => i.id === itemId);
    if (!item || item.in_cleaning <= 0) return;

    const parsed = Number(quantity);
    if (!Number.isFinite(parsed)) return;
    const actualQty = Math.min(item.in_cleaning, Math.max(0, Math.floor(parsed)));
    if (actualQty <= 0) return;

    const updatedItem: Item = {
      ...item,
      in_cleaning: item.in_cleaning - actualQty,
      in_godown: item.in_godown + actualQty,
    };
    const nextItems = currentItems.map((i) => (i.id === itemId ? updatedItem : i));
    saveItems(nextItems);

    const movement: StockMovement = {
      id: makeEntityId('mov'),
      item_id: item.id,
      item_name: item.name,
      type: 'WASH_DONE',
      quantity: actualQty,
      bucket_from: 'In cleaning',
      bucket_to: 'In godown',
      user: role.toUpperCase(),
      reason: 'Cleaned, sanitized and restacked in warehouse',
      created_at: new Date().toISOString(),
    };

    saveLedger([movement, ...ledgerRef.current]);
    void syncToPostgres('upsert_item_with_movement', {
      item: updatedItem,
      movement,
    }).then((res) => reportSyncFailure('Failed to sync wash update to PostgreSQL', res));
  };

  // Batch wash all/multiple dirty items in one single atomic transaction
  const markAllWashed = (entries?: { itemId: string; quantity: number }[]) => {
    const currentItems = itemsRef.current;
    const qtyOverrideMap = entries ? new Map(entries.map((e) => [e.itemId, e.quantity])) : null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const updatedItemsBatch: Item[] = [];
    const movementsBatch: StockMovement[] = [];

    const nextItems = currentItems.map((item) => {
      if (item.in_cleaning <= 0) return item;
      if (qtyOverrideMap && !qtyOverrideMap.has(item.id)) return item;
      const requestedRaw = qtyOverrideMap ? (qtyOverrideMap.get(item.id) ?? item.in_cleaning) : item.in_cleaning;
      const requestedNum = Number(requestedRaw);
      if (!Number.isFinite(requestedNum)) return item;
      const actualQty = Math.min(item.in_cleaning, Math.max(0, Math.floor(requestedNum)));
      if (actualQty <= 0) return item;

      const updatedItem: Item = {
        ...item,
        in_cleaning: item.in_cleaning - actualQty,
        in_godown: item.in_godown + actualQty,
      };
      updatedItemsBatch.push(updatedItem);
      movementsBatch.push({
        id: makeEntityId('mov'),
        item_id: item.id,
        item_name: item.name,
        type: 'WASH_DONE',
        quantity: actualQty,
        bucket_from: 'In cleaning',
        bucket_to: 'In godown',
        user: role.toUpperCase(),
        reason: 'Cleaned, sanitized and restacked in warehouse',
        created_at: nowIso,
      });
      return updatedItem;
    });

    if (updatedItemsBatch.length === 0) return;

    saveItems(nextItems);
    saveLedger([...movementsBatch, ...ledgerRef.current]);
    void syncToPostgres('batch_stock_import', {
      items: updatedItemsBatch,
      movements: movementsBatch,
    }).then((res) => reportSyncFailure('Failed to sync batch wash updates to PostgreSQL', res));
  };

  // Add Customer
  const addCustomer = (customerData: Omit<Customer, 'id' | 'created_at'>): Customer => {
    const newCustomer: Customer = {
      ...customerData,
      name: customerData.name.trim(),
      phone: (customerData.phone || '').trim(),
      alt_phone: customerData.alt_phone?.trim() || undefined,
      address: (customerData.address || '').trim(),
      shipping_address: customerData.shipping_address?.trim() || undefined,
      gstin: customerData.gstin?.trim().toUpperCase() || undefined,
      notes: customerData.notes?.trim() || undefined,
      id: makeEntityId('cust'),
      created_at: new Date().toISOString(),
    };
    saveCustomers([newCustomer, ...customersRef.current]);
    void syncToPostgres('upsert_customer', newCustomer).then((res) => {
      reportSyncFailure('Failed to save customer', res);
    });
    return newCustomer;
  };

  // Update Customer — rolls back cleanly on DB failure (B04)
  const updateCustomer = async (customer: Customer): Promise<{ ok: boolean; error?: string }> => {
    const normalized: Customer = {
      ...customer,
      name: customer.name.trim(),
      phone: (customer.phone || '').trim(),
      alt_phone: customer.alt_phone?.trim() || undefined,
      address: (customer.address || '').trim(),
      shipping_address: customer.shipping_address?.trim() || undefined,
      gstin: customer.gstin?.trim().toUpperCase() || undefined,
      notes: customer.notes?.trim() || undefined,
    };
    const previousCustomers = customersRef.current;
    const nextCustomers = previousCustomers.map((c) => (c.id === normalized.id ? normalized : c));
    saveCustomers(nextCustomers);
    const res = await syncToPostgres('upsert_customer', normalized);
    if (!res.ok) {
      saveCustomers(previousCustomers);
      const errMsg = res.error || 'Failed to update customer';
      setSyncError(errMsg);
      return { ok: false, error: errMsg };
    }
    setSyncError(null);
    return { ok: true };
  };

  // Delete Customer (FK-safe: blocks if customer has bookings)
  const deleteCustomer = async (customerId: string): Promise<{ ok: boolean; error?: string }> => {
    const hasBookingRef = bookingsRef.current.some((b) => b.customer_id === customerId);
    if (hasBookingRef) {
      return {
        ok: false,
        error: 'Cannot delete this customer because they have existing bookings.',
      };
    }

    const res = await syncToPostgres('delete_customer', { id: customerId });
    if (!res.ok) {
      const errMsg = res.error || 'Failed to delete customer from PostgreSQL';
      setSyncError(errMsg);
      return { ok: false, error: errMsg };
    }

    saveCustomers(customersRef.current.filter((c) => c.id !== customerId));
    setCustomerRatesState((prev) => {
      const nextRates = prev.filter((r) => r.customer_id !== customerId);
      try {
        localStorage.setItem(STORAGE_KEYS.CUSTOMER_RATES, JSON.stringify(nextRates));
      } catch (_) {}
      return nextRates;
    });
    return { ok: true };
  };

  // Bulk Add Customers from Excel (single atomic bulk_sync transaction)
  const bulkAddCustomers = (newCustomersData: Omit<Customer, 'id' | 'created_at'>[]) => {
    if (!newCustomersData || newCustomersData.length === 0) return;
    const now = Date.now();
    const createdCustomers: Customer[] = [];
    newCustomersData.forEach((cData, idx) => {
      const newCustomer: Customer = {
        ...cData,
        name: cData.name.trim(),
        phone: (cData.phone || '').trim(),
        alt_phone: cData.alt_phone?.trim() || undefined,
        address: (cData.address || '').trim(),
        shipping_address: cData.shipping_address?.trim() || undefined,
        gstin: cData.gstin?.trim().toUpperCase() || undefined,
        notes: cData.notes?.trim() || undefined,
        id: makeEntityId('cust'),
        created_at: new Date(now + idx).toISOString(),
      };
      createdCustomers.push(newCustomer);
    });
    const nextCustomers = [...customersRef.current, ...createdCustomers];
    saveCustomers(nextCustomers);
    void syncToPostgres('bulk_sync', { items: [], customers: createdCustomers }).then((res) =>
      reportSyncFailure('Failed to bulk sync customers to PostgreSQL', res)
    );
  };

  const getCustomerItemRate = useCallback(
    (customerId: string | undefined, itemId: string): number | undefined => {
      if (!customerId || !itemId) return undefined;
      const found = customerRates.find((r) => r.customer_id === customerId && r.item_id === itemId);
      return found ? Number(found.rate) : undefined;
    },
    [customerRates]
  );

  const saveCustomerRates = async (
    customerId: string,
    rates: { itemId: string; rate: number }[],
    mode: 'replace' | 'merge' = 'replace'
  ): Promise<{ ok: boolean; error?: string }> => {
    const res = await syncToPostgres('upsert_customer_rates', {
      customerId,
      rates,
      mode,
    });
    if (!res.ok) {
      const errMsg = res.error || 'Failed to save customer rate card';
      setSyncError(errMsg);
      return { ok: false, error: errMsg };
    }
    const savedForCustomer: CustomerItemRate[] = Array.isArray(res.data?.customerRates)
      ? res.data.customerRates
      : [];
    setCustomerRatesState((prev) => {
      const otherCustomers = prev.filter((r) => r.customer_id !== customerId);
      const nextAll = [...otherCustomers, ...savedForCustomer];
      try {
        localStorage.setItem(STORAGE_KEYS.CUSTOMER_RATES, JSON.stringify(nextAll));
      } catch (_) {}
      return nextAll;
    });
    return { ok: true };
  };

  const resetAllData = () => {
    profileRef.current = initialBusinessProfile;
    itemsRef.current = initialItems;
    customersRef.current = initialCustomers;
    bookingsRef.current = initialBookings;
    ledgerRef.current = initialLedger;
    invoicesRef.current = initialInvoices;
    paymentsRef.current = initialPayments;
    setRoleState(initialRole ?? 'godown');
    setProfileState(initialBusinessProfile);
    setItemsState(initialItems);
    setCustomersState(initialCustomers);
    setCustomerRatesState([]);
    setBookingsState(initialBookings);
    setLedgerState(initialLedger);
    setInvoicesState(initialInvoices);
    setPaymentsState(initialPayments);

    if (typeof window !== 'undefined') {
      try {
        Object.values(STORAGE_KEYS).forEach((key) => localStorage.removeItem(key));
      } catch (_) {}
    }
  };

  const contextValue = useMemo<InventoryContextType>(
    () => ({
      role,
      setRole,
      profile,
      updateProfile,
      items,
      customers,
      customerRates,
      bookings,
      ledger,
      invoices,
      payments,
      packages,
      syncError,
      isLoading,
      ledgerTotal,
      ledgerTruncated,
      getAvailableStock,
      createBooking,
      updateBooking,
      dispatchBooking,
      returnBooking,
      generateInvoice,
      createInvoice,
      createInvoiceAsync,
      updateInvoice,
      deleteInvoice,
      recordPayment,
      addItem,
      bulkAddItems,
      importStockFromExcel,
      updateItem,
      deleteItem,
      addStockAdjustment,
      markWashed,
      markAllWashed,
      addCustomer,
      updateCustomer,
      deleteCustomer,
      bulkAddCustomers,
      getCustomerItemRate,
      saveCustomerRates,
      resetAllData,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      role,
      profile,
      items,
      customers,
      customerRates,
      bookings,
      ledger,
      invoices,
      payments,
      packages,
      syncError,
      isLoading,
      ledgerTotal,
      ledgerTruncated,
      getAvailableStock,
    ]
  );

  return (
    <InventoryContext.Provider value={contextValue}>
      {children}
    </InventoryContext.Provider>
  );
};

export const useInventory = () => {
  const context = useContext(InventoryContext);
  if (!context) {
    throw new Error('useInventory must be used within an InventoryProvider');
  }
  return context;
};
