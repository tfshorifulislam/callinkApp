import type { Post, CreatePostInput, PaginationMeta } from '@/types/chat';
import { apiRequest } from './client';

type ListPostsResponse = {
  success: boolean;
  data: Post[];
  pagination: PaginationMeta;
};

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type MessageResponse = {
  success: boolean;
  message: string;
};

export async function listPosts(params: {
  page?: number;
  limit?: number;
} = {}): Promise<{ items: Post[]; pagination: PaginationMeta }> {
  const response = await apiRequest<ListPostsResponse>('/posts', {
    method: 'GET',
    query: {
      page: params.page ?? 1,
      limit: params.limit ?? 20,
    },
  });

  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function listMyPosts(params: {
  page?: number;
  limit?: number;
} = {}): Promise<{ items: Post[]; pagination: PaginationMeta }> {
  const response = await apiRequest<ListPostsResponse>('/posts/me', {
    method: 'GET',
    query: {
      page: params.page ?? 1,
      limit: params.limit ?? 20,
    },
  });

  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function getPost(postId: string): Promise<Post> {
  const response = await apiRequest<DataResponse<Post>>(
    `/posts/${encodeURIComponent(postId)}`,
    { method: 'GET' }
  );
  return response.data;
}

export async function createPost(input: CreatePostInput): Promise<Post> {
  const response = await apiRequest<DataResponse<Post>>('/posts', {
    method: 'POST',
    body: input,
  });
  return response.data;
}

export async function deletePost(postId: string): Promise<void> {
  await apiRequest<MessageResponse>(
    `/posts/${encodeURIComponent(postId)}`,
    { method: 'DELETE' }
  );
}

export async function togglePostLike(postId: string): Promise<{ liked: boolean; likeCount: number }> {
  const response = await apiRequest<
    DataResponse<{ liked: boolean; likeCount: number }>
  >(`/posts/${encodeURIComponent(postId)}/like`, {
    method: 'POST',
  });
  return response.data;
}
