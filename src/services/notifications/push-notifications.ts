import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import {
  AndroidImportance,
  AndroidNotificationVisibility,
} from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { ApiError } from '@/services/api/client';
import { registerPushToken, unregisterPushToken } from '@/services/api/users.api';
import {
  deleteStoredValue,
  getStoredValue,
  setStoredValue,
} from '@/services/auth/session-storage';

const PUSH_TOKEN_KEY = 'callink.push.token.v1';

// Push registration state
let activeConversationId: string | null = null;
let handlerConfigured = false;
let tokenListenerBound = false;

// Single-flight: a registration promise shared by concurrent callers.
let registrationInFlight: Promise<string | null> | null = null;
// Cooldown: timestamp (ms) until which registration is suppressed after a failure.
let registrationCooldownUntil = 0;

const REGISTRATION_COOLDOWN_MS = 30_000;

function setRegistrationCooldown(ms: number): void {
  registrationCooldownUntil = Date.now() + ms;
}

function isRegistrationCooledDown(): boolean {
  return Date.now() >= registrationCooldownUntil;
}

export function setActivePushConversationId(conversationId: string | null): void {
  activeConversationId = conversationId;
}

export function getActivePushConversationId(): string | null {
  return activeConversationId;
}

// Keeps the OS app-icon badge in sync with total unread (Home unreadTotal).
export async function syncAppBadgeCount(count: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    // Badge unsupported on some Android launchers — non-fatal
  }
}

// Called on app foreground: if permission was granted (e.g. in system
// settings) but no token is registered yet, register it now.
export async function ensurePushRegistration(): Promise<void> {
  if (Platform.OS === 'web' || !Device.isDevice) return;
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status !== 'granted') {
      console.log('[CallinkPush] Registration skipped: notification permission not granted');
      return;
    }
    const stored = await getStoredValue(PUSH_TOKEN_KEY);
    if (stored) {
      console.log('[CallinkPush] Registration skipped: push token already stored');
      return;
    }
    if (!isRegistrationCooledDown()) {
      const remainingMs = registrationCooldownUntil - Date.now();
      console.log(
        `[CallinkPush] Registration skipped: cooldown active (~${Math.ceil(remainingMs / 1000)}s remaining)`
      );
      return;
    }
    await registerDevicePushToken();
  } catch {
    // Non-fatal
  }
}

export function configurePushNotificationHandler(): void {
  if (handlerConfigured || Platform.OS === 'web') return;
  handlerConfigured = true;

  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const data = notification.request.content.data as
        | { type?: unknown; conversationId?: unknown }
        | undefined;
      const targetConvId =
        typeof data?.conversationId === 'string' ? data.conversationId : null;

      // Incoming calls are rendered by CallOverlay via Socket.IO when app is active
      if (data?.type === 'incoming_call' && AppState.currentState === 'active') {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }

      // Suppress duplicate foreground alert when user is already viewing this chat
      if (targetConvId && activeConversationId === targetConvId) {
        return {
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      }

      return {
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      };
    },
  });
}

export async function setupAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS === 'web') return;

  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 150, 200],
        lightColor: '#BFD535',
      });
      await Notifications.setNotificationChannelAsync('calls', {
        name: 'Incoming Calls',
        importance: AndroidImportance.MAX,
        vibrationPattern: [0, 500, 300, 500],
        lightColor: '#BFD535',
        bypassDnd: true,
        lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
      });
    } catch {
      // Ignore channel setup errors
    }
  }

  try {
    await Notifications.setNotificationCategoryAsync('incoming_call', [
      {
        identifier: 'accept',
        buttonTitle: 'Accept',
        options: { opensAppToForeground: true },
      },
      {
        identifier: 'decline',
        buttonTitle: 'Decline',
        options: { isDestructive: true, opensAppToForeground: false },
      },
    ]);
  } catch {
    // Ignore category registration errors
  }
}

