export const REELS_OFFLINE_ERROR = "You are currently offline";
export const REELS_REFRESH_ERROR = "Couldn't refresh reels";
export const REELS_LOAD_ERROR = "Couldn't load reels";

export interface ReelsCandidate {
  id: string;
  type?: string;
  videoUrl?: string | null;
}

export interface ReelsFeedPage<T extends ReelsCandidate> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ReelsCursorState {
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ReelsSessionLike {
  readonly latestSeq: number;
  readonly isRefreshing: boolean;
  readonly isLoadingMore: boolean;
  beginFirstPageLoad(isRefresh: boolean): number;
  canCommitFirstPage(seq: number): boolean;
  markCursorBoundToSession(seq: number): boolean;
  finishFirstPageLoad(seq: number): boolean;
  canStartLoadMore(hasMore: boolean, nextCursor: string | null): boolean;
  beginLoadMore(): { feedSeq: number; moreSeq: number };
  canCommitLoadMore(feedSeq: number, moreSeq: number): boolean;
  finishLoadMore(moreSeq: number): boolean;
}

export interface ReelsCoordinatorDeps<T extends ReelsCandidate> {
  session: ReelsSessionLike;
  createSeed: () => string;
  fetchPage: (params: {
    cursor?: string;
    seed?: string;
  }) => Promise<ReelsFeedPage<T>>;
  hiddenIds: ReadonlySet<string>;
  getCurrentItems: () => readonly T[];
  isNetworkError: (err: unknown) => boolean;
  isMounted?: () => boolean;
  reconcileItems?: (items: T[], editEpochAtStart: number) => T[];
  getEditEpoch?: () => number;
}

export interface ReelsFirstPageHandlers<T extends ReelsCandidate> {
  onStart?: (mode: "initial" | "refresh") => void;
  onCommit?: (payload: {
    mode: "initial" | "refresh";
    items: T[];
    cursor: ReelsCursorState;
    seed: string;
    activeIndex: number;
    shouldResetScroll: boolean;
  }) => void;
  onError?: (payload: {
    mode: "initial" | "refresh";
    message: string;
    isOffline: boolean;
    hasExistingItems: boolean;
  }) => void;
  onFinish?: (mode: "initial" | "refresh") => void;
}

export interface ReelsLoadMoreHandlers<T extends ReelsCandidate> {
  onStart?: () => void;
  onCommit?: (payload: {
    items: T[];
    additions: T[];
    cursor: ReelsCursorState;
  }) => void;
  onError?: (payload: { message: string; isOffline: boolean }) => void;
  onFinish?: () => void;
}

export interface ReelsActionResult {
  started: boolean;
  committed: boolean;
  reason:
    | "committed"
    | "already_refreshing"
    | "blocked"
    | "no_more"
    | "stale"
    | "error";
}

function isPlayableVideoReel<T extends ReelsCandidate>(item: T): boolean {
  return item.type === "video" && Boolean(item.videoUrl);
}

/**
 * Filter incoming items down to valid video reels that have not already been
 * seen in the active session or hidden by the user.
 */
export function filterPlayableReels<T extends ReelsCandidate>(
  incoming: readonly T[],
  seenIds: ReadonlySet<string>,
  hiddenIds: ReadonlySet<string>,
): { additions: T[]; nextSeenIds: Set<string> } {
  const nextSeenIds = new Set(seenIds);
  const additions: T[] = [];
  for (const candidate of incoming) {
    if (!isPlayableVideoReel(candidate)) continue;
    if (nextSeenIds.has(candidate.id)) continue;
    if (hiddenIds.has(candidate.id)) continue;
    nextSeenIds.add(candidate.id);
    additions.push(candidate);
  }
  return { additions, nextSeenIds };
}

/**
 * Build a fresh, deduplicated Reels list for initial load or pull-to-refresh,
 * discarding prior session seen IDs while continuing to exclude hidden IDs.
 */
export function replaceReelItems<T extends ReelsCandidate>(
  incoming: readonly T[],
  hiddenIds: ReadonlySet<string>,
): { items: T[]; seenIds: Set<string> } {
  const { additions, nextSeenIds } = filterPlayableReels(
    incoming,
    new Set<string>(),
    hiddenIds,
  );
  return { items: additions, seenIds: nextSeenIds };
}

/**
 * Append paginated Reels to an existing list without introducing duplicates or
 * resurrecting hidden items.
 */
export function appendReelItems<T extends ReelsCandidate>(
  existing: readonly T[],
  incoming: readonly T[],
  seenIds: ReadonlySet<string>,
  hiddenIds: ReadonlySet<string>,
): { items: T[]; additions: T[]; seenIds: Set<string> } {
  const combinedSeen = new Set(seenIds);
  for (const item of existing) {
    combinedSeen.add(item.id);
  }
  const { additions, nextSeenIds } = filterPlayableReels(
    incoming,
    combinedSeen,
    hiddenIds,
  );
  return {
    items: additions.length > 0 ? [...existing, ...additions] : [...existing],
    additions,
    seenIds: nextSeenIds,
  };
}

/**
 * Map a Reels load/refresh failure into user-facing copy while enforcing the
 * exact offline message required by QMeet.
 */
export function getReelsErrorMessage(
  err: unknown,
  mode: "initial" | "refresh" | "more",
  isNetworkErrorFn: (err: unknown) => boolean,
): string {
  if (isNetworkErrorFn(err)) {
    return REELS_OFFLINE_ERROR;
  }
  return mode === "refresh" ? REELS_REFRESH_ERROR : REELS_LOAD_ERROR;
}

/**
 * Coordinates isolated pull-to-refresh, refresh-session seeding, pagination,
 * duplicate filtering, and stale-response rejection for ReelsPanel.
 */
export class ReelsFeedCoordinator<T extends ReelsCandidate> {
  private readonly deps: ReelsCoordinatorDeps<T>;
  private activeFirstPageMode: "initial" | "refresh" | null = null;
  private activeSeed: string | null = null;
  private cursor: ReelsCursorState = { nextCursor: null, hasMore: false };
  private seenIds: Set<string> = new Set();

