import { io, type Socket } from 'socket.io-client';

import { SOCKET_URL } from '@/constants/api';
import { connectivityStore } from './network/connectivity-store';
import type {
  ActiveGroupCallSummary,
  CallParticipantProfile,
  CallRecord,
  CallType,
  GroupCallParticipantInfo,
  Message,
  MessageStatus,
} from '@/types/chat';
import {
  apiRequest,
  getApiAccessToken,
  getApiDeviceId,
} from './api/client';
import {
  createSocketAuthProvider,
  waitForSocketConnected,
} from './socket-helpers';

export const SOCKET_EVENTS = {
  CONVERSATION_JOIN: 'conversation:join',
  CONVERSATION_LEAVE: 'conversation:leave',
  CONVERSATION_READ: 'conversation:read',
  CONVERSATION_DELETED: 'conversation:deleted',
  CONVERSATION_REQUEST_UPDATED: 'conversation:request_updated',
  CONVERSATION_MUTE_UPDATED: 'conversation:mute_updated',
  CONVERSATION_ARCHIVE_UPDATED: 'conversation:archive_updated',
  GROUP_JOIN: 'group:join',
  GROUP_LEAVE: 'group:leave',
  GROUP_UPDATED: 'group:updated',
  GROUP_MEMBER_REMOVED: 'group:member_removed',
  MESSAGE_NEW: 'message:new',
  MESSAGE_UPDATED: 'message:updated',
  MESSAGE_DELETED: 'message:deleted',
  MESSAGE_EXPIRED: 'message:expired',
  MESSAGE_STATUS: 'message:status',
  MESSAGE_REACTION_UPDATED: 'message:reaction:updated',
  CONVERSATION_DISAPPEARING_UPDATED: 'conversation:disappearing_updated',
  NOTIFICATION_NEW: 'notification:new',
  FRIENDSHIP_REQUEST_NEW: 'friendship:request_new',
  RELATIONSHIP_UPDATED: 'relationship:updated',
  STATUS_REACTION_UPDATED: 'status:reaction:updated',
  TYPING_START: 'typing:start',
  TYPING_STOP: 'typing:stop',
  USER_ONLINE: 'user:online',
  USER_OFFLINE: 'user:offline',
  CALL_INITIATE: 'call:initiate',
  CALL_INCOMING: 'call:incoming',
  CALL_RINGING: 'call:ringing',
  CALL_ACCEPT: 'call:accept',
  CALL_ACCEPTED: 'call:accepted',
  CALL_REJECT: 'call:reject',
  CALL_REJECTED: 'call:rejected',
  CALL_CANCEL: 'call:cancel',
  CALL_CANCELLED: 'call:cancelled',
  CALL_BUSY: 'call:busy',
  CALL_END: 'call:end',
  CALL_ENDED: 'call:ended',
  CALL_CONNECTED: 'call:connected',
  CALL_PARTICIPANT_DISCONNECTED: 'call:participant-disconnected',
  GROUP_CALL_START: 'group-call:start',
  GROUP_CALL_INCOMING: 'group-call:incoming',
  GROUP_CALL_JOIN: 'group-call:join',
  GROUP_CALL_LEAVE: 'group-call:leave',
  GROUP_CALL_PARTICIPANT_JOINED: 'group-call:participant-joined',
  GROUP_CALL_PARTICIPANT_LEFT: 'group-call:participant-left',
  GROUP_CALL_MUTE: 'group-call:mute',
  GROUP_CALL_CAMERA: 'group-call:camera',
  GROUP_CALL_END: 'group-call:end',
  GROUP_CALL_PARTICIPANT_UPDATE: 'group-call:participant-update',
  E2EE_DEVICE_REVOKED: 'e2ee:device_revoked',
} as const;

let socketInstance: Socket | null = null;
let connectPromise: Promise<Socket | null> | null = null;
let connectionEpoch = 0;

const INITIAL_CONNECT_ATTEMPTS = 3;
const FORCE_RECONNECT_TIMEOUT_MS = 8_000;

export function getSocket(): Socket | null {
  return socketInstance;
}

async function fetchSocketToken(): Promise<string> {
  const res = await apiRequest<{
    success: boolean;
    data: { token: string };
  }>('/auth/socket-token', { method: 'GET' });
  return res.data.token;
}

const socketAuthProvider = createSocketAuthProvider(fetchSocketToken);

function isAuthConnectError(err: unknown): boolean {
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return /auth|token|unauthori[sz]ed|jwt|expired/i.test(message);
}

