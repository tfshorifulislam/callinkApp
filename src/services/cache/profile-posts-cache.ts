import type { StatusItem } from '@/types/chat';

export type ProfilePostsFeedEntry = {
  items: StatusItem[];
  page: number;
  totalPages: number;
  total: number;
  hasLoadedFirstPage: boolean;
  scrollOffset: number;
};

type ProfilePostsCacheListener = (entry: ProfilePostsFeedEntry | null) => void;

const feedByUserId = new Map<string, ProfilePostsFeedEntry>();
const listenersByUserId = new Map<string, Set<ProfilePostsCacheListener>>();

function notify(userId: string, entry: ProfilePostsFeedEntry | null): void {
  const listeners = listenersByUserId.get(userId);
  if (!listeners) return;
  for (const listener of listeners) {
    listener(entry);
  }
}

function dedupeById(items: StatusItem[]): StatusItem[] {
  if (items.length <= 1) return items;
  const seen = new Set<string>();
  const result: StatusItem[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

export function getProfilePostsCache(
  userId: string
): ProfilePostsFeedEntry | null {
  if (!userId) return null;
  return feedByUserId.get(userId) ?? null;
}

export function hasLoadedProfilePostsFirstPage(userId: string): boolean {
  if (!userId) return false;
  return feedByUserId.get(userId)?.hasLoadedFirstPage === true;
}

export function setProfilePostsFirstPage(
  userId: string,
  payload: {
    items: StatusItem[];
    page: number;
    totalPages: number;
    total: number;
  }
): ProfilePostsFeedEntry | null {
  if (!userId) return null;
  const prev = feedByUserId.get(userId);
  const next: ProfilePostsFeedEntry = {
    items: dedupeById(payload.items),
    page: payload.page,
    totalPages: payload.totalPages,
    total: payload.total,
    hasLoadedFirstPage: true,
    scrollOffset: prev?.scrollOffset ?? 0,
  };
  feedByUserId.set(userId, next);
  notify(userId, next);
  return next;
}

export function appendProfilePostsPage(
  userId: string,
  payload: {
    items: StatusItem[];
    page: number;
    totalPages: number;
    total: number;
  }
): ProfilePostsFeedEntry | null {
  if (!userId) return null;
  const prev = feedByUserId.get(userId);
  const merged = dedupeById([...(prev?.items ?? []), ...payload.items]);
  const next: ProfilePostsFeedEntry = {
    items: merged,
    page: payload.page,
    totalPages: payload.totalPages,
    total: payload.total,
    hasLoadedFirstPage: true,
    scrollOffset: prev?.scrollOffset ?? 0,
  };
  feedByUserId.set(userId, next);
  notify(userId, next);
  return next;
}

export function setProfilePostsScrollOffset(
  userId: string,
  offset: number
): void {
  if (!userId || !Number.isFinite(offset) || offset < 0) return;
  const prev = feedByUserId.get(userId);
  if (!prev) return;
  if (prev.scrollOffset === offset) return;
  feedByUserId.set(userId, { ...prev, scrollOffset: offset });
}

export function updateProfilePostsCacheItems(
  userId: string,
  updater: (items: StatusItem[]) => StatusItem[]
): void {
  if (!userId) return;
  const prev = feedByUserId.get(userId);
  if (!prev) return;
  const nextItems = updater(prev.items);
  if (nextItems === prev.items) return;
  const next: ProfilePostsFeedEntry = { ...prev, items: nextItems };
  feedByUserId.set(userId, next);
  notify(userId, next);
}

/**
 * Updates the author's cached feed (if loaded) when a post is created.
 */
export function applyCreatedPostToProfileCache(created: StatusItem): void {
  if (!created?.id || !created.userId) return;
  const prev = feedByUserId.get(created.userId);
  if (!prev || !prev.hasLoadedFirstPage) return;
  if (prev.items.some((item) => item.id === created.id)) return;
  const next: ProfilePostsFeedEntry = {
    ...prev,
    items: [created, ...prev.items],
    total: prev.total + 1,
  };
  feedByUserId.set(created.userId, next);
  notify(created.userId, next);
}

/**
 * Removes a deleted post from cached feeds.
 */
export function applyDeletedPostToProfileCache(
  userId: string,
  postId: string
): void {
  if (!postId) return;
  for (const [cachedUserId, entry] of feedByUserId.entries()) {
    const hasItem = entry.items.some((item) => item.id === postId);
    if (!hasItem && cachedUserId !== userId) continue;
    const nextItems = hasItem
      ? entry.items.filter((item) => item.id !== postId)
      : entry.items;
    const nextTotal =
      cachedUserId === userId && hasItem
        ? Math.max(0, entry.total - 1)
        : entry.total;
    if (nextItems === entry.items && nextTotal === entry.total) continue;
    const next: ProfilePostsFeedEntry = {
      ...entry,
      items: nextItems,
      total: nextTotal,
    };
    feedByUserId.set(cachedUserId, next);
    notify(cachedUserId, next);
  }
}

export function applyEditedPostToProfileCache(updated: StatusItem): void {
  if (!updated?.id) return;
  for (const [cachedUserId, entry] of feedByUserId.entries()) {
    if (!entry.items.some((item) => item.id === updated.id)) continue;
    const nextItems = entry.items.map((item) =>
      item.id === updated.id
        ? { ...item, textContent: updated.textContent ?? null }
        : item
    );
    const next: ProfilePostsFeedEntry = { ...entry, items: nextItems };
    feedByUserId.set(cachedUserId, next);
    notify(cachedUserId, next);
  }
}

export function subscribeProfilePostsCache(
  userId: string,
  listener: ProfilePostsCacheListener
): () => void {
  if (!userId) return () => {};
  let set = listenersByUserId.get(userId);
  if (!set) {
    set = new Set();
    listenersByUserId.set(userId, set);
  }
  set.add(listener);
  return () => {
    const current = listenersByUserId.get(userId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      listenersByUserId.delete(userId);
    }
  };
}

export function clearProfilePostsCacheForUser(userId: string): void {
  if (!userId) return;
  const hadEntry = feedByUserId.delete(userId);
  if (hadEntry) {
    notify(userId, null);
  }
}

export function clearProfilePostsCache(): void {
  const activeUserIds = Array.from(listenersByUserId.keys());
  feedByUserId.clear();
  for (const userId of activeUserIds) {
    notify(userId, null);
  }
}
