import type { MusicTrack, PaginationMeta } from '@/types/chat';
import { apiRequest } from './client';

type ListMusicResponse = {
  success: boolean;
  data: MusicTrack[];
  filters?: {
    genres: string[];
    moods: string[];
  };
  pagination: PaginationMeta;
};

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export async function listMusicTracks(params: {
  search?: string;
  language?: string;
  page?: number;
  limit?: number;
} = {}): Promise<{ items: MusicTrack[]; pagination: PaginationMeta }> {
  const response = await apiRequest<ListMusicResponse>('/music', {
    method: 'GET',
    query: {
      q: params.search?.trim() || undefined,
      language: params.language || undefined,
      page: params.page ?? 1,
      limit: params.limit ?? 20,
    },
  });
  return {
    items: response.data ?? [],
    pagination: response.pagination,
  };
}

export async function getMusicTrackById(trackId: string): Promise<MusicTrack> {
  const response = await apiRequest<DataResponse<MusicTrack>>(
    `/music/${encodeURIComponent(trackId)}`,
    { method: 'GET' }
  );
  return response.data;
}
