import { Platform } from 'react-native';
import { apiRequest, ApiError } from './client';

export const MAX_VOICE_COMMENT_BYTES = 1024 * 1024; // 1 MB
export const MAX_VOICE_COMMENT_DURATION_SECONDS = 30;

export type PostCommentType = 'text' | 'audio';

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
  type: PostCommentType;
  /** Empty for soft-deleted placeholder comments or audio-only voice comments. */
  content: string;
  audioUrl: string | null;
  audioMimeType: string | null;
  audioByteSize: number | null;
  audioDurationSeconds: number | null;
  audioWaveform: number[] | null;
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
  limit = 10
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

type AuthorizeVoiceCommentResponse = {
  uploadUrl: string;
  folder: string;
  publicId: string;
  uploadToken: string;
  publicUrl: string;
};

async function uploadVoiceCommentToB2(
  uploadUrl: string,
  file: { uri: string; name: string; mimeType: string },
  onProgress?: (percent: number) => void
): Promise<void> {
  let webBlob: Blob | null = null;
  if (Platform.OS === 'web') {
    const res = await fetch(file.uri);
    webBlob = await res.blob();
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.mimeType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(
          Math.min(90, Math.max(10, Math.round((event.loaded / event.total) * 90)))
        );
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new ApiError(`Voice upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Voice upload failed. Check your connection.', 0, 'NETWORK_ERROR'));
    };

    if (webBlob) {
      xhr.send(webBlob);
    } else {
      xhr.send({
        uri: file.uri,
        name: file.name,
        type: file.mimeType,
      } as unknown as Blob);
    }
  });
}

export async function createVoiceComment(
  postId: string,
  input: {
    uri: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
    durationSeconds: number;
    waveform?: number[];
    parentCommentId?: string;
  },
  onProgress?: (percent: number) => void
): Promise<CreatePostCommentResult> {
  if (input.byteSize <= 0 || input.byteSize > MAX_VOICE_COMMENT_BYTES) {
    throw new ApiError('Voice comment exceeds maximum size of 1 MB.', 413);
  }
  if (
    input.durationSeconds <= 0 ||
    input.durationSeconds > MAX_VOICE_COMMENT_DURATION_SECONDS
  ) {
    throw new ApiError(
      `Voice comment duration cannot exceed ${MAX_VOICE_COMMENT_DURATION_SECONDS} seconds.`,
      400
    );
  }

  onProgress?.(5);
  const authRes = await apiRequest<DataResponse<AuthorizeVoiceCommentResponse>>(
    `/posts/${encodeURIComponent(postId)}/comments/voice/authorize`,
    {
      method: 'POST',
      body: {
        fileName: input.fileName,
        mimeType: input.mimeType,
        byteSize: Math.round(input.byteSize),
        durationSeconds: Number(input.durationSeconds.toFixed(2)),
        parentCommentId: input.parentCommentId,
      },
    }
  );
  const auth = authRes.data;
  onProgress?.(10);

  await uploadVoiceCommentToB2(
    auth.uploadUrl,
    {
      uri: input.uri,
      name: input.fileName,
      mimeType: input.mimeType,
    },
    onProgress
  );

  onProgress?.(94);
  const objectKey = `${auth.folder}/${auth.publicId}`;
  const createdRes = await apiRequest<DataResponse<CreatePostCommentResult>>(
    `/posts/${encodeURIComponent(postId)}/comments/voice`,
    {
      method: 'POST',
      body: {
        uploadToken: auth.uploadToken,
        publicId: objectKey,
        secureUrl: auth.uploadUrl.split('?')[0],
        bytes: Math.round(input.byteSize),
        durationSeconds: Number(input.durationSeconds.toFixed(2)),
        mimeType: input.mimeType,
        fileName: input.fileName,
        ...(input.waveform && input.waveform.length >= 4
          ? { waveform: input.waveform }
          : {}),
        ...(input.parentCommentId ? { parentCommentId: input.parentCommentId } : {}),
      },
    }
  );
  onProgress?.(100);
  return createdRes.data;
}