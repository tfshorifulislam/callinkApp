import { recordPostCreated } from '@/services/cache/profile-post-count';
import { applyCreatedPostToProfileCache } from '@/services/cache/profile-posts-cache';
import type { PollData, PollDurationHours, StatusItem } from '@/types/chat';
import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export const MAX_POLL_QUESTION_LENGTH = 200;
export const MAX_POLL_OPTION_LENGTH = 80;
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 4;

export const POLL_DURATION_OPTIONS: readonly {
  hours: PollDurationHours;
  label: string;
  shortLabel: string;
}[] = [
  { hours: 1, label: '1 hour', shortLabel: '1h' },
  { hours: 24, label: '24 hours', shortLabel: '24h' },
  { hours: 72, label: '3 days', shortLabel: '3d' },
  { hours: 168, label: '7 days', shortLabel: '7d' },
];

export async function createPoll(input: {
  question: string;
  options: string[];
  durationHours: PollDurationHours;
  spaceId?: string | null;
}): Promise<StatusItem> {
  const response = await apiRequest<DataResponse<StatusItem>>('/polls', {
    method: 'POST',
    body: {
      question: input.question.trim(),
      options: input.options.map((o) => o.trim()),
      durationHours: input.durationHours,
      ...(input.spaceId ? { spaceId: input.spaceId } : {}),
    },
  });
  recordPostCreated(response.data.userId, response.data.id);
  applyCreatedPostToProfileCache(response.data);
  return response.data;
}

export async function getPollById(pollId: string): Promise<PollData> {
  const response = await apiRequest<DataResponse<PollData>>(
    `/polls/${encodeURIComponent(pollId)}`,
    { method: 'GET', cache: 'no-store' }
  );
  return response.data;
}

export async function voteOnPoll(
  pollId: string,
  optionId: string
): Promise<PollData> {
  const response = await apiRequest<DataResponse<PollData>>(
    `/polls/${encodeURIComponent(pollId)}/vote`,
    {
      method: 'POST',
      body: { optionId },
    }
  );
  return response.data;
}

export async function closePoll(pollId: string): Promise<PollData> {
  const response = await apiRequest<DataResponse<PollData>>(
    `/polls/${encodeURIComponent(pollId)}/close`,
    {
      method: 'POST',
      body: {},
    }
  );
  return response.data;
}
