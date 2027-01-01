import { File, Paths } from 'expo-file-system';

import type {
  PaginatedStatuses,
  PaginationMeta,
  SpaceItem,
  SpaceSummary,
  StatusItem,
} from '@/types/chat';
import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type PaginatedSpacesResponse = {
  success: boolean;
  data: SpaceItem[];
  pagination: PaginationMeta;
};

type PaginatedSpacePostsResponse = {
  success: boolean;
  data: StatusItem[];
  pagination: PaginationMeta;
};

const MAX_RECENT_SPACES = 10;
const RECENT_SPACES_FILENAME = 'qmeet-recent-spaces.json';

let recentSpacesMemory: SpaceSummary[] | null = null;
const spaceCache = new Map<string, SpaceItem>();
const userJoinedSpacesCache = new Map<string, SpaceItem[]>();
const spaceUpdateListeners = new Set<(space: SpaceItem) => void>();
const spaceDeleteListeners = new Set<(spaceId: string) => void>();
const inFlightListRequests = new Map<
  string,
  Promise<{ items: SpaceItem[]; pagination: PaginationMeta }>
>();

function getRecentSpacesFile(): File | null {
  try {
    return new File(Paths.document, RECENT_SPACES_FILENAME);
  } catch {
    return null;
  }
}

export async function getRecentSpaces(): Promise<SpaceSummary[]> {
  if (recentSpacesMemory) {
    return recentSpacesMemory;
  }
  const file = getRecentSpacesFile();
  if (!file) {
    recentSpacesMemory = [];
    return [];
  }
  try {
    if (!file.exists) {
      recentSpacesMemory = [];
      return [];
    }
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed
        .filter(
          (item): item is SpaceSummary =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            typeof item.name === 'string'
        )
        .slice(0, MAX_RECENT_SPACES);
      recentSpacesMemory = valid;
      return valid;
    }
  } catch {
    // Fall back to empty list on corrupt or unavailable storage.
  }
  recentSpacesMemory = [];
  return [];
}

export async function addRecentSpace(space: SpaceSummary): Promise<SpaceSummary[]> {
  const existing = await getRecentSpaces();
  const next: SpaceSummary[] = [
    { id: space.id, name: space.name },
    ...existing.filter((item) => item.id !== space.id),
  ].slice(0, MAX_RECENT_SPACES);
  recentSpacesMemory = next;

  const file = getRecentSpacesFile();
  if (file) {
    try {
      file.write(JSON.stringify(next));
    } catch {
      // In-memory cache still holds recent spaces for the session.
    }
  }
  return next;
}

export function subscribeSpaceUpdates(
  listener: (space: SpaceItem) => void
): () => void {
  spaceUpdateListeners.add(listener);
  return () => {
    spaceUpdateListeners.delete(listener);
  };
}

export function subscribeSpaceDeletions(
  listener: (spaceId: string) => void
): () => void {
  spaceDeleteListeners.add(listener);
  return () => {
    spaceDeleteListeners.delete(listener);
  };
}

function emitSpaceUpdated(space: SpaceItem): void {
  spaceCache.set(space.id, space);
  // Invalidate joined-spaces caches so profiles reflect the latest membership.
  userJoinedSpacesCache.clear();
  if (recentSpacesMemory?.some((item) => item.id === space.id)) {
    recentSpacesMemory = recentSpacesMemory.map((item) =>
      item.id === space.id ? { id: space.id, name: space.name } : item
    );
    const file = getRecentSpacesFile();
    if (file) {
      try {
        file.write(JSON.stringify(recentSpacesMemory));
      } catch {
        // Ignore storage write errors on cache sync.
      }
    }
  }
  for (const listener of spaceUpdateListeners) {
    listener(space);
  }
}

function emitSpaceDeleted(spaceId: string): void {
  spaceCache.delete(spaceId);
  userJoinedSpacesCache.clear();
  if (recentSpacesMemory) {
    recentSpacesMemory = recentSpacesMemory.filter(
      (item) => item.id !== spaceId
    );
    const file = getRecentSpacesFile();
    if (file) {
      try {
        file.write(JSON.stringify(recentSpacesMemory));
      } catch {
        // Ignore storage write errors on cache cleanup.
      }
    }
  }
  for (const listener of spaceDeleteListeners) {
    listener(spaceId);
  }
}

export function getCachedSpace(spaceId: string): SpaceItem | null {
  return spaceCache.get(spaceId) ?? null;
}

export function getCachedUserJoinedSpaces(userId: string): SpaceItem[] | null {
  return userJoinedSpacesCache.get(userId) ?? null;
}

