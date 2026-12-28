import type { StatusItem } from '@/types/chat';

export const STATUS_VIEW_DWELL_MS = 350;
export const STATUS_VIEW_BATCH_SIZE = 100;
const MAX_SESSION_SUBMITTED_IDS = 5000;
const MAX_PENDING_QUEUE_SIZE = 2000;
const BASE_RETRY_DELAY_MS = 2000;
const MAX_RETRY_DELAY_MS = 30_000;

export type StatusViewCountMap = Record<string, number>;
type ViewCountListener = (counts: StatusViewCountMap) => void;
type ViewIncrementListener = (postIds: ReadonlySet<string>) => void;

export interface PersistedStatusViewQueue {
  postIds: string[];
  /** True when a prior flush attempt (including background partial) failed and should retry. */
  retryPending?: boolean;
}

export interface StatusViewPersistenceAdapter {
  load: () => Promise<PersistedStatusViewQueue | string[] | null>;
  save: (snapshot: PersistedStatusViewQueue) => Promise<void>;
}

interface UserViewQueueState {
  userId: string;
  invalidated: boolean;
  coordinators: Set<StatusViewBatchCoordinator>;
  pendingIds: Set<string>;
  inFlightIds: Set<string>;
  retryPending: boolean;
  flushing: boolean;
  activeFlushPromise: Promise<void> | null;
  pendingBackgroundFlush: boolean;
  failureCount: number;
  retryTimer: ReturnType<typeof setTimeout> | null;
  hydrated: boolean;
  hydrationPromise: Promise<void> | null;
  persistence: StatusViewPersistenceAdapter | null;
  persistenceChain: Promise<void>;
  submitBatch: ((postIds: string[]) => Promise<StatusViewCountMap>) | null;
  maxBatchSize: number;
  submittedOverride?: Set<string>;
}

const viewCountListeners = new Set<ViewCountListener>();
const viewIncrementListeners = new Set<ViewIncrementListener>();
const sessionSubmittedByUser = new Map<string, Set<string>>();
const userQueuesByUser = new Map<string, UserViewQueueState>();

function getSessionSubmittedSet(userId: string): Set<string> {
  let set = sessionSubmittedByUser.get(userId);
  if (!set) {
    set = new Set<string>();
    sessionSubmittedByUser.set(userId, set);
  }
  return set;
}

function recordSessionSubmitted(
  state: UserViewQueueState,
  postIds: string[]
): void {
  if (!state.userId || postIds.length === 0) return;
  if (state.submittedOverride) {
    for (const id of postIds) {
      state.submittedOverride.add(id);
    }
    return;
  }
  const set = getSessionSubmittedSet(state.userId);
  for (const id of postIds) {
    if (set.has(id)) continue;
    if (set.size >= MAX_SESSION_SUBMITTED_IDS) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
    set.add(id);
  }
}

function hasSubmitted(state: UserViewQueueState, postId: string): boolean {
  if (!state.userId) return true;
  if (state.submittedOverride) return state.submittedOverride.has(postId);
  return getSessionSubmittedSet(state.userId).has(postId);
}

function trimPendingSet(set: Set<string>): void {
  while (set.size > MAX_PENDING_QUEUE_SIZE) {
    const oldest = set.values().next().value;
    if (!oldest) break;
    set.delete(oldest);
  }
}

function normalizePersistedQueue(
  raw: PersistedStatusViewQueue | string[] | null | undefined
): PersistedStatusViewQueue {
  if (!raw) return { postIds: [], retryPending: false };
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.postIds)
      ? raw.postIds
      : [];
  const seen = new Set<string>();
  const postIds: string[] = [];
  for (const item of list) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      postIds.push(item);
    }
  }
  const retryPending = !Array.isArray(raw) && Boolean(raw.retryPending);
  return { postIds, retryPending };
}

function isAnyAppActive(state: UserViewQueueState): boolean {
  for (const coordinator of state.coordinators) {
    if (coordinator.isAppActive()) return true;
  }
  return false;
}

