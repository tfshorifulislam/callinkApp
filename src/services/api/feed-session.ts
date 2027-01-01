/**
 * Pure feed-session state coordinator shared by FeedPanel to guarantee:
 * - pull-to-refresh invalidates any active pagination cursor / in-flight loadMore
 * - stale first-page or loadMore responses cannot overwrite a newer refresh
 * - first-page refreshes replace existing feed items instead of appending
 */
export class FeedSessionController {
  private feedSeq = 0;
  private cursorSessionSeq = 0;
  private loadMoreSeq = 0;
  private loadingMore = false;
  private refreshing = false;

  get latestSeq(): number {
    return this.feedSeq;
  }

  get isRefreshing(): boolean {
    return this.refreshing;
  }

  get isLoadingMore(): boolean {
    return this.loadingMore;
  }

  beginFirstPageLoad(isRefresh: boolean): number {
    const seq = ++this.feedSeq;
    this.cursorSessionSeq = 0;
    this.loadMoreSeq += 1;
    this.loadingMore = false;
    this.refreshing = isRefresh;
    return seq;
  }

  canCommitFirstPage(seq: number): boolean {
    return seq === this.feedSeq;
  }

  markCursorBoundToSession(seq: number): boolean {
    if (seq !== this.feedSeq) return false;
    this.cursorSessionSeq = seq;
    return true;
  }

  finishFirstPageLoad(seq: number): boolean {
    if (seq !== this.feedSeq) return false;
    this.refreshing = false;
    return true;
  }

  canStartLoadMore(hasMore: boolean, nextCursor: string | null): boolean {
    if (this.loadingMore || this.refreshing) return false;
    if (!hasMore || !nextCursor) return false;
    return this.cursorSessionSeq === this.feedSeq;
  }

  beginLoadMore(): { feedSeq: number; moreSeq: number } {
    this.loadingMore = true;
    const moreSeq = ++this.loadMoreSeq;
    return { feedSeq: this.feedSeq, moreSeq };
  }

  canCommitLoadMore(feedSeq: number, moreSeq: number): boolean {
    return (
      !this.refreshing &&
      feedSeq === this.feedSeq &&
      moreSeq === this.loadMoreSeq
    );
  }

  finishLoadMore(moreSeq: number): boolean {
    if (moreSeq !== this.loadMoreSeq) return false;
    this.loadingMore = false;
    return true;
  }
}

export function replaceFeedItems<T extends { id: string }>(
  incoming: readonly T[],
  hiddenIds?: ReadonlySet<string>
): T[] {
  const seen = new Set<string>();
  const next: T[] = [];
  for (const item of incoming) {
    if (!item?.id || seen.has(item.id)) continue;
    if (hiddenIds?.has(item.id)) continue;
    seen.add(item.id);
    next.push(item);
  }
  return next;
}

export function appendFeedItems<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
  hiddenIds?: ReadonlySet<string>
): T[] {
  const seen = new Set<string>();
  for (const item of existing) {
    if (item?.id) seen.add(item.id);
  }
  const additions: T[] = [];
  for (const item of incoming) {
    if (!item?.id || seen.has(item.id)) continue;
    if (hiddenIds?.has(item.id)) continue;
    seen.add(item.id);
    additions.push(item);
  }
  return additions.length === 0 ? [...existing] : [...existing, ...additions];
}

export type FeedTabFilter = 'discover' | 'following';

export type FeedTabSnapshot<TItem extends { id: string } = { id: string }> = {
  items: TItem[];
  nextCursor: string | null;
  hasMore: boolean;
  error: string | null;
  ownOffline: boolean;
  loaded: boolean;
  initKey: string | null;
  blueskyCursor: string | null;
  blueskyHasMore: boolean;
};

export type FeedTabInitAction = 'load' | 'skip' | 'offline-cache';

export type FeedTabActivation<TItem extends { id: string } = { id: string }> = {
  changed: boolean;
  previousTab: FeedTabFilter;
  activeTab: FeedTabFilter;
  epoch: number;
  restored: FeedTabSnapshot<TItem> | null;
  session: FeedSessionController;
};

export type FeedTabRequestTicket = {
  tab: FeedTabFilter;
  epoch: number;
  session: FeedSessionController;
};

