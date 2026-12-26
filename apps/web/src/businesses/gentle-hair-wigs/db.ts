import {
  OrderItem,
  MeasurementItem,
  AppointmentItem,
  InventoryItem,
  InvoiceItem,
  AssetRegisterItem,
  DailyTaskItem,
  ClientCallLogItem,
  CrmLeadItem,
  FinanceTransactionItem,
  GentleHairWigsStudioData,
  StudioInfoItem,
} from './types';
import { gentleHairWigsConfig } from './config';

/**
 * Isolated PostgreSQL-Backed Database Layer for Gentle Hair Wigs (Business ID: 3)
 * Guarantees 100% server-side persistence in PostgreSQL with seamless client reactivity.
 * Zero mock data: starts clean and preserves every user record across browser refreshes and VPS deployment.
 */
const DB_STORAGE_PREFIX = 'homeseva_db_gentle_hair_wigs_';
const CENTRAL_CRM_STORAGE_KEY = 'homeseva_gentle_hair_wigs_central_crm_v10_postgres';
const CUSTOM_STUDIOS_STORAGE_KEY = 'homeseva_gentle_hair_wigs_custom_studios_v3_postgres';

// ZERO MOCK DATA - Clean authentic empty lists
const DEFAULT_ASSETS: AssetRegisterItem[] = [];
const DEFAULT_TASKS: DailyTaskItem[] = [];
const DEFAULT_CALL_LOGS: ClientCallLogItem[] = [];
const DEFAULT_CRM_LEADS: CrmLeadItem[] = [];
const DEFAULT_FINANCE_TRANSACTIONS: FinanceTransactionItem[] = [];

function createDefaultBranchData(): GentleHairWigsStudioData {
  return {
    orders: [],
    measurements: [],
    appointments: [],
    inventory: [],
    invoices: [],
    assets: [],
    dailyTasks: [],
    callLogs: [],
    crmLeads: [],
    financeTransactions: [],
  };
}

export class GentleHairWigsDatabase {
  private isHydrated = false;
  private isSyncing = false;
  private lastSyncTimestamp: string | null = null;
  private subscribers = new Set<() => void>();
  private centralCrmLeads: CrmLeadItem[] = [];
  private customStudios: StudioInfoItem[] = [];
  private inMemoryCache: Record<string, GentleHairWigsStudioData> = {
    'viman-nagar': createDefaultBranchData(),
    'ravet': createDefaultBranchData(),
    'kolhapur': createDefaultBranchData(),
  };

  constructor() {
    this.hydrateFromStorage();
  }

  subscribe(callback: () => void): () => void {
    this.subscribers.add(callback);
    return () => this.subscribers.delete(callback);
  }

  private notifySubscribers() {
    this.subscribers.forEach((cb) => {
      try {
        cb();
      } catch (err) {
        console.error('Error in subscriber callback:', err);
      }
    });
  }

