import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import { API_BASE_URL } from '@/constants/api';
import { getApiAccessToken } from '@/services/api/client';
import type {
  PublicUser,
  UserProfile,
  UserPrivacySettings,
  StatusItem,
  PaginatedStatuses,
  PaginationMeta,
} from '@/types/chat';

// Types defined locally (friendships.api.ts types are not exported from
// @/types/chat to avoid creating a dependency on the API service layer).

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
  recipientReadAt?: string | null;
};

export type MutualFriend = {
  user: MutualUser;
  friendshipId: string | null;
  createdAt: string | null;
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
};

export type AppNotification = {
  id: string;
  type: string;
  readAt: string | null;
  createdAt: string;
  actor: {
    id: string;
    name: string;
    username: string;
    avatarUrl: string | null;
  } | null;
  status: {
    id: string;
    type: string;
    text: string | null;
    mediaUrl: string | null;
    thumbnailUrl: string | null;
  } | null;
  postId?: string | null;
  commentId?: string | null;
};

export type PaginatedNotifications = {
  items: AppNotification[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

export type MarkNotificationReadResult = {
  id: string;
  type: string;
  actorId: string;
  statusId: string | null;
  readAt: string;
  createdAt: string;
};

export type MarkAllNotificationsReadResult = {
  updatedCount: number;
  unreadCount: number;
};

export type PersonalizedFeedPage = {
  items: StatusItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type PaginatedResponse<T> = {
  success: boolean;
  data: T[];
  pagination: PaginationMeta;
};

type PaginatedNotificationsResponse = {
  success: boolean;
  data: AppNotification[];
  pagination: PaginatedNotifications['pagination'];
};

type PersonalizedFeedResponse = {
  success: boolean;
  data: PersonalizedFeedPage;
};

type UpdateProfileInput = {
  name?: string;
  username?: string;
  bio?: string;
  avatarUrl?: string | null;
};

type PostEditQuota = {
  limit: number;
  used: number;
  remaining: number;
};

type EditStatusCaptionResult = {
  status: StatusItem;
  editQuota: PostEditQuota;
};

type ToggleStatusReactionResult = {
  statusId: string;
  reactionCount: number;
  reactedByMe: boolean;
};

type ShareStatusResult = {
  status: StatusItem;
  conversationIds: string[];
};

type MarkMutualRequestReadResult = {
  unreadCount: number | null;
  recipientReadAt: string | null;
};

type GetUnreadIncomingMutualCountResponse = {
  success: boolean;
  data?: { unreadCount?: unknown; count?: unknown };
};

type FriendshipStatusResponse = {
  success: boolean;
  data: unknown;
};

type SendMutualRequestResponse = {
  success: boolean;
  data: unknown;
};

/**
 * Base query that reuses the existing API base URL and token retrieval.
 * Authorization header is injected from the existing SecureStore-backed
 * token getter so tokens are never stored in Redux.
 */
const baseQuery: BaseQueryFn<
  string | { url: string; params?: Record<string, unknown> },
  unknown,
  FetchBaseQueryError
> = fetchBaseQuery({
  baseUrl: API_BASE_URL,
  prepareHeaders: (headers) => {
    const token = getApiAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    headers.set('Accept', 'application/json');
    return headers;
  },
});

/**
 * Extracts the `data` field from the standard `{ success, data }` API
 * envelope. Endpoints with non-standard envelopes override this per
 * endpoint via `transformResponse`.
 */
function extractData<T>(response: { success: boolean; data: T }): T {
  return response.data;
}

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery,
  tagTypes: [
    'Profile',
    'ProfileMe',
    'PublicUser',
    'Notifications',
    'Friends',
    'IncomingRequests',
    'OutgoingRequests',
    'MutualFriends',
    'FriendshipStatus',
    'Status',
    'StatusFeed',
    'StatusItem',
  ],
  endpoints: (builder) => ({
    // ── Profile API ──────────────────────────────────────────────

    getMyProfile: builder.query<UserProfile, void>({
      query: () => '/users/me',
      transformResponse: (response: DataResponse<UserProfile>) =>
        extractData(response),
      providesTags: (result) =>
        result
          ? [
              { type: 'ProfileMe', id: result.id },
              { type: 'Profile', id: 'ME' },
            ]
          : [{ type: 'Profile', id: 'ME' }],
      keepUnusedDataFor: 300,
    }),

    updateMyProfile: builder.mutation<UserProfile, UpdateProfileInput>({
      query: (body) => ({
        url: '/users/me',
        method: 'PATCH',
        body,
      }),
      transformResponse: (response: DataResponse<UserProfile>) =>
        extractData(response),
      invalidatesTags: (result) =>
        result
          ? [
              { type: 'ProfileMe', id: result.id },
              { type: 'Profile', id: 'ME' },
            ]
          : [{ type: 'Profile', id: 'ME' }],
    }),

    updateMySettings: builder.mutation<
      UserPrivacySettings,
      Partial<UserPrivacySettings>
    >({
      query: (body) => ({
        url: '/users/me/settings',
        method: 'PATCH',
        body,
      }),
      transformResponse: (response: DataResponse<UserPrivacySettings>) =>
        extractData(response),
      invalidatesTags: [{ type: 'Profile', id: 'ME' }],
    }),

    getPublicUser: builder.query<PublicUser, string>({
      query: (username) => `/users/${encodeURIComponent(username)}`,
      transformResponse: (response: DataResponse<PublicUser>) =>
        extractData(response),
      providesTags: (result, error, username) => [
        { type: 'PublicUser', id: username },
      ],
    }),

    searchUsers: builder.query<
      PublicUser[],
      { query: string; limit?: number }
    >({
      query: ({ query: q, limit = 20 }) => ({
        url: '/users/search',
        params: { q, limit },
      }),
      transformResponse: (response: DataResponse<PublicUser[]>) =>
        extractData(response),
      providesTags: [{ type: 'PublicUser', id: 'LIST' }],
      keepUnusedDataFor: 30,
    }),

    getContacts: builder.query<PublicUser[], void>({
      query: () => '/users/contacts',
      transformResponse: (response: DataResponse<PublicUser[]>) =>
        extractData(response),
      providesTags: [{ type: 'PublicUser', id: 'CONTACTS' }],
    }),

    // ── Notifications API ────────────────────────────────────────

    getNotifications: builder.query<
      PaginatedNotifications,
      { page?: number; limit?: number }
    >({
      query: ({ page = 1, limit = 10 } = {}) => ({
        url: '/notifications',
        params: { page, limit },
      }),
      transformResponse: (response: PaginatedNotificationsResponse) => ({
        items: response.data,
        pagination: response.pagination,
      }),
      providesTags: (result) =>
        result
          ? [
              { type: 'Notifications', id: 'LIST' },
              ...result.items.map(({ id }) => ({
                type: 'Notifications' as const,
                id,
              })),
            ]
          : [{ type: 'Notifications', id: 'LIST' }],
    }),

    getUnreadNotificationCount: builder.query<number, void>({
      query: () => '/notifications/unread-count',
      transformResponse: (response: DataResponse<{ unreadCount: number }>) => {
        const count = extractData(response).unreadCount;
        return typeof count === 'number' && Number.isFinite(count) && count > 0
          ? Math.floor(count)
          : 0;
      },
    }),

    markNotificationAsRead: builder.mutation<
      MarkNotificationReadResult,
      string
    >({
      query: (notificationId) => ({
        url: `/notifications/${encodeURIComponent(notificationId)}/read`,
        method: 'POST',
      }),
      transformResponse: (response: DataResponse<MarkNotificationReadResult>) =>
        extractData(response),
      invalidatesTags: (result, error, notificationId) => [
        { type: 'Notifications', id: notificationId },
        { type: 'Notifications', id: 'LIST' },
      ],
    }),

    markAllNotificationsAsRead: builder.mutation<
      MarkAllNotificationsReadResult,
      void
    >({
      query: () => ({
        url: '/notifications/mark-all-read',
        method: 'POST',
      }),
      transformResponse: (
        response: DataResponse<MarkAllNotificationsReadResult>
      ) => extractData(response),
      invalidatesTags: [{ type: 'Notifications', id: 'LIST' }],
    }),

    // ── Friends API ──────────────────────────────────────────────

    getIncomingMutualRequests: builder.query<
      { items: MutualRequest[]; pagination: PaginationMeta },
      { page?: number; limit?: number }
    >({
      query: ({ page = 1, limit = 10 } = {}) => ({
        url: '/friendships/requests/incoming',
        params: { page, limit: Math.min(10, Math.max(1, limit)) },
      }),
      transformResponse: (response: PaginatedResponse<unknown>) => {
        const items = Array.isArray(response.data) ? response.data : [];
        return {
          items: items as MutualRequest[],
          pagination: response.pagination,
        };
      },
      providesTags: (result) =>
        result
          ? [
              { type: 'IncomingRequests', id: 'LIST' },
              ...result.items.map(({ requestId }) => ({
                type: 'IncomingRequests' as const,
                id: requestId ?? 'unknown',
              })),
            ]
          : [{ type: 'IncomingRequests', id: 'LIST' }],
    }),

    getOutgoingMutualRequests: builder.query<
      { items: MutualRequest[]; pagination: PaginationMeta },
      { page?: number; limit?: number }
    >({
      query: ({ page = 1, limit = 10 } = {}) => ({
        url: '/friendships/requests/outgoing',
        params: { page, limit: Math.min(10, Math.max(1, limit)) },
      }),
      transformResponse: (response: PaginatedResponse<unknown>) => {
        const items = Array.isArray(response.data) ? response.data : [];
        return {
          items: items as MutualRequest[],
          pagination: response.pagination,
        };
      },
      providesTags: (result) =>
        result
          ? [
              { type: 'OutgoingRequests', id: 'LIST' },
              ...result.items.map(({ requestId }) => ({
                type: 'OutgoingRequests' as const,
                id: requestId ?? 'unknown',
              })),
            ]
          : [{ type: 'OutgoingRequests', id: 'LIST' }],
    }),

    getMutualFriends: builder.query<
      { items: MutualFriend[]; pagination: PaginationMeta },
      { page?: number; limit?: number }
    >({
      query: ({ page = 1, limit = 10 } = {}) => ({
        url: '/friendships',
        params: { page, limit: Math.min(10, Math.max(1, limit)) },
      }),
      transformResponse: (response: PaginatedResponse<unknown>) => {
        const items = Array.isArray(response.data) ? response.data : [];
        return {
          items: items as MutualFriend[],
          pagination: response.pagination,
        };
      },
      providesTags: (result) =>
        result
          ? [
              { type: 'MutualFriends', id: 'LIST' },
              ...result.items.map(({ user }) => ({
                type: 'MutualFriends' as const,
                id: user.id,
              })),
            ]
          : [{ type: 'MutualFriends', id: 'LIST' }],
    }),

    acceptMutualRequest: builder.mutation<void, string>({
      query: (requestId) => ({
        url: `/friendships/requests/${encodeURIComponent(requestId)}/accept`,
        method: 'POST',
      }),
      transformResponse: () => undefined,
      invalidatesTags: (result, error, requestId) => [
        { type: 'IncomingRequests', id: 'LIST' },
        { type: 'IncomingRequests', id: requestId },
        { type: 'MutualFriends', id: 'LIST' },
        { type: 'Friends', id: 'LIST' },
      ],
    }),

    rejectMutualRequest: builder.mutation<void, string>({
      query: (requestId) => ({
        url: `/friendships/requests/${encodeURIComponent(requestId)}/reject`,
        method: 'POST',
      }),
      transformResponse: () => undefined,
      invalidatesTags: (result, error, requestId) => [
        { type: 'IncomingRequests', id: 'LIST' },
        { type: 'IncomingRequests', id: requestId },
        { type: 'Friends', id: 'LIST' },
      ],
    }),

    cancelMutualRequest: builder.mutation<void, string>({
      query: (requestId) => ({
        url: `/friendships/requests/${encodeURIComponent(requestId)}/cancel`,
        method: 'POST',
      }),
      transformResponse: () => undefined,
      invalidatesTags: (result, error, requestId) => [
        { type: 'OutgoingRequests', id: 'LIST' },
        { type: 'OutgoingRequests', id: requestId },
        { type: 'Friends', id: 'LIST' },
      ],
    }),

    unmutualUser: builder.mutation<void, string>({
      query: (userId) => ({
        url: `/friendships/${encodeURIComponent(userId)}`,
        method: 'DELETE',
      }),
      transformResponse: () => undefined,
      invalidatesTags: (result, error, userId) => [
        { type: 'MutualFriends', id: 'LIST' },
        { type: 'MutualFriends', id: userId },
        { type: 'Friends', id: 'LIST' },
      ],
    }),

    getFriendshipStatus: builder.query<FriendshipStatus, string>({
      query: (userId) => ({
        url: `/friendships/status/${encodeURIComponent(userId)}`,
      }),
      transformResponse: (response: FriendshipStatusResponse) => {
        return response.data as FriendshipStatus;
      },
      providesTags: (result, error, userId) => [
        { type: 'FriendshipStatus', id: userId },
      ],
    }),

    sendMutualRequest: builder.mutation<FriendshipStatus, string>({
      query: (recipientId) => ({
        url: '/friendships/requests',
        method: 'POST',
        body: { recipientId },
      }),
      transformResponse: (response: SendMutualRequestResponse) => {
        return response.data as FriendshipStatus;
      },
      invalidatesTags: (result, error, recipientId) => [
        { type: 'OutgoingRequests', id: 'LIST' },
        { type: 'OutgoingRequests', id: recipientId },
        { type: 'IncomingRequests', id: 'LIST' },
        { type: 'Friends', id: 'LIST' },
        { type: 'FriendshipStatus', id: recipientId },
      ],
    }),

    getUnreadIncomingMutualCount: builder.query<number, void>({
      query: () => '/friendships/requests/incoming/unread-count',
      transformResponse: (response: GetUnreadIncomingMutualCountResponse) => {
        const raw = response.data?.unreadCount ?? response.data?.count;
        return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
          ? Math.floor(raw)
          : 0;
      },
    }),

    markMutualRequestAsRead: builder.mutation<
      MarkMutualRequestReadResult,
      string
    >({
      query: (requestId) => ({
        url: `/friendships/requests/${encodeURIComponent(requestId)}/read`,
        method: 'POST',
      }),
      transformResponse: (response: unknown) => {
        const data = (response as { data?: { unreadCount?: unknown; request?: { recipientReadAt?: unknown; recipient_read_at?: unknown } } }).data;
        const rawCount = data?.unreadCount;
        return {
          unreadCount:
            typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0
              ? Math.floor(rawCount)
              : null,
          recipientReadAt: null,
        };
      },
      invalidatesTags: (result, error, requestId) => [
        { type: 'IncomingRequests', id: requestId },
        { type: 'IncomingRequests', id: 'LIST' },
      ],
    }),

    // ── Status Feed API ──────────────────────────────────────────

    getPublicStatuses: builder.query<
      PaginatedStatuses<StatusItem>,
      {
        page?: number;
        limit?: number;
        userId?: string;
        type?: string;
        excludeMine?: boolean;
      }
    >({
      query: (params = {}) => ({
        url: '/statuses',
        params: {
          page: params.page ?? 1,
          limit: params.limit ?? 10,
          userId: params.userId,
          type: params.type,
          excludeMine: params.excludeMine ? 'true' : undefined,
        },
      }),
      transformResponse: (response: PaginatedResponse<StatusItem>) => ({
        items: response.data,
        pagination: response.pagination,
      }),
      providesTags: (result) =>
        result
          ? [
              { type: 'StatusFeed', id: 'LIST' },
              ...result.items.map(({ id }) => ({
                type: 'StatusItem' as const,
                id,
              })),
            ]
          : [{ type: 'StatusFeed', id: 'LIST' }],
    }),

    getStatusById: builder.query<StatusItem, string>({
      query: (statusId) => `/statuses/${encodeURIComponent(statusId)}`,
      transformResponse: (response: DataResponse<StatusItem>) =>
        extractData(response),
      providesTags: (result, error, statusId) => [
        { type: 'StatusItem', id: statusId },
      ],
    }),

    getMyStatuses: builder.query<StatusItem[], void>({
      query: () => '/statuses/me',
      transformResponse: (response: DataResponse<StatusItem[]>) =>
        extractData(response),
      providesTags: [{ type: 'Status', id: 'MY_STATUSES' }],
    }),

    createTextStatus: builder.mutation<
      StatusItem,
      {
        textContent: string;
        backgroundColor?: string;
      }
    >({
      query: (body) => ({
        url: '/statuses',
        method: 'POST',
        body,
      }),
      transformResponse: (response: DataResponse<StatusItem>) =>
        extractData(response),
      invalidatesTags: [
        { type: 'StatusFeed', id: 'LIST' },
        { type: 'Status', id: 'MY_STATUSES' },
      ],
    }),

    deleteStatus: builder.mutation<void, string>({
      query: (statusId) => ({
        url: `/statuses/${encodeURIComponent(statusId)}`,
        method: 'DELETE',
      }),
      transformResponse: () => undefined,
      invalidatesTags: (result, error, statusId) => [
        { type: 'StatusFeed', id: 'LIST' },
        { type: 'Status', id: 'MY_STATUSES' },
        { type: 'StatusItem', id: statusId },
      ],
    }),

    editStatusCaption: builder.mutation<
      EditStatusCaptionResult,
      { statusId: string; caption: string | null }
    >({
      query: ({ statusId, caption }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}`,
        method: 'PATCH',
        body: { caption },
      }),
      transformResponse: (
        response: DataResponse<EditStatusCaptionResult>
      ) => extractData(response),
      invalidatesTags: (result, error, { statusId }) => [
        { type: 'StatusItem', id: statusId },
        { type: 'StatusFeed', id: 'LIST' },
        { type: 'Status', id: 'MY_STATUSES' },
      ],
    }),

    shareStatus: builder.mutation<
      ShareStatusResult,
      { statusId: string; conversationIds: string[] }
    >({
      query: ({ statusId, conversationIds }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/share`,
        method: 'POST',
        body: { conversationIds },
      }),
      transformResponse: (response: DataResponse<ShareStatusResult>) =>
        extractData(response),
      invalidatesTags: (result, error, { statusId }) => [
        { type: 'StatusItem', id: statusId },
      ],
    }),

    toggleStatusReaction: builder.mutation<
      ToggleStatusReactionResult,
      { statusId: string; reacted?: boolean }
    >({
      query: ({ statusId, reacted }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/reaction`,
        method: 'POST',
        body: typeof reacted === 'boolean' ? { reacted } : {},
      }),
      transformResponse: (response: DataResponse<ToggleStatusReactionResult>) =>
        extractData(response),
      invalidatesTags: (result, error, { statusId }) => [
        { type: 'StatusItem', id: statusId },
        { type: 'StatusFeed', id: 'LIST' },
      ],
    }),

    saveStatus: builder.mutation<
      {
        statusId: string;
        savedByMe: boolean;
        alreadySaved: boolean;
        saveQuota: { limit: number; used: number; remaining: number };
      },
      { statusId: string }
    >({
      query: ({ statusId }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/save`,
        method: 'POST',
      }),
      transformResponse: (
        response: DataResponse<{
          statusId: string;
          savedByMe: boolean;
          alreadySaved: boolean;
          saveQuota: { limit: number; used: number; remaining: number };
        }>
      ) => extractData(response),
    }),

    unsaveStatus: builder.mutation<
      { statusId: string; savedByMe: boolean },
      { statusId: string }
    >({
      query: ({ statusId }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/save`,
        method: 'DELETE',
      }),
      transformResponse: (
        response: DataResponse<{ statusId: string; savedByMe: boolean }>
      ) => extractData(response),
    }),

    getSavedStatuses: builder.query<
      PaginatedStatuses,
      { page?: number; limit?: number }
    >({
      query: ({ page = 1, limit = 20 } = {}) =>
        `/statuses/saved?page=${page}&limit=${limit}`,
      transformResponse: (response: DataResponse<PaginatedStatuses>) =>
        extractData(response),
    }),

    repostStatus: builder.mutation<
      {
        statusId: string;
        repostedByMe: boolean;
        alreadyReposted: boolean;
        repostCount: number;
        quoteText: string | null;
        repostQuota: { limit: number; used: number; remaining: number };
      },
      { statusId: string; quoteText?: string }
    >({
      query: ({ statusId, quoteText }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/repost`,
        method: 'POST',
        body: quoteText ? { quoteText } : {},
      }),
      transformResponse: (
        response: DataResponse<{
          statusId: string;
          repostedByMe: boolean;
          alreadyReposted: boolean;
          repostCount: number;
          quoteText: string | null;
          repostQuota: { limit: number; used: number; remaining: number };
        }>
      ) => extractData(response),
    }),

    quoteRepostStatus: builder.mutation<
      {
        statusId: string;
        repostedByMe: boolean;
        alreadyReposted: boolean;
        repostCount: number;
        quoteText: string | null;
        repostQuota: { limit: number; used: number; remaining: number };
      },
      { statusId: string; quoteText: string }
    >({
      query: ({ statusId, quoteText }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/quote`,
        method: 'POST',
        body: { quoteText },
      }),
      transformResponse: (
        response: DataResponse<{
          statusId: string;
          repostedByMe: boolean;
          alreadyReposted: boolean;
          repostCount: number;
          quoteText: string | null;
          repostQuota: { limit: number; used: number; remaining: number };
        }>
      ) => extractData(response),
    }),

    undoRepostStatus: builder.mutation<
      { statusId: string; repostedByMe: boolean; repostCount: number },
      { statusId: string }
    >({
      query: ({ statusId }) => ({
        url: `/statuses/${encodeURIComponent(statusId)}/repost`,
        method: 'DELETE',
      }),
      transformResponse: (
        response: DataResponse<{
          statusId: string;
          repostedByMe: boolean;
          repostCount: number;
        }>
      ) => extractData(response),
    }),

    getRepostedStatuses: builder.query<
      PaginatedStatuses,
      { page?: number; limit?: number; userId?: string }
    >({
      query: ({ page = 1, limit = 20, userId } = {}) =>
        `/statuses/reposts?page=${page}&limit=${limit}${userId ? `&userId=${encodeURIComponent(userId)}` : ''}`,
      transformResponse: (response: DataResponse<PaginatedStatuses>) =>
        extractData(response),
    }),

    // ── Personalized Feed ────────────────────────────────────────

    getPersonalizedFeed: builder.query<
      PersonalizedFeedPage,
      {
        cursor?: string | null;
        limit?: number;
        type?: string;
        seed?: string;
      }
    >({
      query: (params = {}) => ({
        url: '/feed',
        params: {
          cursor: params.cursor ?? undefined,
          limit: params.limit ?? 20,
          type: params.type,
          seed: !params.cursor && params.seed ? params.seed : undefined,
        },
      }),
      transformResponse: (response: PersonalizedFeedResponse) =>
        extractData(response),
      providesTags: (result) =>
        result
          ? [
              { type: 'StatusFeed', id: 'PERSONALIZED' },
              ...result.items.map(({ id }) => ({
                type: 'StatusItem' as const,
                id,
              })),
            ]
          : [{ type: 'StatusFeed', id: 'PERSONALIZED' }],
    }),

    hideFeedPost: builder.mutation<void, string>({
      query: (postId) => ({
        url: `/feed/${encodeURIComponent(postId)}/hide`,
        method: 'POST',
        body: {},
      }),
      transformResponse: () => undefined,
      invalidatesTags: [{ type: 'StatusFeed', id: 'PERSONALIZED' }],
    }),

    getFeedPreferences: builder.query<
      { interests: string[]; excludedTopics: string[] },
      void
    >({
      query: () => '/feed/preferences',
      transformResponse: (response: {
        success: boolean;
        data: { interests: string[]; excludedTopics: string[] };
      }) => extractData(response),
    }),

    updateFeedPreferences: builder.mutation<
      { interests: string[]; excludedTopics: string[] },
      { interests: string[]; excludedTopics: string[] }
    >({
      query: (body) => ({
        url: '/feed/preferences',
        method: 'PUT',
        body,
      }),
      transformResponse: (response: {
        success: boolean;
        data: { interests: string[]; excludedTopics: string[] };
      }) => extractData(response),
      invalidatesTags: [{ type: 'StatusFeed', id: 'PERSONALIZED' }],
    }),
  }),
});

export const {
  useGetMyProfileQuery,
  useUpdateMyProfileMutation,
  useUpdateMySettingsMutation,
  useGetPublicUserQuery,
  useSearchUsersQuery,
  useGetContactsQuery,
  useGetNotificationsQuery,
  useGetUnreadNotificationCountQuery,
  useMarkNotificationAsReadMutation,
  useMarkAllNotificationsAsReadMutation,
  useGetIncomingMutualRequestsQuery,
  useGetOutgoingMutualRequestsQuery,
  useGetMutualFriendsQuery,
  useAcceptMutualRequestMutation,
  useRejectMutualRequestMutation,
  useCancelMutualRequestMutation,
  useUnmutualUserMutation,
  useGetFriendshipStatusQuery,
  useSendMutualRequestMutation,
  useGetUnreadIncomingMutualCountQuery,
  useMarkMutualRequestAsReadMutation,
  useGetPublicStatusesQuery,
  useGetStatusByIdQuery,
  useGetMyStatusesQuery,
  useCreateTextStatusMutation,
  useDeleteStatusMutation,
  useEditStatusCaptionMutation,
  useShareStatusMutation,
  useToggleStatusReactionMutation,
  useSaveStatusMutation,
  useUnsaveStatusMutation,
  useGetSavedStatusesQuery,
  useRepostStatusMutation,
  useQuoteRepostStatusMutation,
  useUndoRepostStatusMutation,
  useGetRepostedStatusesQuery,
  useGetPersonalizedFeedQuery,
  useHideFeedPostMutation,
  useGetFeedPreferencesQuery,
  useUpdateFeedPreferencesMutation,
} = baseApi;
