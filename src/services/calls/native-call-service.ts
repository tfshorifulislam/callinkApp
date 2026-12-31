import notifee, {
  AndroidCategory,
  AndroidForegroundServiceType,
  AndroidImportance,
  AndroidVisibility,
  EventType,
  type Notification,
} from '@notifee/react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppRegistry, Platform } from 'react-native';

import { API_BASE_URL } from '@/constants/api';
import { rejectCallViaApi } from '@/services/api/calls.api';
import { getApiAccessToken, registerApiTokenGetter } from '@/services/api/client';
import { loadStoredSession } from '@/services/auth/session';
import { dismissPresentedCallNotifications } from '@/services/notifications/push-notifications';
import {
  connectMobileSocket,
  emitCallEnd,
  emitCallReject,
} from '@/services/socket';
import type { CallType } from '@/types/chat';
import {
  CallActionDeduplicator,
  parseIncomingCallPayload,
  type NativeCallActionEvent,
  type NativeCallIncomingPayload,
} from './call-action-helpers';

export type { NativeCallIncomingPayload };

const INCOMING_CHANNEL_ID = 'calls_fullscreen_fallback_v4';
const ACTIVE_CHANNEL_ID = 'active_calls';
const INCOMING_NOTIFICATION_ID = 'callink_incoming_call';
const ACTIVE_NOTIFICATION_ID = 'callink_active_call';
const HEADLESS_CALL_ACTION_TASK = 'QMeetCallActionTask';

interface NativeIncomingCallModule {
  addListener(
    eventName: 'onCallAction',
    listener: (event: NativeCallActionEvent) => void,
  ): { remove: () => void };
  showIncomingCall(input: {
    callId: string;
    conversationId?: string;
    callType: CallType;
    isGroup?: boolean;
    callerId?: string;
    callerName: string;
    callerUsername?: string | null;
    callerAvatarUrl?: string | null;
    conversationName?: string | null;
  }): Promise<boolean>;
  dismissIncomingCall(callId: string | null): Promise<void>;
  setCallUiReady(ready: boolean): Promise<void>;
  getPendingCallAction(): Promise<NativeCallActionEvent | null>;
  clearPendingCallAction(callId: string | null): Promise<void>;
  canUseFullScreenIntent(): Promise<boolean>;
  openFullScreenIntentSettings(): Promise<boolean>;
  canDrawOverlays(): Promise<boolean>;
  openOverlaySettings(): Promise<boolean>;
  syncRuntimeConfig(config: {
    apiBaseUrl?: string;
    ringtoneMode?: string;
  }): Promise<void>;
}

let cachedNativeModule: NativeIncomingCallModule | null | undefined;

function getNativeCallModule(): NativeIncomingCallModule | null {
  if (Platform.OS !== 'android') return null;
  if (cachedNativeModule === undefined) {
    cachedNativeModule =
      requireOptionalNativeModule<NativeIncomingCallModule>('QMeetIncomingCall');
  }
  return cachedNativeModule;
}

let foregroundServiceRegistered = false;

export function registerAndroidForegroundCallService(): void {
  if (Platform.OS !== 'android' || foregroundServiceRegistered) return;
  foregroundServiceRegistered = true;
  try {
    notifee.registerForegroundService(() => new Promise(() => {}));
  } catch {
    // Non-fatal if running in an environment without Notifee native module
  }
}

export async function syncNativeCallRuntimeConfig(config: {
  apiBaseUrl?: string;
  ringtoneMode?: 'normal' | 'loud';
}): Promise<void> {
  if (Platform.OS !== 'android') return;
  const native = getNativeCallModule();
  if (!native) return;
  try {
    await native.syncRuntimeConfig({
      apiBaseUrl: config.apiBaseUrl ?? API_BASE_URL,
      ringtoneMode: config.ringtoneMode,
    });
  } catch {
    // Non-fatal
  }
}

export async function canUseFullScreenIntent(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const native = getNativeCallModule();
  if (!native) return true;
  try {
    return await native.canUseFullScreenIntent();
  } catch {
    return true;
  }
}

