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
  isFollowingActor?: boolean;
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