function isBackgrounded(state: UserViewQueueState): boolean {
  return state.coordinators.size > 0 && !isAnyAppActive(state);
}

function clearRetryTimer(state: UserViewQueueState): void {
  if (state.retryTimer) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
}

function buildPersistedSnapshot(
  state: UserViewQueueState
): PersistedStatusViewQueue {
  const unique = new Set<string>();
  for (const id of state.inFlightIds) {
    if (!hasSubmitted(state, id)) unique.add(id);
  }
  for (const id of state.pendingIds) {
    if (!hasSubmitted(state, id)) unique.add(id);
  }
  return {
    postIds: Array.from(unique),
    retryPending: state.retryPending && unique.size > 0,
  };
}

async function ensureHydrated(state: UserViewQueueState): Promise<void> {
  if (state.hydrated || state.invalidated) return;
  if (!state.hydrationPromise) {
    state.hydrationPromise = (async () => {
      try {
        const raw = state.persistence ? await state.persistence.load() : null;
        if (state.invalidated) return;
        const parsed = normalizePersistedQueue(raw);
        const merged = new Set<string>();
        for (const id of parsed.postIds) {
          if (!hasSubmitted(state, id) && !state.inFlightIds.has(id)) {
            merged.add(id);
          }
        }
        for (const id of state.pendingIds) {
          if (!hasSubmitted(state, id) && !state.inFlightIds.has(id)) {
            merged.add(id);
          }
        }
        trimPendingSet(merged);
        state.pendingIds = merged;
        if (parsed.retryPending && state.pendingIds.size > 0) {
          state.retryPending = true;
        }
      } catch {
        // Non-fatal persistence load failure; keep in-memory queue intact.
      } finally {
        state.hydrated = true;
      }
    })();
  }
  await state.hydrationPromise;
}

function enqueuePersist(state: UserViewQueueState): Promise<void> {
  if (state.invalidated || !state.persistence) return Promise.resolve();
  const adapter = state.persistence;
  state.persistenceChain = state.persistenceChain
    .then(async () => {
      await ensureHydrated(state);
      if (state.invalidated) return;
      await adapter.save(buildPersistedSnapshot(state));
    })
    .catch(() => undefined);
  return state.persistenceChain;
}

function scheduleRetry(state: UserViewQueueState, delayMs: number): void {
  if (
    state.invalidated ||
    state.retryTimer ||
    state.coordinators.size === 0 ||
    !isAnyAppActive(state)
  ) {
    return;
  }
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null;
    if (
      state.invalidated ||
      state.coordinators.size === 0 ||
      !isAnyAppActive(state)
    ) {
      return;
    }
    void flushQueue(state, { allowPartial: false });
  }, delayMs);
}