export function getFeedInitKey(
  userId: string,
  tab: FeedTabFilter,
  refreshKey?: number | null
): string {
  return `${userId}:${tab}:${refreshKey ?? 0}`;
}

/**
 * Owns the per-tab Discover/Following state that must survive tab switches:
 * independent feed sessions, snapshots, page-1 load bookkeeping, and request
 * activation epochs used to reject stale responses from another tab.
 */
export class FeedTabState<TItem extends { id: string } = { id: string }> {
  private readonly sessions: Record<FeedTabFilter, FeedSessionController>;
  private readonly snapshots: Partial<
    Record<FeedTabFilter, FeedTabSnapshot<TItem>>
  > = {};
  private readonly loadedInitKeys: Partial<
    Record<FeedTabFilter, string | null>
  > = {};
  private readonly inFlightInitKeys: Partial<
    Record<FeedTabFilter, string | null>
  > = {};
  private activeTab: FeedTabFilter;
  private activationEpoch = 0;

  constructor(initialTab: FeedTabFilter = 'discover') {
    this.activeTab = initialTab;
    this.sessions = {
      discover: new FeedSessionController(),
      following: new FeedSessionController(),
    };
  }

  getActiveTab(): FeedTabFilter {
    return this.activeTab;
  }

  getEpoch(): number {
    return this.activationEpoch;
  }

  getSession(tab: FeedTabFilter): FeedSessionController {
    return this.sessions[tab];
  }

  getActiveSession(): FeedSessionController {
    return this.sessions[this.activeTab];
  }

  getSnapshot(tab: FeedTabFilter): FeedTabSnapshot<TItem> | null {
    return this.snapshots[tab] ?? null;
  }

  saveSnapshot(tab: FeedTabFilter, snapshot: FeedTabSnapshot<TItem>): void {
    this.snapshots[tab] = snapshot;
  }

  activateTab(tab: FeedTabFilter): FeedTabActivation<TItem> {
    if (tab === this.activeTab) {
      return {
        changed: false,
        previousTab: tab,
        activeTab: tab,
        epoch: this.activationEpoch,
        restored: this.snapshots[tab] ?? null,
        session: this.sessions[tab],
      };
    }

    const previousTab = this.activeTab;
    this.activeTab = tab;
    this.activationEpoch += 1;
    const restored = this.snapshots[tab] ?? null;
    this.loadedInitKeys[tab] = restored ? restored.initKey : null;

    return {
      changed: true,
      previousTab,
      activeTab: tab,
      epoch: this.activationEpoch,
      restored,
      session: this.sessions[tab],
    };
  }

  getLoadedInitKey(tab: FeedTabFilter): string | null {
    return this.loadedInitKeys[tab] ?? null;
  }

  setLoadedInitKey(tab: FeedTabFilter, initKey: string | null): void {
    this.loadedInitKeys[tab] = initKey;
  }

  getInFlightInitKey(tab: FeedTabFilter): string | null {
    return this.inFlightInitKeys[tab] ?? null;
  }

  setInFlightInitKey(tab: FeedTabFilter, initKey: string | null): void {
    this.inFlightInitKeys[tab] = initKey;
  }

  getInitAction(
    tab: FeedTabFilter,
    initKey: string,
    knownOffline: boolean
  ): FeedTabInitAction {
    const loadedKey = this.getLoadedInitKey(tab);
    const inFlightKey = this.getInFlightInitKey(tab);
    if (!knownOffline && (loadedKey === initKey || inFlightKey === initKey)) {
      return 'skip';
    }
    if (knownOffline && loadedKey === initKey) {
      return 'offline-cache';
    }
    return 'load';
  }

  beginRequest(tab: FeedTabFilter = this.activeTab): FeedTabRequestTicket {
    return {
      tab,
      epoch: this.activationEpoch,
      session: this.sessions[tab],
    };
  }

  isRequestCurrent(ticket: FeedTabRequestTicket): boolean {
    return (
      ticket.tab === this.activeTab &&
      ticket.epoch === this.activationEpoch &&
      ticket.session === this.sessions[ticket.tab]
    );
  }
}