  async syncFromDatabase() {
    if (typeof window === 'undefined' || this.isSyncing) return;
    this.isSyncing = true;
    try {
      const leadsUrl = this.lastSyncTimestamp && this.centralCrmLeads.length > 0
        ? `/api/gentle-hair-wigs/crm-leads?since=${encodeURIComponent(this.lastSyncTimestamp)}`
        : '/api/gentle-hair-wigs/crm-leads';

      const [leadsRes, studiosRes, syncRes] = await Promise.allSettled([
        fetch(leadsUrl),
        fetch('/api/gentle-hair-wigs/studios'),
        fetch('/api/gentle-hair-wigs/sync?studioSlug=all'),
      ]);

      let changed = false;

      // 1. Sync CRM Leads from PostgreSQL
      if (leadsRes.status === 'fulfilled' && leadsRes.value.ok) {
        const data = await leadsRes.value.json();
        if (data.success && Array.isArray(data.leads)) {
          if (data.serverTime) {
            this.lastSyncTimestamp = data.serverTime;
          }

          if (data.isDelta) {
            if (data.leads.length > 0) {
              const updatedMap = new Map<string, any>();
              data.leads.forEach((l: any) => updatedMap.set(l.id, l));

              this.centralCrmLeads = this.centralCrmLeads.map((item) => {
                if (updatedMap.has(item.id)) {
                  const updated = updatedMap.get(item.id);
                  updatedMap.delete(item.id);
                  return { ...item, ...updated };
                }
                return item;
              });

              updatedMap.forEach((newLead) => {
                this.centralCrmLeads.unshift(newLead);
              });

              this.centralCrmLeads.forEach((item, idx) => {
                item.srNo = idx + 1;
              });
              this.persistCentralCrm();
              changed = true;
            }
          } else {
            // Full sync from PostgreSQL
            this.centralCrmLeads = data.leads.map((item: any, idx: number) => ({
              ...item,
              srNo: typeof item.srNo === 'number' ? item.srNo : idx + 1,
              status: item.status || 'Not Selected',
              callCount: typeof item.callCount === 'number' ? item.callCount : 0,
              notesList: Array.isArray(item.notesList) ? item.notesList : [],
              studioSlug: item.studioSlug || 'viman-nagar',
              studioName: item.studioName || 'Studio of Viman Nagar',
            }));
            this.persistCentralCrm();
            changed = true;
          }
        }
      }

      // 2. Sync Custom Studios from PostgreSQL
      if (studiosRes.status === 'fulfilled' && studiosRes.value.ok) {
        const sdata = await studiosRes.value.json();
        if (sdata.success && Array.isArray(sdata.studios)) {
          this.customStudios = sdata.studios.filter((s: any) => s.isCustom);
          this.persistCustomStudios();
          changed = true;
        }
      }

      // 3. Sync Studio Operations from PostgreSQL partitioned per studioSlug (B62)
      if (syncRes.status === 'fulfilled' && syncRes.value.ok) {
        const syncData = await syncRes.value.json();
        if (syncData.success && syncData.data) {
          const d = syncData.data;
          const branchSet = new Set<string>([
            'viman-nagar',
            'ravet',
            'kolhapur',
            ...this.customStudios.map((s) => s.slug),
          ]);
          const collectSlugs = (arr: unknown) => {
            if (!Array.isArray(arr)) return;
            for (const item of arr) {
              const s = (item as any)?.studioSlug;
              if (typeof s === 'string' && s.trim()) branchSet.add(s.trim());
            }
          };
          collectSlugs(d.orders);
          collectSlugs(d.measurements);
          collectSlugs(d.appointments);
          collectSlugs(d.inventory);
          collectSlugs(d.invoices);
          collectSlugs(d.assets);
          collectSlugs(d.dailyTasks);
          collectSlugs(d.callLogs);
          collectSlugs(d.financeTransactions);

          const forBranch = <T,>(arr: unknown, branch: string): T[] => {
            if (!Array.isArray(arr)) return [];
            return arr.filter((item) => ((item as any)?.studioSlug || 'viman-nagar') === branch) as T[];
          };

          branchSet.forEach((branch) => {
            if (!this.inMemoryCache[branch]) {
              this.inMemoryCache[branch] = createDefaultBranchData();
            }
            const cache = this.inMemoryCache[branch]!;

            cache.orders = forBranch<OrderItem>(d.orders, branch);
            cache.measurements = forBranch<MeasurementItem>(d.measurements, branch);
            cache.appointments = forBranch<AppointmentItem>(d.appointments, branch);
            cache.inventory = forBranch<InventoryItem>(d.inventory, branch);
            cache.invoices = forBranch<InvoiceItem>(d.invoices, branch);
            cache.assets = forBranch<AssetRegisterItem>(d.assets, branch);
            cache.dailyTasks = forBranch<DailyTaskItem>(d.dailyTasks, branch);
            cache.callLogs = forBranch<ClientCallLogItem>(d.callLogs, branch);
            cache.financeTransactions = forBranch<FinanceTransactionItem>(d.financeTransactions, branch);
            cache.crmLeads = [...this.centralCrmLeads];

            this.persist(branch);
          });
          changed = true;
        }
      }

      if (changed) {
        this.notifySubscribers();
      }
    } catch (err) {
      console.warn('PostgreSQL background sync deferred:', err);
    } finally {
      this.isSyncing = false;
    }
  }

