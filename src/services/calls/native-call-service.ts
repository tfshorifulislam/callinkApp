import notifee, {
  AndroidCategory,
  AndroidForegroundServiceType,
  AndroidImportance,
  AndroidVisibility,
  EventType,
  type Notification,
} from '@notifee/react-native';
import { Platform } from 'react-native';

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
  callType: CallType;
}): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await ensureCallChannels();
    const notification: Notification = {
      id: INCOMING_NOTIFICATION_ID,
      title: `Incoming ${input.callType} call`,
      body: `${input.callerName} is calling you on Callink`,
      data: {
        callId: input.callId,
        callType: input.callType,
      },
      android: {
        channelId: INCOMING_CHANNEL_ID,
        category: AndroidCategory.CALL,
        importance: AndroidImportance.HIGH,
        visibility: AndroidVisibility.PUBLIC,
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
            title: 'Decline',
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

export function subscribeNativeCallEvents(handlers: {
  onAccept: (callId: string) => void;
  onDecline: (callId: string) => void;
  onEndCall: () => void;
}): () => void {
  if (Platform.OS !== 'android') {
    return () => {};
  }

  try {
    const handleEvent = (type: EventType, detail: { notification?: { data?: Record<string, unknown> }; pressAction?: { id?: string } }) => {
      if (type !== EventType.ACTION_PRESS) return;
      const actionId = detail.pressAction?.id;
      const callId =
        typeof detail.notification?.data?.callId === 'string'
          ? detail.notification.data.callId
          : '';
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
    notifee.onBackgroundEvent(async ({ type, detail }) => {
      handleEvent(type, detail);
    });
    return unsubFg;
  } catch {
    return () => {};
  }
}