export async function listSpaces(params?: {
  q?: string;
  page?: number;
  limit?: number;
}): Promise<{ items: SpaceItem[]; pagination: PaginationMeta }> {
  const q = params?.q?.trim() || undefined;
  const page = params?.page ?? 1;
  const limit = params?.limit ?? 20;
  const requestKey = `${q ?? ''}|${page}|${limit}`;

  const existing = inFlightListRequests.get(requestKey);
  if (existing) {
    return existing;
  }

  const pending = apiRequest<PaginatedSpacesResponse>('/spaces', {
    method: 'GET',
    query: { q, page, limit },
  })
    .then((response) => {
      for (const item of response.data) {
        spaceCache.set(item.id, item);
      }
      return {
        items: response.data,
        pagination: response.pagination,
      };
    })
    .finally(() => {
      inFlightListRequests.delete(requestKey);
    });

  inFlightListRequests.set(requestKey, pending);
  return pending;
}

export async function createSpace(input: {
  name: string;
  description?: string;
}): Promise<SpaceItem> {
  const response = await apiRequest<DataResponse<SpaceItem>>('/spaces', {
    method: 'POST',
    body: {
      name: input.name.trim(),
      description: input.description?.trim() || undefined,
    },
  });
  emitSpaceUpdated(response.data);
  return response.data;
}

export async function getSpaceById(
  spaceId: string,
  options?: { force?: boolean }
): Promise<SpaceItem> {
  if (!options?.force) {
    const cached = spaceCache.get(spaceId);
    if (cached) return cached;
  }
  const response = await apiRequest<DataResponse<SpaceItem>>(
    `/spaces/${encodeURIComponent(spaceId)}`,
    { method: 'GET' }
  );
  spaceCache.set(response.data.id, response.data);
  return response.data;
}

export async function joinSpace(spaceId: string): Promise<SpaceItem> {
  const response = await apiRequest<DataResponse<SpaceItem>>(
    `/spaces/${encodeURIComponent(spaceId)}/join`,
    { method: 'POST' }
  );
  emitSpaceUpdated(response.data);
  return response.data;
}

export async function leaveSpace(spaceId: string): Promise<SpaceItem> {
  const response = await apiRequest<DataResponse<SpaceItem>>(
    `/spaces/${encodeURIComponent(spaceId)}/join`,
    { method: 'DELETE' }
  );
  emitSpaceUpdated(response.data);
  return response.data;
}

export async function updateSpaceName(
  spaceId: string,
  name: string
): Promise<SpaceItem> {
  const response = await apiRequest<DataResponse<SpaceItem>>(
    `/spaces/${encodeURIComponent(spaceId)}`,
    {
      method: 'PATCH',
      body: { name: name.trim() },
    }
  );
  emitSpaceUpdated(response.data);
  return response.data;
}

export async function updateSpaceDescription(
  spaceId: string,
  description: string
): Promise<SpaceItem> {
  const response = await apiRequest<DataResponse<SpaceItem>>(
    `/spaces/${encodeURIComponent(spaceId)}`,
    {
      method: 'PATCH',
      body: { description: description.trim() },
    }
  );
  emitSpaceUpdated(response.data);
  return response.data;
}

export async function deleteSpace(spaceId: string): Promise<void> {
  await apiRequest<DataResponse<{ id: string }>>(
    `/spaces/${encodeURIComponent(spaceId)}`,
    { method: 'DELETE' }
  );
  emitSpaceDeleted(spaceId);
}

export async function getUserJoinedSpaces(
  userId: string,
  options?: { force?: boolean }
): Promise<SpaceItem[]> {
  if (!options?.force) {
    const cached = userJoinedSpacesCache.get(userId);
    if (cached) return cached;
  }
  const response = await apiRequest<DataResponse<SpaceItem[]>>(
    `/spaces/user/${encodeURIComponent(userId)}`,
    { method: 'GET' }
  );
  userJoinedSpacesCache.set(userId, response.data);
  for (const item of response.data) {
    spaceCache.set(item.id, item);
  }
  return response.data;
}

export async function listSpacePosts(
  spaceId: string,
  params?: { page?: number; limit?: number }
): Promise<PaginatedStatuses<StatusItem>> {
  const response = await apiRequest<PaginatedSpacePostsResponse>(
    `/spaces/${encodeURIComponent(spaceId)}/posts`,
    {
      method: 'GET',
      query: {
        page: params?.page ?? 1,
        limit: params?.limit ?? 10,
      },
    }
  );
  return {
    items: response.data,
    pagination: response.pagination,
  };
}