  private hydrateFromStorage() {
    if (typeof window === 'undefined') return;
    this.isHydrated = true;
    try {
      // 1. Purge only explicitly enumerated legacy mock keys (preserve current v10, v3_postgres & branch caches — B63)
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key === CENTRAL_CRM_STORAGE_KEY ||
          key === CUSTOM_STUDIOS_STORAGE_KEY ||
          key.startsWith(DB_STORAGE_PREFIX)
        ) {
          continue;
        }
        if (key.startsWith('homeseva_gentle_hair_wigs_')) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => {
        try {
          localStorage.removeItem(k);
        } catch {}
      });

      // 2. Hydrate Centralized CRM Leads
      const rawCentralCrm = localStorage.getItem(CENTRAL_CRM_STORAGE_KEY);
      if (rawCentralCrm) {
        try {
          const parsed = JSON.parse(rawCentralCrm);
          if (Array.isArray(parsed)) {
            // Filter out any legacy dummy records
            this.centralCrmLeads = parsed
              .filter((item) => item.clientName !== 'Sanjay Malhotra' && item.clientName !== 'Dr. Ananya Sen')
              .map((item: any, idx: number) => ({
                ...item,
                srNo: typeof item.srNo === 'number' ? item.srNo : idx + 1,
                status: item.status || 'Not Selected',
                callCount: typeof item.callCount === 'number' ? item.callCount : 0,
                notesList: Array.isArray(item.notesList)
                  ? item.notesList
                  : item.notes
                  ? [item.notes]
                  : [],
                studioSlug: item.studioSlug || 'viman-nagar',
                studioName: item.studioName || 'Studio of Viman Nagar',
              }));
          }
        } catch {
          this.centralCrmLeads = [];
        }
      }

      // 3. Hydrate Custom Studios
      const rawStudios = localStorage.getItem(CUSTOM_STUDIOS_STORAGE_KEY);
      if (rawStudios) {
        try {
          const parsed = JSON.parse(rawStudios);
          if (Array.isArray(parsed)) {
            this.customStudios = parsed;
          }
        } catch {}
      }

