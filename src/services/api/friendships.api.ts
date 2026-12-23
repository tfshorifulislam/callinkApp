import type { PaginationMeta } from '@/types/chat';
import { apiRequest, type ResponseRateLimitInfo } from './client';
import {
  summarizeMutualRateLimit,
  type MutualRateLimitSummary,
} from './friendship-rate-limit';

export {
  getApproachingMutualLimitWarnings,
  getFriendshipRateLimitMessage,
  resolveFriendshipRateLimitInfo,
  usageFromRateLimitSummary,
  seedMutualUsageFromResponse,
  recordMutualSendSuccessForUser,
  MUTUAL_WEEKLY_LIMIT,
  MUTUAL_WEEKLY_WARNING_THRESHOLD,
  MUTUAL_WEEKLY_LIMIT_MESSAGE,
  MUTUAL_WEEKLY_APPROACHING_MESSAGE,
  type MutualRateLimitSummary,
  type MutualSendUsage,
} from './friendship-rate-limit';

type ListResponse = {
  success: boolean;
  data: unknown;
  pagination?: PaginationMeta;
};

export type MutualUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
};

export type MutualRequest = {
  requestId: string;
  user: MutualUser;
  createdAt: string | null;
  /**
   * When the recipient viewed this request (backend recipient_read_at);
   * null while unread. Undefined on older cached payloads — treat
   * missing as unread for incoming rows.
   */
  recipientReadAt?: string | null;
};

export type MutualFriend = {
  user: MutualUser;
  friendshipId: string | null;
  createdAt: string | null;
};

export type MutualListPage<T> = {
  items: T[];
  pagination: PaginationMeta;
};

export type FriendshipStatusKind =
  | 'mutual'
  | 'pending_outgoing'
  | 'pending_incoming'
  | 'none';

export type FriendshipStatus = {
  status: FriendshipStatusKind;
  isMutual: boolean;
  requestId: string | null;
  /**
   * Remaining Mutual-request counts when the response carried usable
   * rate-limit headers for the weekly limiter.
   */
  rateLimit?: MutualRateLimitSummary;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickString(
  record: Record<string, unknown>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number') return String(value);
  }
  return null;
}

function pickBoolean(
  record: Record<string, unknown>,
  keys: string[]
): boolean | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

const USER_CONTAINER_KEYS = [
  'user',
  'sender',
  'fromUser',
  'from',
  'requester',
  'friend',
  'receiver',
  'toUser',
  'recipient',
  'profile',
  'targetUser',
  'otherUser',
] as const;

function extractUserRecord(
  item: Record<string, unknown>
): Record<string, unknown> | null {
  for (const key of USER_CONTAINER_KEYS) {
    const nested = item[key];
    if (isRecord(nested)) return nested;
  }
  // Flat user payload.
  if (
    pickString(item, ['id', '_id', 'userId']) &&
    (pickString(item, ['username', 'userName', 'name', 'fullName']) ||
      pickString(item, ['avatarUrl', 'avatar', 'imageUrl', 'photoUrl']))
  ) {
    return item;
  }
  return null;
}

function normalizeUser(
  item: Record<string, unknown>,
  userRecord: Record<string, unknown>
): MutualUser | null {
  const id =
    pickString(userRecord, ['id', '_id', 'userId']) ??
    pickString(item, [
      'userId',
      'friendId',
      'senderId',
      'receiverId',
      'targetId',
      'otherUserId',
    ]) ??
    (userRecord === item ? pickString(item, ['id', '_id']) : null);
  if (!id) return null;

  const usernameRaw =
    pickString(userRecord, ['username', 'userName']) ??
    pickString(item, ['username', 'userName']) ??
    '';
  const username = usernameRaw.replace(/^@/, '');
  const name =
    pickString(userRecord, ['name', 'fullName', 'displayName']) ??
    pickString(item, ['name', 'fullName']) ??
    username ??
    'Unknown user';

  return {
    id,
    name,
    username: username || name,
    avatarUrl: pickString(userRecord, [
      'avatarUrl',
      'avatar',
      'profileImageUrl',
      'imageUrl',
      'photoUrl',
    ]),
  };
}