function createSocket(): Socket {
  const socket = io(SOCKET_URL, {
    autoConnect: false,
    transports: ['websocket', 'polling'],
    tryAllTransports: true,
    auth: (cb) => {
      void socketAuthProvider
        .getToken()
        .then((token) => {
          const deviceId = getApiDeviceId();
          const validDeviceId =
            typeof deviceId === 'number' &&
            Number.isInteger(deviceId) &&
            deviceId > 0
              ? deviceId
              : null;
          cb(validDeviceId ? { token, deviceId: validDeviceId } : { token });
        })
        .catch(() => cb({}));
    },
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });
  socket.on('connect', () => {
    connectivityStore.setSocketConnected(true);
  });
  socket.on('disconnect', (reason: string) => {
    connectivityStore.setSocketConnected(false);
    // Socket.IO v4 does not auto-reconnect after 'io server disconnect'.
    // Refresh the short-lived socket JWT and reconnect if still signed in.
    if (reason === 'io server disconnect' && getApiAccessToken()) {
      socketAuthProvider.invalidate();
      socket.connect();
    }
  });
  socket.on('connect_error', (err: Error) => {
    console.warn('[CallinkSocket] connect_error:', err?.message ?? err);
    if (isAuthConnectError(err)) {
      socketAuthProvider.invalidate();
    }
  });
  return socket;
}

async function fetchSocketTokenWithRetry(): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= INITIAL_CONNECT_ATTEMPTS; attempt++) {
    try {
      return await fetchSocketToken();
    } catch (err) {
      lastErr = err;
      if (attempt < INITIAL_CONNECT_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
      }
    }
  }
  throw lastErr;
}

export async function connectMobileSocket(): Promise<Socket | null> {
  if (socketInstance?.connected) {
    return socketInstance;
  }
  if (connectPromise) {
    return connectPromise;
  }

  const epoch = connectionEpoch;
  connectPromise = (async () => {
    try {
      if (!getApiAccessToken()) {
        return null;
      }
      const socketToken = await fetchSocketTokenWithRetry();
      if (epoch !== connectionEpoch || !getApiAccessToken()) {
        return null;
      }
      socketAuthProvider.seed(socketToken);

      if (!socketInstance) {
        socketInstance = createSocket();
      }

      if (!socketInstance.connected) {
        socketInstance.connect();
      }
      return socketInstance;
    } catch (err) {
      console.warn('[CallinkSocket] Failed to connect socket', err);
      return null;
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

export function disconnectMobileSocket(): void {
  connectionEpoch += 1;
  connectPromise = null;
  connectivityStore.setSocketConnected(false);
  socketAuthProvider.invalidate();
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}

export async function ensureMobileSocketConnected(
  timeoutMs = 8000
): Promise<Socket | null> {
  if (socketInstance?.connected) {
    return socketInstance;
  }

  const socket = await connectMobileSocket();
  if (!socket) {
    return null;
  }

  if (socket.connected) {
    return socket;
  }

  const connected = await waitForSocketConnected(socket, timeoutMs);
  return connected && socket.connected ? socket : null;
}

let forceReconnectPromise: Promise<Socket | null> | null = null;
let callActive = false;

export function setSocketCallActive(active: boolean): void {
  callActive = active;
}

export function forceReconnectMobileSocket(): Promise<Socket | null> {
  if (forceReconnectPromise) {
    return forceReconnectPromise;
  }

  forceReconnectPromise = (async () => {
    if (!getApiAccessToken() || callActive) {
      return null;
    }

    socketAuthProvider.invalidate();

    const socket = socketInstance;
    if (!socket || !socket.connected) {
      return connectMobileSocket();
    }

    socket.disconnect();
    socket.connect();

    const connected = await waitForSocketConnected(
      socket,
      FORCE_RECONNECT_TIMEOUT_MS
    );
    if (!connected) {
      void connectMobileSocket();
    }
    return connected && socket.connected ? socket : null;
  })();

  return forceReconnectPromise.finally(() => {
    forceReconnectPromise = null;
  });
}

export function joinConversationRoom(conversationId: string): void {
  if (socketInstance?.connected) {
    socketInstance.emit(SOCKET_EVENTS.CONVERSATION_JOIN, { conversationId });
    return;
  }
  void ensureMobileSocketConnected().then((sock) => {
    if (sock?.connected) {
      sock.emit(SOCKET_EVENTS.CONVERSATION_JOIN, { conversationId });
    }
  });
}

export function leaveConversationRoom(conversationId: string): void {
  if (socketInstance?.connected) {
    socketInstance.emit(SOCKET_EVENTS.CONVERSATION_LEAVE, { conversationId });
  }
}

export function emitTyping(conversationId: string, isTyping: boolean): void {
  if (!socketInstance?.connected) return;
  socketInstance.emit(
    isTyping ? SOCKET_EVENTS.TYPING_START : SOCKET_EVENTS.TYPING_STOP,
    { conversationId }
  );
}

export type SocketMessageNewHandler = (message: Message) => void;
export type SocketMessageStatusHandler = (payload: {
  messageId: string;
  conversationId: string;
  status: MessageStatus;
}) => void;

export type CallSocketAck<T = unknown> = {
  ok: boolean;
  data?: T;
  error?: string;
};

export type CallAcceptAckPayload = {
  call: CallRecord;
  roomName: string;
  token: string;
  livekitUrl: string;
};

export type CallIncomingPayload = {
  call: CallRecord;
  caller: CallParticipantProfile;
};

export type CallStateEventPayload = {
  callId: string;
  call?: CallRecord;
  reason?: string;
};

export type CallAcceptedEventPayload = {
  callId: string;
  conversationId: string;
  call: CallRecord;
  roomName: string;
  token: string;
  livekitUrl: string;
};

export type CallParticipantDisconnectedPayload = {
  callId: string;
  userId: string;
};

export type E2eeDeviceRevokedPayload = {
  userId: string;
  deviceId: number;
  revokedAt: string;
};

/** Actual backend `notification:new` payload (status-like notifications). */
export type NotificationNewPayload = {
  id: string;
  type: string;
  actorId: string;
  recipientId: string;
  statusId: string;
  /** Post id for comment notifications (mirrors statusId). */
  postId?: string;
  /** Comment id for comment notifications. */
  commentId?: string;
  readAt: string | null;
  createdAt: string;
};

/** Backend `friendship:request_new` payload (emitted to user:<recipientId>). */
export type FriendshipRequestNewPayload = {
  requestId: string;
  senderId: string;
  recipientId: string;
  createdAt: string;
};

/** Backend `message:expired` payload (ids only, no content). */
export type MessageExpiredPayload = {
  conversationId: string;
  messageIds: string[];
};

/** Backend `conversation:disappearing_updated` payload. */
export type ConversationDisappearingUpdatedPayload = {
  conversationId: string;
  disappearingTtlSeconds: number | null;
};

async function emitWithAck<T = unknown>(
  event: string,
  payload: Record<string, unknown>,
  timeoutMs = 10000
): Promise<CallSocketAck<T>> {
  const socket = socketInstance?.connected
    ? socketInstance
    : await ensureMobileSocketConnected(Math.min(timeoutMs, 8000));

  if (!socket?.connected) {
    return { ok: false, error: 'Not connected to call server.' };
  }

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ ok: false, error: 'Call request timed out.' });
      }
    }, timeoutMs);

    socket.emit(event, payload, (response?: CallSocketAck<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(response ?? { ok: false, error: 'Empty response from server.' });
    });
  });
}