  constructor(deps: ReelsCoordinatorDeps<T>) {
    this.deps = deps;
  }

  getCursor(): ReelsCursorState {
    return { ...this.cursor };
  }

  getCurrentSeed(): string | null {
    return this.activeSeed;
  }

  getSeenIds(): ReadonlySet<string> {
    return this.seenIds;
  }

  isManualRefreshing(): boolean {
    return (
      this.activeFirstPageMode === "refresh" && this.deps.session.isRefreshing
    );
  }

  async loadFirstPage(
    mode: "initial" | "refresh",
    handlers: ReelsFirstPageHandlers<T> = {},
  ): Promise<ReelsActionResult> {
    const { session, isMounted } = this.deps;
    // Prevent overlapping manual pull-to-refresh requests, while still allowing
    // a manual refresh to supersede a stuck or slower initial load.
    if (
      mode === "refresh" &&
      this.activeFirstPageMode === "refresh" &&
      session.isRefreshing
    ) {
      return { started: false, committed: false, reason: "already_refreshing" };
    }
    if (
      mode === "initial" &&
      this.activeFirstPageMode === "refresh" &&
      session.isRefreshing
    ) {
      return { started: false, committed: false, reason: "blocked" };
    }

    const isRefresh = mode === "refresh";
    this.activeFirstPageMode = mode;
    const seq = session.beginFirstPageLoad(isRefresh);
    const seed = this.deps.createSeed();
    this.activeSeed = seed;
    const editEpochAtStart = this.deps.getEditEpoch?.() ?? 0;

    handlers.onStart?.(mode);

    try {
      const page = await this.deps.fetchPage({ seed });
      if ((isMounted && !isMounted()) || !session.canCommitFirstPage(seq)) {
        return { started: true, committed: false, reason: "stale" };
      }

      const reconciled = this.deps.reconcileItems
        ? this.deps.reconcileItems(page.items, editEpochAtStart)
        : page.items;
      const replaced = replaceReelItems(reconciled, this.deps.hiddenIds);
      const nextCursorState: ReelsCursorState = {
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
      };

      this.seenIds = replaced.seenIds;
      this.cursor = nextCursorState;
      session.markCursorBoundToSession(seq);

      handlers.onCommit?.({
        mode,
        items: replaced.items,
        cursor: nextCursorState,
        seed,
        activeIndex: 0,
        shouldResetScroll: replaced.items.length > 0,
      });

      return { started: true, committed: true, reason: "committed" };
    } catch (err) {
      if ((isMounted && !isMounted()) || !session.canCommitFirstPage(seq)) {
        return { started: true, committed: false, reason: "stale" };
      }

      const isOffline = this.deps.isNetworkError(err);
      const message = getReelsErrorMessage(err, mode, this.deps.isNetworkError);
      const hasExistingItems = this.deps.getCurrentItems().length > 0;

      handlers.onError?.({
        mode,
        message,
        isOffline,
        hasExistingItems,
      });

      return { started: true, committed: false, reason: "error" };
    } finally {
      if (session.finishFirstPageLoad(seq)) {
        this.activeFirstPageMode = null;
        if (!isMounted || isMounted()) {
          handlers.onFinish?.(mode);
        }
      }
    }
  }