function normalizeRequestId(
  item: Record<string, unknown>,
  userRecord: Record<string, unknown>
): string | null {
  return (
    pickString(item, [
      'requestId',
      'friendRequestId',
      'friendshipId',
      'request_id',
    ]) ??
    // Request rows carry their own id alongside the nested user.
    (userRecord !== item ? pickString(item, ['id', '_id']) : null) ??
    pickString(item, ['id', '_id'])
  );
}

function normalizePagination(
  response: ListResponse,
  page: number,
  limit: number,
  itemCount: number
): PaginationMeta {
  const candidates: unknown[] = [
    response.pagination,
    isRecord(response.data) ? response.data.pagination : undefined,
  ];
  for (const candidate of candidates) {
    if (isRecord(candidate)) {
      const totalPages =
        typeof candidate.totalPages === 'number'
          ? candidate.totalPages
          : page;
      return {
        page: typeof candidate.page === 'number' ? candidate.page : page,
        limit: typeof candidate.limit === 'number' ? candidate.limit : limit,
        total:
          typeof candidate.total === 'number' ? candidate.total : itemCount,
        totalPages,
      };
    }
  }
  return {
    page,
    limit,
    total: itemCount,
    totalPages: itemCount < limit ? page : page + 1,
  };
}

function normalizeList<T>(
  response: ListResponse,
  page: number,
  limit: number,
  mapItem: (item: Record<string, unknown>) => T | null
): MutualListPage<T> {
  let rawItems: unknown[] = [];
  if (Array.isArray(response.data)) {
    rawItems = response.data;
  } else if (isRecord(response.data) && Array.isArray(response.data.items)) {
    rawItems = response.data.items;
  }

  const items = rawItems
    .filter(isRecord)
    .map(mapItem)
    .filter((item): item is T => item !== null);

  return {
    items,
    pagination: normalizePagination(response, page, limit, items.length),
  };
}

function toMutualRequest(item: Record<string, unknown>): MutualRequest | null {
  const userRecord = extractUserRecord(item);
  if (!userRecord) return null;
  const user = normalizeUser(item, userRecord);
  const requestId = normalizeRequestId(item, userRecord);
  if (!user || !requestId) return null;
  return {
    requestId,
    user,
    createdAt: pickString(item, ['createdAt', 'created_at']),
    recipientReadAt: pickString(item, ['recipientReadAt', 'recipient_read_at']),
  };
}

function toMutualFriend(item: Record<string, unknown>): MutualFriend | null {
  const userRecord = extractUserRecord(item);
  if (!userRecord) return null;
  const user = normalizeUser(item, userRecord);
  if (!user) return null;
  return {
    user,
    friendshipId:
      userRecord !== item
        ? pickString(item, ['id', '_id', 'friendshipId'])
        : null,
    createdAt: pickString(item, ['createdAt', 'created_at']),
  };
}

export async function getIncomingMutualRequests(
  page = 1,
  limit = 10
): Promise<MutualListPage<MutualRequest>> {
  const safeLimit = Math.min(10, Math.max(1, limit));
  const response = await apiRequest<ListResponse>(
    '/friendships/requests/incoming',
    { method: 'GET', query: { page, limit: safeLimit } }
  );
  return normalizeList(response, page, safeLimit, toMutualRequest);
}

export async function getOutgoingMutualRequests(
  page = 1,
  limit = 10
): Promise<MutualListPage<MutualRequest>> {
  const safeLimit = Math.min(10, Math.max(1, limit));
  const response = await apiRequest<ListResponse>(
    '/friendships/requests/outgoing',
    { method: 'GET', query: { page, limit: safeLimit } }
  );
  return normalizeList(response, page, safeLimit, toMutualRequest);
}

export async function getMutualFriends(
  page = 1,
  limit = 10
): Promise<MutualListPage<MutualFriend>> {
  const safeLimit = Math.min(10, Math.max(1, limit));
  const response = await apiRequest<ListResponse>('/friendships', {
    method: 'GET',
    query: { page, limit: safeLimit },
  });
  return normalizeList(response, page, safeLimit, toMutualFriend);
}

export async function acceptMutualRequest(requestId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/friendships/requests/${encodeURIComponent(requestId)}/accept`,
    { method: 'POST' }
  );
}

export async function rejectMutualRequest(requestId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/friendships/requests/${encodeURIComponent(requestId)}/reject`,
    { method: 'POST' }
  );
}