async function flushQueue(
  state: UserViewQueueState,
  options?: { allowPartial?: boolean }
): Promise<void> {
  const allowPartial = Boolean(options?.allowPartial);
  if (state.invalidated) return;

  if (state.flushing) {
    if (allowPartial) {
      state.pendingBackgroundFlush = true;
    }
    if (state.activeFlushPromise) {
      await state.activeFlushPromise;
    }
    return;
  }

  if (!state.submitBatch) return;

  state.flushing = true;
  const run = (async () => {
    try {
      await ensureHydrated(state);

      while (!state.invalidated) {
        const submit = state.submitBatch;
        if (!submit) break;

        for (const id of Array.from(state.pendingIds)) {
          if (hasSubmitted(state, id) || state.inFlightIds.has(id)) {
            state.pendingIds.delete(id);
          }
        }

        const shouldFlush =
          state.pendingIds.size >= state.maxBatchSize ||
          ((allowPartial ||
            state.pendingBackgroundFlush ||
            state.retryPending) &&
            state.pendingIds.size > 0);

        if (!shouldFlush) {
          if (state.pendingIds.size === 0) {
            state.pendingBackgroundFlush = false;
          }
          break;
        }

        const batch: string[] = [];
        for (const id of state.pendingIds) {
          batch.push(id);
          state.pendingIds.delete(id);
          state.inFlightIds.add(id);
          if (batch.length >= state.maxBatchSize) break;
        }

        if (batch.length === 0) break;

        if (state.pendingIds.size === 0) {
          state.pendingBackgroundFlush = false;
        }

        try {
          const counts = await submit(batch);
          for (const id of batch) {
            state.inFlightIds.delete(id);
          }
          recordSessionSubmitted(state, batch);
          state.failureCount = 0;

          if (
            state.pendingIds.size === 0 ||
            (!allowPartial &&
              !state.pendingBackgroundFlush &&
              !isBackgrounded(state))
          ) {
            state.retryPending = false;
          }
          clearRetryTimer(state);

          await enqueuePersist(state);
          if (!state.invalidated) {
            publishStatusViewCounts(counts);
          }
        } catch {
          const restored = new Set<string>();
          for (const id of batch) {
            state.inFlightIds.delete(id);
            if (!hasSubmitted(state, id)) {
              restored.add(id);
            }
          }
          for (const id of state.pendingIds) {
            if (!hasSubmitted(state, id)) {
              restored.add(id);
            }
          }
          trimPendingSet(restored);
          state.pendingIds = restored;
          state.pendingBackgroundFlush = false;
          state.retryPending = state.pendingIds.size > 0;
          state.failureCount += 1;

          await enqueuePersist(state);

          if (
            !state.invalidated &&
            state.pendingIds.size > 0 &&
            state.coordinators.size > 0 &&
            isAnyAppActive(state)
          ) {
            const delay = Math.min(
              MAX_RETRY_DELAY_MS,
              BASE_RETRY_DELAY_MS * 2 ** Math.min(state.failureCount - 1, 4)
            );
            scheduleRetry(state, delay);
          }
          break;
        }
      }
    } finally {
      state.flushing = false;
      state.activeFlushPromise = null;
    }
  })();

  state.activeFlushPromise = run;
  await run;
}

function getOrCreateUserQueue(
  userId: string,
  maxBatchSize: number,
  persistence?: StatusViewPersistenceAdapter,
  submittedOverride?: Set<string>
): UserViewQueueState {
  let state = userQueuesByUser.get(userId);
  if (!state || state.invalidated) {
    state = {
      userId,
      invalidated: false,
      coordinators: new Set(),
      pendingIds: new Set(),
      inFlightIds: new Set(),
      retryPending: false,
      flushing: false,
      activeFlushPromise: null,
      pendingBackgroundFlush: false,
      failureCount: 0,
      retryTimer: null,
      hydrated: !persistence,
      hydrationPromise: null,
      persistence: persistence ?? null,
      persistenceChain: Promise.resolve(),
      submitBatch: null,
      maxBatchSize,
      submittedOverride,
    };
    userQueuesByUser.set(userId, state);
  } else {
    state.maxBatchSize = maxBatchSize;
    if (submittedOverride) {
      state.submittedOverride = submittedOverride;
    }
    if (persistence && !state.persistence) {
      state.persistence = persistence;
      state.hydrated = false;
      state.hydrationPromise = null;
    }
  }
  return state;
}

export function subscribeStatusViewCounts(
  listener: ViewCountListener
): () => void {
  viewCountListeners.add(listener);
  return () => {
    viewCountListeners.delete(listener);
  };
}

export function publishStatusViewCounts(counts: StatusViewCountMap): void {
  if (Object.keys(counts).length === 0) return;
  for (const listener of viewCountListeners) {
    listener(counts);
  }
}

const COMPACT_COUNT_UNITS = [
  { threshold: 1_000_000_000, suffix: 'B' },
  { threshold: 1_000_000, suffix: 'M' },
  { threshold: 1_000, suffix: 'K' },
] as const;

/**
 * Formats integer counts compactly (e.g. 999 -> "999", 1000 -> "1K",
 * 1200 -> "1.2K", 1999 -> "2K", 1000000 -> "1M") without trailing ".0" or unit overflow.
 */
