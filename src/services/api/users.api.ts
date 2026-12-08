import type { PublicUser, UserPrivacySettings, UserProfile } from '@/types/chat';
import { ApiError, apiRequest } from './client';
import { normalizeImageMimeType } from './upload-utils';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export type UpdateProfileInput = {
  name?: string;
  username?: string;
  bio?: string;
  avatarUrl?: string | null;
};

export async function getMyProfile(): Promise<UserProfile> {
  const response = await apiRequest<DataResponse<UserProfile>>('/users/me', {
    method: 'GET',
  });
  return response.data;
}

export async function updateMyProfile(
  input: UpdateProfileInput
): Promise<UserProfile> {
  const response = await apiRequest<DataResponse<UserProfile>>('/users/me', {
    method: 'PATCH',
    body: input,
  });
  return response.data;
}

type AvatarUploadAuth = {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  deliveryType: 'upload';
};

export async function uploadProfileAvatar(
  input: {
    uri: string;
    fileName?: string;
    mimeType?: string;
  },
  onProgress?: (percent: number) => void
): Promise<UserProfile> {
  const safeFileName = input.fileName || `avatar-${Date.now()}.jpg`;
  const contentType = normalizeImageMimeType(input.mimeType, safeFileName);

  const authRes = await apiRequest<DataResponse<AvatarUploadAuth>>(
    '/users/me/avatar/authorize',
    { method: 'POST' }
  );
  const auth = authRes.data;
  onProgress?.(10);

  const secureUrl = await new Promise<string>((resolve, reject) => {
    const form = new FormData();
    form.append('file', {
      uri: input.uri,
      name: safeFileName,
      type: contentType,
    } as unknown as Blob);
    form.append('api_key', auth.apiKey);
    form.append('timestamp', String(auth.timestamp));
    form.append('signature', auth.signature);
    form.append('folder', auth.folder);
    form.append('public_id', auth.publicId);
    form.append('type', auth.deliveryType);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', auth.uploadUrl, true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(
          Math.min(88, Math.max(10, Math.round((event.loaded / event.total) * 88)))
        );
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          secure_url?: string;
          error?: { message?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.secure_url) {
          resolve(parsed.secure_url);
          return;
        }
        reject(
          new ApiError(
            parsed.error?.message || `Avatar upload failed (${xhr.status})`,
            xhr.status
          )
        );
      } catch {
        reject(new ApiError(`Avatar upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error during avatar upload', 0, 'NETWORK_ERROR'));
    };

    xhr.send(form);
  });

  onProgress?.(94);
  const updated = await updateMyProfile({ avatarUrl: secureUrl });
  onProgress?.(100);
  return updated;
}

export async function updateMySettings(
  settings: Partial<UserPrivacySettings>
): Promise<UserPrivacySettings> {
  const response = await apiRequest<DataResponse<UserPrivacySettings>>(
    '/users/me/settings',
    {
      method: 'PATCH',
      body: settings,
    }
  );
  return response.data;
}

export async function searchUsers(
  query: string,
  limit = 20
): Promise<PublicUser[]> {
  const response = await apiRequest<DataResponse<PublicUser[]>>('/users/search', {
    method: 'GET',
    query: { q: query, limit },
  });
  return response.data;
}

export async function getContacts(): Promise<PublicUser[]> {
  const response = await apiRequest<DataResponse<PublicUser[]>>('/users/contacts', {
    method: 'GET',
  });
  return response.data;
}

export async function getPublicUser(username: string): Promise<PublicUser> {
  const clean = username.trim().replace(/^@/, '');
  const response = await apiRequest<DataResponse<PublicUser>>(
    `/users/${encodeURIComponent(clean)}`,
    { method: 'GET' }
  );
  return response.data;
}

export async function getBlockedUsers(): Promise<PublicUser[]> {
  const response = await apiRequest<DataResponse<PublicUser[]>>('/users/blocked', {
    method: 'GET',
  });
  return response.data;
}

export async function blockUser(userId: string): Promise<void> {
  await apiRequest<DataResponse<unknown>>(
    `/users/${encodeURIComponent(userId)}/block`,
    { method: 'POST' }
  );
}

export async function unblockUser(userId: string): Promise<void> {
  await apiRequest<DataResponse<unknown>>(
    `/users/${encodeURIComponent(userId)}/block`,
    { method: 'DELETE' }
  );
}

export async function reportUser(
  userId: string,
  input: {
    reason: string;
    details?: string;
    conversationId?: string;
  }
): Promise<void> {
  await apiRequest<DataResponse<unknown>>(
    `/users/${encodeURIComponent(userId)}/report`,
    {
      method: 'POST',
      body: input,
    }
  );
}

export async function registerPushToken(
  token: string,
  platform: 'android' | 'ios' | 'web'
): Promise<void> {
  await apiRequest<{ success: boolean }>('/users/push-token', {
    method: 'POST',
    body: { token, platform },
  });
}

export async function unregisterPushToken(token: string): Promise<void> {
  await apiRequest<{ success: boolean }>('/users/push-token', {
    method: 'DELETE',
    body: { token },
  });
}