export async function cancelMutualRequest(requestId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/friendships/requests/${encodeURIComponent(requestId)}/cancel`,
    { method: 'POST' }
  );
}

export async function unmutualUser(userId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/friendships/${encodeURIComponent(userId)}`,
    { method: 'DELETE' }
  );
}

/**
 * Authoritative number of unread pending INCOMING Mutual requests
 * (backend recipient_read_at IS NULL). Drives the bottom-nav Mutual
 * badge. Tolerates older backends without the endpoint by throwing —
 * callers keep the last known/cached count in that case.
 */
export async function getUnreadIncomingMutualCount(): Promise<number> {
  const response = await apiRequest<{
    success: boolean;
    data?: { unreadCount?: unknown; count?: unknown };
  }>('/friendships/requests/incoming/unread-count', { method: 'GET' });
  const raw = response.data?.unreadCount ?? response.data?.count;
  const count =
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0
      ? Math.floor(raw)
      : 0;
  return count;
}

export type MarkMutualRequestReadResult = {
  /** Authoritative unread count after the stamp (when the backend reports it). */
  unreadCount: number | null;
  recipientReadAt: string | null;
};

/**
 * Stamp an incoming request as viewed by the recipient (idempotent on
 * the backend). Returns the fresh unread count when reported so the
 * badge can update immediately without a second round-trip.
 */
export async function markMutualRequestAsRead(
  requestId: string
): Promise<MarkMutualRequestReadResult> {
  const response = await apiRequest<{
    success: boolean;
    data?: {
      unreadCount?: unknown;
      request?: { recipientReadAt?: unknown; recipient_read_at?: unknown };
    };
  }>(`/friendships/requests/${encodeURIComponent(requestId)}/read`, {
    method: 'POST',
  });
  const rawCount = response.data?.unreadCount;
  return {
    unreadCount:
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0
        ? Math.floor(rawCount)
        : null,
    recipientReadAt:
      pickString(response.data?.request ?? {}, [
        'recipientReadAt',
        'recipient_read_at',
      ]),
  };
}

const MUTUAL_TRUE_KEYS = [
  'isMutual',
  'mutual',
  'isFriend',
  'areFriends',
  'isFriends',
  'isMutualFriend',
] as const;

const PENDING_OUTGOING_KEYS = [
  'pendingOutgoing',
  'isPendingOutgoing',
  'outgoingPending',
  'requestSent',
  'isRequestSent',
  'hasSentRequest',
  'sentByMe',
  'iSentRequest',
  'pendingSentByMe',
] as const;

const PENDING_INCOMING_KEYS = [
  'pendingIncoming',
  'isPendingIncoming',
  'incomingPending',
  'requestReceived',
  'isRequestReceived',
  'hasReceivedRequest',
  'receivedByMe',
  'sentToMe',
  'pendingReceivedByMe',
] as const;

function normalizeStatusWord(raw: string): FriendshipStatusKind | 'pending' | null {
  const word = raw.trim().toLowerCase();
  if (
    ['mutual', 'accepted', 'friend', 'friends', 'active', 'is_mutual'].includes(word)
  ) {
    return 'mutual';
  }
  if (
    [
      'pending_outgoing',
      'outgoing',
      'outgoing_pending',
      'sent',
      'request_sent',
      'pending_sent',
    ].includes(word)
  ) {
    return 'pending_outgoing';
  }
  if (
    [
      'pending_incoming',
      'incoming',
      'incoming_pending',
      'received',
      'request_received',
      'pending_received',
    ].includes(word)
  ) {
    return 'pending_incoming';
  }
  if (word === 'pending') return 'pending';
  if (
    ['none', 'not_mutual', 'no_relation', 'rejected', 'blocked'].includes(word)
  ) {
    return 'none';
  }
  return null;
}

/**
 * Tolerantly map a status/send payload to a friendship status. The payload
 * may carry the fields at the top level, under `data`, or under a nested
 * `friendship`/`request` record, so every candidate record is searched.
 */
