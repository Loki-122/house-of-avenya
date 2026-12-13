export const WISHLIST_STORAGE_KEY = 'avenya.wishlist.v1';

const WISHLIST_REVISION_STORAGE_KEY = 'avenya.wishlist.v1.revision';

export const WISHLIST_GUEST_LOCK_NAME = 'avenya:wishlist:guest-mutations';

export type WishlistLock = {
  request<T>(callback: () => Promise<T>): Promise<T>;
};

export type WishlistDbError = {
  code?: string;
  message?: string;
  details?: string;
  constraint?: string;
};

export type WishlistStore = {
  list(userId: string): Promise<string[]>;
  insert(userId: string, productId: string): Promise<{ error: WishlistDbError | null }>;
  remove(userId: string, productId: string): Promise<{ error: WishlistDbError | null }>;
  clear(userId: string): Promise<{ error: WishlistDbError | null }>;
};

export type WishlistStorage = {
  get(): string[];
  set(ids: string[]): void;
  clear(): void;
  getRevision?(): number;
};

export type WishlistEngineOptions = {
  store: WishlistStore;
  storage: WishlistStorage;
  onIdsChange: (ids: string[]) => void;
  onHydratedChange?: (hydrated: boolean) => void;
  getSession?: () => Promise<string | null>;
  lock?: WishlistLock | null;
  wait?: (ms: number) => Promise<void>;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
  maxSyncAttempts?: number;
  maxReconcileAttempts?: number;
  baseDelayMs?: number;
};

type SyncResult = {
  ok: boolean;
  retryable: boolean;
  stale: boolean;
};

const defaultWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const defaultSchedule = (callback: () => void, delayMs: number) => setTimeout(callback, delayMs);
const defaultCancel = (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>);

