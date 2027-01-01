import type { ActiveGroupCallSummary } from '../../types/chat';

export type ActiveGroupCallMap = Record<string, ActiveGroupCallSummary>;

export function upsertActiveGroupCall(
  calls: ActiveGroupCallMap,
  summary: ActiveGroupCallSummary,
): ActiveGroupCallMap {
  return {
    ...calls,
    [summary.conversationId]: summary,
  };
}

export function removeActiveGroupCall(
  calls: ActiveGroupCallMap,
  conversationId: string,
): ActiveGroupCallMap {
  if (!(conversationId in calls)) return calls;
  const next = { ...calls };
  delete next[conversationId];
  return next;
}

export function isCurrentGroupCall(
  summary: ActiveGroupCallSummary | null,
  callId: string | undefined,
): boolean {
  return Boolean(summary && callId && summary.callId === callId);
}

export function buildGroupCallJoinPayload(
  summary: ActiveGroupCallSummary,
): { callId: string; conversationId: string } {
  return {
    callId: summary.callId,
    conversationId: summary.conversationId,
  };
}