function normalizeFriendshipStatus(payload: unknown): FriendshipStatus {
  const candidates: { record: Record<string, unknown>; isNested: boolean }[] =
    [];
  const pushCandidate = (value: unknown, isNested: boolean) => {
    if (isRecord(value)) candidates.push({ record: value, isNested });
  };

  if (isRecord(payload)) {
    const data = isRecord(payload.data) ? payload.data : null;
    if (data) {
      pushCandidate(data.friendship, true);
      pushCandidate(data.request, true);
      pushCandidate(data, false);
    }
    pushCandidate(payload.friendship, true);
    pushCandidate(payload.request, true);
    pushCandidate(payload, false);
  } else {
    pushCandidate(payload, false);
  }

  const findBoolean = (keys: readonly string[]): boolean | null => {
    for (const { record } of candidates) {
      const value = pickBoolean(record, [...keys]);
      if (value !== null) return value;
    }
    return null;
  };

  let status: FriendshipStatusKind | null = null;

  const rawStatus = (() => {
    for (const { record } of candidates) {
      const value = pickString(record, [
        'status',
        'friendshipStatus',
        'relationshipStatus',
        'relation',
        'state',
      ]);
      if (value) return value;
    }
    return null;
  })();
  const statusWord = rawStatus ? normalizeStatusWord(rawStatus) : null;

  const isMutualFlag = findBoolean(MUTUAL_TRUE_KEYS);
  const outgoingFlag = findBoolean(PENDING_OUTGOING_KEYS);
  const incomingFlag = findBoolean(PENDING_INCOMING_KEYS);

  if (isMutualFlag === true || statusWord === 'mutual') {
    status = 'mutual';
  } else if (outgoingFlag === true) {
    status = 'pending_outgoing';
  } else if (incomingFlag === true) {
    status = 'pending_incoming';
  } else if (statusWord === 'pending') {
    // Bare "pending" needs a direction; the direction flags above already
    // had their chance to say "incoming", so default to outgoing.
    status = 'pending_outgoing';
  } else if (statusWord) {
    status = statusWord;
  } else if (findBoolean(['isPending', 'pending', 'hasPendingRequest'])) {
    status = 'pending_outgoing';
  } else {
    status = 'none';
  }

  let requestId: string | null = null;
  for (const { record, isNested } of candidates) {
    requestId =
      pickString(record, [
        'requestId',
        'friendRequestId',
        'friendshipId',
        'request_id',
      ]) ??
      // A bare `id` is the request/friendship id only on a nested record
      // or on a record that itself describes a request (sender/recipient
      // party keys present) — on a plain status record `id` may be a
      // user id, which cancel/accept must never be given.
      (isNested ||
      pickString(record, [
        'senderId',
        'recipientId',
        'receiverId',
        'requesterId',
        'fromUserId',
        'toUserId',
      ])
        ? pickString(record, ['id', '_id'])
        : null);
    if (requestId) break;
  }

  return {
    status,
    isMutual: status === 'mutual',
    requestId,
  };
}

export async function getFriendshipStatus(
  userId: string
): Promise<FriendshipStatus> {
  let rateLimitHeaders: ResponseRateLimitInfo | undefined;
  const response = await apiRequest<unknown>(
    `/friendships/status/${encodeURIComponent(userId)}`,
    {
      method: 'GET',
      onResponseHeaders: (rateLimit) => {
        rateLimitHeaders = rateLimit;
      },
    }
  );
  return {
    ...normalizeFriendshipStatus(response),
    rateLimit: summarizeMutualRateLimit(rateLimitHeaders),
  };
}

export async function sendMutualRequest(
  recipientId: string
): Promise<FriendshipStatus> {
  let rateLimitHeaders: ResponseRateLimitInfo | undefined;
  const response = await apiRequest<unknown>('/friendships/requests', {
    method: 'POST',
    body: { recipientId },
    onResponseHeaders: (rateLimit) => {
      rateLimitHeaders = rateLimit;
    },
  });
  const normalized = normalizeFriendshipStatus(response);
  const rateLimit = summarizeMutualRateLimit(rateLimitHeaders);
  // A successful send is an outgoing pending request unless the backend
  // reports an immediately-mutual result.
  return normalized.status === 'none'
    ? { ...normalized, status: 'pending_outgoing', rateLimit }
    : { ...normalized, rateLimit };
}