export function emitCallInitiate(conversationId: string, callType: CallType) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_INITIATE, { conversationId, callType });
}

export function emitCallAccept(callId: string) {
  return emitWithAck<CallAcceptAckPayload>(SOCKET_EVENTS.CALL_ACCEPT, { callId });
}

export function emitCallRinging(callId: string) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_RINGING, { callId });
}

export function emitCallReject(callId: string) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_REJECT, { callId });
}

export function emitCallCancel(callId: string) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_CANCEL, { callId });
}

export function emitCallBusy(callId: string) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_BUSY, { callId });
}

export function emitCallConnected(callId: string) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_CONNECTED, { callId });
}

export function emitCallEnd(callId: string, reason: 'completed' | 'failed' = 'completed') {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.CALL_END, { callId, reason });
}

export type GroupCallStartAckPayload = {
  call: CallRecord;
  summary: ActiveGroupCallSummary;
  token: string;
  livekitUrl: string;
  roomName: string;
};

export type GroupCallJoinAckPayload = {
  summary: ActiveGroupCallSummary;
  existingParticipants: GroupCallParticipantInfo[];
  self: GroupCallParticipantInfo;
  token: string;
  livekitUrl: string;
  roomName: string;
};

export type GroupCallIncomingPayload = {
  call: CallRecord;
  summary: ActiveGroupCallSummary;
  caller: CallParticipantProfile;
};

export type GroupCallParticipantUpdatePayload = {
  callId: string;
  conversationId: string;
  summary: ActiveGroupCallSummary;
};

export type GroupCallEndedPayload = {
  callId: string;
  conversationId: string;
};

export function emitGroupCallStart(conversationId: string, callType: CallType) {
  return emitWithAck<GroupCallStartAckPayload>(SOCKET_EVENTS.GROUP_CALL_START, {
    conversationId,
    callType,
  });
}

export function emitGroupCallJoin(payload: {
  callId?: string;
  conversationId?: string;
}) {
  return emitWithAck<GroupCallJoinAckPayload>(
    SOCKET_EVENTS.GROUP_CALL_JOIN,
    payload
  );
}

export function emitGroupCallLeave(callId: string) {
  return emitWithAck<unknown>(SOCKET_EVENTS.GROUP_CALL_LEAVE, { callId });
}

export function emitGroupCallEnd(callId: string) {
  return emitWithAck<CallRecord>(SOCKET_EVENTS.GROUP_CALL_END, { callId });
}

export function emitGroupCallMute(callId: string, isMuted: boolean): void {
  if (socketInstance?.connected) {
    socketInstance.emit(SOCKET_EVENTS.GROUP_CALL_MUTE, { callId, isMuted });
  }
}

export function emitGroupCallCamera(callId: string, isCameraOff: boolean): void {
  if (socketInstance?.connected) {
    socketInstance.emit(SOCKET_EVENTS.GROUP_CALL_CAMERA, {
      callId,
      isCameraOff,
    });
  }
}