export async function openFullScreenIntentSettings(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const native = getNativeCallModule();
  if (!native) return false;
  try {
    return await native.openFullScreenIntentSettings();
  } catch {
    return false;
  }
}

export async function canDrawOverlays(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const native = getNativeCallModule();
  if (!native) return false;
  try {
    return await native.canDrawOverlays();
  } catch {
    return false;
  }
}

export async function openOverlaySettings(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const native = getNativeCallModule();
  if (!native) return false;
  try {
    return await native.openOverlaySettings();
  } catch {
    return false;
  }
}

async function ensureCallChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await notifee.createChannel({
    id: INCOMING_CHANNEL_ID,
    name: 'Incoming Calls (Full Screen)',
    importance: AndroidImportance.HIGH,
    sound: 'incoming_call_tone',
    vibration: true,
    bypassDnd: true,
    visibility: AndroidVisibility.PUBLIC,
  });
  await notifee.createChannel({
    id: ACTIVE_CHANNEL_ID,
    name: 'Ongoing Calls',
    importance: AndroidImportance.DEFAULT,
    visibility: AndroidVisibility.PUBLIC,
  });
}

export async function displayFullScreenIncomingCall(input: {
  callId: string;
  conversationId?: string;
  callerId?: string;
  callerName: string;
  callerUsername?: string | null;
  callerAvatarUrl?: string | null;
  callType: CallType;
  isGroup?: boolean;
  conversationName?: string | null;
}): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const native = getNativeCallModule();
    if (native) {
      await native.syncRuntimeConfig({ apiBaseUrl: API_BASE_URL });
      const shown = await native.showIncomingCall({
        callId: input.callId,
        conversationId: input.conversationId ?? '',
        callType: input.callType,
        isGroup: Boolean(input.isGroup),
        callerId: input.callerId ?? '',
        callerName: input.callerName,
        callerUsername: input.callerUsername ?? null,
        callerAvatarUrl: input.callerAvatarUrl ?? null,
        conversationName: input.conversationName ?? null,
      });
      if (shown) {
        void dismissPresentedCallNotifications(input.callId);
        return;
      }
    }

    // Fallback to Notifee fullScreenAction if native QMeetIncomingCall module
    // is unavailable in the current binary.
    await ensureCallChannels();
    const notification: Notification = {
      id: INCOMING_NOTIFICATION_ID,
      title: `Incoming ${input.callType} call`,
      body: `${input.callerName} is calling you on beeSky`,
      data: {
        callId: input.callId,
        callType: input.callType,
        conversationId: input.conversationId ?? '',
      },
      android: {
        channelId: INCOMING_CHANNEL_ID,
        smallIcon: 'notification_icon',
        color: '#0085FF',
        category: AndroidCategory.CALL,
        importance: AndroidImportance.HIGH,
        visibility: AndroidVisibility.PUBLIC,
        largeIcon: input.callerAvatarUrl || 'ic_launcher',
        ongoing: true,
        autoCancel: false,
        pressAction: {
          id: 'default',
          launchActivity: 'default',
        },
        actions: [
          {
            title: 'Accept',
            pressAction: { id: 'accept', launchActivity: 'default' },
          },
          {
            title: 'Reject',
            pressAction: { id: 'decline' },
          },
        ],
      },
    };
    try {
      await notifee.displayNotification({
        ...notification,
        android: {
          ...notification.android,
          fullScreenAction: {
            id: 'default',
            launchActivity: 'default',
          },
        },
      });
    } catch {
      await notifee.displayNotification(notification);
    }
    void dismissPresentedCallNotifications(input.callId);
  } catch {
    // Non-fatal fallback
  }
}

export async function dismissIncomingCallNotification(
  callId?: string | null,
): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    const native = getNativeCallModule();
    if (native) {
      await native.dismissIncomingCall(callId ?? null);
    }
  } catch {
    // Ignore
  }
  try {
    await notifee.cancelNotification(INCOMING_NOTIFICATION_ID);
  } catch {
    // Ignore
  }
}

