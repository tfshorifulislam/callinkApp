import { apiRequest } from './client';

export type PostCommentAuthor = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  isVerified?: boolean;
  verifiedUntil?: string | null;
};

export type PostCommentMention = {
  id: string;
  username: string;
};

export type PostCommentItem = {
  id: string;
  postId: string;
  parentCommentId: string | null;
  rootCommentId: string;
  /** 0 for top-level; parent depth + 1 for replies (max 9). */
  depth: number;
  /** Empty for soft-deleted placeholder comments. */
  content: string;
  isDeleted: boolean;
  author: PostCommentAuthor | null;
  mentionedUsers: PostCommentMention[];
  /** Visible direct replies (active, or deleted placeholders with active descendants). */
  replyCount: number;
  isMine: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PostCommentsPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type ListPostCommentsResult = {
  items: PostCommentItem[];
  commentCount: number;
  pagination: PostCommentsPagination;
};

export type ListPostCommentRepliesResult = {
  items: PostCommentItem[];
  pagination: PostCommentsPagination;
};

export type CreatePostCommentResult = {
  comment: PostCommentItem;
  commentCount: number;
};

export type UpdatePostCommentResult = {
  comment: PostCommentItem;
  commentCount: number;
};

export type DeletePostCommentResult = {
  postId: string;
  commentId: string;
  commentCount: number;
  isDeleted: true;
};

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export async function getPostComments(
  postId: string,
  page = 1,
  limit = 10
): Promise<ListPostCommentsResult> {
  const response = await apiRequest<DataResponse<ListPostCommentsResult> | ListPostCommentsResult>(
    `/posts/${encodeURIComponent(postId)}/comments`,
    { method: 'GET', query: { page, limit } }
  );
  const data = (response as { data?: ListPostCommentsResult }).data ?? (response as ListPostCommentsResult);
  return {
    items: data?.items ?? [],
    commentCount: data?.commentCount ?? 0,
    pagination: data?.pagination ?? { page, limit, total: 0, totalPages: 1 },
  };
}

export async function getPostCommentReplies(
  postId: string,
  commentId: string,
  page = 1,
  limit = 50
): Promise<ListPostCommentRepliesResult> {
  const response = await apiRequest<DataResponse<ListPostCommentRepliesResult> | ListPostCommentRepliesResult>(
    `/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}/replies`,
    { method: 'GET', query: { page, limit } }
  );
  const data = (response as { data?: ListPostCommentRepliesResult }).data ?? (response as ListPostCommentRepliesResult);
  return {
    items: data?.items ?? [],
    pagination: data?.pagination ?? { page, limit, total: 0, totalPages: 1 },
  };
}

export async function createPostComment(
  postId: string,
  content: string,
  parentCommentId?: string
): Promise<CreatePostCommentResult> {
  const response = await apiRequest<DataResponse<CreatePostCommentResult>>(
    `/posts/${encodeURIComponent(postId)}/comments`,
    {
      method: 'POST',
      body: { content, parentCommentId },
    }
  );
  return response.data;
}

export async function updatePostComment(
  postId: string,
  commentId: string,
  content: string
): Promise<UpdatePostCommentResult> {
  const response = await apiRequest<DataResponse<UpdatePostCommentResult>>(
    `/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
    { method: 'PATCH', body: { content } }
  );
  return response.data;
}

export async function deletePostComment(
  postId: string,
  commentId: string
): Promise<DeletePostCommentResult> {
  const response = await apiRequest<DataResponse<DeletePostCommentResult>>(
    `/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}`,
    { method: 'DELETE' }
  );
  return response.data;
}