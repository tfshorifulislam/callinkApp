import type { CallType } from '@/types/chat';

export type NativeCallIncomingPayload = {
  callId: string;
  conversationId: string;
  callType: CallType;
  isGroup: boolean;
  callerId: string;
  callerName: string;
  callerUsername: string | null;
  callerAvatarUrl: string | null;
  conversationName: string | null;
};

export function registerAndroidForegroundCallService(): void {}

export async function syncNativeCallRuntimeConfig(_config: {
  apiBaseUrl?: string;
  ringtoneMode?: 'normal' | 'loud';
}): Promise<void> {}

export async function canUseFullScreenIntent(): Promise<boolean> {
  return true;
}

export async function openFullScreenIntentSettings(): Promise<boolean> {
  return false;
}

export async function canDrawOverlays(): Promise<boolean> {
  return false;
}

export async function openOverlaySettings(): Promise<boolean> {
  return false;
}

export async function displayFullScreenIncomingCall(_input: {
  callId: string;
  conversationId?: string;
  callerId?: string;
  callerName: string;
  callerUsername?: string | null;
  callerAvatarUrl?: string | null;
  callType: CallType;
  isGroup?: boolean;
  conversationName?: string | null;
}): Promise<void> {}

export async function dismissIncomingCallNotification(
  _callId?: string | null,
): Promise<void> {}

export async function startActiveCallForegroundNotification(_input: {
  callId: string;
  peerName: string;
  callType: CallType;
}): Promise<void> {}

export async function stopActiveCallForegroundNotification(): Promise<void> {}

export function subscribeNativeCallEvents(_handlers: {
  onIncoming?: (payload: NativeCallIncomingPayload) => void;
  onAccept: (callId: string, payload?: NativeCallIncomingPayload) => void;
  onDecline: (callId: string) => void;
  onEnded?: (callId: string, reason?: string) => void;
  onEndCall: () => void;
}): () => void {
  return () => {};
}