export async function startActiveCallForegroundNotification(input: {
  callId: string;
  peerName: string;
  callType: CallType;
}): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    registerAndroidForegroundCallService();
    await ensureCallChannels();
    const serviceTypes =
      input.callType === 'video'
        ? [
            AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_MICROPHONE,
            AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_CAMERA,
          ]
        : [AndroidForegroundServiceType.FOREGROUND_SERVICE_TYPE_MICROPHONE];

    await notifee.displayNotification({
      id: ACTIVE_NOTIFICATION_ID,
      title: `${input.callType === 'video' ? 'Video' : 'Audio'} call with ${input.peerName}`,
      body: 'Tap to return to call',
      data: { callId: input.callId },
      android: {
        channelId: ACTIVE_CHANNEL_ID,
        smallIcon: 'notification_icon',
        color: '#0085FF',
        category: AndroidCategory.CALL,
        importance: AndroidImportance.DEFAULT,
        asForegroundService: true,
        foregroundServiceTypes: serviceTypes,
        ongoing: true,
        autoCancel: false,
        pressAction: {
          id: 'default',
          launchActivity: 'default',
        },
        actions: [
          {
            title: 'End Call',
            pressAction: { id: 'end_call' },
          },
        ],
      },
    });
  } catch {
    // Non-fatal in non-native/Expo Go runtimes
  }
}

export async function stopActiveCallForegroundNotification(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await notifee.stopForegroundService();
  } catch {
    // Ignore
  }
  try {
    await notifee.cancelNotification(ACTIVE_NOTIFICATION_ID);
  } catch {
    // Ignore
  }
}

// --- Background / Killed Headless Handling -----------------------------

async function ensureCallSocketConnected(): Promise<boolean> {
  try {
    if (!getApiAccessToken()) {
      const stored = await loadStoredSession().catch(() => null);
      if (stored) {
        registerApiTokenGetter(() => stored.accessToken);
      }
    }
    const socket = await connectMobileSocket();
    if (!socket) return false;
    if (socket.connected) return true;
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        cleanup();
        resolve(socket.connected);
      }, 6000);
      const onConnect = () => {
        cleanup();
        resolve(true);
      };
      const cleanup = () => {
        clearTimeout(timer);
        socket.off('connect', onConnect);
      };
      socket.on('connect', onConnect);
    });
  } catch {
    return false;
  }
}

async function performHeadlessDecline(callId: string): Promise<void> {
  await dismissIncomingCallNotification(callId);
  if (!getApiAccessToken()) {
    const stored = await loadStoredSession().catch(() => null);
    if (stored) {
      registerApiTokenGetter(() => stored.accessToken);
    }
  }
  // Prefer fast HTTPS rejection first (works cleanly from killed cold start);
  // fall back to Socket.IO if HTTP call failed transiently.
  const rejectedViaHttp = await rejectCallViaApi(callId)
    .then(() => true)
    .catch(() => false);
  if (!rejectedViaHttp && (await ensureCallSocketConnected())) {
    await emitCallReject(callId);
  }
}

let headlessTaskRegistered = false;
let backgroundHandlerRegistered = false;

function registerHeadlessCallTask(): void {
  if (Platform.OS !== 'android' || headlessTaskRegistered) return;
  headlessTaskRegistered = true;
  try {
    AppRegistry.registerHeadlessTask(
      HEADLESS_CALL_ACTION_TASK,
      () =>
        async (taskData: {
          action?: string;
          callId?: string;
        }) => {
          const callId =
            typeof taskData?.callId === 'string' ? taskData.callId.trim() : '';
          if (!callId) return;
          if (taskData?.action === 'decline') {
            await performHeadlessDecline(callId);
          }
        },
    );
  } catch {
    // Non-fatal in non-native environments
  }
}

function registerNativeBackgroundCallHandler(): void {
  if (Platform.OS !== 'android' || backgroundHandlerRegistered) return;
  backgroundHandlerRegistered = true;
  try {
    notifee.onBackgroundEvent(async ({ type, detail }) => {
      if (type !== EventType.ACTION_PRESS) return;
      const actionId = detail.pressAction?.id;
      const callId =
        typeof detail.notification?.data?.callId === 'string'
          ? detail.notification.data.callId
          : '';
      if (actionId === 'decline' && callId) {
        await performHeadlessDecline(callId);
      } else if (actionId === 'end_call') {
        if (callId && (await ensureCallSocketConnected())) {
          await emitCallEnd(callId, 'completed');
        }
        await stopActiveCallForegroundNotification();
      }
    });
  } catch {
    // Non-fatal in Expo Go / environments without the Notifee module
  }
}