export function formatCompactCount(rawCount: number | null | undefined): string {
  if (
    typeof rawCount !== 'number' ||
    !Number.isFinite(rawCount) ||
    rawCount <= 0
  ) {
    return '0';
  }
  const count = Math.floor(rawCount);
  if (count < 1_000) return String(count);

  for (let i = 0; i < COMPACT_COUNT_UNITS.length; i += 1) {
    const unit = COMPACT_COUNT_UNITS[i];
    if (count >= unit.threshold) {
      const scaled = Math.round((count / unit.threshold) * 10) / 10;
      if (scaled >= 1_000 && i > 0) {
        return `1${COMPACT_COUNT_UNITS[i - 1].suffix}`;
      }
      return `${scaled % 1 === 0 ? scaled.toFixed(0) : scaled.toFixed(1)}${unit.suffix}`;
    }
  }
  return String(count);
}

/**
 * Normalizes possible response payload shapes from `POST /statuses/views/batch`
 * into a `{ [postId]: viewCount }` dictionary without assuming one strict wrapper.
 */
export function normalizeBatchViewResponse(
  payload: unknown
): StatusViewCountMap {
  const result: StatusViewCountMap = {};
  if (!payload || typeof payload !== 'object') return result;

  const root =
    'data' in payload &&
    (payload as { data?: unknown }).data &&
    typeof (payload as { data?: unknown }).data === 'object'
      ? ((payload as { data: unknown }).data as Record<string, unknown>)
      : (payload as Record<string, unknown>);

  const assignMap = (candidate: unknown) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return;
    }
    for (const [key, val] of Object.entries(candidate)) {
      if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        result[key] = Math.floor(val);
      }
    }
  };

  const assignList = (candidate: unknown) => {
    if (!Array.isArray(candidate)) return;
    for (const row of candidate) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      const id =
        typeof rec.postId === 'string'
          ? rec.postId
          : typeof rec.statusId === 'string'
            ? rec.statusId
            : typeof rec.id === 'string'
              ? rec.id
              : null;
      const count = rec.viewCount;
      if (
        id &&
        typeof count === 'number' &&
        Number.isFinite(count) &&
        count >= 0
      ) {
        result[id] = Math.floor(count);
      }
    }
  };

  if (Array.isArray(payload)) {
    assignList(payload);
    return result;
  }

  assignMap(root.viewCounts);
  assignMap(root.counts);
  assignList(root.viewCounts);
  assignList(root.updated);
  assignList(root.statuses);
  assignList(root.items);
  assignList(root.results);

  return result;
}

export function extractCountedPostIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const root =
    'data' in payload &&
    (payload as { data?: unknown }).data &&
    typeof (payload as { data?: unknown }).data === 'object'
      ? ((payload as { data: unknown }).data as Record<string, unknown>)
      : (payload as Record<string, unknown>);
  const raw = root.countedPostIds;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      ids.push(item);
    }
  }
  return ids;
}

export function subscribeStatusViewIncrements(
  listener: ViewIncrementListener
): () => void {
  viewIncrementListeners.add(listener);
  return () => {
    viewIncrementListeners.delete(listener);
  };
}

export function emitStatusViewIncrements(postIds: readonly string[]): void {
  if (postIds.length === 0) return;
  const idSet = new Set(postIds);
  for (const listener of Array.from(viewIncrementListeners)) {
    try {
      listener(idSet);
    } catch {
      // Listener errors must never disrupt view batching.
    }
  }
}

export interface StatusViewBatchCoordinatorOptions {
  currentUserId: string;
  submitBatch: (postIds: string[]) => Promise<StatusViewCountMap>;
  dwellMs?: number;
  maxBatchSize?: number;
  persistence?: StatusViewPersistenceAdapter;
  paneActive?: boolean;
  appActive?: boolean;
  /** Optional isolated set for testing without mutating global session state. */
  sessionSubmittedOverride?: Set<string>;
}

/**
 * Coordinates visibility dwell confirmation, session/cross-screen deduplication,
 * persistent local queueing, 10-post batch accumulation, and safe background
 * or close partial-batch flushing with retries for unique Status post views.
 */