  async loadMore(
    handlers: ReelsLoadMoreHandlers<T> = {},
  ): Promise<ReelsActionResult> {
    const { session, isMounted } = this.deps;
    if (
      session.isRefreshing ||
      this.activeFirstPageMode !== null ||
      session.isLoadingMore
    ) {
      return { started: false, committed: false, reason: "blocked" };
    }
    if (!session.canStartLoadMore(this.cursor.hasMore, this.cursor.nextCursor)) {
      return { started: false, committed: false, reason: "no_more" };
    }

    const cursorToFetch = this.cursor.nextCursor!;
    const sessionSeed = this.activeSeed ?? undefined;
    const { feedSeq, moreSeq } = session.beginLoadMore();
    const editEpochAtStart = this.deps.getEditEpoch?.() ?? 0;

    handlers.onStart?.();

    try {
      const page = await this.deps.fetchPage({
        cursor: cursorToFetch,
        seed: sessionSeed,
      });
      if (
        (isMounted && !isMounted()) ||
        !session.canCommitLoadMore(feedSeq, moreSeq)
      ) {
        return { started: true, committed: false, reason: "stale" };
      }

      const reconciled = this.deps.reconcileItems
        ? this.deps.reconcileItems(page.items, editEpochAtStart)
        : page.items;
      const existing = this.deps.getCurrentItems();
      const appended = appendReelItems(
        existing,
        reconciled,
        this.seenIds,
        this.deps.hiddenIds,
      );
      const nextCursorState: ReelsCursorState = {
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
      };

      this.seenIds = appended.seenIds;
      this.cursor = nextCursorState;

      handlers.onCommit?.({
        items: appended.items,
        additions: appended.additions,
        cursor: nextCursorState,
      });

      return { started: true, committed: true, reason: "committed" };
    } catch (err) {
      if (
        (isMounted && !isMounted()) ||
        !session.canCommitLoadMore(feedSeq, moreSeq)
      ) {
        return { started: true, committed: false, reason: "stale" };
      }

      const isOffline = this.deps.isNetworkError(err);
      const message = getReelsErrorMessage(err, "more", this.deps.isNetworkError);

      handlers.onError?.({ message, isOffline });
      return { started: true, committed: false, reason: "error" };
    } finally {
      if (session.finishLoadMore(moreSeq)) {
        if (!isMounted || isMounted()) {
          handlers.onFinish?.();
        }
      }
    }
  }
}