export async function registerDevicePushToken(): Promise<string | null> {
  if (Platform.OS === 'web' || !Device.isDevice) {
    return null;
  }

  // If we already have a stored token, no server re-registration is needed.
  const stored = await getStoredValue(PUSH_TOKEN_KEY);
  if (stored) {
    console.log('[CallinkPush] Registration skipped: push token already stored');
    return stored;
  }

  // Single-flight: coalesce concurrent registration calls onto one in-flight promise.
  if (registrationInFlight) {
    console.log('[CallinkPush] Registration already in flight, coalescing caller');
    return registrationInFlight;
  }

  // Cooldown: don't hammer the server after a recent failure.
  if (!isRegistrationCooledDown()) {
    const remainingMs = registrationCooldownUntil - Date.now();
    console.log(
      `[CallinkPush] Registration skipped: cooldown active (~${Math.ceil(remainingMs / 1000)}s remaining)`
    );
    return null;
  }

  const run = async (): Promise<string | null> => {
    try {
      configurePushNotificationHandler();
      await setupAndroidNotificationChannel();

      // Bind the push-token listener once (FCM/APNs token rotation triggers re-registration).
      if (!tokenListenerBound) {
        tokenListenerBound = true;
        Notifications.addPushTokenListener(() => {
          void registerDevicePushToken();
        });
      }

      const existing = await Notifications.getPermissionsAsync();
      let finalStatus = existing.status;
      if (finalStatus !== 'granted') {
        const requested = await Notifications.requestPermissionsAsync();
        finalStatus = requested.status;
      }
      if (finalStatus !== 'granted') {
        console.log('[CallinkPush] Registration skipped: notification permission not granted');
        return null;
      }

      const projectId =
        Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
      const tokenRes = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined
      );
      const token = tokenRes.data?.trim();
      if (!token) {
        console.log('[CallinkPush] Registration skipped: no push token received');
        return null;
      }

      const platform: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';
      await registerPushToken(token, platform);
      await setStoredValue(PUSH_TOKEN_KEY, token);
      console.log('[CallinkPush] Push token registered successfully');
      return token;
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        // Respect the server's Retry-After directive when present.
        const cooldownMs = err.retryAfterSeconds
          ? err.retryAfterSeconds * 1000
          : REGISTRATION_COOLDOWN_MS;
        console.log(
          `[CallinkPush] Registration rate limited (429), retry cooldown: ${cooldownMs / 1000}s`
        );
        setRegistrationCooldown(cooldownMs);
      } else {
        console.warn('[CallinkPush] Token registration failed', err);
        setRegistrationCooldown(REGISTRATION_COOLDOWN_MS);
      }
      return null;
    } finally {
      registrationInFlight = null;
    }
  };

  registrationInFlight = run();
  return registrationInFlight;
}

export async function unregisterDevicePushToken(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const token = await getStoredValue(PUSH_TOKEN_KEY);
    if (token) {
      await unregisterPushToken(token).catch(() => {});
      await deleteStoredValue(PUSH_TOKEN_KEY);
    }
  } catch {
    // Non-fatal
  }
  await syncAppBadgeCount(0);
}

export type CallNotificationActionData = {
  type: 'incoming_call' | 'missed_call';
  callId: string;
  conversationId: string | null;
  callType: 'audio' | 'video';
  callerId: string | null;
  callerName: string | null;
  callerUsername: string | null;
  callerAvatarUrl: string | null;
  actionIdentifier: string;
};

export function extractCallNotificationFromResponse(
  response: Notifications.NotificationResponse | null | undefined
): CallNotificationActionData | null {
  if (!response) return null;
  const data = response.notification.request.content.data as
    | Record<string, unknown>
    | undefined;
  const type = data?.type;
  if (type !== 'incoming_call' && type !== 'missed_call') return null;

  const callId = typeof data?.callId === 'string' ? data.callId : '';
  if (!callId) return null;

  return {
    type,
    callId,
    conversationId:
      typeof data?.conversationId === 'string' ? data.conversationId : null,
    callType: data?.callType === 'video' ? 'video' : 'audio',
    callerId: typeof data?.callerId === 'string' ? data.callerId : null,
    callerName: typeof data?.callerName === 'string' ? data.callerName : null,
    callerUsername:
      typeof data?.callerUsername === 'string' ? data.callerUsername : null,
    callerAvatarUrl:
      typeof data?.callerAvatarUrl === 'string' ? data.callerAvatarUrl : null,
    actionIdentifier: response.actionIdentifier,
  };
}

export function extractConversationIdFromResponse(
  response: Notifications.NotificationResponse | null | undefined
): string | null {
  if (!response) return null;
  const data = response.notification.request.content.data as
    | { type?: unknown; conversationId?: unknown }
    | undefined;
  if (
    (data?.type === 'message' || data?.type === 'missed_call') &&
    typeof data.conversationId === 'string' &&
    data.conversationId
  ) {
    return data.conversationId;
  }
  return null;
}

const COMMENT_NOTIFICATION_TYPES = new Set([
  'post_comment',
  'comment_reply',
  'comment_mention',
]);

/**
 * Deep-link payload for comment pushes: the backend sends
 * { type, postId, commentId, actorId } so a tap can open the exact
 * post's comments and highlight the comment.
 */
export function extractPostDeepLinkFromResponse(
  response: Notifications.NotificationResponse | null | undefined
): { postId: string; commentId: string | null } | null {
  if (!response) return null;
  const data = response.notification.request.content.data as
    | { type?: unknown; postId?: unknown; statusId?: unknown; commentId?: unknown }
    | undefined;
  if (typeof data?.type !== 'string' || !COMMENT_NOTIFICATION_TYPES.has(data.type)) {
    return null;
  }
  const postId =
    typeof data.postId === 'string'
      ? data.postId
      : typeof data.statusId === 'string'
        ? data.statusId
        : null;
  if (!postId) return null;
  return {
    postId,
    commentId: typeof data.commentId === 'string' && data.commentId ? data.commentId : null,
  };
}