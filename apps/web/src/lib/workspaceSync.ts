/**
 * Generic workspace synchronization client for multi-tenant business modules.
 * Connects zero-latency in-memory caching and browser localStorage with authoritative PostgreSQL persistence.
 * Hardened for offline resiliency, internet reconnect auto-recovery, and mobile app lifecycle visibility.
 */
export class WorkspaceSyncClient<T extends Record<string, any>> {
  private inMemoryCache: T;
  private initialData: T;
  private storageKey: string;
  private businessSlug: string;
  private section: string;
  private isPushing = false;
  private pendingPush = false;
  private isDirty = false;
  private lastUpdatedAt: string | null = null;
  private isDestroyed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private readonly maxAutoRetries = 5;
  private subscribers: Array<() => void> = [];
  private onlineHandler?: (() => void) | undefined;
  private visibilityHandler?: (() => void) | undefined;
  private hasTriggeredInitialSync = false;

  constructor(businessSlug: string, storageKey: string, initialData: T, section: string = 'main') {
    this.businessSlug = businessSlug;
    this.storageKey = storageKey;
    this.section = section;
    this.initialData = { ...initialData };
    this.inMemoryCache = { ...initialData };
    this.hydrateFromStorage();
  }

  private ensureLifecycleListeners() {
    if (typeof window === 'undefined' || this.onlineHandler) return;
    // Lifecycle Listener 1: Sequence push BEFORE pull on reconnect so offline edits are never clobbered (B74)
    this.onlineHandler = () => {
      if (this.subscribers.length === 0) return;
      void (async () => {
        if (this.isDirty || this.pendingPush) {
          await this.pushToRemote();
        }
        await this.syncFromRemote();
      })();
    };
    window.addEventListener('online', this.onlineHandler);

    // Lifecycle Listener 2: Mobile / Browser Visibility Recovery
    this.visibilityHandler = () => {
      if (
        this.subscribers.length > 0 &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        void this.syncFromRemote();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityHandler);
  }

  private detachLifecycleListeners() {
    if (typeof window === 'undefined') return;
    if (this.onlineHandler) {
      window.removeEventListener('online', this.onlineHandler);
      this.onlineHandler = undefined;
    }
    if (this.visibilityHandler) {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = undefined;
    }
  }

  /**
   * Subscribes a listener (e.g. React component refresh callback)
   * to cache updates from remote PostgreSQL hydration.
   */
  subscribe(callback: () => void): () => void {
    this.subscribers.push(callback);
    if (typeof window !== 'undefined' && !this.isDestroyed) {
      this.ensureLifecycleListeners();
      if (!this.hasTriggeredInitialSync) {
        this.hasTriggeredInitialSync = true;
        void this.syncFromRemote();
      }
    }
    return () => {
      this.subscribers = this.subscribers.filter((cb) => cb !== callback);
      if (this.subscribers.length === 0) {
        this.detachLifecycleListeners();
        this.hasTriggeredInitialSync = false;
      }
    };
  }

  private notify() {
    this.subscribers.forEach((cb) => {
      try {
        cb();
      } catch {
        // Safe callback execution
      }
    });
  }

  private hydrateFromStorage() {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (raw) {
        this.inMemoryCache = JSON.parse(raw);
      }
    } catch {
      // Storage fallback
    }
  }

