import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { createAudioPlayer, type AudioPlayer } from 'expo-audio';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { useCall } from '@/providers/call-provider';
import { useE2ee } from '@/providers/e2ee-provider';
import {
  getConversation,
  getConversationParticipants,
} from '@/services/api/conversations.api';
import {
  loadCachedConversations,
  loadCachedProfile,
} from '@/services/cache/offline-cache';
import { getActivePushConversationId } from '@/services/notifications/push-notifications';
import {
  connectMobileSocket,
  SOCKET_EVENTS,
} from '@/services/socket';
import type { Message } from '@/types/chat';
import { ToastIdentityResolver } from './foreground-toast-helpers';

type ToastState = {
  messageId: string;
  conversationId: string;
  title: string;
  preview: string;
  avatarUrl: string | null;
};

const AUTO_DISMISS_MS = 4500;
const MAX_TRACKED_IDS = 100;

// Foreground message tone: one short-lived player per toast, using the
// existing bundled message-tone asset. Played only when no call is
// active/ringing (call audio owns the session then) and the user's
// notification-sound preference is on. Never touches the global audio
// mode, so LiveKit/call audio configuration is unaffected.
let messageTonePlayer: AudioPlayer | null = null;

function playMessageTone(): void {
  try {
    messageTonePlayer?.remove();
    const player = createAudioPlayer(
      require('@/assets/sounds/message_tone.mp3')
    );
    messageTonePlayer = player;
    player.volume = 0.6;
    player.play();
  } catch {
    // Non-fatal: the toast itself is the primary foreground signal.
  }
}

function stopMessageTone(): void {
  try {
    messageTonePlayer?.remove();
  } catch {
    // ignore
  }
  messageTonePlayer = null;
}

function mediaLabel(message: Message): string {
  if (message.e2eeMedia?.isVoice) {
    return 'Voice message';
  }
  switch (message.messageType) {
    case 'image':
      return 'Photo';
    case 'voice':
      return 'Voice message';
    case 'file':
      return 'Attachment';
    default:
      return 'New message';
  }
}

/**
 * In-app foreground message toast. While the app is open, OS banners are
 * suppressed (see configurePushNotificationHandler) so this is the single
 * foreground surface: sender avatar + name, decrypted preview, tap opens
 * the conversation. Never shown for the viewer's own messages or for the
 * conversation currently being read.
 */
export function ForegroundMessageToast() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const currentUserId = session?.user?.id ?? null;
  const { decryptMessage } = useE2ee();
  const { callState, groupCallUiState } = useCall();
  const callStateRef = useRef(callState);
  const groupCallUiStateRef = useRef(groupCallUiState);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);
  useEffect(() => {
    groupCallUiStateRef.current = groupCallUiState;
  }, [groupCallUiState]);
  useEffect(() => stopMessageTone, []);

  const [toast, setToast] = useState<ToastState | null>(null);
  // Stable Animated.Value via state initializer (not a ref read during render).
  const [anim] = useState(() => new Animated.Value(0));
  const dismissTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenIds = useRef<Set<string>>(new Set());
  const toastRef = useRef<ToastState | null>(null);
  const identityResolverRef = useRef<ToastIdentityResolver>(
    new ToastIdentityResolver()
  );

  const hide = useCallback(() => {
    if (dismissTimer.current) {
      clearTimeout(dismissTimer.current);
      dismissTimer.current = null;
    }
    Animated.timing(anim, {
      toValue: 0,
      duration: 160,
      useNativeDriver: true,
    }).start(() => {
      toastRef.current = null;
      setToast(null);
    });
  }, [anim]);

  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  useEffect(() => {
    identityResolverRef.current.clear();
    if (!currentUserId) return;
    let cancelled = false;

    const showToast = async (msg: Message) => {
      // Resolve identity + preview off the render path.
      const [decrypted, identity, profile] = await Promise.all([
        decryptMessage(msg).catch(() => msg),
        identityResolverRef.current.resolve(
          {
            currentUserId,
            conversationId: msg.conversationId,
            senderId: msg.senderId,
          },
          {
            loadCachedConversations,
            getConversation,
            getConversationParticipants,
          }
        ),
        loadCachedProfile(currentUserId).catch(() => null),
      ]);
      if (cancelled) return;
      if (decrypted.isKeyDistribution || decrypted.deletedAt) return;
      // State may have changed while resolving (user opened the chat).
      if (getActivePushConversationId() === msg.conversationId) return;
      if (AppState.currentState !== 'active') return;

      const { title, avatarUrl } = identity;

      let preview: string;
      if (decrypted.decryptionError) {
        preview = 'Encrypted message';
      } else if (decrypted.content?.trim()) {
        preview = decrypted.content.trim();
      } else {
        preview = mediaLabel(decrypted);
      }
      if (preview.length > 90) preview = `${preview.slice(0, 90)}…`;

      const next: ToastState = {
        messageId: msg.id,
        conversationId: msg.conversationId,
        title,
        preview,
        avatarUrl,
      };
      toastRef.current = next;
      setToast(next);
      anim.setValue(0);
      Animated.timing(anim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }).start();
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
      dismissTimer.current = setTimeout(hide, AUTO_DISMISS_MS);

      // Foreground notification sound (existing tone asset only).
      // Suppressed while any call is active/ringing so call audio and
      // the ringtone are never interrupted or doubled.
      const soundsEnabled = profile?.settings?.soundsEnabled !== false;
      if (
        soundsEnabled &&
        callStateRef.current === 'idle' &&
        groupCallUiStateRef.current === 'idle'
      ) {
        playMessageTone();
      }
    };

    const handleMessageNew = (msg: Message) => {
      if (!msg?.id || !msg.conversationId) return;
      if (msg.senderId === currentUserId) return;
      if (msg.deletedAt) return;
      if (AppState.currentState !== 'active') return;
      if (getActivePushConversationId() === msg.conversationId) return;
      if (seenIds.current.has(msg.id)) return;
      seenIds.current.add(msg.id);
      if (seenIds.current.size > MAX_TRACKED_IDS) {
        const oldest = seenIds.current.values().next().value;
        if (oldest) seenIds.current.delete(oldest);
      }
      void showToast(msg);
    };

    void connectMobileSocket().then((sock) => {
      if (!sock || cancelled) return;
      sock.on(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
    });

    return () => {
      cancelled = true;
      if (dismissTimer.current) clearTimeout(dismissTimer.current);
      void connectMobileSocket().then((sock) => {
        sock?.off(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
      });
    };
  }, [anim, currentUserId, decryptMessage, hide]);

  if (!toast) return null;

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, 0],
  });

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { top: insets.top + 8 }]}>
      <Animated.View
        style={{
          opacity: anim,
          transform: [{ translateY }],
        }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open conversation with ${toast.title}`}
          onPress={() => {
            const conversationId = toast.conversationId;
            hide();
            router.push(`/(app)/chat/${conversationId}` as never);
          }}
          style={[
            styles.card,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}>
          <AvatarBadge uri={toast.avatarUrl} name={toast.title} size={40} />
          <View style={styles.textCol}>
            <Text
              numberOfLines={1}
              style={[styles.title, { color: theme.text }]}>
              {toast.title}
            </Text>
            <Text
              numberOfLines={2}
              style={[styles.preview, { color: theme.text }]}>
              {toast.preview}
            </Text>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 999,
    elevation: 999,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    shadowColor: Colors.light.shadow,
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  preview: {
    fontSize: 13,
    marginTop: 2,
    opacity: 0.85,
  },
});
