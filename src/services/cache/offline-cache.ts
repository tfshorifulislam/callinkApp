import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { mergeEncryptedMessageRecord } from '@/components/message/chat/attachment-helpers';
import { ApiError } from '@/services/api/client';
import type { AppNotification } from '@/services/api/notifications.api';
import {
  clearStatusViewMemoryState,
  type PersistedStatusViewQueue,
} from '@/services/api/status-views';
import type {
  Chat,
  Message,
  PostEditQuota,
  PublicUser,
  StatusItem,
  UserProfile,
} from '@/types/chat';

const CACHE_DIR_NAME = 'callink_offline_cache';
const MAX_CACHED_CONVERSATIONS = 50;
const MAX_CACHED_MESSAGES = 100;
const MAX_CACHED_NOTIFICATIONS = 100;

function sanitizeKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_');
}

function getCacheDir(): Directory {
  const dir = new Directory(Paths.document, CACHE_DIR_NAME);
  if (!dir.exists) {
    dir.create({ idempotent: true });
  }
  return dir;
}

// ---------------------------------------------------------------------------
// Cache-first loading tiers: (1) in-memory RAM, (2) persistent JSON files
// below, (3) backend API. Every save/load pair in this module checks RAM
// first and populates RAM on a persistent hit (and on every save), so
// screens that re-mount within a session render instantly without disk I/O.
// RAM keys always embed the owning user id (`prefix:<userId>[:<id>]`) for
// per-user isolation; `clearAllMemoryCaches` is called on logout.
// ---------------------------------------------------------------------------

const memoryCache = new Map<string, unknown>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function getMemoryCachedJson<T>(key: string): T | null {
  if (!key || !memoryCache.has(key)) return null;
  return memoryCache.get(key) as T;
}

export function setMemoryCachedJson(key: string, value: unknown): void {
  if (!key) return;
  if (value === undefined || value === null) {
    memoryCache.delete(key);
    return;
  }
  memoryCache.set(key, value);
}

export function clearAllMemoryCaches(): void {
  memoryCache.clear();
  profileCacheVersions.clear();
  postEditQuotaByUser.clear();
  postEditQuotaVersions.clear();
  editedStatusesById.clear();
  clearStatusViewMemoryState();
}

/** Drops every RAM entry owned by `userId` (other users' entries remain). */
export function clearMemoryCacheForUser(userId: string): void {
  if (!userId) return;
  profileCacheVersions.delete(userId);
  postEditQuotaByUser.delete(userId);
  postEditQuotaVersions.delete(userId);
  const segment = sanitizeKey(userId);
  for (const key of Array.from(memoryCache.keys())) {
    if (key.includes(segment)) memoryCache.delete(key);
  }
}

/**
 * Shares one in-flight promise between concurrent identical requests
 * (same key). The entry is removed as soon as the request settles, so
 * later (non-concurrent) background refreshes still hit the network.
 */
export function runDeduped<T>(
  key: string,
  task: () => Promise<T>
): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;
  const promise = task();
  inFlightRequests.set(key, promise);
  const cleanup = () => {
    if (inFlightRequests.get(key) === promise) inFlightRequests.delete(key);
  };
  void promise.then(cleanup, cleanup);
  return promise;
}

function memoryKey(prefix: string, userId: string, extra?: string): string {
  const owner = sanitizeKey(userId || 'anon');
  return extra ? `${prefix}:${owner}:${sanitizeKey(extra)}` : `${prefix}:${owner}`;
}