  private persistLocal() {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(this.inMemoryCache));
    } catch {
      // Ignore write errors
    }
  }

  /**
   * Pulls authoritative workspace data from PostgreSQL API.
   * Merges remote data into cache, or seeds PostgreSQL if remote is empty.
   */
  async syncFromRemote(): Promise<void> {
    if (typeof window === 'undefined' || this.isDestroyed) return;
    // Never overwrite unsaved local offline edits (B74)
    if (this.isDirty || this.isPushing || this.pendingPush) return;
    try {
      const res = await fetch(`/api/business/${this.businessSlug}/sync?section=${encodeURIComponent(this.section)}`, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      });
      if (this.isDestroyed || this.isDirty || this.isPushing || this.pendingPush) return;
      if (res.ok) {
        const json = await res.json();
        if (this.isDestroyed || this.isDirty || this.isPushing || this.pendingPush) return;
        if (json.success) {
          if (typeof json.updatedAt === 'string') {
            this.lastUpdatedAt = json.updatedAt;
          }
          if (json.data === null || json.data === undefined) {
            // Remote row does not exist yet: seed with current local/initial data (B75)
            const hasLocalData = Object.values(this.inMemoryCache).some(
              (v: any) =>
                (Array.isArray(v) && v.length > 0) ||
                (v && typeof v === 'object' && Object.keys(v).length > 0)
            );
            if (hasLocalData) {
              await this.pushToRemote();
            }
            return;
          }

          // Remote row exists authoritatively — replace cache cleanly so remotely deleted items don't resurrect (B75)
          const remoteData = json.data as Partial<T>;
          this.inMemoryCache = { ...this.initialData, ...remoteData } as T;
          this.persistLocal();
          this.notify();
        }
      }
    } catch {
      // Offline fallback: keep local inMemoryCache safely intact
    }
  }

  /**
   * Pushes current workspace snapshot to PostgreSQL with bounded retry queue.
   */
  async pushToRemote(): Promise<void> {
    if (typeof window === 'undefined' || this.isDestroyed) return;
    if (this.isPushing) {
      this.pendingPush = true;
      return;
    }

    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    this.isPushing = true;
    let shouldRetry = false;
    try {
      const bodyPayload: Record<string, unknown> = {
        section: this.section,
        data: this.inMemoryCache,
      };
      if (this.lastUpdatedAt) {
        bodyPayload.expectedUpdatedAt = this.lastUpdatedAt;
      }
      const res = await fetch(`/api/business/${this.businessSlug}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      });

      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json && typeof json.updatedAt === 'string') {
          this.lastUpdatedAt = json.updatedAt;
        }
        this.retryAttempt = 0;
        if (!this.pendingPush) {
          this.isDirty = false;
        }
      } else if (res.status === 409) {
        // Optimistic concurrency conflict: clear stale dirty state and pull latest server snapshot
        // so syncFromRemote() does not stay permanently deadlocked (B74/B75).
        this.retryAttempt = 0;
        if (!this.pendingPush) {
          this.isDirty = false;
        }
        const json = await res.json().catch(() => null);
        if (json && typeof json.serverUpdatedAt === 'string') {
          this.lastUpdatedAt = json.serverUpdatedAt;
        }
        if (!this.isDestroyed && !this.pendingPush) {
          queueMicrotask(() => {
            if (!this.isDestroyed && !this.isDirty) {
              void this.syncFromRemote();
            }
          });
        }
      } else {
        // Retry only on transient server/rate-limit/timeout statuses, never on 400/401/403/404
        const isTransient = res.status >= 500 || res.status === 408 || res.status === 429;
        if (isTransient) {
          shouldRetry = true;
        } else {
          this.retryAttempt = 0;
        }
      }
    } catch {
      // Offline / network drop: saved in localStorage, retry with backoff up to limit
      shouldRetry = true;
    } finally {
      this.isPushing = false;
      if (!this.isDestroyed) {
        if (this.pendingPush) {
          this.pendingPush = false;
          this.retryAttempt = 0;
          void this.pushToRemote();
        } else if (shouldRetry && this.retryAttempt < this.maxAutoRetries) {
          const delayMs = Math.min(30000, 3000 * Math.pow(2, this.retryAttempt));
          this.retryAttempt += 1;
          this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            void this.pushToRemote();
          }, delayMs);
        }
      }
    }
  }

  getData(): T {
    return this.inMemoryCache;
  }

  setData(updater: (prev: T) => T | void) {
    if (this.isDestroyed) return;
    this.retryAttempt = 0;
    this.isDirty = true;
    const updated = updater(this.inMemoryCache);
    if (updated !== undefined) {
      this.inMemoryCache = updated;
    }
    this.persistLocal();
    this.notify();
    void this.pushToRemote();
  }

  destroy() {
    this.isDestroyed = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (typeof window !== 'undefined') {
      if (this.onlineHandler) window.removeEventListener('online', this.onlineHandler);
      if (this.visibilityHandler) document.removeEventListener('visibilitychange', this.visibilityHandler);
    }
    this.subscribers = [];
  }
}