export class StatusViewBatchCoordinator {
  private readonly currentUserId: string;
  private readonly submitBatch: (
    postIds: string[]
  ) => Promise<StatusViewCountMap>;
  private readonly dwellMs: number;
  private readonly queueState: UserViewQueueState | null;

  private paneActive: boolean;
  private appActive: boolean;
  private disposed = false;
  private visibleIds = new Set<string>();
  private dwellTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor({
    currentUserId,
    submitBatch,
    dwellMs = STATUS_VIEW_DWELL_MS,
    maxBatchSize = STATUS_VIEW_BATCH_SIZE,
    persistence,
    paneActive = true,
    appActive = true,
    sessionSubmittedOverride,
  }: StatusViewBatchCoordinatorOptions) {
    this.currentUserId = currentUserId;
    this.submitBatch = submitBatch;
    this.dwellMs = dwellMs;
    this.paneActive = paneActive;
    this.appActive = appActive;

    if (currentUserId) {
      const state = getOrCreateUserQueue(
        currentUserId,
        maxBatchSize,
        persistence,
        sessionSubmittedOverride
      );
      this.queueState = state;
      state.coordinators.add(this);
      state.submitBatch = submitBatch;
      if (persistence) {
        void ensureHydrated(state).then(() => {
          if (state.invalidated || state.coordinators.size === 0 || state.flushing) {
            return;
          }
          if (state.pendingIds.size >= state.maxBatchSize) {
            void flushQueue(state, { allowPartial: false });
          } else if (
            state.retryPending &&
            state.pendingIds.size > 0 &&
            isAnyAppActive(state)
          ) {
            void flushQueue(state, { allowPartial: false });
          }
        });
      }
    } else {
      this.queueState = null;
    }
  }

  isAppActive(): boolean {
    return this.appActive;
  }

  getPendingCount(): number {
    return this.queueState ? this.queueState.pendingIds.size : 0;
  }

  private clearDwellTimers(): void {
    for (const timer of this.dwellTimers.values()) {
      clearTimeout(timer);
    }
    this.dwellTimers.clear();
    this.visibleIds.clear();
  }

  private isEligible(item: StatusItem): boolean {
    const state = this.queueState;
    if (!state || !this.currentUserId || !item?.id) return false;
    // Exclude current user's own posts cleanly before queuing.
    if (item.userId === this.currentUserId) return false;
    if (hasSubmitted(state, item.id)) return false;
    if (state.inFlightIds.has(item.id) || state.pendingIds.has(item.id)) {
      return false;
    }
    return true;
  }

  setPaneActive(nextPaneActive: boolean, currentItems: StatusItem[] = []): void {
    if (this.disposed) return;
    const wasTracking = this.paneActive && this.appActive;
    this.paneActive = nextPaneActive;
    const isTracking = this.paneActive && this.appActive;

    if (!isTracking) {
      this.clearDwellTimers();
      return;
    }

    if (!wasTracking && currentItems.length > 0) {
      this.updateVisibleItems(currentItems);
    }
  }

  setAppActive(nextAppActive: boolean, currentItems: StatusItem[] = []): void {
    if (this.disposed) return;
    const wasAppActive = this.appActive;
    this.appActive = nextAppActive;
    const state = this.queueState;

    if (!nextAppActive) {
      this.clearDwellTimers();
      if (state) {
        state.submitBatch = this.submitBatch;
      }
      if (wasAppActive && state && (state.pendingIds.size > 0 || !state.hydrated)) {
        void flushQueue(state, { allowPartial: true });
      }
      return;
    }

    if (!wasAppActive) {
      if (state) {
        state.submitBatch = this.submitBatch;
      }
      if (
        state &&
        state.pendingIds.size > 0 &&
        (state.pendingIds.size >= state.maxBatchSize || state.retryPending) &&
        !state.flushing
      ) {
        clearRetryTimer(state);
        void flushQueue(state, { allowPartial: false });
      }
      if (this.paneActive && currentItems.length > 0) {
        this.updateVisibleItems(currentItems);
      }
    }
  }