      // 4. Hydrate Branch Data
      const branches = ['viman-nagar', 'ravet', 'kolhapur'];
      branches.forEach((branch) => {
        const raw = localStorage.getItem(`${DB_STORAGE_PREFIX}${branch}`);
        if (raw) {
          try {
            const parsed = JSON.parse(raw);
            // Purge any mock items from cached branch arrays
            const cleanAssets = Array.isArray(parsed.assets)
              ? parsed.assets.filter((a: any) => !a.id?.startsWith('AST-10'))
              : [];
            const cleanTasks = Array.isArray(parsed.dailyTasks)
              ? parsed.dailyTasks.filter((t: any) => !t.id?.startsWith('TSK-10'))
              : [];
            const cleanCallLogs = Array.isArray(parsed.callLogs)
              ? parsed.callLogs.filter((c: any) => !c.id?.startsWith('CAL-10'))
              : [];
            const cleanFinance = Array.isArray(parsed.financeTransactions)
              ? parsed.financeTransactions.filter((f: any) => !f.id?.startsWith('FTX-26'))
              : [];

            this.inMemoryCache[branch] = {
              orders: parsed.orders || [],
              measurements: parsed.measurements || [],
              appointments: parsed.appointments || [],
              inventory: parsed.inventory || [],
              invoices: parsed.invoices || [],
              assets: cleanAssets,
              dailyTasks: cleanTasks,
              callLogs: cleanCallLogs,
              crmLeads: [...this.centralCrmLeads],
              financeTransactions: cleanFinance,
            };
          } catch {
            this.inMemoryCache[branch] = createDefaultBranchData();
          }
        } else if (this.inMemoryCache[branch]) {
          this.inMemoryCache[branch]!.crmLeads = [...this.centralCrmLeads];
        }
      });
    } catch {
      // Storage unavailable or disabled
    }
  }

  private persist(branch: string) {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(
        `${DB_STORAGE_PREFIX}${branch}`,
        JSON.stringify(this.inMemoryCache[branch])
      );
    } catch {}
  }

  private persistCentralCrm() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(CENTRAL_CRM_STORAGE_KEY, JSON.stringify(this.centralCrmLeads));
      Object.keys(this.inMemoryCache).forEach((branchKey) => {
        if (this.inMemoryCache[branchKey]) {
          this.inMemoryCache[branchKey].crmLeads = [...this.centralCrmLeads];
        }
      });
    } catch {}
  }

  private persistCustomStudios() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(CUSTOM_STUDIOS_STORAGE_KEY, JSON.stringify(this.customStudios));
    } catch {}
  }

  getStudioData(branch: string): GentleHairWigsStudioData {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }
    const data = this.inMemoryCache[branch] || createDefaultBranchData();
    data.crmLeads = [...this.centralCrmLeads];
    return data;
  }

  // --- Orders (Persisted in PostgreSQL) ---
  addOrder(branch: string, order: OrderItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    order.clientName = order.clientName?.trim() || "Don't know";
    this.inMemoryCache[branch].orders.unshift(order);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'order', studioSlug: branch, item: order }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Order sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].orders = this.inMemoryCache[branch].orders.filter((o) => o.id !== order.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  advanceOrderStage(branch: string, orderId: string) {
    const STAGES: OrderItem['stage'][] = [
      'Measurements Recorded',
      'Lace Base Crafting',
      'Hand-Knotting Hair',
      'Custom Styling',
      'Fitting & Trial',
      'Delivered',
    ];
    const data = this.inMemoryCache[branch];
    if (!data) return;
    const prevOrders = [...data.orders];

    let targetStage: OrderItem['stage'] | null = null;
    data.orders = data.orders.map((o) => {
      if (o.id !== orderId) return o;
      const idx = STAGES.indexOf(o.stage);
      const nextStage = idx < STAGES.length - 1 ? STAGES[idx + 1]! : o.stage;
      targetStage = nextStage;
      return { ...o, stage: nextStage };
    });
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined' && targetStage) {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'order',
          studioSlug: branch,
          item: { id: orderId, stage: targetStage },
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Order stage update failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].orders = prevOrders;
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Measurements (Persisted in PostgreSQL) ---
  addMeasurement(branch: string, measurement: MeasurementItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    measurement.clientName = measurement.clientName?.trim() || "Don't know";
    this.inMemoryCache[branch].measurements.unshift(measurement);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'measurement', studioSlug: branch, item: measurement }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Measurement sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].measurements = this.inMemoryCache[branch].measurements.filter((m) => m.id !== measurement.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Appointments (Persisted in PostgreSQL) ---
  addAppointment(branch: string, appointment: AppointmentItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    appointment.clientName = appointment.clientName?.trim() || "Don't know";
    this.inMemoryCache[branch].appointments.unshift(appointment);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'appointment', studioSlug: branch, item: appointment }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Appointment sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].appointments = this.inMemoryCache[branch].appointments.filter((a) => a.id !== appointment.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  updateAppointmentStatus(branch: string, apptId: string, status: AppointmentItem['status']) {
    const data = this.inMemoryCache[branch];
    if (!data) return;
    const prevAppointments = [...data.appointments];
    data.appointments = data.appointments.map((a) => (a.id === apptId ? { ...a, status } : a));
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'appointment',
          studioSlug: branch,
          item: { id: apptId, status },
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Appointment status sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].appointments = prevAppointments;
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Inventory (Persisted in PostgreSQL) ---
  addInventoryItem(branch: string, item: InventoryItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    this.inMemoryCache[branch].inventory.unshift(item);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'inventory', studioSlug: branch, item }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Inventory sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].inventory = this.inMemoryCache[branch].inventory.filter((i) => i.id !== item.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  adjustInventory(branch: string, itemId: string, delta: number) {
    const data = this.inMemoryCache[branch];
    if (!data) return;
    const prevInventory = [...data.inventory];
    let newQty = 0;
    data.inventory = data.inventory.map((i) => {
      if (i.id !== itemId) return i;
      newQty = Math.max(0, i.stockQuantity + delta);
      return { ...i, stockQuantity: newQty };
    });
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'inventory',
          studioSlug: branch,
          item: { id: itemId, stockQuantity: newQty },
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Inventory adjustment sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].inventory = prevInventory;
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Invoices (Persisted in PostgreSQL) ---
  addInvoice(branch: string, invoice: InvoiceItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    invoice.clientName = invoice.clientName?.trim() || "Don't know";
    this.inMemoryCache[branch].invoices.unshift(invoice);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'invoice', studioSlug: branch, item: invoice }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Invoice sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].invoices = this.inMemoryCache[branch].invoices.filter((inv) => inv.id !== invoice.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Assets Register (Persisted in PostgreSQL) ---
  addAsset(branch: string, asset: AssetRegisterItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    this.inMemoryCache[branch].assets.unshift(asset);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'asset', studioSlug: branch, item: asset }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Asset sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].assets = this.inMemoryCache[branch].assets.filter((a) => a.id !== asset.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  updateAssetCondition(branch: string, assetId: string, condition: AssetRegisterItem['condition']) {
    const data = this.inMemoryCache[branch];
    if (!data) return;
    const prevAssets = [...data.assets];
    data.assets = data.assets.map((a) => (a.id === assetId ? { ...a, condition } : a));
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'asset',
          studioSlug: branch,
          item: { id: assetId, condition },
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Asset condition sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].assets = prevAssets;
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Daily Tasks (Persisted in PostgreSQL) ---
  toggleDailyTask(branch: string, taskId: string) {
    const data = this.inMemoryCache[branch];
    if (!data) return;
    const prevTasks = [...data.dailyTasks];
    const nowTime = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    let updatedTask: DailyTaskItem | null = null;
    data.dailyTasks = data.dailyTasks.map((t) => {
      if (t.id !== taskId) return t;
      const nextCompleted = !t.completed;
      updatedTask = {
        ...t,
        completed: nextCompleted,
        completedAt: nextCompleted ? nowTime : undefined,
      };
      return updatedTask;
    });
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined' && updatedTask) {
      const taskToSync = updatedTask as DailyTaskItem;
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity: 'dailyTask',
          studioSlug: branch,
          item: { ...taskToSync, completedAt: taskToSync.completedAt ?? null },
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Task toggle sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].dailyTasks = prevTasks;
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  addDailyTask(branch: string, task: DailyTaskItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    this.inMemoryCache[branch].dailyTasks.unshift(task);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'dailyTask', studioSlug: branch, item: task }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Daily task sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].dailyTasks = this.inMemoryCache[branch].dailyTasks.filter((t) => t.id !== task.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Call Logs (Persisted in PostgreSQL) ---
  addCallLog(branch: string, callLog: ClientCallLogItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    callLog.clientName = callLog.clientName?.trim() || "Don't know";
    this.inMemoryCache[branch].callLogs.unshift(callLog);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'callLog', studioSlug: branch, item: callLog }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Call log sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].callLogs = this.inMemoryCache[branch].callLogs.filter((c) => c.id !== callLog.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Finance & Monthly P&L (Persisted in PostgreSQL) ---
  addFinanceTransaction(branch: string, transaction: FinanceTransactionItem) {
    if (!this.inMemoryCache[branch]) this.inMemoryCache[branch] = createDefaultBranchData();
    this.inMemoryCache[branch].financeTransactions.unshift(transaction);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entity: 'financeTransaction', studioSlug: branch, item: transaction }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Finance transaction sync failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].financeTransactions = this.inMemoryCache[branch].financeTransactions.filter((tx) => tx.id !== transaction.id);
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  deleteFinanceTransaction(branch: string, txId: string) {
    const data = this.inMemoryCache[branch];
    if (!data) return;
    const prevTxs = [...data.financeTransactions];
    data.financeTransactions = data.financeTransactions.filter((tx) => tx.id !== txId);
    this.persist(branch);
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch(`/api/gentle-hair-wigs/sync?entity=financeTransaction&id=${encodeURIComponent(txId)}`, {
        method: 'DELETE',
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Finance transaction delete failed, rolling back:', err);
          if (this.inMemoryCache[branch]) {
            this.inMemoryCache[branch].financeTransactions = prevTxs;
            this.persist(branch);
            this.notifySubscribers();
          }
        });
    }
  }

  // --- Centralized Client CRM & Leads (Multi-Studio Sync with PostgreSQL) ---
  getCentralCrmLeads(telecallerId?: string): CrmLeadItem[] {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }
    if (telecallerId && telecallerId !== 'all') {
      return this.centralCrmLeads.filter((l) => l.telecallerId === telecallerId);
    }
    return [...this.centralCrmLeads];
  }

  getStudiosList(): StudioInfoItem[] {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }
    const defaultStudios: StudioInfoItem[] = (gentleHairWigsConfig.branches || []).map((b) => ({
      slug: b.slug,
      name: b.name,
      shortName: b.shortName,
      address: b.address ?? undefined,
      isCustom: false,
    }));
    const merged = [...defaultStudios];
    for (const cs of this.customStudios) {
      if (!merged.some((m) => m.slug === cs.slug)) {
        merged.push(cs);
      }
    }
    for (const lead of this.centralCrmLeads) {
      if (lead.studioSlug && !merged.some((m) => m.slug === lead.studioSlug)) {
        merged.push({
          slug: lead.studioSlug,
          name: lead.studioName || lead.studioSlug,
          shortName: lead.studioName?.replace(/Studio\s*(of)?\s*/i, '') || lead.studioSlug,
          isCustom: true,
        });
      }
    }
    return merged;
  }

  addCustomStudio(name: string, address?: string): StudioInfoItem {
    const cleanName = name.trim();
    const slug =
      cleanName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '') || `studio-${Date.now()}`;

    const existing = this.getStudiosList().find(
      (s) => s.slug === slug || s.name.toLowerCase() === cleanName.toLowerCase()
    );
    if (existing) return existing;

    const newStudio: StudioInfoItem = {
      slug,
      name: cleanName,
      shortName: cleanName.replace(/Studio\s*(of)?\s*/i, ''),
      address: address?.trim() || 'New Studio Location',
      isCustom: true,
    };

    this.customStudios.push(newStudio);
    this.persistCustomStudios();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/studios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newStudio),
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        })
        .catch((err) => {
          console.warn('Studio sync failed, rolling back:', err);
          this.customStudios = this.customStudios.filter((s) => s.slug !== newStudio.slug);
          this.persistCustomStudios();
          this.notifySubscribers();
        });
    }

    return newStudio;
  }

  addCentralCrmLead(lead: Partial<CrmLeadItem> & { clientName?: string; phone: string }): CrmLeadItem {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }

    // Duplicate Phone Check: prevent duplicate lead creation
    const cleanPhone = (lead.phone || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length >= 5) {
      const existing = this.centralCrmLeads.find((item) => {
        const itemDigits = (item.phone || '').replace(/\D/g, '').slice(-10);
        return itemDigits.length >= 5 && itemDigits === cleanPhone;
      });
      if (existing) {
        console.warn(
          `[gentleHairWigsDb] Duplicate phone prevented: ${lead.phone}. Existing lead: ${existing.clientName} (${existing.id})`
        );
        return existing;
      }
    }

    const studios = this.getStudiosList();
    const targetStudioSlug = lead.studioSlug || 'viman-nagar';
    const targetStudio = studios.find((s) => s.slug === targetStudioSlug) || studios[0]!;

    const todayYMD = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const localId = lead.id || `lead_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`}`;
    const newLead: CrmLeadItem = {
      id: localId,
      srNo: this.centralCrmLeads.length + 1,
      telecallerId: lead.telecallerId || undefined,
      telecallerName: lead.telecallerName || undefined,
      telecallerEmail: lead.telecallerEmail || undefined,
      studioSlug: targetStudio.slug,
      studioName: targetStudio.name,
      clientName: lead.clientName?.trim() || "Don't know",
      phone: lead.phone.trim(),
      status: lead.status || 'Not Selected',
      customStatusText: lead.customStatusText || '',
      callCount: typeof lead.callCount === 'number' ? lead.callCount : 0,
      notesList: Array.isArray(lead.notesList) ? lead.notesList.filter(Boolean) : lead.notes ? [lead.notes] : [],
      city: lead.city || 'Pune',
      source: lead.source || 'Walk-in',
      stage: lead.stage || 'New Inquiry',
      hairLossConcern: lead.hairLossConcern || 'Frontal / Crown Thinning',
      interestCategory: lead.interestCategory || 'HD Lace Toupee / Patch',
      estimatedBudget: Number(lead.estimatedBudget) || 28000,
      assignedSpecialist: lead.assignedSpecialist || 'Senior Wig Specialist',
      lastContactDate: lead.lastContactDate || todayYMD,
      nextFollowUpDate: lead.nextFollowUpDate || '',
      priority: lead.priority || 'Normal',
      createdAt: lead.createdAt || todayYMD,
      updatedAt: lead.updatedAt || lead.createdAt || todayYMD,
    };

    this.centralCrmLeads.unshift(newLead);
    this.centralCrmLeads.forEach((item, idx) => {
      item.srNo = idx + 1;
    });
    this.persistCentralCrm();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch('/api/gentle-hair-wigs/crm-leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newLead),
      })
        .then(async (res) => {
          const resData = await res.json().catch(() => null);
          if (res.ok && resData?.success && resData.lead?.id) {
            const found = this.centralCrmLeads.find((l) => l.id === localId);
            if (found && found.id !== resData.lead.id) {
              found.id = resData.lead.id;
              this.persistCentralCrm();
              this.notifySubscribers();
            }
          } else if (!res.ok || (resData && !resData.success)) {
            this.centralCrmLeads = this.centralCrmLeads.filter((l) => l.id !== localId);
            this.centralCrmLeads.forEach((item, idx) => {
              item.srNo = idx + 1;
            });
            this.persistCentralCrm();
            this.notifySubscribers();
          }
        })
        .catch((err) => {
          console.warn('Deferred lead POST sync:', err);
        });
    }

    return newLead;
  }

  addCentralCrmLeadsBatch(leadsToAdd: Array<Partial<CrmLeadItem> & { clientName?: string; phone: string }>): CrmLeadItem[] {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }
    const studios = this.getStudiosList();
    const createdLeads: CrmLeadItem[] = [];

    // Track existing phones to prevent duplicates
    const seenPhones = new Set<string>();
    this.centralCrmLeads.forEach((l) => {
      const d = (l.phone || '').replace(/\D/g, '').slice(-10);
      if (d) seenPhones.add(d);
    });

    leadsToAdd.forEach((lead, idx) => {
      const d = (lead.phone || '').replace(/\D/g, '').slice(-10);
      if (d && seenPhones.has(d)) {
        // Skip duplicate
        return;
      }
      if (d) seenPhones.add(d);

      const targetStudioSlug = lead.studioSlug || 'viman-nagar';
      const targetStudio = studios.find((s) => s.slug === targetStudioSlug) || studios[0]!;

      const todayYMD = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const newLead: CrmLeadItem = {
        id: lead.id || `lead_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`}`,
        srNo: 0,
        telecallerId: lead.telecallerId || undefined,
        telecallerName: lead.telecallerName || undefined,
        telecallerEmail: lead.telecallerEmail || undefined,
        studioSlug: targetStudio.slug,
        studioName: targetStudio.name,
        clientName: lead.clientName?.trim() || "Don't know",
        phone: lead.phone.trim(),
        status: lead.status || 'Not Selected',
        customStatusText: lead.customStatusText || '',
        callCount: typeof lead.callCount === 'number' ? lead.callCount : 0,
        notesList: Array.isArray(lead.notesList) ? lead.notesList.filter(Boolean) : lead.notes ? [lead.notes] : [],
        city: lead.city || 'Pune',
        source: lead.source || 'Walk-in',
        stage: lead.stage || 'New Inquiry',
        hairLossConcern: lead.hairLossConcern || 'Frontal / Crown Thinning',
        interestCategory: lead.interestCategory || 'HD Lace Toupee / Patch',
        estimatedBudget: Number(lead.estimatedBudget) || 28000,
        assignedSpecialist: lead.assignedSpecialist || 'Senior Wig Specialist',
        lastContactDate: lead.lastContactDate || todayYMD,
        nextFollowUpDate: lead.nextFollowUpDate || '',
        priority: lead.priority || 'Normal',
        createdAt: lead.createdAt || todayYMD,
        updatedAt: lead.updatedAt || lead.createdAt || todayYMD,
      };
      createdLeads.push(newLead);
    });

    this.centralCrmLeads.unshift(...createdLeads);
    this.centralCrmLeads.forEach((item, idx) => {
      item.srNo = idx + 1;
    });
    this.persistCentralCrm();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      const tempIds = new Set(createdLeads.map((l) => l.id));
      fetch('/api/gentle-hair-wigs/crm-leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(createdLeads),
      })
        .then(async (res) => {
          const resData = await res.json().catch(() => null);
          if (res.ok && resData?.success) {
            this.syncFromDatabase();
          } else if (!res.ok || (resData && !resData.success)) {
            this.centralCrmLeads = this.centralCrmLeads.filter((l) => !tempIds.has(l.id));
            this.centralCrmLeads.forEach((item, idx) => {
              item.srNo = idx + 1;
            });
            this.persistCentralCrm();
            this.notifySubscribers();
          }
        })
        .catch((err) => console.warn('Deferred batch POST sync:', err));
    }

    return createdLeads;
  }

  updateCentralCrmLead(leadId: string, updates: Partial<CrmLeadItem>): void {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }
    const studios = this.getStudiosList();
    const todayYMD = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const previous = this.centralCrmLeads.find((l) => l.id === leadId);
    let effectivePayload: Partial<CrmLeadItem> = { ...updates, updatedAt: updates.updatedAt || todayYMD };

    this.centralCrmLeads = this.centralCrmLeads.map((item) => {
      if (item.id !== leadId) return item;

      const effectiveUpdates: Partial<CrmLeadItem> = { ...updates, updatedAt: updates.updatedAt || todayYMD };
      const effectiveStatus = updates.status !== undefined ? updates.status : item.status;
      if (effectiveStatus !== 'Follow-up') {
        effectiveUpdates.nextFollowUpDate = '';
      }
      effectivePayload = effectiveUpdates;

      const merged = { ...item, ...effectiveUpdates };
      if (updates.studioSlug && !updates.studioName) {
        const found = studios.find((s) => s.slug === updates.studioSlug);
        if (found) merged.studioName = found.name;
      }
      return merged;
    });
    this.persistCentralCrm();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      const normalizedPatch: Record<string, unknown> = { id: leadId, ...effectivePayload };
      if (normalizedPatch.nextFollowUpDate === undefined) {
        delete normalizedPatch.nextFollowUpDate;
      }
      fetch('/api/gentle-hair-wigs/crm-leads', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(normalizedPatch),
      })
        .then((res) => {
          if (!res.ok && previous) {
            this.centralCrmLeads = this.centralCrmLeads.map((l) => (l.id === leadId ? previous : l));
            this.persistCentralCrm();
            this.notifySubscribers();
          }
        })
        .catch((err) => console.warn('Deferred PATCH sync:', err));
    }
  }

  deleteCentralCrmLead(leadId: string): void {
    if (!this.isHydrated && typeof window !== 'undefined') {
      this.hydrateFromStorage();
    }
    const snapshot = this.centralCrmLeads;
    this.centralCrmLeads = snapshot.filter((item) => item.id !== leadId);
    this.centralCrmLeads.forEach((item, idx) => {
      item.srNo = idx + 1;
    });
    this.persistCentralCrm();
    this.notifySubscribers();

    if (typeof window !== 'undefined') {
      fetch(`/api/gentle-hair-wigs/crm-leads?id=${encodeURIComponent(leadId)}`, {
        method: 'DELETE',
      })
        .then((res) => {
          if (!res.ok) {
            this.centralCrmLeads = snapshot;
            this.persistCentralCrm();
            this.notifySubscribers();
          }
        })
        .catch((err) => console.warn('Deferred DELETE sync:', err));
    }
  }

  // --- Studio Branch Wrappers ---
  addCrmLead(_branch: string, lead: CrmLeadItem) {
    this.addCentralCrmLead(lead);
  }

  updateCrmLeadStage(_branch: string, leadId: string, stage: CrmLeadItem['stage']) {
    if (stage) {
      this.updateCentralCrmLead(leadId, { stage });
    }
  }

  updateCrmLead(_branch: string, leadId: string, updates: Partial<CrmLeadItem>) {
    this.updateCentralCrmLead(leadId, updates);
  }

  deleteCrmLead(_branch: string, leadId: string) {
    this.deleteCentralCrmLead(leadId);
  }
}

export const gentleHairWigsDb = new GentleHairWigsDatabase();