registerHeadlessCallTask();
registerNativeBackgroundCallHandler();

export function subscribeNativeCallEvents(handlers: {
  onIncoming?: (payload: NativeCallIncomingPayload) => void;
  onAccept: (callId: string, payload?: NativeCallIncomingPayload) => void;
  onDecline: (callId: string) => void;
  onEnded?: (callId: string, reason?: string) => void;
  onEndCall: () => void;
}): () => void {
  if (Platform.OS !== 'android') {
    return () => {};
  }

  try {
    const deduplicator = new CallActionDeduplicator(80);
    const recordAndCheckDuplicate = (key: string): boolean =>
      deduplicator.markAndCheckDuplicate(key);

    const dispatchNativeEvent = (event: NativeCallActionEvent | null) => {
      if (!event?.action) return;
      const parsed = parseIncomingCallPayload(event);
      if (!parsed) return;

      if (event.action === 'incoming') {
        if (recordAndCheckDuplicate(`native:incoming:${parsed.callId}`)) return;
        handlers.onIncoming?.(parsed);
        return;
      }

      if (event.action === 'accept') {
        if (recordAndCheckDuplicate(`native:accept:${parsed.callId}`)) return;
        void dismissIncomingCallNotification(parsed.callId);
        handlers.onAccept(parsed.callId, parsed);
        return;
      }

      if (event.action === 'decline') {
        if (recordAndCheckDuplicate(`native:decline:${parsed.callId}`)) return;
        void dismissIncomingCallNotification(parsed.callId);
        handlers.onDecline(parsed.callId);
        return;
      }

      if (event.action === 'ended') {
        if (recordAndCheckDuplicate(`native:ended:${parsed.callId}`)) return;
        void dismissIncomingCallNotification(parsed.callId);
        handlers.onEnded?.(parsed.callId, event.reason);
      }
    };

    const native = getNativeCallModule();
    let nativeSub: { remove: () => void } | null = null;
    if (native) {
      void native.syncRuntimeConfig({ apiBaseUrl: API_BASE_URL });
      void native.setCallUiReady(true);
      nativeSub = native.addListener('onCallAction', (event) => {
        dispatchNativeEvent(event);
      });
      void native
        .getPendingCallAction()
        .then((pending) => {
          if (pending) {
            dispatchNativeEvent(pending);
          }
        })
        .catch(() => {});
    }

    const handleNotifeeEvent = (
      type: EventType,
      detail: {
        notification?: { id?: string; data?: Record<string, unknown> };
        pressAction?: { id?: string };
      },
    ) => {
      if (type !== EventType.ACTION_PRESS) return;
      const actionId = detail.pressAction?.id;
      const callId =
        typeof detail.notification?.data?.callId === 'string'
          ? detail.notification.data.callId
          : '';
      const pressKey = `notifee:${detail.notification?.id ?? ''}:${actionId ?? ''}:${callId}`;
      if (recordAndCheckDuplicate(pressKey)) return;

      if (actionId === 'accept' && callId) {
        void dismissIncomingCallNotification(callId);
        handlers.onAccept(callId);
      } else if (actionId === 'decline' && callId) {
        void dismissIncomingCallNotification(callId);
        handlers.onDecline(callId);
      } else if (actionId === 'end_call') {
        handlers.onEndCall();
      }
    };

    const unsubFg = notifee.onForegroundEvent(({ type, detail }) => {
      handleNotifeeEvent(type, detail);
    });

    void notifee
      .getInitialNotification()
      .then((initial) => {
        if (initial && initial.pressAction?.id) {
          handleNotifeeEvent(EventType.ACTION_PRESS, {
            notification: initial.notification,
            pressAction: initial.pressAction,
          });
        }
      })
      .catch(() => {});

    return () => {
      unsubFg();
      nativeSub?.remove();
      if (native) {
        void native.setCallUiReady(false);
      }
    };
  } catch {
    return () => {};
  }
}
