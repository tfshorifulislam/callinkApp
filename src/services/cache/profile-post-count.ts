type ProfilePostCountListener = (count: number | null) => void;

const countsByUserId = new Map<string, number>();
const versionsByUserId = new Map<string, number>();
const listenersByUserId = new Map<string, Set<ProfilePostCountListener>>();
const countedCreatedPostIds = new Set<string>();
const countedDeletedPostIds = new Set<string>();

const MAX_TRACKED_POST_IDS = 500;

function normalizePostCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function trackBoundedPostId(set: Set<string>, postId: string): void {
  if (set.size >= MAX_TRACKED_POST_IDS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) {
      set.delete(oldest);
    }
  }
  set.add(postId);
}

function bumpVersion(userId: string): number {
  const next = (versionsByUserId.get(userId) ?? 0) + 1;
  versionsByUserId.set(userId, next);
  return next;
}

function notify(userId: string, count: number | null): void {
  const listeners = listenersByUserId.get(userId);
  if (!listeners) return;
  for (const listener of listeners) {
    listener(count);
  }
}

/**
 * Extracts an authoritative post count from a profile payload only if the
 * backend already includes `postCount` or `postsCount`. Returns `null` when
 * absent so callers fall back to `pagination.total`.
 */
export function extractProfilePostCount(profile: unknown): number | null {
  if (!profile || typeof profile !== 'object') return null;
  const record = profile as Record<string, unknown>;
  const raw = record.postCount !== undefined ? record.postCount : record.postsCount;
  return normalizePostCount(raw);
}

export function getProfilePostCount(userId: string): number | null {
  if (!userId) return null;
  return countsByUserId.get(userId) ?? null;
}

export function getProfilePostCountVersion(userId: string): number {
  if (!userId) return 0;
  return versionsByUserId.get(userId) ?? 0;
}

export function setProfilePostCount(
  userId: string,
  count: number,
  options?: { expectedVersion?: number }
): boolean {
  if (!userId) return false;
  const normalized = normalizePostCount(count);
  if (normalized === null) return false;
  if (
    options?.expectedVersion !== undefined &&
    getProfilePostCountVersion(userId) !== options.expectedVersion
  ) {
    return false;
  }
  const previous = countsByUserId.get(userId);
  countsByUserId.set(userId, normalized);
  if (previous !== normalized) {
    notify(userId, normalized);
  }
  return true;
}

export function initProfilePostCountFromProfile(
  userId: string,
  profile: unknown
): boolean {
  if (!userId || countsByUserId.has(userId)) return false;
  const count = extractProfilePostCount(profile);
  if (count === null) return false;
  return setProfilePostCount(userId, count);
}

export function recordPostCreated(
  userId: string,
  postId?: string
): number | null {
  if (!userId) return null;
  if (postId) {
    if (countedCreatedPostIds.has(postId)) {
      return getProfilePostCount(userId);
    }
    trackBoundedPostId(countedCreatedPostIds, postId);
  }
  bumpVersion(userId);
  const current = countsByUserId.get(userId);
  if (current === undefined) {
    return null;
  }
  const next = current + 1;
  countsByUserId.set(userId, next);
  notify(userId, next);
  return next;
}

export function recordPostDeleted(
  userId: string,
  postId?: string
): number | null {
  if (!userId) return null;
  if (postId) {
    if (countedDeletedPostIds.has(postId)) {
      return getProfilePostCount(userId);
    }
    trackBoundedPostId(countedDeletedPostIds, postId);
  }
  bumpVersion(userId);
  const current = countsByUserId.get(userId);
  if (current === undefined) {
    return null;
  }
  const next = Math.max(0, current - 1);
  countsByUserId.set(userId, next);
  notify(userId, next);
  return next;
}

export function rollbackPostCreated(
  userId: string,
  postId: string
): number | null {
  if (!userId || !postId || !countedCreatedPostIds.has(postId)) {
    return getProfilePostCount(userId);
  }
  countedCreatedPostIds.delete(postId);
  bumpVersion(userId);
  const current = countsByUserId.get(userId);
  if (current === undefined) {
    return null;
  }
  const next = Math.max(0, current - 1);
  countsByUserId.set(userId, next);
  notify(userId, next);
  return next;
}

export function rollbackPostDeleted(
  userId: string,
  postId: string
): number | null {
  if (!userId || !postId || !countedDeletedPostIds.has(postId)) {
    return getProfilePostCount(userId);
  }
  countedDeletedPostIds.delete(postId);
  bumpVersion(userId);
  const current = countsByUserId.get(userId);
  if (current === undefined) {
    return null;
  }
  const next = current + 1;
  countsByUserId.set(userId, next);
  notify(userId, next);
  return next;
}

export function subscribeProfilePostCount(
  userId: string,
  listener: ProfilePostCountListener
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

export function clearProfilePostCountForUser(userId: string): void {
  if (!userId) return;
  const hadEntry = countsByUserId.delete(userId);
  versionsByUserId.delete(userId);
  if (hadEntry) {
    notify(userId, null);
  }
}

export function clearProfilePostCounts(): void {
  const activeUserIds = Array.from(listenersByUserId.keys());
  countsByUserId.clear();
  versionsByUserId.clear();
  countedCreatedPostIds.clear();
  countedDeletedPostIds.clear();
  for (const userId of activeUserIds) {
    notify(userId, null);
  }
}
