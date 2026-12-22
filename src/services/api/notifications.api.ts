import { apiRequest } from './client';

export type NotificationActor = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
};

export type NotificationStatusSummary = {
  id: string;
  type: string;
  text: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
};

export type AppNotification = {
  id: string;
  type: string;
  readAt: string | null;
  createdAt: string;
  actor: NotificationActor | null;
  status: NotificationStatusSummary | null;
  /** Post (status) id for deep-linking comment notifications. */
  postId?: string | null;
  /** Comment id for comment notifications; absent for status_like. */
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

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type PaginatedNotificationsResponse = {
  success: boolean;
  data: AppNotification[];
  pagination: PaginatedNotifications['pagination'];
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

export async function getNotifications(
  page = 1,
  limit = 10
): Promise<PaginatedNotifications> {
  const response = await apiRequest<PaginatedNotificationsResponse>(
    '/notifications',
    { method: 'GET', query: { page, limit } }
  );
  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function getUnreadNotificationCount(): Promise<number> {
  const response = await apiRequest<DataResponse<{ unreadCount: number }>>(
    '/notifications/unread-count',
    { method: 'GET' }
  );
  const count = response.data?.unreadCount;
  return typeof count === 'number' && Number.isFinite(count) && count > 0
    ? Math.floor(count)
    : 0;
}

export async function markNotificationAsRead(
  notificationId: string
): Promise<MarkNotificationReadResult> {
  const response = await apiRequest<DataResponse<MarkNotificationReadResult>>(
    `/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST' }
  );
  return response.data;
}

export async function markAllNotificationsAsRead(): Promise<MarkAllNotificationsReadResult> {
  const response = await apiRequest<DataResponse<MarkAllNotificationsReadResult>>(
    '/notifications/mark-all-read',
    { method: 'POST' }
  );
  return response.data;
}