async function readJson<T>(fileName: string): Promise<T | null> {
  if (Platform.OS === 'web') {
    try {
      const raw = globalThis.localStorage?.getItem(`callink.cache.${fileName}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
  try {
    const file = new File(getCacheDir(), fileName);
    if (!file.exists) return null;
    const text = await file.text();
    return text ? (JSON.parse(text) as T) : null;
  } catch {
    return null;
  }
}

async function writeJson(fileName: string, data: unknown): Promise<void> {
  const serialized = JSON.stringify(data);
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(`callink.cache.${fileName}`, serialized);
    } catch {
      // Ignore storage quota errors on web
    }
    return;
  }
  try {
    const file = new File(getCacheDir(), fileName);
    file.write(serialized);
  } catch {
    // Non-fatal cache write error
  }
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return (
      err.status === 0 ||
      err.code === 'NETWORK_ERROR' ||
      err.code === 'TIMEOUT'
    );
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('timed out') ||
      msg.includes('failed to fetch') ||
      msg.includes('offline')
    );
  }
  return false;
}

export function mergeMessages(
  existing: Message[],
  incoming: Message[]
): Message[] {
  const byId = new Map<string, Message>();
  // clientKey -> id index. Optimistic temps carry clientKey = their temp
  // id (see chat screen), so a server echo/re-fetch that carries that
  // clientKey replaces the temp instead of duplicating it. Server ids
  // are indexed too, covering temps whose id is the temp id itself.
  const idByClientKey = new Map<string, string>();

  const indexMessage = (msg: Message) => {
    idByClientKey.set(msg.id, msg.id);
    if (msg.clientKey) idByClientKey.set(msg.clientKey, msg.id);
    if (msg.clientMessageId) {
      idByClientKey.set(msg.clientMessageId, msg.id);
    }
  };

  for (const msg of existing) {
    byId.set(msg.id, msg);
    indexMessage(msg);
  }

  for (const next of incoming) {
    const clientKey = next.clientKey ?? next.clientMessageId ?? undefined;
    const matchedId = clientKey
      ? idByClientKey.get(clientKey)
      : undefined;
    const key = matchedId ?? next.id;
    const prev = byId.get(key);
    if (!prev) {
      byId.set(next.id, next);
      indexMessage(next);
      continue;
    }

    if (key !== next.id) byId.delete(key);
    byId.set(next.id, mergeEncryptedMessageRecord(prev, next));
    indexMessage(next);
  }

  return Array.from(byId.values()).sort(
    (a, b) =>
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

export async function saveCachedConversations(
  userId: string,
  chats: Chat[]
): Promise<void> {
  if (!userId) return;
  const trimmed = chats.slice(0, MAX_CACHED_CONVERSATIONS);
  setMemoryCachedJson(memoryKey('conversations', userId), trimmed);
  await writeJson(`conversations_${sanitizeKey(userId)}.json`, trimmed);
}

export async function loadCachedConversations(userId: string): Promise<Chat[]> {
  if (!userId) return [];
  const memory = getMemoryCachedJson<Chat[]>(
    memoryKey('conversations', userId)
  );
  if (memory) return memory;
  const data = await readJson<Chat[]>(
    `conversations_${sanitizeKey(userId)}.json`
  );
  const result = Array.isArray(data) ? data : [];
  if (result.length > 0) {
    setMemoryCachedJson(memoryKey('conversations', userId), result);
  }
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedConversations(userId: string): Chat[] | null {
  if (!userId) return null;
  return getMemoryCachedJson<Chat[]>(memoryKey('conversations', userId));
}

export async function saveCachedConversationDetail(
  userId: string,
  chat: Chat
): Promise<void> {
  if (!userId || !chat?.id) return;
  setMemoryCachedJson(memoryKey('chat', userId, chat.id), chat);
  await writeJson(
    `chat_${sanitizeKey(userId)}_${sanitizeKey(chat.id)}.json`,
    chat
  );
}

export async function loadCachedConversationDetail(
  userId: string,
  conversationId: string
): Promise<Chat | null> {
  if (!userId || !conversationId) return null;
  const memory = getMemoryCachedJson<Chat>(
    memoryKey('chat', userId, conversationId)
  );
  if (memory) return memory;
  const data = await readJson<Chat>(
    `chat_${sanitizeKey(userId)}_${sanitizeKey(conversationId)}.json`
  );
  if (data) {
    setMemoryCachedJson(memoryKey('chat', userId, conversationId), data);
  }
  return data;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedConversationDetail(
  userId: string,
  conversationId: string
): Chat | null {
  if (!userId || !conversationId) return null;
  return getMemoryCachedJson<Chat>(memoryKey('chat', userId, conversationId));
}

// Optimistic temp message ids (chat screen OPTIMISTIC_ID_PREFIX). Temps
// are an in-memory sending affordance only: they must never be persisted
// or restored from cache as ghost "sending" messages on reopen.
const OPTIMISTIC_MESSAGE_ID_PREFIX = 'temp-';

function isPersistableMessage(msg: Message): boolean {
  if (
    !msg ||
    typeof msg.id !== 'string' ||
    msg.id.startsWith(OPTIMISTIC_MESSAGE_ID_PREFIX)
  ) {
    return false;
  }
  // Never persist (or restore) a message whose backend expiry instant
  // has passed — expired content must not reappear from cache after a
  // restart. Live removal while viewing is handled by the
  // `message:expired` socket event; this covers offline expiry.
  if (msg.expiresAt) {
    const expiresAtMs = Date.parse(msg.expiresAt);
    if (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

export async function saveCachedMessages(
  userId: string,
  conversationId: string,
  messages: Message[]
): Promise<void> {
  if (!userId || !conversationId) return;
  const trimmed = messages
    .filter(isPersistableMessage)
    .slice(-MAX_CACHED_MESSAGES);
  setMemoryCachedJson(memoryKey('messages', userId, conversationId), trimmed);
  await writeJson(
    `messages_${sanitizeKey(userId)}_${sanitizeKey(conversationId)}.json`,
    trimmed
  );
}

export async function loadCachedMessages(
  userId: string,
  conversationId: string
): Promise<Message[]> {
  if (!userId || !conversationId) return [];
  const memory = getMemoryCachedJson<Message[]>(
    memoryKey('messages', userId, conversationId)
  );
  if (memory) return memory.filter(isPersistableMessage);
  const data = await readJson<Message[]>(
    `messages_${sanitizeKey(userId)}_${sanitizeKey(conversationId)}.json`
  );
  const result = (Array.isArray(data) ? data : []).filter(isPersistableMessage);
  if (result.length > 0) {
    setMemoryCachedJson(
      memoryKey('messages', userId, conversationId),
      result
    );
  }
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedMessages(
  userId: string,
  conversationId: string
): Message[] | null {
  if (!userId || !conversationId) return null;
  const memory = getMemoryCachedJson<Message[]>(
    memoryKey('messages', userId, conversationId)
  );
  // Expiry-filtered like the disk path so an expired message never
  // reseeds the screen (also drops any legacy persisted temps).
  return memory ? memory.filter(isPersistableMessage) : null;
}

export async function saveCachedNotifications(
  userId: string,
  notifications: AppNotification[]
): Promise<void> {
  if (!userId) return;
  const trimmed = notifications.slice(0, MAX_CACHED_NOTIFICATIONS);
  setMemoryCachedJson(memoryKey('notifications', userId), trimmed);
  await writeJson(
    `notifications_${sanitizeKey(userId)}.json`,
    trimmed
  );
}

export async function loadCachedNotifications(
  userId: string
): Promise<AppNotification[]> {
  if (!userId) return [];
  const memory = getMemoryCachedJson<AppNotification[]>(
    memoryKey('notifications', userId)
  );
  if (memory) return memory;
  const data = await readJson<AppNotification[]>(
    `notifications_${sanitizeKey(userId)}.json`
  );
  const result = Array.isArray(data) ? data : [];
  if (result.length > 0) {
    setMemoryCachedJson(memoryKey('notifications', userId), result);
  }
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedNotifications(
  userId: string
): AppNotification[] | null {
  if (!userId) return null;
  return getMemoryCachedJson<AppNotification[]>(
    memoryKey('notifications', userId)
  );
}

function sanitizeUnreadCount(count: unknown): number {
  return typeof count === 'number' && Number.isFinite(count) && count > 0
    ? Math.floor(count)
    : 0;
}

export async function saveCachedUnreadNotificationCount(
  userId: string,
  count: number
): Promise<void> {
  if (!userId) return;
  const safeCount = sanitizeUnreadCount(count);
  setMemoryCachedJson(
    memoryKey('notifications_unread', userId),
    safeCount
  );
  await writeJson(`notifications_unread_${sanitizeKey(userId)}.json`, {
    count: safeCount,
  });
}

export async function loadCachedUnreadNotificationCount(
  userId: string
): Promise<number> {
  if (!userId) return 0;
  const memory = getMemoryCachedJson<number>(
    memoryKey('notifications_unread', userId)
  );
  if (memory !== null) return memory;
  const data = await readJson<{ count?: unknown }>(
    `notifications_unread_${sanitizeKey(userId)}.json`
  );
  const count = sanitizeUnreadCount(data?.count);
  setMemoryCachedJson(memoryKey('notifications_unread', userId), count);
  return count;
}

/** Synchronous RAM-only read (null on RAM miss; 0 is a valid cached value). */
export function getMemoryCachedUnreadNotificationCount(
  userId: string
): number | null {
  if (!userId) return null;
  return getMemoryCachedJson<number>(
    memoryKey('notifications_unread', userId)
  );
}

// Unread incoming Mutual-request count (bottom-nav badge): same tiers as
// the notification count above. The server count remains authoritative;
// this only seeds the badge instantly on launch (including offline).
export async function saveCachedMutualUnreadCount(
  userId: string,
  count: number
): Promise<void> {
  if (!userId) return;
  const safeCount = sanitizeUnreadCount(count);
  setMemoryCachedJson(
    memoryKey('mutual_unread', userId),
    safeCount
  );
  await writeJson(`mutual_unread_${sanitizeKey(userId)}.json`, {
    count: safeCount,
  });
}

export async function loadCachedMutualUnreadCount(
  userId: string
): Promise<number> {
  if (!userId) return 0;
  const memory = getMemoryCachedJson<number>(
    memoryKey('mutual_unread', userId)
  );
  if (memory !== null) return memory;
  const data = await readJson<{ count?: unknown }>(
    `mutual_unread_${sanitizeKey(userId)}.json`
  );
  const count = sanitizeUnreadCount(data?.count);
  setMemoryCachedJson(memoryKey('mutual_unread', userId), count);
  return count;
}

/** Synchronous RAM-only read (null on RAM miss; 0 is a valid cached value). */
export function getMemoryCachedMutualUnreadCount(
  userId: string
): number | null {
  if (!userId) return null;
  return getMemoryCachedJson<number>(
    memoryKey('mutual_unread', userId)
  );
}

// ---------------------------------------------------------------------------
// Contacts / profile / Mutual lists / friendship statuses. Same tiers as
// above: RAM first, then the per-user persistent JSON file, then the API
// (callers always background-refresh and replace, so fresh server data
// remains the source of truth). Mutual lists cache the first page only;
// later pages keep using live pagination as before.
// ---------------------------------------------------------------------------

const MAX_CACHED_CONTACTS = 500;

export async function saveCachedContacts(
  userId: string,
  contacts: PublicUser[]
): Promise<void> {
  if (!userId || !Array.isArray(contacts)) return;
  const trimmed = contacts.slice(0, MAX_CACHED_CONTACTS);
  setMemoryCachedJson(memoryKey('contacts', userId), trimmed);
  await writeJson(`contacts_${sanitizeKey(userId)}.json`, trimmed);
}

export async function loadCachedContacts(
  userId: string
): Promise<PublicUser[]> {
  if (!userId) return [];
  const memory = getMemoryCachedJson<PublicUser[]>(
    memoryKey('contacts', userId)
  );
  if (memory) return memory;
  const data = await readJson<PublicUser[]>(
    `contacts_${sanitizeKey(userId)}.json`
  );
  const result = Array.isArray(data) ? data : [];
  if (result.length > 0) {
    setMemoryCachedJson(memoryKey('contacts', userId), result);
  }
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedContacts(
  userId: string
): PublicUser[] | null {
  if (!userId) return null;
  return getMemoryCachedJson<PublicUser[]>(memoryKey('contacts', userId));
}

type ProfileUpdateListener = (profile: UserProfile) => void;
const profileListenersByUser = new Map<string, Set<ProfileUpdateListener>>();
const profileCacheVersions = new Map<string, number>();

/** Monotonic version per user bumped on authoritative profile saves. */
export function getProfileCacheVersion(userId: string): number {
  if (!userId) return 0;
  return profileCacheVersions.get(userId) ?? 0;
}

/** Subscribes a mounted screen/panel to live own-profile cache writes. */
export function subscribeProfileUpdates(
  userId: string,
  listener: ProfileUpdateListener
): () => void {
  if (!userId) return () => {};
  let set = profileListenersByUser.get(userId);
  if (!set) {
    set = new Set();
    profileListenersByUser.set(userId, set);
  }
  set.add(listener);
  return () => {
    const current = profileListenersByUser.get(userId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) profileListenersByUser.delete(userId);
  };
}

export async function saveCachedProfile(
  userId: string,
  profile: UserProfile,
  options?: { authoritative?: boolean }
): Promise<void> {
  if (!userId || !profile?.id) return;
  if (options?.authoritative !== false) {
    profileCacheVersions.set(
      userId,
      (profileCacheVersions.get(userId) ?? 0) + 1
    );
  }
  setMemoryCachedJson(memoryKey('profile', userId), profile);
  const listeners = profileListenersByUser.get(userId);
  if (listeners) {
    for (const listener of listeners) {
      listener(profile);
    }
  }
  await writeJson(`profile_${sanitizeKey(userId)}.json`, profile);
}

export async function loadCachedProfile(
  userId: string
): Promise<UserProfile | null> {
  if (!userId) return null;
  const memory = getMemoryCachedJson<UserProfile>(
    memoryKey('profile', userId)
  );
  if (memory) return memory;
  const data = await readJson<UserProfile>(
    `profile_${sanitizeKey(userId)}.json`
  );
  if (data?.id) {
    setMemoryCachedJson(memoryKey('profile', userId), data);
    return data;
  }
  return null;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedProfile(userId: string): UserProfile | null {
  if (!userId) return null;
  return getMemoryCachedJson<UserProfile>(memoryKey('profile', userId));
}

/**
 * Per-user public-profile cache (other users' profiles), keyed strictly
 * by user ID so a cached entry can never satisfy a different user.
 * Mirrors the own-profile cache above (RAM + disk JSON).
 */
export async function saveCachedPublicProfile(
  userId: string,
  profile: PublicUser
): Promise<void> {
  if (!userId || !profile?.id || profile.id !== userId) return;
  setMemoryCachedJson(memoryKey('profile-user', userId), profile);
  await writeJson(`profile_user_${sanitizeKey(userId)}.json`, profile);
}

export async function loadCachedPublicProfile(
  userId: string
): Promise<PublicUser | null> {
  if (!userId) return null;
  const memory = getMemoryCachedJson<PublicUser>(
    memoryKey('profile-user', userId)
  );
  if (memory?.id === userId) return memory;
  const data = await readJson<PublicUser>(
    `profile_user_${sanitizeKey(userId)}.json`
  );
  if (data?.id === userId) {
    setMemoryCachedJson(memoryKey('profile-user', userId), data);
    return data;
  }
  return null;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedPublicProfile(
  userId: string
): PublicUser | null {
  if (!userId) return null;
  const cached = getMemoryCachedJson<PublicUser>(
    memoryKey('profile-user', userId)
  );
  return cached?.id === userId ? cached : null;
}

export type CachedListPage<T> = {
  items: T[];
  page: number;
  totalPages: number;
  total: number;
  savedAt: number;
};

export async function saveCachedMutualList<T>(
  userId: string,
  tab: 'incoming' | 'outgoing' | 'all',
  value: Omit<CachedListPage<T>, 'savedAt'>
): Promise<void> {
  if (!userId || !Array.isArray(value?.items)) return;
  const payload: CachedListPage<T> = { ...value, savedAt: Date.now() };
  setMemoryCachedJson(memoryKey('mutual', userId, tab), payload);
  await writeJson(
    `mutual_${sanitizeKey(userId)}_${sanitizeKey(tab)}.json`,
    payload
  );
}

export async function loadCachedMutualList<T>(
  userId: string,
  tab: 'incoming' | 'outgoing' | 'all'
): Promise<CachedListPage<T> | null> {
  if (!userId) return null;
  const memory = getMemoryCachedJson<CachedListPage<T>>(
    memoryKey('mutual', userId, tab)
  );
  if (memory) return memory;
  const data = await readJson<CachedListPage<T>>(
    `mutual_${sanitizeKey(userId)}_${sanitizeKey(tab)}.json`
  );
  if (!data || !Array.isArray(data.items)) return null;
  const result: CachedListPage<T> = {
    items: data.items,
    page: typeof data.page === 'number' ? data.page : 1,
    totalPages: typeof data.totalPages === 'number' ? data.totalPages : 1,
    total: typeof data.total === 'number' ? data.total : data.items.length,
    savedAt: typeof data.savedAt === 'number' ? data.savedAt : 0,
  };
  setMemoryCachedJson(memoryKey('mutual', userId, tab), result);
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedMutualList<T>(
  userId: string,
  tab: 'incoming' | 'outgoing' | 'all'
): CachedListPage<T> | null {
  if (!userId) return null;
  return getMemoryCachedJson<CachedListPage<T>>(
    memoryKey('mutual', userId, tab)
  );
}

export type CachedFriendshipEntry = {
  status: string;
  requestId: string | null;
};

export type CachedFriendshipStatuses = Record<string, CachedFriendshipEntry>;

type FriendshipUpdateListener = (
  targetUserId: string,
  entry: CachedFriendshipEntry
) => void;

const friendshipListenersByUser = new Map<
  string,
  Set<FriendshipUpdateListener>
>();
const friendshipServerVersions = new Map<string, number>();
const friendshipWriteTimers = new Map<string, ReturnType<typeof setTimeout>>();

function friendshipPairKey(userId: string, targetUserId: string): string {
  return `${userId}:${targetUserId}`;
}

export function getFriendshipPairVersion(
  userId: string,
  targetUserId: string
): number {
  if (!userId || !targetUserId) return 0;
  return (
    friendshipServerVersions.get(friendshipPairKey(userId, targetUserId)) ?? 0
  );
}

export function subscribeFriendshipUpdates(
  userId: string,
  listener: FriendshipUpdateListener
): () => void {
  if (!userId) return () => {};
  let set = friendshipListenersByUser.get(userId);
  if (!set) {
    set = new Set();
    friendshipListenersByUser.set(userId, set);
  }
  set.add(listener);
  return () => {
    const current = friendshipListenersByUser.get(userId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) friendshipListenersByUser.delete(userId);
  };
}

function scheduleFriendshipCacheWrite(
  userId: string,
  statuses: CachedFriendshipStatuses
): void {
  const existingTimer = friendshipWriteTimers.get(userId);
  if (existingTimer) clearTimeout(existingTimer);
  const timer = setTimeout(() => {
    friendshipWriteTimers.delete(userId);
    void writeJson(`friendships_${sanitizeKey(userId)}.json`, statuses);
  }, 350);
  friendshipWriteTimers.set(userId, timer);
}

export function upsertCachedFriendshipStatus(
  userId: string,
  targetUserId: string,
  entry: CachedFriendshipEntry,
  options?: { authoritative?: boolean }
): void {
  if (!userId || !targetUserId || userId === targetUserId) return;
  const authoritative = options?.authoritative !== false;
  if (authoritative) {
    const pKey = friendshipPairKey(userId, targetUserId);
    friendshipServerVersions.set(
      pKey,
      (friendshipServerVersions.get(pKey) ?? 0) + 1
    );
  }
  const existing = getMemoryCachedFriendshipStatuses(userId) ?? {};
  const prev = existing[targetUserId];
  if (
    !authoritative &&
    prev?.status === entry.status &&
    prev?.requestId === entry.requestId
  ) {
    return;
  }
  const next: CachedFriendshipStatuses = {
    ...existing,
    [targetUserId]: entry,
  };
  setMemoryCachedJson(memoryKey('friendships', userId), next);
  scheduleFriendshipCacheWrite(userId, next);

  if (authoritative) {
    const listeners = friendshipListenersByUser.get(userId);
    if (listeners) {
      for (const listener of listeners) {
        listener(targetUserId, entry);
      }
    }
  }
}

export async function saveCachedFriendshipStatuses(
  userId: string,
  statuses: CachedFriendshipStatuses
): Promise<void> {
  if (!userId || !statuses || typeof statuses !== 'object') return;
  const existing = getMemoryCachedFriendshipStatuses(userId) ?? {};
  const merged = { ...existing, ...statuses };
  setMemoryCachedJson(memoryKey('friendships', userId), merged);
  await writeJson(`friendships_${sanitizeKey(userId)}.json`, merged);
}

export async function loadCachedFriendshipStatuses(
  userId: string
): Promise<CachedFriendshipStatuses | null> {
  if (!userId) return null;
  const memory = getMemoryCachedJson<CachedFriendshipStatuses>(
    memoryKey('friendships', userId)
  );
  if (memory) return memory;
  const data = await readJson<CachedFriendshipStatuses>(
    `friendships_${sanitizeKey(userId)}.json`
  );
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const inFlightMemory = getMemoryCachedJson<CachedFriendshipStatuses>(
    memoryKey('friendships', userId)
  );
  const merged = inFlightMemory ? { ...data, ...inFlightMemory } : data;
  setMemoryCachedJson(memoryKey('friendships', userId), merged);
  return merged;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedFriendshipStatuses(
  userId: string
): CachedFriendshipStatuses | null {
  if (!userId) return null;
  return getMemoryCachedJson<CachedFriendshipStatuses>(
    memoryKey('friendships', userId)
  );
}

// ---------------------------------------------------------------------------
// Shared media cache (Chat + Status): ONE index and ONE global budget.
//
// Hard limit: 500 MB TOTAL across chat media, status media, shared avatars,
// and metadata. Media may use at most (500 MB - metadata reserve), so the
// JSON metadata (conversations/messages/statuses) always has room and is
// never evicted by media. Eviction is LRU by lastAccessedAt (expired first),
// skipping entries currently in use (e.g. the actively playing video).
// ---------------------------------------------------------------------------

export const MAX_SHARED_CACHE_BYTES = 500 * 1024 * 1024;
const METADATA_RESERVE_BYTES = 10 * 1024 * 1024;
export const MAX_MEDIA_CACHE_BYTES =
  MAX_SHARED_CACHE_BYTES - METADATA_RESERVE_BYTES;

const MEDIA_DIR_NAME = 'shared-media';
const MEDIA_INDEX_FILE = 'media-cache-index.json';
const MAX_CACHED_STATUSES = 50;

export type CacheMediaKind = 'image' | 'video' | 'audio' | 'file';
export type CacheMediaScope = 'chat' | 'status' | 'shared';

export type CacheDiagnostics = {
  totalCacheSizeBytes: number;
  totalCacheSizeMb: number;
  maxCacheSizeBytes: number;
  chatCacheSizeBytes: number;
  statusCacheSizeBytes: number;
  sharedMediaSizeBytes: number;
  metadataSizeBytes: number;
  imageCount: number;
  videoCount: number;
  audioCount: number;
  fileCount: number;
  messageCount: number;
  statusCount: number;
};

type MediaCacheEntry = {
  key: string;
  scope: CacheMediaScope;
  kind: CacheMediaKind;
  localUri: string;
  url: string | null;
  fileName: string;
  sizeBytes: number;
  createdAt: number;
  lastAccessedAt: number;
  expiresAt: number | null;
};

type MediaCacheIndex = {
  version: 1;
  entries: Record<string, MediaCacheEntry>;
};

let mediaIndex: MediaCacheIndex | null = null;
let mediaIndexLoad: Promise<MediaCacheIndex> | null = null;
let mediaMutationQueue: Promise<unknown> = Promise.resolve();
const mediaDownloadsInFlight = new Map<string, Promise<string | null>>();
const mediaInUseCounts = new Map<string, number>();

function getMediaDir(): Directory {
  return new Directory(getCacheDir(), MEDIA_DIR_NAME);
}

function ensureMediaDir(): Directory {
  const dir = getMediaDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function getMediaIndexFile(): File {
  return new File(getCacheDir(), MEDIA_INDEX_FILE);
}

function deleteMediaFile(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best-effort cleanup only.
  }
}

function totalMediaBytes(index: MediaCacheIndex): number {
  return Object.values(index.entries).reduce(
    (sum, entry) => sum + (entry.sizeBytes || 0),
    0
  );
}

function persistMediaIndex(index: MediaCacheIndex): void {
  try {
    getMediaIndexFile().write(JSON.stringify(index));
  } catch {
    // Index persistence is best-effort; files are revalidated on load.
  }
}

function enqueueMediaMutation<T>(task: () => Promise<T> | T): Promise<T> {
  const run = mediaMutationQueue.then(task, task);
  mediaMutationQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function loadMediaIndex(): Promise<MediaCacheIndex> {
  if (mediaIndex) return mediaIndex;
  if (!mediaIndexLoad) {
    mediaIndexLoad = (async (): Promise<MediaCacheIndex> => {
      const empty: MediaCacheIndex = { version: 1, entries: {} };
      try {
        const file = getMediaIndexFile();
        if (!file.exists) {
          mediaIndex = empty;
          return empty;
        }
        const parsed = JSON.parse(await file.text()) as MediaCacheIndex;
        const entries: Record<string, MediaCacheEntry> = {};
        const rawEntries =
          parsed && typeof parsed.entries === 'object' && parsed.entries !== null
            ? parsed.entries
            : {};
        let changed = false;
        for (const [key, entry] of Object.entries(rawEntries)) {
          if (!entry || typeof entry.localUri !== 'string') {
            changed = true;
            continue;
          }
          const localFile = new File(entry.localUri);
          if (!localFile.exists) {
            changed = true;
            continue;
          }
          const refreshed: MediaCacheEntry = {
            ...entry,
            key,
            sizeBytes: localFile.size || entry.sizeBytes || 0,
          };
          if (refreshed.sizeBytes !== entry.sizeBytes) changed = true;
          entries[key] = refreshed;
        }
        mediaIndex = { version: 1, entries };
        if (changed) persistMediaIndex(mediaIndex);
        return mediaIndex;
      } catch {
        mediaIndex = empty;
        return empty;
      }
    })();
  }
  return mediaIndexLoad;
}

/**
 * Evicts least-recently-used entries (expired first) until
 * `currentTotal + incomingBytes` fits the media budget. Entries marked
 * in-use and `protectedKey` (the file being added) are never evicted.
 */
function evictMediaForCapacity(
  index: MediaCacheIndex,
  incomingBytes: number,
  protectedKey?: string
): void {
  const now = Date.now();
  const candidates = Object.values(index.entries)
    .filter(
      (entry) =>
        entry.key !== protectedKey &&
        (mediaInUseCounts.get(entry.key) ?? 0) === 0
    )
    .sort((a, b) => {
      const aExpired = a.expiresAt !== null && a.expiresAt <= now ? 0 : 1;
      const bExpired = b.expiresAt !== null && b.expiresAt <= now ? 0 : 1;
      if (aExpired !== bExpired) return aExpired - bExpired;
      return a.lastAccessedAt - b.lastAccessedAt;
    });

  let total = totalMediaBytes(index);
  for (const candidate of candidates) {
    if (total + incomingBytes <= MAX_MEDIA_CACHE_BYTES) break;
    deleteMediaFile(candidate.localUri);
    delete index.entries[candidate.key];
    total -= candidate.sizeBytes || 0;
  }
}

export async function getCachedMediaUri(
  key: string
): Promise<string | null> {
  if (!key) return null;
  const index = await loadMediaIndex();
  const entry = index.entries[key];
  if (!entry) return null;

  const file = new File(entry.localUri);
  if (!file.exists) {
    delete index.entries[key];
    persistMediaIndex(index);
    return null;
  }
  if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
    delete index.entries[key];
    persistMediaIndex(index);
    deleteMediaFile(entry.localUri);
    return null;
  }
  entry.sizeBytes = file.size || entry.sizeBytes;
  entry.lastAccessedAt = Date.now();
  persistMediaIndex(index);
  return entry.localUri;
}

export async function touchCachedMedia(key: string): Promise<void> {
  const index = await loadMediaIndex();
  const entry = index.entries[key];
  if (entry) {
    entry.lastAccessedAt = Date.now();
    persistMediaIndex(index);
  }
}

/** Marks media as currently being played/shown so LRU eviction skips it. */
export function setCachedMediaInUse(key: string, inUse: boolean): void {
  if (!key) return;
  const current = mediaInUseCounts.get(key) ?? 0;
  if (inUse) {
    mediaInUseCounts.set(key, current + 1);
  } else if (current <= 1) {
    mediaInUseCounts.delete(key);
  } else {
    mediaInUseCounts.set(key, current - 1);
  }
}

function extensionForKind(kind: CacheMediaKind): string {
  switch (kind) {
    case 'image':
      return 'jpg';
    case 'video':
      return 'mp4';
    case 'audio':
      return 'm4a';
    default:
      return 'bin';
  }
}

function mediaFileName(params: {
  key: string;
  url: string;
  kind: CacheMediaKind;
  fileName?: string | null;
}): string {
  const fromUrl =
    params.url.split(/[?#]/)[0].split('/').pop() ?? '';
  const rawBase = params.fileName || fromUrl || 'media';
  let safeBase = sanitizeKey(rawBase).slice(0, 80) || 'media';
  if (!/\.[A-Za-z0-9]{2,5}$/.test(safeBase)) {
    safeBase = `${safeBase}.${extensionForKind(params.kind)}`;
  }
  const keySlug = sanitizeKey(params.key).slice(0, 100) || 'media';
  return `${keySlug}__${safeBase}`;
}

export type CacheMediaRequest = {
  key: string;
  url: string;
  kind: CacheMediaKind;
  scope: CacheMediaScope;
  fileName?: string | null;
  headers?: Record<string, string>;
  expiresAt?: number | null;
};

/**
 * Downloads `url` into the shared media cache (once per key; concurrent
 * callers share the in-flight download) and returns the local file URI.
 * Only successfully downloaded files are registered. Returns null when the
 * file cannot be downloaded or cannot fit within the global budget, in
 * which case the caller should fall back to the remote URL.
 */
export async function cacheMediaFile(
  request: CacheMediaRequest
): Promise<string | null> {
  const { key, url } = request;
  if (!key || !url) return null;

  const inFlight = mediaDownloadsInFlight.get(key);
  if (inFlight) return inFlight;

  const promise = (async (): Promise<string | null> => {
    const existingUri = await getCachedMediaUri(key);
    if (existingUri) return existingUri;
    if (!/^https?:\/\//i.test(url)) return null;

    const dir = ensureMediaDir();
    const destination = new File(
      dir,
      mediaFileName({
        key,
        url,
        kind: request.kind,
        fileName: request.fileName,
      })
    );
    if (destination.exists) deleteMediaFile(destination.uri);

    try {
      const downloaded = await File.downloadFileAsync(url, destination, {
        headers: request.headers,
        idempotent: true,
      });
      if (!downloaded.exists) return null;

      const sizeBytes = downloaded.size;
      if (sizeBytes <= 0 || sizeBytes > MAX_MEDIA_CACHE_BYTES) {
        deleteMediaFile(downloaded.uri);
        return null;
      }

      await enqueueMediaMutation(async () => {
        const index = await loadMediaIndex();
        const previous = index.entries[key];
        if (previous && previous.localUri !== downloaded.uri) {
          deleteMediaFile(previous.localUri);
        }
        evictMediaForCapacity(index, sizeBytes, key);
        const now = Date.now();
        index.entries[key] = {
          key,
          scope: request.scope,
          kind: request.kind,
          localUri: downloaded.uri,
          url,
          fileName: request.fileName || destination.name,
          sizeBytes,
          createdAt: previous?.createdAt ?? now,
          lastAccessedAt: now,
          expiresAt: request.expiresAt ?? null,
        };
        persistMediaIndex(index);
      });

      return downloaded.uri;
    } catch {
      // Android may leave a partial file behind on failed downloads.
      deleteMediaFile(destination.uri);
      return null;
    }
  })();

  mediaDownloadsInFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    mediaDownloadsInFlight.delete(key);
  }
}

/**
 * Registers an already-downloaded cache file (e.g. a decrypted attachment in
 * the OS cache dir) with the shared index so it counts toward the global
 * budget and is LRU-evicted with everything else. The file itself is only
 * ever deleted by eviction of this cache entry.
 */
export async function registerCachedMediaFile(params: {
  key: string;
  localUri: string;
  kind: CacheMediaKind;
  scope: CacheMediaScope;
  url?: string | null;
  expiresAt?: number | null;
}): Promise<string | null> {
  const file = new File(params.localUri);
  if (!file.exists) return null;
  const sizeBytes = file.size;
  if (sizeBytes <= 0 || sizeBytes > MAX_MEDIA_CACHE_BYTES) {
    // Oversized for the shared budget: leave it usable now, untracked.
    return params.localUri;
  }

  await enqueueMediaMutation(async () => {
    const index = await loadMediaIndex();
    const previous = index.entries[params.key];
    let replacingBytes = 0;
    if (previous && previous.localUri !== params.localUri) {
      deleteMediaFile(previous.localUri);
      delete index.entries[params.key];
    } else if (previous) {
      replacingBytes = previous.sizeBytes || 0;
    }
    evictMediaForCapacity(
      index,
      Math.max(0, sizeBytes - replacingBytes),
      params.key
    );
    const now = Date.now();
    index.entries[params.key] = {
      key: params.key,
      scope: params.scope,
      kind: params.kind,
      localUri: params.localUri,
      url: params.url ?? previous?.url ?? null,
      fileName: file.name,
      sizeBytes,
      createdAt: previous?.createdAt ?? now,
      lastAccessedAt: now,
      expiresAt: params.expiresAt ?? previous?.expiresAt ?? null,
    };
    persistMediaIndex(index);
  });

  return params.localUri;
}

export async function removeCachedMedia(key: string): Promise<void> {
  await enqueueMediaMutation(async () => {
    const index = await loadMediaIndex();
    const entry = index.entries[key];
    if (!entry) return;
    delete index.entries[key];
    persistMediaIndex(index);
    deleteMediaFile(entry.localUri);
  });
}

/**
 * Removes expired/missing entries, enforces the global budget, and deletes
 * orphaned files in the managed media directory (skipping very recent files
 * so in-flight downloads are never disturbed).
 */
export async function pruneSharedCache(): Promise<void> {
  await enqueueMediaMutation(async () => {
    const index = await loadMediaIndex();
    const now = Date.now();
    let changed = false;

    for (const entry of Object.values(index.entries)) {
      const expired = entry.expiresAt !== null && entry.expiresAt <= now;
      if (expired || !new File(entry.localUri).exists) {
        delete index.entries[entry.key];
        if (expired) deleteMediaFile(entry.localUri);
        changed = true;
      }
    }

    evictMediaForCapacity(index, 0);
    persistMediaIndex(index);

    try {
      const dir = getMediaDir();
      if (dir.exists) {
        const known = new Set(
          Object.values(index.entries).map((entry) => entry.localUri)
        );
        for (const item of dir.list()) {
          if (item instanceof File && !known.has(item.uri)) {
            const modified = item.lastModified ?? 0;
            if (!modified || now - modified > 120_000) {
              deleteMediaFile(item.uri);
              changed = true;
            }
          }
        }
      }
    } catch {
      // Directory may not exist yet on a fresh install.
    }
    if (changed) persistMediaIndex(index);
  });
}

function toMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

/** Diagnostics only — not surfaced in the UI. Sizes are measured from disk. */
export async function getCacheDiagnostics(): Promise<CacheDiagnostics> {
  const index = await loadMediaIndex();

  let scannedTotalBytes = 0;
  let metadataSizeBytes = 0;
  let messageCount = 0;
  let statusCount = 0;

  try {
    const dir = getCacheDir();
    if (dir.exists) {
      for (const item of dir.list()) {
        if (item instanceof File) {
          metadataSizeBytes += item.size || 0;
          scannedTotalBytes += item.size || 0;
          if (item.name.startsWith('messages_')) {
            try {
              const parsed = JSON.parse(await item.text()) as unknown;
              if (Array.isArray(parsed)) messageCount += parsed.length;
            } catch {
              // Corrupt entry: ignore for counting.
            }
          } else if (item.name.startsWith('statuses_')) {
            try {
              const parsed = JSON.parse(await item.text()) as {
                items?: unknown[];
              };
              if (Array.isArray(parsed.items)) statusCount += parsed.items.length;
            } catch {
              // Corrupt entry: ignore for counting.
            }
          }
        } else if (item instanceof Directory) {
          for (const child of item.list()) {
            if (child instanceof File) scannedTotalBytes += child.size || 0;
          }
        }
      }
    }
  } catch {
    // Fall back to index-based accounting below.
  }

  let chatCacheSizeBytes = 0;
  let statusCacheSizeBytes = 0;
  let sharedMediaSizeBytes = 0;
  let mediaBytes = 0;
  let imageCount = 0;
  let videoCount = 0;
  let audioCount = 0;
  let fileCount = 0;

  for (const entry of Object.values(index.entries)) {
    const size = entry.sizeBytes || 0;
    mediaBytes += size;
    if (entry.scope === 'chat') chatCacheSizeBytes += size;
    else if (entry.scope === 'status') statusCacheSizeBytes += size;
    else sharedMediaSizeBytes += size;
    if (entry.kind === 'image') imageCount += 1;
    else if (entry.kind === 'video') videoCount += 1;
    else if (entry.kind === 'audio') audioCount += 1;
    else fileCount += 1;
  }

  const totalCacheSizeBytes =
    scannedTotalBytes > 0
      ? scannedTotalBytes
      : metadataSizeBytes + mediaBytes;

  return {
    totalCacheSizeBytes,
    totalCacheSizeMb: toMb(totalCacheSizeBytes),
    maxCacheSizeBytes: MAX_SHARED_CACHE_BYTES,
    chatCacheSizeBytes,
    statusCacheSizeBytes,
    sharedMediaSizeBytes,
    metadataSizeBytes,
    imageCount,
    videoCount,
    audioCount,
    fileCount,
    messageCount,
    statusCount,
  };
}

/**
 * Clears ALL app cache data: every RAM JSON entry, all deduped-request
 * bookkeeping, and every file under the offline-cache root (JSON caches
 * for profile/conversations/messages/notifications/mutual/feed plus the
 * shared-media directory and media index). Serialized through the media
 * mutation queue so in-flight downloads cannot interleave. Account data,
 * credentials, settings, E2EE keys, and server data live outside this
 * cache root and are never touched. Best-effort per file: a partial
 * failure leaves the remaining files in place (callers should re-read
 * diagnostics afterwards to reflect the actual remaining usage).
 */
export async function clearAllAppCaches(): Promise<void> {
  clearAllMemoryCaches();
  inFlightRequests.clear();
  await enqueueMediaMutation(async () => {
    mediaIndex = null;
    mediaIndexLoad = null;
    mediaDownloadsInFlight.clear();
    if (Platform.OS === 'web') {
      try {
        const storage = globalThis.localStorage;
        if (storage) {
          Object.keys(storage)
            .filter((key) => key.startsWith('callink.cache.'))
            .forEach((key) => storage.removeItem(key));
        }
      } catch {
        // Best-effort cleanup only.
      }
      return;
    }
    try {
      const dir = getCacheDir();
      if (dir.exists) {
        for (const item of dir.list()) {
          try {
            if (item instanceof File) {
              item.delete();
            } else if (item instanceof Directory) {
              for (const child of item.list()) {
                if (child instanceof File) {
                  try {
                    child.delete();
                  } catch {
                    // Best-effort cleanup only.
                  }
                }
              }
            }
          } catch {
            // Best-effort cleanup only.
          }
        }
      }
    } catch {
      // Best-effort cleanup only.
    }
  });
}

// ---------------------------------------------------------------------------
// Status feed metadata cache (same JSON store as chats; order preserved).
// ---------------------------------------------------------------------------

export type CachedStatuses = {
  items: StatusItem[];
  page: number;
  totalPages: number;
  savedAt: number;
};

function statusesCacheFileName(userId: string): string {
  return `statuses_${sanitizeKey(userId || 'anon')}.json`;
}

export async function saveCachedStatuses(
  userId: string,
  items: StatusItem[],
  page = 1,
  totalPages = 1
): Promise<void> {
  const seen = new Set<string>();
  const deduped = items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const payload: CachedStatuses = {
    items: deduped.slice(0, MAX_CACHED_STATUSES),
    page,
    totalPages,
    savedAt: Date.now(),
  };
  setMemoryCachedJson(memoryKey('statuses', userId), payload);
  await writeJson(statusesCacheFileName(userId), payload satisfies CachedStatuses);
}

export async function loadCachedStatuses(
  userId: string
): Promise<CachedStatuses | null> {
  const memory = getMemoryCachedJson<CachedStatuses>(
    memoryKey('statuses', userId)
  );
  if (memory) return memory;
  const data = await readJson<CachedStatuses>(statusesCacheFileName(userId));
  if (!data || !Array.isArray(data.items)) return null;
  const result: CachedStatuses = {
    items: data.items.filter((item) => Boolean(item?.id)),
    page: typeof data.page === 'number' ? data.page : 1,
    totalPages: typeof data.totalPages === 'number' ? data.totalPages : 1,
    savedAt: typeof data.savedAt === 'number' ? data.savedAt : 0,
  };
  setMemoryCachedJson(memoryKey('statuses', userId), result);
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedStatuses(
  userId: string
): CachedStatuses | null {
  if (!userId) return null;
  return getMemoryCachedJson<CachedStatuses>(
    memoryKey('statuses', userId)
  );
}

export async function removeCachedStatus(
  userId: string,
  statusId: string
): Promise<void> {
  const cached = await loadCachedStatuses(userId);
  if (!cached) return;
  await saveCachedStatuses(
    userId,
    cached.items.filter((item) => item.id !== statusId),
    cached.page,
    cached.totalPages
  );
}

// ---------------------------------------------------------------------------
// Personalized feed cache. Deliberately separate from the legacy global
// chronological statuses cache above (`statuses_<user>.json`): old cached
// pages were not personalized, so the feed lives in `feed_<user>.json`
// (RAM key prefix `feed`) with its cursor state. Items are the usual
// StatusItem shape plus feedSource/recommendationReason.
// ---------------------------------------------------------------------------

export type CachedFeed = {
  items: StatusItem[];
  nextCursor: string | null;
  hasMore: boolean;
  savedAt: number;
};

const MAX_CACHED_FEED_ITEMS = 50;

function feedCacheFileName(userId: string): string {
  return `feed_${sanitizeKey(userId || 'anon')}.json`;
}

export async function saveCachedFeed(
  userId: string,
  items: StatusItem[],
  nextCursor: string | null,
  hasMore: boolean
): Promise<void> {
  const seen = new Set<string>();
  const deduped = items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  const payload: CachedFeed = {
    items: deduped.slice(0, MAX_CACHED_FEED_ITEMS),
    nextCursor: typeof nextCursor === 'string' && nextCursor ? nextCursor : null,
    hasMore: Boolean(hasMore),
    savedAt: Date.now(),
  };
  setMemoryCachedJson(memoryKey('feed', userId), payload);
  await writeJson(feedCacheFileName(userId), payload);
}

export async function loadCachedFeed(
  userId: string
): Promise<CachedFeed | null> {
  const memory = getMemoryCachedJson<CachedFeed>(memoryKey('feed', userId));
  if (memory) return memory;
  const data = await readJson<CachedFeed>(feedCacheFileName(userId));
  if (!data || !Array.isArray(data.items)) return null;
  const result: CachedFeed = {
    items: data.items.filter((item) => Boolean(item?.id)),
    nextCursor:
      typeof data.nextCursor === 'string' && data.nextCursor
        ? data.nextCursor
        : null,
    hasMore: Boolean(data.hasMore),
    savedAt: typeof data.savedAt === 'number' ? data.savedAt : 0,
  };
  setMemoryCachedJson(memoryKey('feed', userId), result);
  return result;
}

/** Synchronous RAM-only read for instant first render (null on RAM miss). */
export function getMemoryCachedFeed(userId: string): CachedFeed | null {
  if (!userId) return null;
  return getMemoryCachedJson<CachedFeed>(memoryKey('feed', userId));
}

// Viewed Day (story) status IDs for the Home Day strip. The backend has no
// per-status viewed endpoint (only reactions), so viewed state is kept
// locally per user: RAM tier for instant reads, disk JSON to survive
// restarts. Capped so the file stays trivially small; expired IDs are
// harmless because strip groups only contain active statuses.
const MAX_VIEWED_DAY_IDS = 500;

function viewedDayFileName(userId: string): string {
  return `day_viewed_${sanitizeKey(userId || 'anon')}.json`;
}

export async function loadViewedDayIds(userId: string): Promise<string[]> {
  if (!userId) return [];
  const memory = getMemoryCachedJson<string[]>(memoryKey('day_viewed', userId));
  if (memory) return memory;
  const data = await readJson<string[]>(viewedDayFileName(userId));
  const result = Array.isArray(data)
    ? data.filter((id) => typeof id === 'string' && id.length > 0)
    : [];
  if (result.length > 0) {
    setMemoryCachedJson(memoryKey('day_viewed', userId), result);
  }
  return result;
}

export async function saveViewedDayIds(
  userId: string,
  ids: string[]
): Promise<void> {
  if (!userId) return;
  const deduped = Array.from(new Set(ids.filter(Boolean))).slice(
    -MAX_VIEWED_DAY_IDS
  );
  setMemoryCachedJson(memoryKey('day_viewed', userId), deduped);
  await writeJson(viewedDayFileName(userId), deduped);
}

// ---------------------------------------------------------------------------
// Cross-screen post caption edit sync & daily edit-allowance store.
// Edited captions broadcast synchronously to mounted Status, Search results,
// and Profile feeds, update feed/statuses caches on RAM + disk, and override
// stale in-flight feed fetches that began before the edit committed.
// ---------------------------------------------------------------------------

type EditedStatusRecord = {
  textContent: string | null;
  epoch: number;
};

type StatusEditListener = (updated: StatusItem) => void;

let statusEditEpoch = 0;
const editedStatusesById = new Map<string, EditedStatusRecord>();
const statusEditListeners = new Set<StatusEditListener>();

export function getStatusEditEpoch(): number {
  return statusEditEpoch;
}

export function subscribeStatusEdits(listener: StatusEditListener): () => void {
  statusEditListeners.add(listener);
  return () => {
    statusEditListeners.delete(listener);
  };
}

/** Reconciles any post in `items` edited after `fetchStartedEpoch`. */
export function reconcileStatusEdits(
  items: StatusItem[],
  fetchStartedEpoch = 0
): StatusItem[] {
  if (editedStatusesById.size === 0 || items.length === 0) return items;
  let changed = false;
  const next = items.map((item) => {
    const record = editedStatusesById.get(item.id);
    if (!record || record.epoch <= fetchStartedEpoch) return item;
    if (item.textContent === record.textContent) return item;
    changed = true;
    return { ...item, textContent: record.textContent };
  });
  return changed ? next : items;
}

export async function notifyStatusEdited(
  userId: string,
  updated: StatusItem
): Promise<void> {
  if (!updated?.id) return;
  statusEditEpoch += 1;
  editedStatusesById.set(updated.id, {
    textContent: updated.textContent ?? null,
    epoch: statusEditEpoch,
  });

  for (const listener of statusEditListeners) {
    listener(updated);
  }

  if (!userId) return;

  const cachedFeed = await loadCachedFeed(userId);
  if (cachedFeed && cachedFeed.items.some((item) => item.id === updated.id)) {
    await saveCachedFeed(
      userId,
      cachedFeed.items.map((item) =>
        item.id === updated.id
          ? { ...item, textContent: updated.textContent ?? null }
          : item
      ),
      cachedFeed.nextCursor,
      cachedFeed.hasMore
    );
  }

  const cachedStatuses = await loadCachedStatuses(userId);
  if (
    cachedStatuses &&
    cachedStatuses.items.some((item) => item.id === updated.id)
  ) {
    await saveCachedStatuses(
      userId,
      cachedStatuses.items.map((item) =>
        item.id === updated.id
          ? { ...item, textContent: updated.textContent ?? null }
          : item
      ),
      cachedStatuses.page,
      cachedStatuses.totalPages
    );
  }
}

type PostEditQuotaListener = (quota: PostEditQuota | null) => void;
const postEditQuotaByUser = new Map<string, PostEditQuota>();
const postEditQuotaVersions = new Map<string, number>();
const postEditQuotaListeners = new Map<string, Set<PostEditQuotaListener>>();

export function getPostEditQuotaVersion(userId: string): number {
  if (!userId) return 0;
  return postEditQuotaVersions.get(userId) ?? 0;
}

export function getMemoryPostEditQuota(userId: string): PostEditQuota | null {
  if (!userId) return null;
  return postEditQuotaByUser.get(userId) ?? null;
}

export function subscribePostEditQuota(
  userId: string,
  listener: PostEditQuotaListener
): () => void {
  if (!userId) return () => {};
  let set = postEditQuotaListeners.get(userId);
  if (!set) {
    set = new Set();
    postEditQuotaListeners.set(userId, set);
  }
  set.add(listener);
  return () => {
    const current = postEditQuotaListeners.get(userId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) postEditQuotaListeners.delete(userId);
  };
}

export function setPostEditQuota(
  userId: string,
  quota: PostEditQuota,
  options?: { authoritative?: boolean; expectedVersion?: number }
): void {
  if (!userId) return;
  if (
    options?.expectedVersion !== undefined &&
    getPostEditQuotaVersion(userId) !== options.expectedVersion
  ) {
    return;
  }
  if (options?.authoritative !== false) {
    postEditQuotaVersions.set(
      userId,
      (postEditQuotaVersions.get(userId) ?? 0) + 1
    );
  }
  postEditQuotaByUser.set(userId, quota);
  const listeners = postEditQuotaListeners.get(userId);
  if (listeners) {
    for (const listener of listeners) {
      listener(quota);
    }
  }
}

const PENDING_STATUS_VIEWS_PREFIX = 'status_views_pending';

function pendingStatusViewsFileName(userId: string): string {
  return `${PENDING_STATUS_VIEWS_PREFIX}_${sanitizeKey(userId)}.json`;
}

export async function loadPendingStatusViews(
  userId: string
): Promise<PersistedStatusViewQueue | string[] | null> {
  if (!userId) return null;
  const cached = getMemoryCachedJson<PersistedStatusViewQueue | string[]>(
    memoryKey(PENDING_STATUS_VIEWS_PREFIX, userId)
  );
  if (cached) return cached;
  const persisted = await readJson<PersistedStatusViewQueue | string[]>(
    pendingStatusViewsFileName(userId)
  );
  if (persisted) {
    setMemoryCachedJson(memoryKey(PENDING_STATUS_VIEWS_PREFIX, userId), persisted);
  }
  return persisted;
}

export async function savePendingStatusViews(
  userId: string,
  snapshot: PersistedStatusViewQueue
): Promise<void> {
  if (!userId) return;
  const memKey = memoryKey(PENDING_STATUS_VIEWS_PREFIX, userId);
  if (snapshot.postIds.length === 0 && !snapshot.retryPending) {
    setMemoryCachedJson(memKey, null);
  } else {
    setMemoryCachedJson(memKey, snapshot);
  }
  await writeJson(pendingStatusViewsFileName(userId), snapshot);
}
