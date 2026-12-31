export type NativeCallIncomingPayload = {
  callId: string;
  conversationId: string;
  callType: 'audio' | 'video';
  isGroup: boolean;
  callerId: string;
  callerName: string;
  callerUsername: string | null;
  callerAvatarUrl: string | null;
  conversationName: string | null;
};

export type NativeCallActionEvent = Partial<NativeCallIncomingPayload> & {
  action?: 'incoming' | 'accept' | 'decline' | 'ended';
  callId?: string;
  reason?: string;
};

/**
 * Normalize native incoming-call intent/push event fields cleanly into a
 * well-typed payload, or return null if the event lacks a valid callId.
 */
export function parseIncomingCallPayload(
  raw: NativeCallActionEvent | null | undefined,
): NativeCallIncomingPayload | null {
  const callId = typeof raw?.callId === 'string' ? raw.callId.trim() : '';
  if (!callId) return null;
  return {
    callId,
    conversationId:
      typeof raw?.conversationId === 'string' ? raw.conversationId.trim() : '',
    callType: raw?.callType === 'video' ? 'video' : 'audio',
    isGroup: Boolean(raw?.isGroup),
    callerId: typeof raw?.callerId === 'string' ? raw.callerId.trim() : '',
    callerName:
      typeof raw?.callerName === 'string' && raw.callerName.trim()
        ? raw.callerName.trim()
        : 'beeSky User',
    callerUsername:
      typeof raw?.callerUsername === 'string' && raw.callerUsername.trim()
        ? raw.callerUsername.trim()
        : null,
    callerAvatarUrl:
      typeof raw?.callerAvatarUrl === 'string' &&
      raw.callerAvatarUrl.trim() &&
      raw.callerAvatarUrl.trim() !== 'null'
        ? raw.callerAvatarUrl.trim()
        : null,
    conversationName:
      typeof raw?.conversationName === 'string' && raw.conversationName.trim()
        ? raw.conversationName.trim()
        : null,
  };
}

/**
 * Bounded single-process deduplicator preventing repeated native/Notifee action
 * events for the same call from firing duplicate Accept or Decline transitions.
 */
export class CallActionDeduplicator {
  private readonly seen = new Set<string>();
  private readonly maxEntries: number;

  constructor(maxEntries = 80) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  markAndCheckDuplicate(key: string): boolean {
    if (!key) return false;
    if (this.seen.has(key)) return true;
    if (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.values().next().value;
      if (oldest) this.seen.delete(oldest);
    }
    this.seen.add(key);
    return false;
  }
}