function unique(ids: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function addId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

function removeId(ids: string[], id: string): string[] {
  return ids.filter((current) => current !== id);
}

function toDbError(error: unknown): WishlistDbError {
  if (typeof error === 'object' && error !== null) {
    return error as WishlistDbError;
  }
  return { message: String(error) };
}

const WISHLIST_UNIQUE_CONSTRAINT = 'wishlist_user_id_product_id_key';

function hasWishlistUniqueConstraint(value: string): boolean {
  const lower = value.toLowerCase();
  let index = lower.indexOf(WISHLIST_UNIQUE_CONSTRAINT);
  while (index !== -1) {
    const before = lower[index - 1] ?? '';
    const after = lower[index + WISHLIST_UNIQUE_CONSTRAINT.length] ?? '';
    if (!/[a-z0-9_]/.test(before) && !/[a-z0-9_]/.test(after)) return true;
    index = lower.indexOf(WISHLIST_UNIQUE_CONSTRAINT, index + WISHLIST_UNIQUE_CONSTRAINT.length);
  }
  return false;
}

export function isDuplicateWishlistError(error: unknown): boolean {
  const dbError = toDbError(error);
  if (dbError.code !== '23505') return false;
  return [dbError.constraint, dbError.message, dbError.details].some(
    (value) => typeof value === 'string' && hasWishlistUniqueConstraint(value),
  );
}

export function isTransientWishlistError(error: unknown): boolean {
  const dbError = toDbError(error);
  const code = dbError.code ?? '';
  const message = (dbError.message ?? '').toLowerCase();
  return (
    code === '40P01' ||
    code === '40001' ||
    code === '08006' ||
    code === '08003' ||
    code === '57014' ||
    message.includes('deadlock') ||
    message.includes('serialization failure') ||
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('timeout') ||
    message.includes('timed out') ||
    message.includes('connection') ||
    message.includes('socket')
  );
}

export class WishlistSyncEngine {
  private readonly store: WishlistStore;

  private readonly storage: WishlistStorage;

  private readonly onIdsChange: (ids: string[]) => void;

  private readonly onHydratedChange?: (hydrated: boolean) => void;

  private readonly getSession?: () => Promise<string | null>;

  private readonly lock?: WishlistLock | null;

  private readonly wait: (ms: number) => Promise<void>;

  private readonly schedule: (callback: () => void, delayMs: number) => unknown;

  private readonly cancel: (handle: unknown) => void;

  private readonly maxSyncAttempts: number;

  private readonly maxReconcileAttempts: number;

  private readonly baseDelayMs: number;

  private active = true;

  private initialized = false;

  private ids: string[] = [];

  private userId: string | null = null;

  private authGeneration = 0;

  private mutationVersion = 0;

  private hydrated = false;

  private syncTimer: unknown = null;

  private syncInFlight = false;

  private syncPending = false;

  private syncAttempts = 0;

  private reconcileTimer: unknown = null;

  private reconcileInFlight = false;

  private reconcilePending = false;

  private reconcileAttempts = 0;

  private reconcilePromise: Promise<void> | null = null;

  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(options: WishlistEngineOptions) {
    this.store = options.store;
    this.storage = options.storage;
    this.onIdsChange = options.onIdsChange;
    this.onHydratedChange = options.onHydratedChange;
    this.getSession = options.getSession;
    this.lock = options.lock;
    this.wait = options.wait ?? defaultWait;
    this.schedule = options.schedule ?? defaultSchedule;
    this.cancel = options.cancel ?? defaultCancel;
    this.maxSyncAttempts = options.maxSyncAttempts ?? 3;
    this.maxReconcileAttempts = options.maxReconcileAttempts ?? 5;
    this.baseDelayMs = options.baseDelayMs ?? 25;
  }

  async start(): Promise<void> {
    if (!this.getSession) {
      this.initialize(null);
      return;
    }

    let userId: string | null = null;
    try {
      userId = await this.getSession();
    } catch {
      userId = null;
    }

    if (!this.active) return;
    this.initialize(userId);
  }

  initialize(userId: string | null): void {
    if (!this.active) return;
    const normalized = userId ?? null;
    if (this.initialized && this.userId === normalized) return;
    this.initialized = true;
    this.applyIdentity(normalized);
  }

  handleIdentityChange(userId: string | null): void {
    if (!this.active) return;
    const normalized = userId ?? null;
    if (this.initialized && this.userId === normalized) return;
    this.initialized = true;
    this.applyIdentity(normalized);
  }

  handleStorageChange(): void {
    if (!this.active || this.userId !== null) return;
    this.setIds(this.storage.get());
  }

  retryPending(): void {
    if (!this.active || this.userId === null) return;
    const userId = this.userId;
    const generation = this.authGeneration;
    this.syncAttempts = 0;
    this.reconcileAttempts = 0;
    if (this.syncPending || !this.hydrated) {
      this.syncPending = false;
      void this.runSyncAndReconcile(userId, generation);
      return;
    }
    this.scheduleReconcile(userId, generation, 0);
  }

  async toggle(productId: string): Promise<void> {
    this.mutationVersion += 1;
    const userId = this.userId;
    const generation = this.authGeneration;

    await this.enqueueMutation(async () => {
      if (!this.isCurrent(userId, generation)) return;

      if (userId === null) {
        await this.withGuestLock(generation, () => {
          const latest = unique(this.storage.get());
          const next = latest.includes(productId)
            ? removeId(latest, productId)
            : addId(latest, productId);
          this.setIds(next);
          this.storage.set(next);
        });
        return;
      }

      const saved = this.ids.includes(productId);
      let result: { error: WishlistDbError | null };
      try {
        result = saved
          ? await this.store.remove(userId, productId)
          : await this.store.insert(userId, productId);
      } catch (error) {
        this.scheduleReconcile(userId, generation, 0);
        throw error;
      }

      if (!this.isCurrent(userId, generation)) return;

      if (result.error) {
        if (!saved && isDuplicateWishlistError(result.error)) {
          this.setIds(addId(this.ids, productId));
          return;
        }
        this.scheduleReconcile(userId, generation, 0);
        throw new Error(result.error.message ?? 'Wishlist update failed');
      }

      this.setIds(saved ? removeId(this.ids, productId) : addId(this.ids, productId));
    });
  }

  async remove(productId: string): Promise<void> {
    this.mutationVersion += 1;
    const userId = this.userId;
    const generation = this.authGeneration;

    await this.enqueueMutation(async () => {
      if (!this.isCurrent(userId, generation)) return;

      if (userId === null) {
        await this.withGuestLock(generation, () => {
          const latest = unique(this.storage.get());
          const next = removeId(latest, productId);
          this.setIds(next);
          this.storage.set(next);
        });
        return;
      }

      let result: { error: WishlistDbError | null };
      try {
        result = await this.store.remove(userId, productId);
      } catch (error) {
        this.scheduleReconcile(userId, generation, 0);
        throw error;
      }

      if (!this.isCurrent(userId, generation)) return;
      if (result.error) {
        this.scheduleReconcile(userId, generation, 0);
        throw new Error(result.error.message ?? 'Wishlist update failed');
      }

      this.setIds(removeId(this.ids, productId));
    });
  }

  async clear(): Promise<void> {
    this.mutationVersion += 1;
    const userId = this.userId;
    const generation = this.authGeneration;

    await this.enqueueMutation(async () => {
      if (!this.isCurrent(userId, generation)) return;

      if (userId === null) {
        await this.withGuestLock(generation, () => {
          this.storage.clear();
          this.setIds([]);
        });
        return;
      }

      let result: { error: WishlistDbError | null };
      try {
        result = await this.store.clear(userId);
      } catch (error) {
        this.scheduleReconcile(userId, generation, 0);
        throw error;
      }

      if (!this.isCurrent(userId, generation)) return;
      if (result.error) {
        this.scheduleReconcile(userId, generation, 0);
        throw new Error(result.error.message ?? 'Wishlist update failed');
      }

      this.setIds([]);
    });
  }

  async refresh(): Promise<void> {
    const userId = this.userId;
    const generation = this.authGeneration;
    if (userId === null) {
      this.setIds(this.storage.get());
      return;
    }
    await this.runReconcile(userId, generation, true);
  }

  destroy(): void {
    this.active = false;
    this.cancelSync();
    this.cancelReconcile();
  }

  private async withGuestLock<T>(generation: number, operation: () => Promise<T> | T): Promise<T> {
    if (!this.lock) {
      throw new Error('Guest wishlist mutations require the Web Locks API.');
    }

    return this.lock.request(async () => {
      if (!this.isCurrent(null, generation)) return undefined as T;
      return operation();
    });
  }

  private async enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.mutationQueue;
    let release!: () => void;
    const queued = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.mutationQueue = queued;

    await previous;

    try {
      return await operation();
    } finally {
      release();
      if (this.mutationQueue === queued) {
        this.mutationQueue = Promise.resolve();
      }
    }
  }

  private applyIdentity(userId: string | null): void {
    const previousUserId = this.userId;
    const changed = previousUserId !== userId;

    this.authGeneration += 1;
    this.userId = userId;
    this.cancelSync();
    this.cancelReconcile();
    this.syncPending = false;
    this.syncAttempts = 0;
    this.reconcilePending = false;
    this.reconcileAttempts = 0;

    if (userId !== null) {
      this.setIds(this.storage.get());
      this.setHydrated(false);
      const generation = this.authGeneration;
      queueMicrotask(() => {
        if (!this.isCurrent(userId, generation)) return;
        void this.runSyncAndReconcile(userId, generation);
      });
      return;
    }

    if (changed && previousUserId !== null && this.hydrated) {
      this.storage.set(this.ids);
    }
    this.setIds(this.storage.get());
    this.setHydrated(true);
  }

  private async runSyncAndReconcile(userId: string, generation: number): Promise<void> {
    if (!this.isCurrent(userId, generation)) return;
    if (this.syncInFlight) {
      this.syncPending = true;
      return;
    }

    this.syncInFlight = true;
    try {
      let result: SyncResult;
      try {
        result = await this.syncGuestWishlist(userId, generation);
      } catch {
        if (!this.isCurrent(userId, generation)) return;
        this.syncPending = true;
        this.setHydrated(true);
        return;
      }

      if (!this.isCurrent(userId, generation)) return;

      if (result.ok) {
        this.syncPending = false;
        this.syncAttempts = 0;
        this.scheduleReconcile(userId, generation, 0);
        return;
      }

      if (result.stale) return;

      if (result.retryable && this.syncAttempts < this.maxSyncAttempts) {
        this.syncAttempts += 1;
        this.syncPending = true;
        this.scheduleSyncRetry(userId, generation);
        return;
      }

      this.syncPending = result.retryable;
      this.setHydrated(true);
    } finally {
      if (this.isCurrent(userId, generation)) {
        this.syncInFlight = false;
      }
    }
  }

  private async syncGuestWishlist(userId: string, generation: number): Promise<SyncResult> {
    const revisionAtStart = this.storage.getRevision?.() ?? 0;
    const snapshot = unique(this.storage.get());
    if (this.storage.getRevision && this.storage.getRevision() !== revisionAtStart) {
      return { ok: false, retryable: true, stale: false };
    }
    if (snapshot.length === 0) {
      return { ok: true, retryable: false, stale: false };
    }

    const confirmed = new Set<string>();

    for (const productId of snapshot) {
      if (!this.isCurrent(userId, generation)) {
        return { ok: false, retryable: false, stale: true };
      }

      const result = await this.insertGuestItem(userId, productId, generation);
      if (!this.isCurrent(userId, generation)) {
        return { ok: false, retryable: false, stale: true };
      }

      if (result.confirmed) {
        confirmed.add(productId);
        continue;
      }

      const cleaned = await this.removeConfirmed(confirmed, revisionAtStart, userId, generation);
      return { ok: false, retryable: result.retryable || !cleaned, stale: false };
    }

    const cleaned = await this.removeConfirmed(confirmed, revisionAtStart, userId, generation);
    return { ok: cleaned, retryable: !cleaned, stale: false };
  }

  private async insertGuestItem(
    userId: string,
    productId: string,
    generation: number,
  ): Promise<{ confirmed: boolean; retryable: boolean }> {
    let lastError: WishlistDbError = { message: 'Unknown wishlist error' };

    for (let attempt = 0; attempt < this.maxSyncAttempts; attempt += 1) {
      if (!this.isCurrent(userId, generation)) {
        return { confirmed: false, retryable: false };
      }

      let result: { error: WishlistDbError | null } | undefined;
      try {
        result = await this.store.insert(userId, productId);
      } catch (error) {
        lastError = toDbError(error);
      }

      if (!this.isCurrent(userId, generation)) {
        return { confirmed: false, retryable: false };
      }

      if (result && !result.error) {
        return { confirmed: true, retryable: false };
      }

      if (result?.error) {
        if (isDuplicateWishlistError(result.error)) {
          return { confirmed: true, retryable: false };
        }
        lastError = result.error;
      }

      if (!isTransientWishlistError(lastError)) {
        return { confirmed: false, retryable: false };
      }

      if (attempt < this.maxSyncAttempts - 1) {
        await this.wait(this.retryDelay(attempt + 1));
      }
    }

    return { confirmed: false, retryable: isTransientWishlistError(lastError) };
  }

  private async removeConfirmed(
    confirmed: Set<string>,
    revisionAtStart: number,
    userId: string,
    generation: number,
  ): Promise<boolean> {
    if (confirmed.size === 0) return true;
    if (!this.lock) return false;

    return this.lock.request(async () => {
      if (!this.isCurrent(userId, generation)) return false;

      const getRevision = this.storage.getRevision;
      if (getRevision && getRevision() !== revisionAtStart) {
        return false;
      }

      const current = this.storage.get();
      const remaining = unique(current.filter((id) => !confirmed.has(id)));
      if (remaining.length === 0) {
        this.storage.clear();
        return true;
      }
      if (remaining.length !== current.length) {
        this.storage.set(remaining);
      }
      return true;
    });
  }

  private scheduleSyncRetry(userId: string, generation: number): void {
    if (!this.isCurrent(userId, generation) || this.syncTimer !== null) return;
    this.syncTimer = this.schedule(() => {
      this.syncTimer = null;
      if (!this.isCurrent(userId, generation)) return;
      void this.runSyncAndReconcile(userId, generation);
    }, this.retryDelay(this.syncAttempts));
  }

  private scheduleReconcile(userId: string, generation: number, delayOverride?: number): void {
    if (!this.isCurrent(userId, generation)) return;
    if (this.reconcileInFlight || this.reconcileTimer !== null) {
      this.reconcilePending = true;
      return;
    }

    if (delayOverride === undefined && this.reconcileAttempts >= this.maxReconcileAttempts) {
      this.reconcilePending = true;
      this.setHydrated(true);
      return;
    }

    const delay = delayOverride ?? this.retryDelay(this.reconcileAttempts + 1);
    this.reconcileTimer = this.schedule(() => {
      this.reconcileTimer = null;
      if (!this.isCurrent(userId, generation)) return;
      void this.runReconcile(userId, generation, false);
    }, delay);
  }

  private async runReconcile(userId: string, generation: number, manual: boolean): Promise<void> {
    if (!this.isCurrent(userId, generation)) return;

    if (this.reconcileTimer !== null) {
      this.cancel(this.reconcileTimer);
      this.reconcileTimer = null;
    }

    if (manual) this.reconcileAttempts = 0;

    if (this.reconcileInFlight) {
      this.reconcilePending = true;
      if (this.reconcilePromise) await this.reconcilePromise;
      return;
    }

    this.reconcileInFlight = true;
    const run = (async () => {
      const mutationAtStart = this.mutationVersion;
      let dbIds: string[];

      try {
        dbIds = await this.store.list(userId);
      } catch {
        if (!this.isCurrent(userId, generation)) return;
        this.reconcilePending = true;
        this.reconcileAttempts += 1;
        return;
      }

      if (!this.isCurrent(userId, generation)) return;

      if (this.mutationVersion !== mutationAtStart) {
        this.reconcilePending = true;
        this.reconcileAttempts += 1;
        return;
      }

      this.setIds(dbIds);
      this.reconcileAttempts = 0;
      this.reconcilePending = false;
      this.setHydrated(true);
    })();

    this.reconcilePromise = run;

    try {
      await run;
    } finally {
      const current = this.isCurrent(userId, generation);
      this.reconcileInFlight = false;
      this.reconcilePromise = null;
      if (!current) return;

      if (this.reconcilePending) {
        this.reconcilePending = false;
        this.scheduleReconcile(userId, generation);
        return;
      }

      if (this.reconcileAttempts >= this.maxReconcileAttempts) {
        this.setHydrated(true);
      }
    }
  }

  private retryDelay(attempt: number): number {
    return Math.min(this.baseDelayMs * 2 ** Math.max(0, attempt - 1), 250);
  }

  private cancelSync(): void {
    if (this.syncTimer !== null) {
      this.cancel(this.syncTimer);
      this.syncTimer = null;
    }
    this.syncInFlight = false;
    this.syncPending = false;
  }

  private cancelReconcile(): void {
    if (this.reconcileTimer !== null) {
      this.cancel(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    this.reconcileInFlight = false;
    this.reconcilePending = false;
    this.reconcilePromise = null;
  }

  private setIds(ids: string[]): void {
    const next = unique(ids);
    this.ids = next;
    this.onIdsChange(next);
  }

  private setHydrated(hydrated: boolean): void {
    if (this.hydrated === hydrated) return;
    this.hydrated = hydrated;
    this.onHydratedChange?.(hydrated);
  }

  private isCurrent(userId: string | null, generation: number): boolean {
    return this.active && this.userId === userId && this.authGeneration === generation;
  }
}

export function createBrowserWishlistLock(): WishlistLock | null {
  if (typeof navigator === 'undefined' || !navigator.locks) return null;
  return {
    request: <T>(callback: () => Promise<T>) =>
      navigator.locks.request(WISHLIST_GUEST_LOCK_NAME, callback),
  };
}

export function createBrowserWishlistStorage(): WishlistStorage {
  const readRevision = (): number => {
    if (typeof window === 'undefined') return 0;
    try {
      const raw = window.localStorage.getItem(WISHLIST_REVISION_STORAGE_KEY);
      const parsed = raw === null ? 0 : Number.parseInt(raw, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    } catch {
      return 0;
    }
  };

  const writeRevision = (revision: number): void => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(WISHLIST_REVISION_STORAGE_KEY, String(revision));
    } catch {
      return;
    }
  };

  return {
    get(): string[] {
      if (typeof window === 'undefined') return [];
      try {
        const raw = window.localStorage.getItem(WISHLIST_STORAGE_KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed)
          ? parsed.filter((id): id is string => typeof id === 'string')
          : [];
      } catch {
        return [];
      }
    },
    set(ids: string[]): void {
      if (typeof window === 'undefined') return;
      const revision = readRevision() + 1;
      try {
        writeRevision(revision);
        window.localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(ids));
      } catch {
        return;
      }
    },
    clear(): void {
      if (typeof window === 'undefined') return;
      const revision = readRevision() + 1;
      try {
        writeRevision(revision);
        window.localStorage.removeItem(WISHLIST_STORAGE_KEY);
      } catch {
        return;
      }
    },
    getRevision: readRevision,
  };
}