  setActive(nextActive: boolean, currentItems: StatusItem[] = []): void {
    this.setPaneActive(nextActive, currentItems);
  }

  updateVisibleItems(visibleItems: StatusItem[]): void {
    if (
      this.disposed ||
      !this.paneActive ||
      !this.appActive ||
      !this.currentUserId ||
      !this.queueState
    ) {
      return;
    }

    const nextVisibleIds = new Set<string>();
    for (const item of visibleItems) {
      if (this.isEligible(item)) {
        nextVisibleIds.add(item.id);
      }
    }

    for (const [id, timer] of this.dwellTimers.entries()) {
      if (!nextVisibleIds.has(id)) {
        clearTimeout(timer);
        this.dwellTimers.delete(id);
      }
    }

    this.visibleIds = nextVisibleIds;

    for (const id of nextVisibleIds) {
      if (this.dwellTimers.has(id)) continue;
      if (this.dwellMs <= 0) {
        this.promoteViewedId(id);
        continue;
      }
      const timer = setTimeout(() => {
        this.dwellTimers.delete(id);
        if (
          this.disposed ||
          !this.paneActive ||
          !this.appActive ||
          !this.visibleIds.has(id)
        ) {
          return;
        }
        this.promoteViewedId(id);
      }, this.dwellMs);
      this.dwellTimers.set(id, timer);
    }
  }

  private promoteViewedId(postId: string): void {
    const state = this.queueState;
    if (
      this.disposed ||
      !state ||
      hasSubmitted(state, postId) ||
      state.inFlightIds.has(postId) ||
      state.pendingIds.has(postId)
    ) {
      return;
    }

    state.submitBatch = this.submitBatch;
    state.pendingIds.add(postId);
    trimPendingSet(state.pendingIds);
    void enqueuePersist(state);

    if (state.pendingIds.size >= state.maxBatchSize) {
      void flushQueue(state, { allowPartial: false });
    }
  }

  async retryIfPending(): Promise<void> {
    const state = this.queueState;
    if (this.disposed || !state || state.invalidated) return;
    state.submitBatch = this.submitBatch;
    await ensureHydrated(state);
    if (state.pendingIds.size === 0 || state.flushing) return;
    if (state.pendingIds.size >= state.maxBatchSize || state.retryPending) {
      clearRetryTimer(state);
      await flushQueue(state, { allowPartial: false });
    }
  }

  async flush(options?: { allowPartial?: boolean }): Promise<void> {
    const state = this.queueState;
    if (this.disposed || !state) return;
    state.submitBatch = this.submitBatch;
    await flushQueue(state, { allowPartial: options?.allowPartial ?? true });
  }

  dispose(): void {
    this.clearDwellTimers();
    if (!this.disposed && this.queueState) {
      const state = this.queueState;
      state.coordinators.delete(this);
      const isLastCoordinator = state.coordinators.size === 0;
      if (isLastCoordinator) {
        clearRetryTimer(state);
        if (
          !state.invalidated &&
          (state.pendingIds.size > 0 || !state.hydrated)
        ) {
          state.submitBatch = this.submitBatch;
          void flushQueue(state, { allowPartial: true }).finally(() => {
            if (state.coordinators.size === 0) {
              state.submitBatch = null;
            }
          });
        } else if (state.submitBatch === this.submitBatch) {
          state.submitBatch = null;
        }
      } else if (state.submitBatch === this.submitBatch) {
        const nextCoordinator = state.coordinators.values().next().value;
        state.submitBatch = nextCoordinator ? nextCoordinator.submitBatch : null;
      }
    }
    this.disposed = true;
  }
}

export function clearStatusViewMemoryState(): void {
  for (const state of userQueuesByUser.values()) {
    state.invalidated = true;
    clearRetryTimer(state);
    state.coordinators.clear();
  }
  userQueuesByUser.clear();
  sessionSubmittedByUser.clear();
}

export function clearSessionSubmittedViewsForTests(): void {
  clearStatusViewMemoryState();
}
