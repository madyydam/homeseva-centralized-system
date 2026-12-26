import {
  PrintboothLeadItem,
  PrintboothMachineOrder,
  PrintboothSupportTicket,
  AdjsData,
} from './types';

/**
 * Isolated Persistent Database Layer for ADJS & PRINTBOOTH™
 * STRICTLY ZERO MOCK DATA: Starts completely empty and preserves authentic merchant leads,
 * machine orders, and support records in browser storage.
 */
const DB_STORAGE_PREFIX = 'homeseva_db_adjs_';
const CRM_LEADS_STORAGE_KEY = `${DB_STORAGE_PREFIX}crm_leads_v1`;
const ORDERS_STORAGE_KEY = `${DB_STORAGE_PREFIX}orders_v1`;
const TICKETS_STORAGE_KEY = `${DB_STORAGE_PREFIX}tickets_v1`;

async function safeParseJson<T = any>(res: Response): Promise<T | null> {
  if (!res.ok) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export class AdjsDatabase {
  private subscribers = new Set<() => void>();
  private errorSubscribers = new Set<(message: string) => void>();
  private inMemoryCache: AdjsData = {
    leads: [],
    orders: [],
    tickets: [],
  };

  private lastLeadsSerialized = '';
  private lastOrdersSerialized = '';
  private lastTicketsSerialized = '';

  private inFlightLeadSyncs = new Map<string, Promise<PrintboothLeadItem[]>>();
  private inFlightOrderSync: Promise<PrintboothMachineOrder[]> | null = null;
  private inFlightTicketSync: Promise<PrintboothSupportTicket[]> | null = null;

  constructor() {
    this.hydrateFromStorage();
  }

  subscribe(callback: () => void): () => void {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  subscribeErrors(callback: (message: string) => void): () => void {
    this.errorSubscribers.add(callback);
    return () => this.errorSubscribers.delete(callback);
  }

  private notifyError(message: string) {
    this.errorSubscribers.forEach((cb) => {
      try {
        cb(message);
      } catch {}
    });
  }

  private notifySubscribers() {
    this.subscribers.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.error('Error in ADJS DB subscriber:', err);
      }
    });
  }

  private hydrateFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const rawLeads = localStorage.getItem(CRM_LEADS_STORAGE_KEY);
      if (rawLeads) {
        this.inMemoryCache.leads = JSON.parse(rawLeads);
        this.lastLeadsSerialized = rawLeads;
      }
      const rawOrders = localStorage.getItem(ORDERS_STORAGE_KEY);
      if (rawOrders) {
        this.inMemoryCache.orders = JSON.parse(rawOrders);
        this.lastOrdersSerialized = rawOrders;
      }
      const rawTickets = localStorage.getItem(TICKETS_STORAGE_KEY);
      if (rawTickets) {
        this.inMemoryCache.tickets = JSON.parse(rawTickets);
        this.lastTicketsSerialized = rawTickets;
      }
    } catch (e) {
      console.warn('Failed to hydrate ADJS database:', e);
    }
  }

  private persistLeads(preSerialized?: string) {
    if (typeof window === 'undefined') return;
    try {
      const payload = preSerialized ?? JSON.stringify(this.inMemoryCache.leads);
      if (payload !== this.lastLeadsSerialized) {
        this.lastLeadsSerialized = payload;
        localStorage.setItem(CRM_LEADS_STORAGE_KEY, payload);
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  private persistOrders(preSerialized?: string) {
    if (typeof window === 'undefined') return;
    try {
      const payload = preSerialized ?? JSON.stringify(this.inMemoryCache.orders);
      if (payload !== this.lastOrdersSerialized) {
        this.lastOrdersSerialized = payload;
        localStorage.setItem(ORDERS_STORAGE_KEY, payload);
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  private persistTickets(preSerialized?: string) {
    if (typeof window === 'undefined') return;
    try {
      const payload = preSerialized ?? JSON.stringify(this.inMemoryCache.tickets);
      if (payload !== this.lastTicketsSerialized) {
        this.lastTicketsSerialized = payload;
        localStorage.setItem(TICKETS_STORAGE_KEY, payload);
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  // --- CRM LEADS API ---
  getCrmLeads(telecallerId?: string): PrintboothLeadItem[] {
    if (telecallerId && telecallerId !== 'all') {
      return this.inMemoryCache.leads.filter((l) => l.telecallerId === telecallerId);
    }
    return [...this.inMemoryCache.leads];
  }

  addCrmLead(lead: PrintboothLeadItem) {
    this.inMemoryCache.leads = [lead, ...this.inMemoryCache.leads];
    this.persistLeads();
    this.notifySubscribers();

    // Async sync to PostgreSQL backend with ID reconciliation and rollback
    if (typeof window !== 'undefined') {
      fetch('/api/printbooth/crm-leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(lead),
      })
        .then(async (res) => {
          const resData = (await res.json().catch(() => null)) as {
            success?: boolean;
            lead?: { id?: string };
            error?: string;
          } | null;
          if (res.ok && resData?.success && resData.lead?.id) {
            const targetId = resData.lead.id;
            if (targetId !== lead.id) {
              this.inMemoryCache.leads = this.inMemoryCache.leads.map((l) =>
                l.id === lead.id ? { ...l, id: targetId } : l
              );
              this.persistLeads();
              this.notifySubscribers();
            }
          } else if (!res.ok || (resData && !resData.success)) {
            // Rollback local cache if server rejected (e.g. duplicate phone 409)
            this.inMemoryCache.leads = this.inMemoryCache.leads.filter((l) => l.id !== lead.id);
            this.persistLeads();
            this.notifySubscribers();
            this.notifyError(resData?.error || 'Could not save lead on server.');
          }
        })
        .catch((err) => {
          console.warn('Failed to sync printbooth lead to backend:', err);
          this.notifyError('Network error saving lead.');
        });
    }
  }

  updateCrmLead(id: string, updates: Partial<PrintboothLeadItem>) {
    const previous = this.inMemoryCache.leads.find((l) => l.id === id);
    this.inMemoryCache.leads = this.inMemoryCache.leads.map((l) =>
      l.id === id ? { ...l, ...updates, updatedAt: new Date().toISOString() } : l
    );
    this.persistLeads();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/printbooth/crm-leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...updates }),
      })
        .then(async (res) => {
          const data = await safeParseJson<{ success: boolean; lead?: PrintboothLeadItem }>(res);
          if (data?.success && data.lead) {
            this.inMemoryCache.leads = this.inMemoryCache.leads.map((l) =>
              l.id === id ? data.lead! : l
            );
            this.persistLeads();
            this.notifySubscribers();
          } else if (!res.ok && previous) {
            this.inMemoryCache.leads = this.inMemoryCache.leads.map((l) =>
              l.id === id ? previous : l
            );
            this.persistLeads();
            this.notifySubscribers();
            this.notifyError('Failed to update lead on server.');
          }
        })
        .catch((err) => {
          console.warn('Failed to sync update to backend:', err);
          if (previous) {
            this.inMemoryCache.leads = this.inMemoryCache.leads.map((l) =>
              l.id === id ? previous : l
            );
            this.persistLeads();
            this.notifySubscribers();
          }
          this.notifyError('Network error updating lead.');
        });
    }
  }

  deleteCrmLead(id: string) {
    const snapshot = this.inMemoryCache.leads;
    this.inMemoryCache.leads = snapshot.filter((l) => l.id !== id);
    this.persistLeads();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch(`/api/printbooth/crm-leads?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      })
        .then((res) => {
          if (!res.ok) {
            this.inMemoryCache.leads = snapshot;
            this.persistLeads();
            this.notifySubscribers();
            this.notifyError('Failed to delete lead on server.');
          }
        })
        .catch((err) => {
          console.warn('Failed to sync delete to backend:', err);
          this.inMemoryCache.leads = snapshot;
          this.persistLeads();
          this.notifySubscribers();
          this.notifyError('Network error deleting lead.');
        });
    }
  }

  updateLeadNotes(id: string, notesList: [string, string, string, string, string]) {
    this.updateCrmLead(id, { notesList });
  }

  batchAddCrmLeads(newLeads: PrintboothLeadItem[]) {
    if (newLeads.length === 0) return;
    const tempIds = new Set(newLeads.map((l) => l.id));
    this.inMemoryCache.leads = [...newLeads, ...this.inMemoryCache.leads];
    this.persistLeads();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/printbooth/crm-leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leads: newLeads }),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as {
            success?: boolean;
            leads?: PrintboothLeadItem[];
            error?: string;
          } | null;
          if (res.ok && data?.success && Array.isArray(data.leads)) {
            const withoutTemp = this.inMemoryCache.leads.filter((l) => !tempIds.has(l.id));
            this.inMemoryCache.leads = [...data.leads, ...withoutTemp];
            this.persistLeads();
            this.notifySubscribers();
          } else if (!res.ok || (data && !data.success)) {
            this.inMemoryCache.leads = this.inMemoryCache.leads.filter((l) => !tempIds.has(l.id));
            this.persistLeads();
            this.notifySubscribers();
            this.notifyError(data?.error || 'Batch lead import failed on server.');
          }
        })
        .catch((err) => {
          console.warn('Failed to sync batch to backend:', err);
          this.notifyError('Network error importing leads.');
        });
    }
  }

  async syncFromBackend(telecallerId?: string): Promise<PrintboothLeadItem[]> {
    if (typeof window === 'undefined') return this.getCrmLeads(telecallerId);
    const key = telecallerId && telecallerId !== 'all' ? telecallerId : '__all__';
    const existingPromise = this.inFlightLeadSyncs.get(key);
    if (existingPromise) return existingPromise;

    const promise = (async () => {
      try {
        const url =
          telecallerId && telecallerId !== 'all'
            ? `/api/printbooth/crm-leads?telecallerId=${encodeURIComponent(telecallerId)}`
            : '/api/printbooth/crm-leads';
        const res = await fetch(url, { cache: 'no-store' });
        const data = await safeParseJson<{ success: boolean; leads?: PrintboothLeadItem[] }>(res);
        if (data?.success && Array.isArray(data.leads)) {
          const nextLeads =
            telecallerId && telecallerId !== 'all'
              ? [...data.leads, ...this.inMemoryCache.leads.filter((l) => l.telecallerId !== telecallerId)]
              : data.leads;
          const nextSerialized = JSON.stringify(nextLeads);
          if (this.lastLeadsSerialized !== nextSerialized) {
            this.inMemoryCache.leads = nextLeads;
            this.persistLeads(nextSerialized);
            this.notifySubscribers();
          }
        }
      } catch (err) {
        console.warn('Failed to sync printbooth leads from backend:', err);
      } finally {
        this.inFlightLeadSyncs.delete(key);
      }
      return this.getCrmLeads(telecallerId);
    })();

    this.inFlightLeadSyncs.set(key, promise);
    return promise;
  }

  // --- ORDERS API ---
  getOrders(): PrintboothMachineOrder[] {
    return [...this.inMemoryCache.orders];
  }

  addOrder(order: PrintboothMachineOrder) {
    this.inMemoryCache.orders = [order, ...this.inMemoryCache.orders];
    this.persistOrders();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/printbooth/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(order),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as {
            success?: boolean;
            order?: { id?: string };
            error?: string;
          } | null;
          if (res.ok && data?.success && data.order?.id) {
            const targetId = data.order.id;
            if (targetId !== order.id) {
              this.inMemoryCache.orders = this.inMemoryCache.orders.map((o) =>
                o.id === order.id ? { ...o, id: targetId } : o
              );
              this.persistOrders();
              this.notifySubscribers();
            }
          } else {
            this.inMemoryCache.orders = this.inMemoryCache.orders.filter((o) => o.id !== order.id);
            this.persistOrders();
            this.notifySubscribers();
            this.notifyError(data?.error || 'Could not save order on server.');
          }
        })
        .catch((err) => {
          console.warn('Failed to sync order to backend:', err);
          this.inMemoryCache.orders = this.inMemoryCache.orders.filter((o) => o.id !== order.id);
          this.persistOrders();
          this.notifySubscribers();
          this.notifyError('Network error saving order.');
        });
    }
  }

  advanceOrderStage(orderId: string) {
    const STAGES: PrintboothMachineOrder['stage'][] = [
      'Order Booked',
      'Payment Received',
      'Assembled & Tested',
      'Dispatched',
      'Delivered',
    ];
    const prevOrders = [...this.inMemoryCache.orders];
    let nextStage: PrintboothMachineOrder['stage'] | undefined;
    this.inMemoryCache.orders = this.inMemoryCache.orders.map((o) => {
      if (o.id !== orderId) return o;
      const idx = STAGES.indexOf(o.stage);
      nextStage = idx < STAGES.length - 1 ? STAGES[idx + 1]! : o.stage;
      return { ...o, stage: nextStage };
    });
    this.persistOrders();
    this.notifySubscribers();

    if (typeof window !== 'undefined' && nextStage) {
      fetch('/api/printbooth/orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: orderId, stage: nextStage }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Failed to advance order stage on backend:', err);
          this.inMemoryCache.orders = prevOrders;
          this.persistOrders();
          this.notifySubscribers();
          this.notifyError('Failed to update order stage on server.');
        });
    }
  }

  async syncOrdersFromBackend(): Promise<PrintboothMachineOrder[]> {
    if (typeof window === 'undefined') return this.getOrders();
    if (this.inFlightOrderSync) return this.inFlightOrderSync;

    this.inFlightOrderSync = (async () => {
      try {
        const res = await fetch('/api/printbooth/orders', { cache: 'no-store' });
        const data = await safeParseJson<{ success: boolean; orders?: PrintboothMachineOrder[] }>(res);
        if (data?.success && Array.isArray(data.orders)) {
          const nextSerialized = JSON.stringify(data.orders);
          if (this.lastOrdersSerialized !== nextSerialized) {
            this.inMemoryCache.orders = data.orders;
            this.persistOrders(nextSerialized);
            this.notifySubscribers();
          }
        }
      } catch (err) {
        console.warn('Failed to sync orders from backend:', err);
      } finally {
        this.inFlightOrderSync = null;
      }
      return this.getOrders();
    })();

    return this.inFlightOrderSync;
  }

  // --- SUPPORT TICKETS API ---
  getTickets(): PrintboothSupportTicket[] {
    return [...this.inMemoryCache.tickets];
  }

  addTicket(ticket: PrintboothSupportTicket) {
    this.inMemoryCache.tickets = [ticket, ...this.inMemoryCache.tickets];
    this.persistTickets();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/printbooth/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ticket),
      })
        .then(async (res) => {
          const data = (await res.json().catch(() => null)) as {
            success?: boolean;
            ticket?: { id?: string };
            error?: string;
          } | null;
          if (res.ok && data?.success && data.ticket?.id) {
            const targetId = data.ticket.id;
            if (targetId !== ticket.id) {
              this.inMemoryCache.tickets = this.inMemoryCache.tickets.map((t) =>
                t.id === ticket.id ? { ...t, id: targetId } : t
              );
              this.persistTickets();
              this.notifySubscribers();
            }
          } else {
            this.inMemoryCache.tickets = this.inMemoryCache.tickets.filter((t) => t.id !== ticket.id);
            this.persistTickets();
            this.notifySubscribers();
            this.notifyError(data?.error || 'Could not save support ticket on server.');
          }
        })
        .catch((err) => {
          console.warn('Failed to sync ticket to backend:', err);
          this.inMemoryCache.tickets = this.inMemoryCache.tickets.filter((t) => t.id !== ticket.id);
          this.persistTickets();
          this.notifySubscribers();
          this.notifyError('Network error saving support ticket.');
        });
    }
  }

  resolveTicket(ticketId: string, resolutionNotes?: string) {
    const prevTickets = [...this.inMemoryCache.tickets];
    const finalNotes = resolutionNotes || 'Issue addressed by support staff';
    this.inMemoryCache.tickets = this.inMemoryCache.tickets.map((t) =>
      t.id === ticketId
        ? {
            ...t,
            status: 'Resolved' as const,
            resolutionNotes: finalNotes,
          }
        : t
    );
    this.persistTickets();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/printbooth/tickets', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ticketId, status: 'Resolved', resolutionNotes: finalNotes }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Failed to resolve ticket on backend:', err);
          this.inMemoryCache.tickets = prevTickets;
          this.persistTickets();
          this.notifySubscribers();
          this.notifyError('Failed to resolve support ticket on server.');
        });
    }
  }

  async syncTicketsFromBackend(): Promise<PrintboothSupportTicket[]> {
    if (typeof window === 'undefined') return this.getTickets();
    if (this.inFlightTicketSync) return this.inFlightTicketSync;

    this.inFlightTicketSync = (async () => {
      try {
        const res = await fetch('/api/printbooth/tickets', { cache: 'no-store' });
        const data = await safeParseJson<{ success: boolean; tickets?: PrintboothSupportTicket[] }>(res);
        if (data?.success && Array.isArray(data.tickets)) {
          const nextSerialized = JSON.stringify(data.tickets);
          if (this.lastTicketsSerialized !== nextSerialized) {
            this.inMemoryCache.tickets = data.tickets;
            this.persistTickets(nextSerialized);
            this.notifySubscribers();
          }
        }
      } catch (err) {
        console.warn('Failed to sync tickets from backend:', err);
      } finally {
        this.inFlightTicketSync = null;
      }
      return this.getTickets();
    })();

    return this.inFlightTicketSync;
  }
}

export const adjsDb = new AdjsDatabase();
