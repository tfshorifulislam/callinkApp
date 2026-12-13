import type { CallType } from '@/types/chat';

export function registerAndroidForegroundCallService(): void {}

export async function displayFullScreenIncomingCall(_input: {
  callId: string;
  callerName: string;
  callerAvatarUrl?: string | null;
  callType: CallType;
}): Promise<void> {}

export async function dismissIncomingCallNotification(): Promise<void> {}

export async function startActiveCallForegroundNotification(_input: {
  callId: string;
  peerName: string;
  callType: CallType;
}): Promise<void> {}

export async function stopActiveCallForegroundNotification(): Promise<void> {}

export function subscribeNativeCallEvents(_handlers: {
  onAccept: (callId: string) => void;
  onDecline: (callId: string) => void;
  onEndCall: () => void;
}): () => void {
  return () => {};
}
