import notifee, {
  AndroidCategory,
  AndroidForegroundServiceType,
  AndroidImportance,
  AndroidVisibility,
  EventType,
  type Notification,
} from '@notifee/react-native';
import { Platform } from 'react-native';

import { getApiAccessToken, registerApiTokenGetter } from '@/services/api/client';
import { loadStoredSession } from '@/services/auth/session';
import { dismissPresentedCallNotifications } from '@/services/notifications/push-notifications';
import {
  connectMobileSocket,
  emitCallEnd,
  emitCallReject,
} from '@/services/socket';
import type { CallType } from '@/types/chat';

const INCOMING_CHANNEL_ID = 'calls_fullscreen';
const ACTIVE_CHANNEL_ID = 'active_calls';
const INCOMING_NOTIFICATION_ID = 'callink_incoming_call';
const ACTIVE_NOTIFICATION_ID = 'callink_active_call';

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

async function ensureCallChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await notifee.createChannel({
    id: INCOMING_CHANNEL_ID,
    name: 'Incoming Calls (Full Screen)',
    importance: AndroidImportance.HIGH,
    sound: 'default',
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
  callerName: string;
  callerAvatarUrl?: string | null;
  callType: CallType;
}): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await ensureCallChannels();
    const notification: Notification = {
      id: INCOMING_NOTIFICATION_ID,
      title: `Incoming ${input.callType} call`,
      body: `${input.callerName} is calling you on QMeet`,
      data: {
        callId: input.callId,
        callType: input.callType,
      },
      android: {
        channelId: INCOMING_CHANNEL_ID,
        category: AndroidCategory.CALL,
        importance: AndroidImportance.HIGH,
        visibility: AndroidVisibility.PUBLIC,
        largeIcon: input.callerAvatarUrl ?? undefined,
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
      // Full-screen intents can be blocked (e.g. USE_FULL_SCREEN_INTENT not
      // granted on Android 14+); still surface a regular heads-up notification.
      await notifee.displayNotification(notification);
    }
    // The Expo/FCM incoming-call push may also have been displayed by
    // the OS while the app was backgrounded but alive; dismiss it so
    // only the full-screen call notification remains.
    void dismissPresentedCallNotifications(input.callId);
  } catch {
    // Non-fatal fallback to standard push notification
  }
}

export async function dismissIncomingCallNotification(): Promise<void> {
  if (Platform.OS !== 'android') return;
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

// --- Background (headless) handling -------------------------------------
// Registered at module scope so Notifee can run it when the app process
// is backgrounded or was killed and the user presses Reject / End Call
// on a notification without opening the app. Accept carries
// launchActivity, so it lands in the foreground flow instead.

async function ensureCallSocketConnected(): Promise<boolean> {
  try {
    if (!getApiAccessToken()) {
      // Headless cold start: the auth provider never ran, so restore
      // the token getter from the stored session.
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
      }, 8000);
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

let backgroundHandlerRegistered = false;

function registerNativeBackgroundCallHandler(): void {
  if (Platform.OS !== 'android' || backgroundHandlerRegistered) return;
  backgroundHandlerRegistered = true;
  try {
    // Notifee v9: a single module-level onBackgroundEvent observer is
    // the background handler (it runs headless when the app is
    // backgrounded or killed). Registered once at module scope below.
    notifee.onBackgroundEvent(async ({ type, detail }) => {
      if (type !== EventType.ACTION_PRESS) return;
      const actionId = detail.pressAction?.id;
      const callId =
        typeof detail.notification?.data?.callId === 'string'
          ? detail.notification.data.callId
          : '';
      if (actionId === 'decline' && callId) {
        await dismissIncomingCallNotification();
        if (await ensureCallSocketConnected()) {
          await emitCallReject(callId);
        }
      } else if (actionId === 'end_call') {
        if (callId && (await ensureCallSocketConnected())) {
          await emitCallEnd(callId, 'completed');
        }
        await stopActiveCallForegroundNotification();
      }
      // 'accept' has launchActivity and is handled by the foreground
      // event / initial-notification path in subscribeNativeCallEvents.
    });
  } catch {
    // Non-fatal in Expo Go / environments without the Notifee module
  }
}

registerNativeBackgroundCallHandler();

export function subscribeNativeCallEvents(handlers: {
  onAccept: (callId: string) => void;
  onDecline: (callId: string) => void;
  onEndCall: () => void;
}): () => void {
  if (Platform.OS !== 'android') {
    return () => {};
  }

  try {
    // Dedupe repeated ACTION_PRESS deliveries of the same action for
    // the same call (foreground event + initial notification can both
    // fire for one tap after a cold start).
    const handledPressKeys = new Set<string>();

    const handleEvent = (type: EventType, detail: { notification?: { id?: string; data?: Record<string, unknown> }; pressAction?: { id?: string } }) => {
      if (type !== EventType.ACTION_PRESS) return;
      const actionId = detail.pressAction?.id;
      const callId =
        typeof detail.notification?.data?.callId === 'string'
          ? detail.notification.data.callId
          : '';
      const pressKey = `${detail.notification?.id ?? ''}:${actionId ?? ''}:${callId}`;
      if (handledPressKeys.has(pressKey)) return;
      if (handledPressKeys.size >= 50) {
        handledPressKeys.delete(handledPressKeys.values().next().value as string);
      }
      handledPressKeys.add(pressKey);
      if (actionId === 'accept' && callId) {
        void dismissIncomingCallNotification();
        handlers.onAccept(callId);
      } else if (actionId === 'decline' && callId) {
        void dismissIncomingCallNotification();
        handlers.onDecline(callId);
      } else if (actionId === 'end_call') {
        handlers.onEndCall();
      }
    };

    const unsubFg = notifee.onForegroundEvent(({ type, detail }) => {
      handleEvent(type, detail);
    });
    // Background ACTION_PRESS events are handled by the module-level
    // onBackgroundEvent observer registered above (Notifee allows a
    // single background handler); the foreground subscription only
    // covers events delivered while the app is in the foreground.
    // Cold start via an action (e.g. Accept): the press that launched
    // the app is delivered as the initial notification, not as a
    // live foreground event.
    void notifee
      .getInitialNotification()
      .then((initial) => {
        if (initial && initial.pressAction?.id) {
          handleEvent(EventType.ACTION_PRESS, {
            notification: initial.notification,
            pressAction: initial.pressAction,
          });
        }
      })
      .catch(() => {});
    return unsubFg;
  } catch {
    return () => {};
  }
}
