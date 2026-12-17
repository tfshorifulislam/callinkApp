/**
 * Pure feed-session state coordinator shared by StatusPanel to guarantee:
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
