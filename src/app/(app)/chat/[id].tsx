import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { EllipsisVertical } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AttachmentTypeBadge,
} from '@/components/message/chat/AttachmentCard';
import {
  classifyAttachment,
  formatAttachmentBytes,
} from '@/components/message/chat/attachment-helpers';
import { CallHistoryModal } from '@/components/message/chat/CallHistoryModal';
import {
  ChatOptionsModal,
  type ChatOptionsAnchor,
} from '@/components/message/chat/ChatOptionsModal';
import {
  INVERTED_NEAR_BOTTOM_THRESHOLD,
  computeInvertedScrollState,
} from '@/components/message/chat/scroll-helpers';
import {
  DISAPPEARING_MAX_SECONDS,
  DISAPPEARING_MIN_SECONDS,
  DISAPPEARING_PRESETS,
  DisappearingMessagesModal,
  formatDisappearingDuration,
} from '@/components/message/disappearing/DisappearingMessagesModal';
import { MessageActionModal } from '@/components/message/message-item/MessageActionModal';
import { MessageBubble } from '@/components/message/message-item/MessageBubble';
import { ImagePreviewModal } from '@/components/media/ImagePreviewModal';
import {
  applyOptimisticReaction,
  resolveReplyContext,
} from '@/components/message/message-item/message-helpers';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { OfflineBanner } from '@/components/shared/OfflineBanner';
import { ChatDetailSkeleton } from '@/components/shared/SkeletonLayouts';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { useScreenshotProtection } from '@/modules/screenshot-protection';
import { useAuth } from '@/providers/auth-provider';
import { useCall } from '@/providers/call-provider';
import { useE2ee } from '@/providers/e2ee-provider';
import { getApiAccessToken } from '@/services/api/client';
import {
  acceptMessageRequest,
  getConversation,
  getConversationParticipants,
  listConversations,
  rejectMessageRequest,
  setConversationDisappearing,
} from '@/services/api/conversations.api';
import {
  deleteMessage,
  editMessage,
  getMessages,
  markConversationRead,
  MAX_IMAGE_ATTACHMENT_BYTES,
  getMessageAttachmentSizeLimit,
  pinMessage,
  resolveAttachmentUrl,
  sendMessage,
  starMessage,
  toggleMessageReaction,
  unstarMessage,
  uploadEncryptedMessageAttachment,
} from '@/services/api/messages.api';
import { readLocalFileAsArrayBuffer } from '@/services/api/upload-utils';
import { encryptMediaBytes } from '@/services/e2ee/media-crypto';
import {
  isNetworkError,
  mergeMessages,
} from '@/services/cache/offline-cache';
import {
  ensureAttachmentLocalFile,
  seedDecryptedAttachmentCache,
} from '@/services/chat/attachment-files';
import {
  chatAudioCoordinator,
  deleteTempAudioFile,
} from '@/services/chat/audio-lifecycle';
import {
  connectMobileSocket,
  emitTyping,
  joinConversationRoom,
  SOCKET_EVENTS,
  type ConversationDisappearingUpdatedPayload,
  type MessageExpiredPayload,
} from '@/services/socket';
import {
  blockUser,
  getPublicUser,
  reportUser,
  unblockUser,
} from '@/services/api/users.api';
import {
  dismissPresentedNotificationsForConversation,
  setActivePushConversationId,
} from '@/services/notifications/push-notifications';
import type {
  Chat,
  ConversationParticipant,
  Message,
  MessageReactionSummary,
  PublicUser,
} from '@/types/chat';

type PendingAttachment = {
  uri: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  isImage: boolean;
};

const OPTIMISTIC_ID_PREFIX = 'temp-';

function isOptimisticMessageId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_ID_PREFIX);
}

/** Client-generated UUID used as the server idempotency key for a send.
 * Generated once per optimistic message and reused across retries, so a
 * retry after a lost response returns the already-persisted message
 * instead of creating a duplicate. */
function createClientMessageId(): string {
  const bytes = new Uint8Array(16);
  const cryptoObject = globalThis.crypto as
    | { getRandomValues?: (array: Uint8Array) => Uint8Array }
    | undefined;
  if (cryptoObject?.getRandomValues) {
    cryptoObject.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

/** Everything needed to (re)attempt an optimistic send without
 * re-uploading media that already reached the server. */
type OptimisticRetryContext = {
  text: string;
  attachment: PendingAttachment | null;
  replyToId?: string;
  uploadedToken?: string;
  mediaDescriptor?: NonNullable<Message['e2eeMedia']>;
  plainBytes?: Uint8Array;
  distributionSent?: boolean;
  /** Stable across retries of this optimistic message (server dedupe). */
  clientMessageId: string;
  /** Separate stable id for the group-key distribution message. */
  distributionClientMessageId: string;
};

const REPORT_REASONS = [
  'Spam',
  'Harassment',
  'Impersonation',
  'Inappropriate content',
  'Scam or fraud',
  'Other',
] as const;

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

const MESSAGE_PAGE_SIZE = 15;
const messageKeyExtractor = (item: Message) => item.id;

export default function ChatRoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = typeof id === 'string' ? id : '';
  const isScreenFocused = useIsFocused();
  useScreenshotProtection(isScreenFocused);
  const theme = useTheme();
  const isDark = useColorScheme() === 'dark';
  const { session } = useAuth();
  const {
    startCall,
    callState,
    startGroupCall,
    joinGroupCall,
    groupCallUiState,
    activeGroupCallsByConversation,
  } = useCall();
  const {
    isReady: e2eeReady,
    encryptPrivateTextMessage,
    encryptGroupTextMessage,
    encryptPrivateMediaMessage,
    encryptGroupMediaMessage,
    decryptMessage,
    decryptMessages,
    cacheSentMessagePlaintext,
    cacheSentMediaPlaintext,
    getPeerIdentityChangeAlerts,
  } = useE2ee();
  const currentUserId = session?.user.id ?? '';
  const [identityAlerts, setIdentityAlerts] = useState<
    { deviceId: number; detectedAt: string }[]
  >([]);

  // Cache reads removed — messages load fresh from the API on open and
  // via socket reconnect. The OfflineBanner indicates connectivity.
  const [chat, setChat] = useState<Chat | null>(null);

  useEffect(() => {
    const peerId = chat?.type === 'private' ? chat.participant?.id : undefined;
    let active = true;
    if (!peerId || !e2eeReady) {
      void Promise.resolve().then(() => {
        if (active) setIdentityAlerts([]);
      });
      return () => {
        active = false;
      };
    }
    void getPeerIdentityChangeAlerts(peerId)
      .then((alerts) => {
        if (active) setIdentityAlerts(alerts);
      })
      .catch(() => {
        if (active) setIdentityAlerts([]);
      });
    return () => {
      active = false;
    };
  }, [chat?.participant?.id, chat?.type, e2eeReady, getPeerIdentityChangeAlerts]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  // Older-message pagination (scroll-up only). The initial load fetches
  // the latest page; older pages load on demand via loadOlderMessages.
  // `loading` above only drives the empty-state indicator — the message
  // list (header/composer included) is never replaced by a spinner.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const olderPageRef = useRef(1);
  const olderCursorRef = useRef<string | null>(null);
  const hasOlderRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const loadGenerationRef = useRef(0);
  // Last full-load start (ms) — socket reconnect flapping must not
  // retrigger full network+decrypt reloads in a tight loop.
  const lastFullLoadAtRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [typingName, setTypingName] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [pendingAttachment, setPendingAttachment] =
    useState<PendingAttachment | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  // Optimistic sends: per-temp-message upload progress (media) and
  // failed ids awaiting retry. Temp messages are never persisted to
  // the disk cache; only the reconciled server message is saved.
  const [optimisticProgress, setOptimisticProgress] = useState<
    Record<string, number>
  >({});
  const [failedOptimisticIds, setFailedOptimisticIds] =
    useState<ReadonlySet<string>>(new Set());
  const failedOptimisticRef = useRef<ReadonlySet<string>>(new Set());
  const retryContextsRef = useRef<Map<string, OptimisticRetryContext>>(
    new Map()
  );
  const [downloadProgressById, setDownloadProgressById] = useState<
    Record<string, number>
  >({});
  const [downloadedIds, setDownloadedIds] = useState<Record<string, boolean>>(
    {}
  );
  const activeDownloadsRef = useRef<Set<string>>(new Set());
  const sharingOpenRef = useRef(false);
  const [isOffline, setIsOffline] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [peerProfile, setPeerProfile] = useState<PublicUser | null>(null);
  const [groupParticipants, setGroupParticipants] = useState<
    ConversationParticipant[]
  >([]);
  const [blockBusy, setBlockBusy] = useState(false);
  const [disappearingOpen, setDisappearingOpen] = useState(false);
  const [disappearingBusy, setDisappearingBusy] = useState(false);
  const [customTtlOpen, setCustomTtlOpen] = useState(false);
  const [customTtlValue, setCustomTtlValue] = useState('');
  const [customTtlUnit, setCustomTtlUnit] = useState(3600);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [actionMenuTarget, setActionMenuTarget] = useState<Message | null>(null);
  const [imagePreview, setImagePreview] = useState<{
    attachment: NonNullable<Message['attachment']>;
    e2eeMedia?: Message['e2eeMedia'];
    localUri?: string | null;
  } | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesRef = useRef<Message[]>([]);
  const reactionSeqRef = useRef<Map<string, number>>(new Map());
  const reactionPendingRef = useRef<Map<string, number>>(new Map());
  const reactionChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const reactionBaseRef = useRef<Map<string, MessageReactionSummary[]>>(new Map());
  const [forwardTarget, setForwardTarget] = useState<Message | null>(null);
  const [forwardChats, setForwardChats] = useState<Chat[]>([]);
  const [forwardSelectedIds, setForwardSelectedIds] = useState<string[]>([]);
  const [forwardSending, setForwardSending] = useState(false);
  const [voiceUploading, setVoiceUploading] = useState(false);
  const [callHistoryOpen, setCallHistoryOpen] = useState(false);
  const [chatOptionsOpen, setChatOptionsOpen] = useState(false);
  const [chatOptionsAnchor, setChatOptionsAnchor] =
    useState<ChatOptionsAnchor | null>(null);
  const optionsBtnRef = useRef<{
    measureInWindow: (
      callback: (x: number, y: number, width: number, height: number) => void
    ) => void;
  } | null>(null);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(audioRecorder, 250);
  const startingRecordingRef = useRef(false);
  const isRecordingActiveRef = useRef(false);
  const isCallActive = callState !== 'idle' || groupCallUiState !== 'idle';

  const stopAndCleanupRecorder = useCallback(async () => {
    startingRecordingRef.current = false;
    const wasRecording = isRecordingActiveRef.current;
    isRecordingActiveRef.current = false;
    let uriToDelete: string | null = null;
    try {
      const status = audioRecorder.getStatus();
      uriToDelete = audioRecorder.uri ?? null;
      if (wasRecording || status.isRecording) {
        await audioRecorder.stop();
        uriToDelete = audioRecorder.uri ?? uriToDelete;
      }
    } catch {
      // Ignore stop errors if recorder already stopped/released
    }
    if (wasRecording) {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    }
    if (uriToDelete) {
      deleteTempAudioFile(uriToDelete);
    }
  }, [audioRecorder]);

  useEffect(() => {
    if (!isScreenFocused || isCallActive) {
      chatAudioCoordinator.pauseAll();
      if (isRecordingActiveRef.current || startingRecordingRef.current) {
        void stopAndCleanupRecorder();
      }
    }
  }, [isCallActive, isScreenFocused, stopAndCleanupRecorder]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        chatAudioCoordinator.pauseAll();
        if (isRecordingActiveRef.current || startingRecordingRef.current) {
          void stopAndCleanupRecorder();
        }
      }
    });
    return () => {
      sub.remove();
    };
  }, [stopAndCleanupRecorder]);

  useEffect(() => {
    return () => {
      chatAudioCoordinator.pauseAll();
      startingRecordingRef.current = false;
      const wasRecording = isRecordingActiveRef.current;
      isRecordingActiveRef.current = false;
      let uriToDelete: string | null = null;
      try {
        uriToDelete = audioRecorder.uri ?? null;
        if (wasRecording || audioRecorder.getStatus().isRecording) {
          void audioRecorder.stop().catch(() => {});
        }
      } catch {
        // Ignore if already released
      }
      if (wasRecording) {
        void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      }
      if (uriToDelete) {
        deleteTempAudioFile(uriToDelete);
      }
    };
  }, [audioRecorder]);

  const listRef = useRef<FlatList<Message> | null>(null);
  // True while the user is at/near the bottom. Background syncs (cache
  // merges, socket arrivals, older-page prepends) must not yank a user
  // who scrolled up to read history down to the newest message; only a
  // user already at the bottom (or the initial open, or after sending)
  // auto-scrolls.
  const isNearBottomRef = useRef(true);
  // Timestamp until which scroll events are programmatic (our own
  // scroll-to-latest animation). Intermediate onScroll events during
  // that animation report offset > threshold and would otherwise
  // flip isNearBottomRef to false mid-flight.
  const programmaticScrollUntilRef = useRef(0);
  const scrollToLatestTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const invertedMessages = useMemo(() => [...messages].reverse(), [messages]);
  const scrollToLatestMessage = useCallback((animated: boolean) => {
    isNearBottomRef.current = true;
    programmaticScrollUntilRef.current = Date.now() + 450;
    for (const t of scrollToLatestTimersRef.current) clearTimeout(t);
    scrollToLatestTimersRef.current = [];
    requestAnimationFrame(() => {
      if (isNearBottomRef.current) {
        listRef.current?.scrollToOffset({ offset: 0, animated });
      }
    });
  }, []);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const retryFailedEncryptedMessages = useCallback(
    async (list: Message[]) => {
      const failed = list.filter(
        (m) =>
          m.isEncrypted &&
          !m.deletedAt &&
          Boolean(m.decryptionError) &&
          (m.encryptedEnvelopes?.length ?? 0) > 0
      );
      if (failed.length === 0) return;
      const retried = await decryptMessages(failed, (m) => {
        if (m.isKeyDistribution) return;
        setMessages((prev) => mergeMessages(prev, [m]));
      });
      const usable = retried.filter((m) => !m.isKeyDistribution);
      if (usable.length > 0) {
        setMessages((prev) => mergeMessages(prev, usable));
      }
    },
    [decryptMessages]
  );

  const prevE2eeReadyRef = useRef(e2eeReady);
  useEffect(() => {
    if (!prevE2eeReadyRef.current && e2eeReady) {
      void retryFailedEncryptedMessages(messagesRef.current);
    }
    prevE2eeReadyRef.current = e2eeReady;
  }, [e2eeReady, retryFailedEncryptedMessages]);

  useEffect(() => {
    const timers = scrollToLatestTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const messagesById = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages]
  );

  const participantNamesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of groupParticipants) {
      if (p.id && p.name) map.set(p.id, p.name);
    }
    return map;
  }, [groupParticipants]);

  const resolveSenderName = useCallback(
    (senderId: string | null | undefined, fallbackName?: string | null): string => {
      if (senderId && senderId === currentUserId) return 'You';
      if (senderId) {
        const groupName = participantNamesById.get(senderId);
        if (groupName) return groupName;
      }
      if (chat?.type === 'private') {
        return (
          peerProfile?.name ||
          chat.name ||
          chat.participant?.name ||
          fallbackName ||
          'User'
        );
      }
      return fallbackName || 'Member';
    },
    [currentUserId, participantNamesById, chat, peerProfile?.name]
  );
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const markOptimisticFailed = (tempId: string) => {
    const next = new Set(failedOptimisticRef.current);
    next.add(tempId);
    failedOptimisticRef.current = next;
    setFailedOptimisticIds(next);
  };

  const clearOptimisticFailed = (tempId: string) => {
    if (!failedOptimisticRef.current.has(tempId)) return;
    const next = new Set(failedOptimisticRef.current);
    next.delete(tempId);
    failedOptimisticRef.current = next;
    setFailedOptimisticIds(next);
  };

  const cleanupOptimistic = (tempId: string) => {
    retryContextsRef.current.delete(tempId);
    clearOptimisticFailed(tempId);
    setOptimisticProgress((prev) => {
      if (!(tempId in prev)) return prev;
      const next = { ...prev };
      delete next[tempId];
      return next;
    });
  };

  // Group member ids are only needed to address encryption envelopes.
  // Fetching the participant list on every send added a sequential REST
  // round trip before encryption; a short-lived cache bounds staleness
  // (a member added within the window may miss envelopes for messages
  // sent until it expires) while keeping bursts fetch-free.
  const groupMembersCacheRef = useRef<{
    conversationId: string;
    memberIds: string[];
    fetchedAt: number;
  } | null>(null);
  const getGroupMemberIds = useCallback(
    async (chatId: string): Promise<string[]> => {
      const cached = groupMembersCacheRef.current;
      if (
        cached &&
        cached.conversationId === chatId &&
        Date.now() - cached.fetchedAt < 30_000
      ) {
        return cached.memberIds;
      }
      const participants = await getConversationParticipants(chatId);
      const memberIds = participants
        .map((p) => p.id)
        .filter((pid) => pid !== currentUserId);
      groupMembersCacheRef.current = {
        conversationId: chatId,
        memberIds,
        fetchedAt: Date.now(),
      };
      return memberIds;
    },
    [currentUserId]
  );

  // Socket echo of my own just-sent message: swap out the matching
  // optimistic temp instead of showing both until the HTTP response
  // reconciles. Only one send is ever in flight, and failed temps
  // (awaiting retry) are excluded from matching.
  const mergeIncomingMessage = useCallback(
    (prev: Message[], incoming: Message): Message[] => {
    if (
      incoming.senderId === currentUserId &&
      !isOptimisticMessageId(incoming.id)
    ) {
      const idx = prev.findIndex((m) => {
        if (
          !isOptimisticMessageId(m.id) ||
          m.status !== 'sending' ||
          failedOptimisticRef.current.has(m.id)
        ) {
          return false;
        }
        if (
          m.clientMessageId &&
          incoming.clientMessageId &&
          m.clientMessageId === incoming.clientMessageId
        ) {
          return true;
        }
        return (
          m.messageType === incoming.messageType &&
          (incoming.messageType !== 'text' ||
            m.content === incoming.content ||
            !incoming.content ||
            incoming.content === '[Encrypted message]')
        );
      });
      if (idx >= 0) {
        return mergeMessages(
          prev.filter((_, i) => i !== idx),
          [incoming]
        );
      }
    }
    return mergeMessages(prev, [incoming]);
    },
    [currentUserId]
  );

  // Server-assigned disappearing expiries (read-triggered): apply them to
  // local copies and persist, so the offline-cache prune can drop expired
  // messages even when the live `message:expired` event is missed (chat
  // screen unmounted / app backgrounded). Without this, cached copies keep
  // expiresAt=null and resurrect after backend hard-deletion.
  const applyExpirationsToState = useCallback(
    (
      expirations:
        | ReadonlyArray<{ messageId: string; expiresAt: string | null }>
        | undefined
    ) => {
      if (!expirations?.length || !conversationId) return;
      const byId = new Map<string, string>();
      for (const e of expirations) {
        if (e.messageId && e.expiresAt) byId.set(e.messageId, e.expiresAt);
      }
      if (byId.size === 0) return;
      setMessages((prev) => {
        const next = prev.map((m) =>
          byId.has(m.id) ? { ...m, expiresAt: byId.get(m.id) as string } : m
        );
        return next;
      });
    },
    [conversationId, currentUserId]
  );

  const markReadAndApplyExpirations = useCallback(() => {
    if (!conversationId) return;
    void markConversationRead(conversationId)
      .then((res) => applyExpirationsToState(res.expirations))
      .catch(() => {});
  }, [conversationId, applyExpirationsToState]);

  // Drops locally-known messages that fall strictly inside the freshly
  // fetched server page window but are absent from it: the server has
  // hard-deleted them (disappearing expiry or deletion) while this
  // device was away. Interior-only (oldest, newest) so messages arriving
  // via socket during the fetch — newer than the page — are never pruned,
  // and optimistic temps are always kept.
  const pruneServerDeletedMessages = useCallback(
    (list: Message[], serverItems: Message[]): Message[] => {
      if (serverItems.length === 0) return list;
      const serverIds = new Set(serverItems.map((m) => m.id));
      let oldest = Number.POSITIVE_INFINITY;
      let newest = Number.NEGATIVE_INFINITY;
      for (const m of serverItems) {
        const t = Date.parse(m.createdAt);
        if (Number.isFinite(t)) {
          if (t < oldest) oldest = t;
          if (t > newest) newest = t;
        }
      }
      if (!Number.isFinite(oldest) || !Number.isFinite(newest) || oldest === newest) {
        return list;
      }
      return list.filter((m) => {
        if (isOptimisticMessageId(m.id) || serverIds.has(m.id)) return true;
        const t = Date.parse(m.createdAt);
        return !(t > oldest && t < newest);
      });
    },
    []
  );

  const loadChatAndMessages = useCallback(
    async (opts?: { force?: boolean }) => {
      if (!conversationId) return;
      // Reconnect guard: repeated socket 'connect' events (flapping)
      // must not retrigger full reloads. Manual retry passes force.
      const now = Date.now();
      if (!opts?.force && now - lastFullLoadAtRef.current < 10_000) {
        return;
      }
      lastFullLoadAtRef.current = now;
      loadGenerationRef.current += 1;
      const generation = loadGenerationRef.current;
    olderPageRef.current = 1;
    olderCursorRef.current = null;
    hasOlderRef.current = false;
    setLoading(true);
    setError(null);

    try {
      const [conv, msgRes] = await Promise.all([
        getConversation(conversationId),
        getMessages(conversationId, { page: 1, limit: MESSAGE_PAGE_SIZE }),
      ]);
      if (generation !== loadGenerationRef.current) return;
      // Progressive rendering: merge each message as its decryption
      // completes instead of blanking the page until the slowest item
      // finishes.
      const decryptedItems = (
        await decryptMessages(msgRes.items, (m) => {
          if (generation !== loadGenerationRef.current || m.isKeyDistribution) return;
          setMessages((prev) => mergeMessages(prev, [m]));
          setLoading(false);
        })
      ).filter((m) => !m.isKeyDistribution);
      if (generation !== loadGenerationRef.current) return;
      olderPageRef.current = 1;
      olderCursorRef.current = msgRes.pagination?.nextCursor ?? null;
      hasOlderRef.current =
        msgRes.pagination?.hasMore ??
        (msgRes.pagination?.totalPages
          ? msgRes.pagination.totalPages > 1
          : msgRes.items.length >= MESSAGE_PAGE_SIZE);
      setChat(conv);
      if (conv.type === 'group') {
        void getConversationParticipants(conversationId)
          .then((members) => setGroupParticipants(members))
          .catch(() => {});
      }
      // Merge against current state so messages that arrived (socket) or
      // were sent (optimistic) while the request was in flight are
      // preserved and deduped by id/clientKey.
      setMessages((prev) => {
        const merged = mergeMessages(
          pruneServerDeletedMessages(prev, decryptedItems),
          decryptedItems
        );
        return merged;
      });
      setIsOffline(false);
      if (conv.unreadCount > 0) {
        markReadAndApplyExpirations();
      }
    } catch (err) {
      if (isNetworkError(err)) {
        setIsOffline(true);
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load conversation');
      }
    } finally {
      setLoading(false);
    }
  }, [conversationId, currentUserId, decryptMessages, setChat, markReadAndApplyExpirations, pruneServerDeletedMessages]);

  useEffect(() => {
    if (!conversationId) return;
    loadGenerationRef.current += 1;
    olderPageRef.current = 1;
    olderCursorRef.current = null;
    hasOlderRef.current = false;
    loadingOlderRef.current = false;
    // A newly opened conversation always starts at the latest message,
    // even when this screen instance is reused across conversations.
    isNearBottomRef.current = true;
    lastFullLoadAtRef.current = Date.now();
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    setActivePushConversationId(conversationId);
    // Opening the conversation reads it: clear its pushed
    // notifications from the shade.
    void dismissPresentedNotificationsForConversation(conversationId);
    return () => {
      loadGenerationRef.current += 1;
      setActivePushConversationId(null);
    };
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    const generation = ++loadGenerationRef.current;

    void getConversation(conversationId)
      .then((conv) => {
        if (!active) return;
        setChat(conv);
        if (conv.type === 'group') {
          void getConversationParticipants(conversationId)
            .then((members) => {
              if (active) setGroupParticipants(members);
            })
            .catch(() => {});
        }
        if (conv.unreadCount > 0) {
          markReadAndApplyExpirations();
        }
      })
      .catch(() => {});

    void getMessages(conversationId, { page: 1, limit: MESSAGE_PAGE_SIZE })
      .then(async (msgRes) => {
        if (!active || generation !== loadGenerationRef.current) return;
        olderPageRef.current = 1;
        olderCursorRef.current = msgRes.pagination?.nextCursor ?? null;
        hasOlderRef.current =
          msgRes.pagination?.hasMore ??
          (msgRes.pagination?.totalPages
            ? msgRes.pagination.totalPages > 1
            : msgRes.items.length >= MESSAGE_PAGE_SIZE);
        const decryptedItems = (
          await decryptMessages(msgRes.items, (m) => {
            if (!active || generation !== loadGenerationRef.current || m.isKeyDistribution) return;
            setMessages((prev) => mergeMessages(prev, [m]));
            setLoading(false);
          })
        ).filter((m) => !m.isKeyDistribution);
        if (!active || generation !== loadGenerationRef.current) return;
        setMessages((prev) =>
          mergeMessages(
            pruneServerDeletedMessages(prev, decryptedItems),
            decryptedItems
          )
        );
        if (isNearBottomRef.current && !loadingOlderRef.current) {
          requestAnimationFrame(() => {
            if (active && isNearBottomRef.current && !loadingOlderRef.current) {
              programmaticScrollUntilRef.current = Date.now() + 450;
              listRef.current?.scrollToOffset({ offset: 0, animated: false });
            }
          });
        }
        setIsOffline(false);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        if (isNetworkError(err)) {
          setIsOffline(true);
          setError(null);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load conversation');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conversationId, currentUserId, decryptMessages, markReadAndApplyExpirations, pruneServerDeletedMessages]);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    let activeSocket: Awaited<ReturnType<typeof connectMobileSocket>> = null;

    const handleNew = (msg: Message) => {
      if (msg.conversationId !== conversationId) return;
      void decryptMessage(msg)
        .catch(() => msg)
        .then((decrypted) => {
          if (!active || decrypted.isKeyDistribution) return;
          setMessages((prev) => {
            const next = mergeIncomingMessage(prev, decrypted);
            return next;
          });
          if (isNearBottomRef.current) {
            scrollToLatestMessage(true);
          }
        });
      if (msg.senderId !== currentUserId) {
        markReadAndApplyExpirations();
      }
    };

    const handleUpdated = (msg: Message) => {
      if (msg.conversationId !== conversationId) return;
      void decryptMessage(msg)
        .catch(() => msg)
        .then((decrypted) => {
          if (!active || decrypted.isKeyDistribution) return;
          setMessages((prev) => {
            const next = mergeMessages(prev, [decrypted]);
            return next;
          });
        });
    };

    const handleDeleted = (payload: { id: string; conversationId: string; deletedAt: string | null }) => {
      if (payload.conversationId !== conversationId) return;
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === payload.id
            ? { ...m, content: '', deletedAt: payload.deletedAt ?? new Date().toISOString() }
            : m
        );
        return next;
      });
    };

    const handleExpired = (payload: MessageExpiredPayload) => {
      if (payload.conversationId !== conversationId) return;
      const expiredIds = new Set(payload.messageIds ?? []);
      if (expiredIds.size === 0) return;
      setMessages((prev) => {
        const next = prev.filter((m) => !expiredIds.has(m.id));
        return next;
      });
    };

    // Sender-side expiry learning: when the reader's bulk/single read
    // completes disappearing expiry, the backend includes the assigned
    // expiresAt in conversation:read / message:status payloads. Apply it
    // locally (and persist) so the cached copy is pruned after the
    // hard-delete even if `message:expired` is missed.
    const handleConversationRead = (payload: {
      conversationId: string;
      messageIds?: string[];
      expirations?: Array<{ messageId: string; expiresAt: string | null }>;
    }) => {
      if (payload.conversationId !== conversationId) return;
      applyExpirationsToState(payload.expirations);
      const readIds = new Set(payload.messageIds ?? []);
      if (readIds.size > 0) {
        setMessages((prev) =>
          prev.map((m) =>
            readIds.has(m.id) && m.status !== 'read' ? { ...m, status: 'read' as const } : m
          )
        );
      }
    };

    const handleMessageStatus = (payload: {
      conversationId: string;
      messageId: string;
      expiresAt?: string | null;
    }) => {
      if (payload.conversationId !== conversationId || !payload.messageId) return;
      if (payload.expiresAt) {
        applyExpirationsToState([
          { messageId: payload.messageId, expiresAt: payload.expiresAt },
        ]);
      }
    };

    const handleReactionUpdated = (payload: {
      messageId: string;
      conversationId: string;
      reactions: { emoji: string; count: number; userIds: string[] }[];
    }) => {
      if (payload.conversationId !== conversationId || !payload.messageId) return;
      if ((reactionPendingRef.current.get(payload.messageId) ?? 0) > 0) return;
      const normalized: MessageReactionSummary[] = (payload.reactions ?? []).map((r) => ({
        emoji: r.emoji,
        count: Number(r.count || 0),
        userIds: Array.isArray(r.userIds) ? r.userIds : [],
        reactedByMe: Array.isArray(r.userIds) && r.userIds.includes(currentUserId),
      }));
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.messageId ? { ...m, reactions: normalized } : m
        )
      );
    };

    const handleDisappearingUpdated = (
      payload: ConversationDisappearingUpdatedPayload
    ) => {
      if (payload.conversationId !== conversationId) return;
      setChat((prev) => {
        if (!prev) return prev;
        const next = {
          ...prev,
          disappearingTtlSeconds: payload.disappearingTtlSeconds,
        };
        return next;
      });
    };

    const handleSocketReconnect = () => {
      setIsOffline(false);
      joinConversationRoom(conversationId);
      void loadChatAndMessages();
    };

    const handleSocketDisconnect = () => {
      setIsOffline(true);
    };

    const handleTypingStart = (payload: { conversationId: string; userId: string; userName?: string }) => {
      if (payload.conversationId !== conversationId || payload.userId === currentUserId) return;
      setTypingName(payload.userName || 'Typing');
    };

    const handleTypingStop = (payload: { conversationId: string; userId: string }) => {
      if (payload.conversationId !== conversationId || payload.userId === currentUserId) return;
      setTypingName(null);
    };

    const handleRelationshipUpdated = (payload: {
      userOneId: string;
      userTwoId: string;
      relationshipStatus: 'pending' | 'accepted' | 'blocked';
      requestStatus: 'pending' | 'accepted' | 'rejected';
      blockedBy: string | null;
      conversationIds?: string[];
    }) => {
      const blocked = payload.relationshipStatus === 'blocked';
      let matched = false;
      setChat((prev) => {
        if (!prev) return prev;
        const peerId = prev.participant?.id;
        const matchesConv = payload.conversationIds?.includes(conversationId);
        const matchesPeer =
          prev.type === 'private' &&
          Boolean(peerId) &&
          (peerId === payload.userOneId || peerId === payload.userTwoId);
        if (!matchesConv && !matchesPeer) return prev;
        matched = true;
        return {
          ...prev,
          relationshipStatus: payload.relationshipStatus,
          requestStatus: payload.requestStatus,
          blockedBy: payload.blockedBy,
          online: blocked ? false : prev.online,
          participant: prev.participant
            ? {
                ...prev.participant,
                online: blocked ? false : prev.participant.online,
                lastSeen: blocked ? null : prev.participant.lastSeen,
              }
            : prev.participant,
        };
      });
      setPeerProfile((prev) => {
        if (!prev) return prev;
        if (
          !matched &&
          prev.id !== payload.userOneId &&
          prev.id !== payload.userTwoId
        ) {
          return prev;
        }
        return {
          ...prev,
          isBlocked: blocked,
          blockedByMe: blocked && payload.blockedBy === currentUserId,
        };
      });
      if (blocked && (matched || payload.conversationIds?.includes(conversationId))) {
        setPendingAttachment(null);
        setEditingMessage(null);
        setReplyingTo(null);
        setDraft('');
        setTypingName(null);
        void stopAndCleanupRecorder();
      }
    };

    void connectMobileSocket().then((sock) => {
      if (!sock || !active) return;
      activeSocket = sock;
      sock.on('connect', handleSocketReconnect);
      sock.on('disconnect', handleSocketDisconnect);
      sock.on(SOCKET_EVENTS.MESSAGE_NEW, handleNew);
      sock.on(SOCKET_EVENTS.MESSAGE_UPDATED, handleUpdated);
      sock.on(SOCKET_EVENTS.MESSAGE_DELETED, handleDeleted);
      sock.on(SOCKET_EVENTS.MESSAGE_EXPIRED, handleExpired);
      sock.on(SOCKET_EVENTS.CONVERSATION_READ, handleConversationRead);
      sock.on(SOCKET_EVENTS.MESSAGE_STATUS, handleMessageStatus);
      sock.on(SOCKET_EVENTS.MESSAGE_REACTION_UPDATED, handleReactionUpdated);
      sock.on(
        SOCKET_EVENTS.CONVERSATION_DISAPPEARING_UPDATED,
        handleDisappearingUpdated
      );
      sock.on(SOCKET_EVENTS.TYPING_START, handleTypingStart);
      sock.on(SOCKET_EVENTS.TYPING_STOP, handleTypingStop);
      sock.on(SOCKET_EVENTS.RELATIONSHIP_UPDATED, handleRelationshipUpdated);
      joinConversationRoom(conversationId);
    });

    // Foreground: re-kick the socket and sync missed messages immediately.
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || !active) return;
      void connectMobileSocket().then((sock) => {
        if (sock && active) joinConversationRoom(conversationId);
      });
      void loadChatAndMessages({ force: true });
    });

    return () => {
      active = false;
      appStateSub.remove();
      // Note: we intentionally do NOT leave the conversation room here.
      // The shared socket must stay in all active conversation rooms so the
      // Home screen keeps receiving message:new / conversation:read events.
      if (activeSocket) {
        activeSocket.off('connect', handleSocketReconnect);
        activeSocket.off('disconnect', handleSocketDisconnect);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_NEW, handleNew);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_UPDATED, handleUpdated);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_DELETED, handleDeleted);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_EXPIRED, handleExpired);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_READ, handleConversationRead);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_STATUS, handleMessageStatus);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_REACTION_UPDATED, handleReactionUpdated);
        activeSocket.off(
          SOCKET_EVENTS.CONVERSATION_DISAPPEARING_UPDATED,
          handleDisappearingUpdated
        );
        activeSocket.off(SOCKET_EVENTS.TYPING_START, handleTypingStart);
        activeSocket.off(SOCKET_EVENTS.TYPING_STOP, handleTypingStop);
        activeSocket.off(
          SOCKET_EVENTS.RELATIONSHIP_UPDATED,
          handleRelationshipUpdated
        );
      }
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, [conversationId, currentUserId, decryptMessage, loadChatAndMessages, mergeIncomingMessage, applyExpirationsToState, markReadAndApplyExpirations, scrollToLatestMessage]);

  const handleDraftChange = (val: string) => {
    if (isConversationBlocked) return;
    setDraft(val);
    if (!conversationId) return;
    emitTyping(conversationId, val.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (val.trim().length > 0) {
      typingTimerRef.current = setTimeout(() => {
        emitTyping(conversationId, false);
      }, 2500);
    }
  };

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to attach an image.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    let byteSize = typeof asset.fileSize === 'number' ? asset.fileSize : 0;
    if (byteSize <= 0) {
      try {
        const res = await fetch(asset.uri);
        byteSize = (await res.blob()).size;
      } catch {
        byteSize = 0;
      }
    }
    if (byteSize > MAX_IMAGE_ATTACHMENT_BYTES) {
      Alert.alert('File too large', 'Images must be 10 MB or smaller.');
      return;
    }
    setPendingAttachment({
      uri: asset.uri,
      fileName: asset.fileName || `image-${Date.now()}.jpg`,
      mimeType: asset.mimeType || 'image/jpeg',
      byteSize,
      isImage: true,
    });
  };

  const handlePickFile = async () => {
    const result = await DocumentPicker.getDocumentAsync({
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    const byteSize = typeof asset.size === 'number' ? asset.size : 0;
    const mimeType = asset.mimeType || 'application/octet-stream';
    const limit = getMessageAttachmentSizeLimit(mimeType);
    if (byteSize > limit.maxBytes) {
      Alert.alert(
        'File too large',
        `${limit.label === 'Attachment' ? 'Files' : `${limit.label}s`} must be ${limit.limitMb} MB or smaller.`
      );
      return;
    }
    setPendingAttachment({
      uri: asset.uri,
      fileName: asset.name || `file-${Date.now()}`,
      mimeType,
      byteSize,
      isImage: mimeType.startsWith('image/'),
    });
  };

  const handleAttachPress = () => {
    if (sending || isConversationBlocked) return;
    Alert.alert('Add Attachment', 'Choose what you want to attach', [
      { text: 'Photo from Gallery', onPress: () => void handlePickImage() },
      { text: 'Document / File', onPress: () => void handlePickFile() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleOpenAttachment = async (
    attachment: NonNullable<Message['attachment']>,
    e2eeMedia?: Message['e2eeMedia']
  ) => {
    if (isOptimisticMessageId(attachment.id)) {
      if (failedOptimisticRef.current.has(attachment.id)) {
        void handleRetryOptimistic(attachment.id);
      }
      return;
    }
    if (!resolveAttachmentUrl(attachment.url)) return;
    if (activeDownloadsRef.current.has(attachment.id)) return;

    activeDownloadsRef.current.add(attachment.id);
    setDownloadProgressById((prev) => ({ ...prev, [attachment.id]: 4 }));
    try {
      const { fileUri, targetName, targetMime } = await ensureAttachmentLocalFile({
        attachment,
        e2eeMedia,
        onProgress: (percent) => {
          setDownloadProgressById((prev) =>
            prev[attachment.id] === percent
              ? prev
              : { ...prev, [attachment.id]: percent }
          );
        },
      });
      setDownloadedIds((prev) =>
        prev[attachment.id] ? prev : { ...prev, [attachment.id]: true }
      );

      if (sharingOpenRef.current) return;
      sharingOpenRef.current = true;
      try {
        const canShare = await Sharing.isAvailableAsync();
        if (!canShare) {
          Alert.alert('Downloaded', `Saved to ${fileUri}`);
          return;
        }
        await Sharing.shareAsync(fileUri, {
          mimeType: targetMime,
          dialogTitle: targetName,
        });
      } finally {
        sharingOpenRef.current = false;
      }
    } catch (err) {
      Alert.alert(
        'Open failed',
        err instanceof Error ? err.message : 'Could not download attachment.'
      );
    } finally {
      activeDownloadsRef.current.delete(attachment.id);
      setDownloadProgressById((prev) => {
        if (!(attachment.id in prev)) return prev;
        const next = { ...prev };
        delete next[attachment.id];
        return next;
      });
    }
  };

  const handleStartRecording = async () => {
    if (
      isConversationBlocked ||
      startingRecordingRef.current ||
      isRecordingActiveRef.current ||
      sending ||
      voiceUploading ||
      recorderState.isRecording ||
      isCallActive ||
      !conversationId
    ) {
      return;
    }
    startingRecordingRef.current = true;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Permission required',
          'Please allow microphone access to record voice messages.'
        );
        return;
      }
      if (!startingRecordingRef.current || isCallActive) {
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      if (!startingRecordingRef.current || isCallActive) {
        await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
        return;
      }
      audioRecorder.record();
      isRecordingActiveRef.current = true;
    } catch (err) {
      isRecordingActiveRef.current = false;
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      Alert.alert(
        'Recording failed',
        err instanceof Error ? err.message : 'Could not start voice recording.'
      );
    } finally {
      startingRecordingRef.current = false;
    }
  };

  const handleCancelRecording = async () => {
    await stopAndCleanupRecorder();
  };

  const handleSendRecording = async () => {
    if (!conversationId || voiceUploading) return;
    const durationMs = Math.max(500, recorderState.durationMillis || 0);
    setVoiceUploading(true);
    setUploadProgress(0);
    let recordedUri: string | null = null;
    try {
      isRecordingActiveRef.current = false;
      await audioRecorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      const uri = audioRecorder.uri;
      if (!uri) {
        throw new Error('Voice recording file unavailable.');
      }
      recordedUri = uri;

      const plainBuffer = await readLocalFileAsArrayBuffer(uri);
      if (plainBuffer.byteLength <= 0) {
        throw new Error('Voice recording cannot be empty.');
      }
      if (plainBuffer.byteLength > 25 * 1024 * 1024) {
        throw new Error('Encrypted attachments are limited to 25 MB on mobile.');
      }

      const plainBytes = new Uint8Array(plainBuffer);
      const encryptedMedia = await encryptMediaBytes(plainBytes);
      const mediaDescriptor = {
        keyBase64: encryptedMedia.keyBase64,
        ivBase64: encryptedMedia.ivBase64,
        sha256Base64: encryptedMedia.sha256Base64,
        fileName: 'voice-message.m4a',
        mimeType: 'audio/mp4',
        byteSize: plainBytes.byteLength,
        durationMs,
        isVoice: true,
      };

      const uploaded = await uploadEncryptedMessageAttachment(
        conversationId,
        encryptedMedia.ciphertext,
        mediaDescriptor.fileName,
        setUploadProgress,
        mediaDescriptor.mimeType
      );

      let sent: Message;
      const clientMessageId = createClientMessageId();
      if (chat?.type === 'private') {
        const recipientUserId = chat.participant?.id;
        if (!recipientUserId) {
          throw new Error(
            'Recipient details unavailable for end-to-end encryption.'
          );
        }
        const encrypted = await encryptPrivateMediaMessage(
          recipientUserId,
          mediaDescriptor
        );
        sent = await sendMessage(conversationId, {
          content: '[Encrypted message]',
          messageType: 'file',
          replyToId: replyingTo?.id,
          attachmentToken: uploaded.attachmentToken,
          isEncrypted: true,
          encryptionVersion: 1,
          senderDeviceId: encrypted.senderDeviceId,
          encryptedEnvelopes: encrypted.envelopes,
          clientMessageId,
        });
      } else if (chat?.type === 'group') {
        const memberIds = await getGroupMemberIds(conversationId);
        const encrypted = await encryptGroupMediaMessage(
          conversationId,
          memberIds,
          mediaDescriptor
        );
        if (
          encrypted.distributionEnvelopes &&
          encrypted.distributionEnvelopes.length > 0
        ) {
          await sendMessage(conversationId, {
            content: '[Encrypted group key]',
            messageType: 'text',
            isEncrypted: true,
            encryptionVersion: 1,
            senderDeviceId: encrypted.senderDeviceId,
            encryptedEnvelopes: encrypted.distributionEnvelopes,
            clientMessageId: createClientMessageId(),
          });
        }
        sent = await sendMessage(conversationId, {
          content: '[Encrypted message]',
          messageType: 'file',
          replyToId: replyingTo?.id,
          attachmentToken: uploaded.attachmentToken,
          isEncrypted: true,
          encryptionVersion: 1,
          senderDeviceId: encrypted.senderDeviceId,
          encryptedEnvelopes: encrypted.envelopes,
          clientMessageId,
        });
      } else {
        throw new Error('Conversation type unavailable for E2EE voice message.');
      }

      if (sent.attachment?.id) {
        seedDecryptedAttachmentCache({
          attachmentId: sent.attachment.id,
          fileName: mediaDescriptor.fileName,
          mimeType: mediaDescriptor.mimeType,
          remoteUrl: sent.attachment.url,
          plainBytes,
        });
      }

      const decryptedSent = await decryptMessage(sent);
      deleteTempAudioFile(recordedUri);
      setReplyingTo(null);
      setMessages((prev) => {
        const next = mergeMessages(prev, [decryptedSent]);
        return next;
      });
      scrollToLatestMessage(true);
    } catch (err) {
      Alert.alert(
        'Voice message failed',
        err instanceof Error ? err.message : 'Could not send voice message.'
      );
    } finally {
      setVoiceUploading(false);
      setUploadProgress(0);
    }
  };

  // One send attempt for an optimistic message. Reuses the existing
  // E2EE + upload + sendMessage pipeline; retry contexts let a retry
  // skip work that already succeeded (media upload, group key
  // distribution) instead of duplicating it.
  const performSendAttempt = async (
    tempId: string,
    ctx: OptimisticRetryContext
  ): Promise<Message> => {
    const trimmed = ctx.text;
    const attachmentToSend = ctx.attachment;
    if (!conversationId) throw new Error('Conversation unavailable.');
    let sent: Message;
      if (attachmentToSend) {
      let mediaDescriptor = ctx.mediaDescriptor;
      if (!ctx.uploadedToken || !mediaDescriptor) {
        if (
          typeof attachmentToSend.byteSize === 'number' &&
          attachmentToSend.byteSize > 25 * 1024 * 1024
        ) {
          throw new Error('Encrypted attachments are limited to 25 MB on mobile.');
        }
        const plainBuffer = await readLocalFileAsArrayBuffer(
          attachmentToSend.uri
        );
        if (plainBuffer.byteLength > 25 * 1024 * 1024) {
          throw new Error('Encrypted attachments are limited to 25 MB on mobile.');
        }
        const plainBytes = new Uint8Array(plainBuffer);
        const encryptedMedia = await encryptMediaBytes(plainBytes);
        mediaDescriptor = {
          keyBase64: encryptedMedia.keyBase64,
          ivBase64: encryptedMedia.ivBase64,
          sha256Base64: encryptedMedia.sha256Base64,
          fileName: attachmentToSend.fileName,
          mimeType: attachmentToSend.mimeType,
          byteSize: attachmentToSend.byteSize || plainBuffer.byteLength,
        };
        const uploaded = await uploadEncryptedMessageAttachment(
          conversationId,
          encryptedMedia.ciphertext,
          attachmentToSend.fileName,
          (pct) => {
            setOptimisticProgress((prev) => ({ ...prev, [tempId]: pct }));
          },
          attachmentToSend.mimeType
        );
        ctx.uploadedToken = uploaded.attachmentToken;
        ctx.mediaDescriptor = mediaDescriptor;
        ctx.plainBytes = plainBytes;
      }
      if (!ctx.uploadedToken || !mediaDescriptor) {
        throw new Error('Media upload failed.');
      }
        const messageType: 'image' | 'file' = attachmentToSend.isImage
          ? 'image'
          : 'file';

        if (chat?.type === 'private') {
          const recipientUserId = chat.participant?.id;
          if (!recipientUserId) {
            throw new Error(
              'Recipient details unavailable for end-to-end encryption.'
            );
          }
          const encrypted = await encryptPrivateMediaMessage(
            recipientUserId,
            mediaDescriptor,
            trimmed || undefined
          );
          sent = await sendMessage(conversationId, {
            content: '[Encrypted message]',
            messageType,
            replyToId: ctx.replyToId,
            attachmentToken: ctx.uploadedToken,
            isEncrypted: true,
            encryptionVersion: 1,
            senderDeviceId: encrypted.senderDeviceId,
            encryptedEnvelopes: encrypted.envelopes,
            clientMessageId: ctx.clientMessageId,
          });
        } else if (chat?.type === 'group') {
          const memberIds = await getGroupMemberIds(conversationId);
          const encrypted = await encryptGroupMediaMessage(
            conversationId,
            memberIds,
            mediaDescriptor,
            trimmed || undefined
          );
          if (
            !ctx.distributionSent &&
            encrypted.distributionEnvelopes &&
            encrypted.distributionEnvelopes.length > 0
          ) {
            await sendMessage(conversationId, {
              content: '[Encrypted group key]',
              messageType: 'text',
              isEncrypted: true,
              encryptionVersion: 1,
              senderDeviceId: encrypted.senderDeviceId,
              encryptedEnvelopes: encrypted.distributionEnvelopes,
              clientMessageId: ctx.distributionClientMessageId,
            });
            ctx.distributionSent = true;
          }
          sent = await sendMessage(conversationId, {
            content: '[Encrypted message]',
            messageType,
            replyToId: ctx.replyToId,
            attachmentToken: ctx.uploadedToken,
            isEncrypted: true,
            encryptionVersion: 1,
            senderDeviceId: encrypted.senderDeviceId,
            encryptedEnvelopes: encrypted.envelopes,
            clientMessageId: ctx.clientMessageId,
          });
        } else {
          throw new Error('Conversation details unavailable for encryption.');
        }

        await cacheSentMediaPlaintext(
          sent.id,
          mediaDescriptor,
          trimmed || undefined
        );
        if (sent.attachment?.id && ctx.plainBytes) {
          seedDecryptedAttachmentCache({
            attachmentId: sent.attachment.id,
            fileName: mediaDescriptor.fileName,
            mimeType: mediaDescriptor.mimeType,
            remoteUrl: resolveAttachmentUrl(sent.attachment.url),
            plainBytes: ctx.plainBytes,
          });
          ctx.plainBytes = undefined;
        }
        sent = {
          ...sent,
          content: trimmed,
          e2eeMedia: mediaDescriptor,
          attachment: sent.attachment
            ? {
                ...sent.attachment,
                fileName: mediaDescriptor.fileName,
                mimeType: mediaDescriptor.mimeType,
                byteSize: mediaDescriptor.byteSize,
              }
            : null,
          decryptionError: null,
        };
      } else if (chat?.type === 'private') {
        const recipientUserId = chat.participant?.id;
        if (!recipientUserId) {
          throw new Error(
            'Recipient details unavailable for end-to-end encryption.'
          );
        }
        const encrypted = await encryptPrivateTextMessage(
          recipientUserId,
          trimmed,
          ctx.replyToId
        );
        sent = await sendMessage(conversationId, {
          content: '[Encrypted message]',
          messageType: 'text',
          replyToId: ctx.replyToId,
          isEncrypted: true,
          encryptionVersion: 1,
          senderDeviceId: encrypted.senderDeviceId,
          encryptedEnvelopes: encrypted.envelopes,
          clientMessageId: ctx.clientMessageId,
        });
        await cacheSentMessagePlaintext(sent.id, trimmed, ctx.replyToId);
        sent = { ...sent, content: trimmed, decryptionError: null };
      } else if (chat?.type === 'group') {
        const participants = await getConversationParticipants(conversationId);
        const memberIds = participants
          .map((p) => p.id)
          .filter((pid) => pid !== currentUserId);
        const encrypted = await encryptGroupTextMessage(
          conversationId,
          memberIds,
          trimmed,
          ctx.replyToId
        );
        if (
          encrypted.distributionEnvelopes &&
          encrypted.distributionEnvelopes.length > 0
        ) {
          await sendMessage(conversationId, {
            content: '[Encrypted group key]',
            messageType: 'text',
            isEncrypted: true,
            encryptionVersion: 1,
            senderDeviceId: encrypted.senderDeviceId,
            encryptedEnvelopes: encrypted.distributionEnvelopes,
            clientMessageId: ctx.distributionClientMessageId,
          });
        }
        sent = await sendMessage(conversationId, {
          content: '[Encrypted message]',
          messageType: 'text',
          replyToId: ctx.replyToId,
          isEncrypted: true,
          encryptionVersion: 1,
          senderDeviceId: encrypted.senderDeviceId,
          encryptedEnvelopes: encrypted.envelopes,
          clientMessageId: ctx.clientMessageId,
        });
        await cacheSentMessagePlaintext(sent.id, trimmed, ctx.replyToId);
        sent = { ...sent, content: trimmed, decryptionError: null };
      } else {
        throw new Error('Conversation details unavailable for encryption.');
      }
      return sent;
  };

  // Replace the optimistic temp with the confirmed server message
  // (and drop the temp even if the socket echo already inserted the
  // real one — mergeMessages dedupes by server id).
  const reconcileOptimisticMessage = (tempId: string, sent: Message) => {
    cleanupOptimistic(tempId);
    setMessages((prev) => {
      const withoutTemp = prev.filter((m) => m.id !== tempId);
      const next = mergeMessages(withoutTemp, [sent]);
      return next;
    });
  };

  const handleRetryOptimistic = async (tempId: string) => {
    const ctx = retryContextsRef.current.get(tempId);
    if (!ctx || sending) return;
    clearOptimisticFailed(tempId);
    setSending(true);
    try {
      const sent = await performSendAttempt(tempId, ctx);
      reconcileOptimisticMessage(tempId, sent);
    } catch {
      markOptimisticFailed(tempId);
    } finally {
      setSending(false);
    }
  };

  const handleSend = async () => {
    if (isConversationBlocked) return;
    const trimmed = draft.trim();
    const attachmentToSend = pendingAttachment;
    if ((!trimmed && !attachmentToSend) || !conversationId || sending) return;

    if (editingMessage) {
      setSending(true);
      try {
        if (!trimmed) {
          throw new Error('Edited message cannot be empty.');
        }
        const updated = await editMessage(editingMessage.id, trimmed);
        setEditingMessage(null);
        setMessages((prev) => {
          const next = prev.map((m) =>
            m.id === updated.id ? { ...m, ...updated, content: updated.content || trimmed } : m
          );
          return next;
        });
      } catch (err) {
        Alert.alert(
          'Message failed',
          err instanceof Error ? err.message : 'Could not send message.'
        );
      } finally {
        setSending(false);
      }
      return;
    }

    const tempId = `${OPTIMISTIC_ID_PREFIX}${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 10)}`;
    const ctx: OptimisticRetryContext = {
      text: trimmed,
      attachment: attachmentToSend,
      replyToId: replyingTo?.id,
      clientMessageId: createClientMessageId(),
      distributionClientMessageId: createClientMessageId(),
    };
    retryContextsRef.current.set(tempId, ctx);

    const nowIso = new Date().toISOString();
    const optimisticMessage: Message = {
      id: tempId,
      clientKey: tempId,
      clientMessageId: ctx.clientMessageId,
      conversationId,
      senderId: currentUserId,
      replyToId: ctx.replyToId ?? null,
      replyTo: replyingTo
        ? {
            id: replyingTo.id,
            senderId: replyingTo.senderId,
            senderName: resolveSenderName(replyingTo.senderId),
            messageType: replyingTo.messageType,
            content: replyingTo.content,
            isEncrypted: replyingTo.isEncrypted,
            attachment: replyingTo.attachment
              ? {
                  id: replyingTo.attachment.id,
                  fileName: replyingTo.attachment.fileName,
                  mimeType: replyingTo.attachment.mimeType,
                  byteSize: replyingTo.attachment.byteSize,
                }
              : null,
            voice: replyingTo.voice
              ? {
                  id: replyingTo.voice.id,
                  durationMs: replyingTo.voice.durationMs,
                  mimeType: replyingTo.voice.mimeType,
                }
              : null,
            deletedAt: replyingTo.deletedAt,
            isUnavailable: Boolean(replyingTo.deletedAt),
          }
        : null,
      content: trimmed,
      messageType: attachmentToSend
        ? attachmentToSend.isImage
          ? 'image'
          : 'file'
        : 'text',
      isEncrypted: false,
      encryptionVersion: null,
      senderDeviceId: null,
      encryptedEnvelopes: null,
      decryptionError: null,
      e2eeMedia: null,
      reactions: [],
      isPinned: false,
      isStarred: false,
      isForwarded: false,
      sharedStatus: null,
      attachment: attachmentToSend
        ? {
            id: tempId,
            fileName: attachmentToSend.fileName,
            mimeType: attachmentToSend.mimeType,
            byteSize: attachmentToSend.byteSize,
            url: attachmentToSend.uri,
          }
        : null,
      voice: null,
      status: 'sending',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    setMessages((prev) => mergeMessages(prev, [optimisticMessage]));
    // Sending always reveals the new message at the bottom, even if
    // the user had scrolled up to read history.
    scrollToLatestMessage(true);
    setDraft('');
    setPendingAttachment(null);
    setReplyingTo(null);
    setUploadProgress(0);
    emitTyping(conversationId, false);

    setSending(true);
    try {
      const sent = await performSendAttempt(tempId, ctx);
      reconcileOptimisticMessage(tempId, sent);
    } catch {
      markOptimisticFailed(tempId);
    } finally {
      setSending(false);
    }
  };

  const handleReactToMessage = useCallback(
    (msg: Message, emoji: string) => {
      if (msg.deletedAt || isOptimisticMessageId(msg.id)) return;
      const id = msg.id;
      const seq = (reactionSeqRef.current.get(id) ?? 0) + 1;
      reactionSeqRef.current.set(id, seq);

      const pendingCount = (reactionPendingRef.current.get(id) ?? 0) + 1;
      reactionPendingRef.current.set(id, pendingCount);

      if (pendingCount === 1) {
        reactionBaseRef.current.set(id, msg.reactions ?? []);
      }

      // Immediate optimistic update (single reaction per user matching server).
      setMessages((prev) =>
        prev.map((m) =>
          m.id === id
            ? {
                ...m,
                reactions: applyOptimisticReaction(
                  m.reactions,
                  emoji,
                  currentUserId
                ),
              }
            : m
        )
      );

      const prior = reactionChainRef.current.get(id) ?? Promise.resolve();
      const run = prior.then(async () => {
        try {
          const res = await toggleMessageReaction(id, emoji);
          reactionBaseRef.current.set(id, res.reactions);
          if (reactionSeqRef.current.get(id) === seq) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === id ? { ...m, reactions: res.reactions } : m
              )
            );
          }
        } catch (err) {
          if (reactionSeqRef.current.get(id) === seq) {
            const base = reactionBaseRef.current.get(id) ?? [];
            setMessages((prev) =>
              prev.map((m) => (m.id === id ? { ...m, reactions: base } : m))
            );
            Alert.alert(
              'Reaction failed',
              err instanceof Error ? err.message : 'Could not update reaction.'
            );
          }
        } finally {
          const remaining = (reactionPendingRef.current.get(id) ?? 1) - 1;
          if (remaining <= 0) {
            reactionPendingRef.current.delete(id);
            reactionBaseRef.current.delete(id);
          } else {
            reactionPendingRef.current.set(id, remaining);
          }
          if (reactionChainRef.current.get(id) === run) {
            reactionChainRef.current.delete(id);
          }
        }
      });
      reactionChainRef.current.set(id, run);
    },
    [currentUserId]
  );

  const handleTogglePinAction = (msg: Message) => {
    void pinMessage(msg.id, !msg.isPinned)
      .then((updated) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id ? { ...m, isPinned: updated.isPinned ?? !msg.isPinned } : m
          )
        );
      })
      .catch(() => {});
  };

  const handleForwardAction = (msg: Message) => {
    setForwardTarget(msg);
    setForwardSelectedIds([]);
    void listConversations({ page: 1, limit: 25 })
      .then((res) => setForwardChats(res.items))
      .catch(() => {});
  };

  const handleToggleStarAction = (msg: Message) => {
    const op = msg.isStarred ? unstarMessage(msg.id) : starMessage(msg.id);
    void op
      .then(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msg.id ? { ...m, isStarred: !msg.isStarred } : m
          )
        );
      })
      .catch(() => {});
  };

  const handleEditAction = (msg: Message) => {
    setReplyingTo(null);
    setPendingAttachment(null);
    setEditingMessage(msg);
    setDraft(msg.content);
  };

  const handleDeleteAction = (msg: Message) => {
    void deleteMessage(msg.id)
      .then((deleted) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === deleted.id ? deleted : m))
        );
      })
      .catch(() => {});
  };

  const handleMessageLongPress = (msg: Message) => {
    if (msg.deletedAt) return;
    if (isOptimisticMessageId(msg.id)) {
      if (failedOptimisticRef.current.has(msg.id)) {
        void handleRetryOptimistic(msg.id);
      }
      return;
    }
    setActionMenuTarget(msg);
  };

  const handleOpenImagePreview = useCallback(
    (
      attachment: NonNullable<Message['attachment']>,
      e2eeMedia?: Message['e2eeMedia'],
      localUri?: string | null
    ) => {
      setImagePreview({ attachment, e2eeMedia, localUri });
    },
    []
  );

  const handleCloseImagePreview = useCallback(() => {
    setImagePreview(null);
  }, []);

  const isConversationBlocked =
    chat?.type === 'private' &&
    (chat.relationshipStatus === 'blocked' ||
      chat.requestStatus === 'rejected' ||
      Boolean(chat.blockedBy) ||
      Boolean(peerProfile?.isBlocked));

  const isPendingIncoming =
    !isConversationBlocked &&
    chat?.type === 'private' &&
    chat.requestStatus === 'pending' &&
    chat.requestInitiatorId !== currentUserId;

  const canStartPrivateCall =
    chat?.type === 'private' &&
    !chat.blockedBy &&
    chat.relationshipStatus !== 'blocked' &&
    chat.requestStatus !== 'pending' &&
    chat.requestStatus !== 'rejected';

  const canStartCall = canStartPrivateCall || chat?.type === 'group';
  const activeGroupCall =
    chat?.type === 'group' ? activeGroupCallsByConversation[chat.id] : undefined;
  const anyCallBusy = callState !== 'idle' || groupCallUiState !== 'idle';

  const handleStartCall = (type: 'audio' | 'video') => {
    if (!chat || !canStartCall || anyCallBusy) return;
    if (chat.type === 'group') {
      void startGroupCall(chat.id, type);
      return;
    }
    void startCall({
      conversationId: chat.id,
      callType: type,
      peer: {
        id: chat.participant?.id ?? chat.id,
        name: chat.name,
        username: chat.username || null,
        avatarUrl: chat.avatar ?? chat.participant?.avatarUrl ?? null,
      },
    });
  };

  const navigateToUserProfile = (target: {
    id: string;
    username?: string | null;
    name?: string | null;
    avatarUrl?: string | null;
  }) => {
    if (!target.id) return;
    router.navigate({
      pathname: '/',
      params: {
        homeTab: 'profile',
        viewUserId: target.id,
        viewUsername: target.username ?? '',
        viewName: target.name ?? '',
        viewAvatarUrl: target.avatarUrl ?? '',
        viewUserAt: String(Date.now()),
      },
    } as never);
  };

  const handleOpenProfile = async () => {
    if (!chat) return;
    if (chat.type === 'private') {
      if (isConversationBlocked) return;
      const directPeerId = peerProfile?.id ?? chat.participant?.id;
      if (directPeerId) {
        navigateToUserProfile({
          id: directPeerId,
          username:
            peerProfile?.username || chat.participant?.username || chat.username,
          name: peerProfile?.name || chat.participant?.name || chat.name,
          avatarUrl:
            peerProfile?.avatarUrl ??
            chat.participant?.avatarUrl ??
            chat.avatar,
        });
        return;
      }
      const handle = chat.participant?.username || chat.username;
      if (!handle) return;
      try {
        const user = await getPublicUser(handle);
        setPeerProfile(user);
        navigateToUserProfile(user);
      } catch {
        // Offline with no peer id cached yet; do not open an action modal.
      }
      return;
    }

    setProfileModalOpen(true);
    setProfileLoading(true);
    try {
      const members = await getConversationParticipants(chat.id);
      setGroupParticipants(members);
    } catch {
      // Fall back to cached group info if offline
    } finally {
      setProfileLoading(false);
    }
  };

  const handleOpenChatOptions = () => {
    if (optionsBtnRef.current) {
      optionsBtnRef.current.measureInWindow((x, y, width, height) => {
        setChatOptionsAnchor({ x, y, width, height });
        setChatOptionsOpen(true);
      });
      return;
    }
    setChatOptionsAnchor(null);
    setChatOptionsOpen(true);
  };

  // Backend permissions: private chats — any participant; groups — only
  // admins (backend enforces with 403 ADMIN_REQUIRED; mirrored here via
  // the conversation's currentUserRole so non-admins cannot even submit).
  const currentDisappearingTtl = chat?.disappearingTtlSeconds ?? null;
  const canChangeDisappearing =
    !chat || chat.type === 'private' || chat.currentUserRole === 'admin';
  const isCustomDisappearingActive =
    currentDisappearingTtl !== null &&
    !DISAPPEARING_PRESETS.some(
      (preset) => preset.ttlSeconds === currentDisappearingTtl
    );
  const parsedCustomTtl = Number(customTtlValue.trim());
  const customTtlSeconds =
    customTtlValue.trim() !== '' &&
    Number.isFinite(parsedCustomTtl) &&
    parsedCustomTtl > 0
      ? Math.round(parsedCustomTtl * customTtlUnit)
      : null;
  const isCustomTtlValid =
    customTtlSeconds !== null &&
    customTtlSeconds >= DISAPPEARING_MIN_SECONDS &&
    customTtlSeconds <= DISAPPEARING_MAX_SECONDS;

  const handleSetDisappearing = async (ttlSeconds: number | null) => {
    if (!chat || disappearingBusy || !canChangeDisappearing) return;
    setDisappearingBusy(true);
    try {
      const data = await setConversationDisappearing(chat.id, ttlSeconds);
      // UI updates only from the successful backend response. The
      // conversation:disappearing_updated socket event applies the same
      // authoritative value for other devices/participants.
      setChat((prev) =>
        prev
          ? { ...prev, disappearingTtlSeconds: data.disappearingTtlSeconds }
          : prev
      );
      setDisappearingOpen(false);
      setCustomTtlOpen(false);
    } catch (err) {
      Alert.alert(
        'Disappearing messages',
        err instanceof Error
          ? err.message
          : 'Could not update disappearing messages.'
      );
    } finally {
      setDisappearingBusy(false);
    }
  };

  const handleToggleBlock = async () => {
    if (!chat || chat.type !== 'private' || blockBusy) return;
    const targetId = peerProfile?.id ?? chat.participant?.id;
    if (!targetId) return;
    const isBlocked = Boolean(peerProfile?.blockedByMe ?? (chat.blockedBy === currentUserId));
    setBlockBusy(true);
    try {
      if (isBlocked) {
        await unblockUser(targetId);
      } else {
        await blockUser(targetId);
      }
      setPeerProfile((prev) =>
        prev ? { ...prev, blockedByMe: !isBlocked, isBlocked: !isBlocked } : prev
      );
      setChat((prev) =>
        prev
          ? {
              ...prev,
              blockedBy: !isBlocked ? currentUserId : null,
              relationshipStatus: !isBlocked ? 'blocked' : 'accepted',
            }
          : prev
      );
    } catch (err) {
      Alert.alert(
        'Action failed',
        err instanceof Error ? err.message : 'Could not update block status.'
      );
    } finally {
      setBlockBusy(false);
    }
  };

  // Stable forwards for the memoized message bubbles: the plain
  // (non-memoized) handlers are forwarded through refs so bubble
  // props stay stable across renders (upload progress ticks, typing
  // state, socket updates must not re-render the whole list).
  const handleOpenAttachmentRef = useRef(handleOpenAttachment);
  useEffect(() => {
    handleOpenAttachmentRef.current = handleOpenAttachment;
  });
  const handleOpenAttachmentStable = useCallback(
    (attachment: NonNullable<Message['attachment']>, e2eeMedia?: Message['e2eeMedia']) =>
      handleOpenAttachmentRef.current(attachment, e2eeMedia),
    []
  );
  const handleRetryOptimisticRef = useRef(handleRetryOptimistic);
  useEffect(() => {
    handleRetryOptimisticRef.current = handleRetryOptimistic;
  });
  const handleRetryOptimisticStable = useCallback(
    (tempId: string) => handleRetryOptimisticRef.current(tempId),
    []
  );
  const handleMessageLongPressRef = useRef(handleMessageLongPress);
  useEffect(() => {
    handleMessageLongPressRef.current = handleMessageLongPress;
  });
  const handleMessageLongPressStable = useCallback(
    (msg: Message) => handleMessageLongPressRef.current(msg),
    []
  );

  const loadOlderMessages = useCallback(async (): Promise<boolean> => {
    if (
      !conversationId ||
      loadingOlderRef.current ||
      !hasOlderRef.current
    ) {
      return false;
    }
    const generation = loadGenerationRef.current;
    const nextPage = olderPageRef.current + 1;
    const cursor = olderCursorRef.current;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const res = await getMessages(
        conversationId,
        cursor
          ? { limit: MESSAGE_PAGE_SIZE, before: cursor }
          : { page: nextPage, limit: MESSAGE_PAGE_SIZE }
      );
      // Progressive prepend: merge older items as they decrypt.
      const decrypted = (
        await decryptMessages(res.items, (m) => {
          if (generation !== loadGenerationRef.current || m.isKeyDistribution)
            return;
          setMessages((prev) => mergeMessages(prev, [m]));
        })
      ).filter((m) => !m.isKeyDistribution);
      // Conversation switched (or a fresh initial load restarted)
      // while this page was in flight: discard the stale response.
      if (generation !== loadGenerationRef.current) return false;
      olderPageRef.current = nextPage;
      olderCursorRef.current = res.pagination?.nextCursor ?? null;
      hasOlderRef.current =
        decrypted.length > 0 &&
        (res.pagination?.hasMore ??
          (res.pagination?.totalPages
            ? res.pagination.totalPages > nextPage
            : res.items.length >= MESSAGE_PAGE_SIZE));
      if (decrypted.length > 0) {
        // Prepend-only union merge; maintainVisibleContentPosition on
        // the list keeps the reading position stable. Not written to
        // the disk cache (it stores the latest window only).
        setMessages((prev) => mergeMessages(prev, decrypted));
      }
      return decrypted.length > 0;
    } catch {
      // Keep hasOlderRef set so a later scroll-up can retry this page.
      return false;
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [conversationId, decryptMessages]);

  const triggerMessageHighlight = useCallback((messageId: string) => {
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    setHighlightedMessageId(messageId);
    highlightTimerRef.current = setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedMessageId((cur) => (cur === messageId ? null : cur));
    }, 1600);
  }, []);

  const scrollToMessageIndex = useCallback(
    (index: number, targetId: string) => {
      isNearBottomRef.current = false;
      programmaticScrollUntilRef.current = Date.now() + 1200;
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.4,
        });
      });
      triggerMessageHighlight(targetId);
    },
    [triggerMessageHighlight]
  );

  const handlePressReplyPreview = useCallback(
    (targetId: string) => {
      if (!targetId) return;
      const currentList = messagesRef.current;
      const existingIndex = currentList.findIndex((m) => m.id === targetId);
      if (existingIndex >= 0) {
        if (currentList[existingIndex]?.deletedAt) {
          Alert.alert('Reply', 'Original message unavailable');
          return;
        }
        scrollToMessageIndex(currentList.length - 1 - existingIndex, targetId);
        return;
      }

      if (!hasOlderRef.current) {
        Alert.alert('Reply', 'Original message unavailable');
        return;
      }

      const startGen = loadGenerationRef.current;
      void (async () => {
        let attempts = 0;
        let foundIdx = -1;
        while (
          attempts < 12 &&
          hasOlderRef.current &&
          loadGenerationRef.current === startGen
        ) {
          attempts += 1;
          const loaded = await loadOlderMessages();
          if (loadGenerationRef.current !== startGen || !loaded) break;
          foundIdx = messagesRef.current.findIndex((m) => m.id === targetId);
          if (foundIdx >= 0) break;
        }
        if (foundIdx >= 0) {
          if (messagesRef.current[foundIdx]?.deletedAt) {
            Alert.alert('Reply', 'Original message unavailable');
            return;
          }
          setTimeout(() => {
            if (loadGenerationRef.current !== startGen) return;
            const liveIdx = messagesRef.current.findIndex((m) => m.id === targetId);
            if (liveIdx >= 0) {
              scrollToMessageIndex(
                messagesRef.current.length - 1 - liveIdx,
                targetId
              );
            }
          }, 80);
        } else {
          Alert.alert('Reply', 'Original message unavailable');
        }
      })();
    },
    [loadOlderMessages, scrollToMessageIndex]
  );

  const handlePressReplyPreviewRef = useRef(handlePressReplyPreview);
  useEffect(() => {
    handlePressReplyPreviewRef.current = handlePressReplyPreview;
  });
  const handlePressReplyPreviewStable = useCallback(
    (targetId: string) => handlePressReplyPreviewRef.current(targetId),
    []
  );

  const handleReactToMessageRef = useRef(handleReactToMessage);
  useEffect(() => {
    handleReactToMessageRef.current = handleReactToMessage;
  });
  const handleReactToMessageStable = useCallback(
    (msg: Message, emoji: string) => handleReactToMessageRef.current(msg, emoji),
    []
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      // Inverted FlatList: offset 0 is the newest message (bottom).
      // Ignore near-bottom updates during our own programmatic scroll.
      const { isNearBottom, shouldLoadOlder } = computeInvertedScrollState({
        contentOffsetY: contentOffset.y,
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
        updateNearBottom: Date.now() >= programmaticScrollUntilRef.current,
      });
      if (typeof isNearBottom === 'boolean') {
        isNearBottomRef.current = isNearBottom;
      }
      if (shouldLoadOlder) {
        void loadOlderMessages();
      }
    },
    [loadOlderMessages]
  );

  const renderMessageItem = useCallback(
    ({ item }: { item: Message }) => {
      const replyOriginal = item.replyToId
        ? messagesById.get(item.replyToId) ?? null
        : null;
      const replySenderName = item.replyToId
        ? resolveSenderName(
            replyOriginal?.senderId ?? item.replyTo?.senderId,
            item.replyTo?.senderName
          )
        : undefined;
      const attachmentId = item.attachment?.id;
      const dlProgress = attachmentId ? downloadProgressById[attachmentId] : undefined;
      return (
        <MessageBubble
          item={item}
          theme={theme}
          isMine={item.senderId === currentUserId}
          replyOriginal={replyOriginal}
          replySenderName={replySenderName}
          isHighlighted={highlightedMessageId === item.id}
          optimisticPercent={optimisticProgress[item.id]}
          isOptimisticFailed={failedOptimisticIds.has(item.id)}
          isDownloading={typeof dlProgress === 'number'}
          downloadProgress={dlProgress}
          isDownloaded={attachmentId ? Boolean(downloadedIds[attachmentId]) : false}
          authToken={getApiAccessToken()}
          onLongPress={handleMessageLongPressStable}
          onPressReply={handlePressReplyPreviewStable}
          onPressReaction={handleReactToMessageStable}
          onOpenAttachment={handleOpenAttachmentStable}
          onPressImage={handleOpenImagePreview}
          onRetryOptimistic={handleRetryOptimisticStable}
        />
      );
    },
    [
      theme,
      currentUserId,
      messagesById,
      resolveSenderName,
      highlightedMessageId,
      optimisticProgress,
      failedOptimisticIds,
      downloadProgressById,
      downloadedIds,
      handleMessageLongPressStable,
      handlePressReplyPreviewStable,
      handleReactToMessageStable,
      handleOpenAttachmentStable,
      handleRetryOptimisticStable,
      handleOpenImagePreview,
    ]
  );

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background }]}
      edges={['top', 'bottom']}>
      <View
        style={[
          styles.header,
          { backgroundColor: theme.card, borderBottomColor: theme.border },
        ]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          hitSlop={8}
          style={styles.backBtn}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
            size={22}
            tintColor={theme.text}
          />
        </Pressable>
        {chat ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`View ${chat.name} profile`}
            onPress={() => void handleOpenProfile()}
            style={({ pressed }) => [styles.headerMeta, pressed && { opacity: 0.75 }]}>
            <AvatarBadge
              uri={chat.avatar ?? chat.participant?.avatarUrl ?? null}
              name={chat.name}
              size={38}
              online={chat.type === 'private' && chat.online}
              isGroup={chat.type === 'group'}
            />
            <View style={styles.headerTitles}>
              <Text numberOfLines={1} style={[styles.headerName, { color: theme.text }]}>
                {chat.name}
              </Text>
              <Text numberOfLines={1} style={[styles.headerSub, { color: theme.textSecondary }]}>
                {typingName
                  ? `${typingName}…`
                  : chat.type === 'group'
                    ? `${chat.memberCount} members`
                    : chat.online
                      ? 'Online'
                      : `@${chat.username}`}
              </Text>
            </View>
          </Pressable>
        ) : (
          <Text style={[styles.headerName, { color: theme.text }]}>Chat</Text>
        )}
        {chat ? (
          <View style={styles.headerCallActions}>
            {canStartCall ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start audio call"
                  disabled={anyCallBusy}
                  onPress={() => handleStartCall('audio')}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.callIconBtn,
                    { backgroundColor: theme.background },
                    anyCallBusy && styles.callIconBtnDisabled,
                    pressed && { opacity: 0.7 },
                  ]}>
                  <SymbolView
                    name={{ ios: 'phone.fill', android: 'call', web: 'call' }}
                    size={18}
                    tintColor={theme.text}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Start video call"
                  disabled={anyCallBusy}
                  onPress={() => handleStartCall('video')}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.callIconBtn,
                    { backgroundColor: theme.background },
                    anyCallBusy && styles.callIconBtnDisabled,
                    pressed && { opacity: 0.7 },
                  ]}>
                  <SymbolView
                    name={{ ios: 'video.fill', android: 'videocam', web: 'videocam' }}
                    size={18}
                    tintColor={theme.text}
                  />
                </Pressable>
              </>
            ) : null}
            <View
              ref={(node) => {
                optionsBtnRef.current = node;
              }}
              collapsable={false}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Conversation options"
                onPress={handleOpenChatOptions}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.callIconBtn,
                  { backgroundColor: theme.background },
                  pressed && { opacity: 0.7 },
                ]}>
                <EllipsisVertical
                  size={19}
                  color={theme.text}
                  strokeWidth={2.2}
                />
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      {activeGroupCall && groupCallUiState === 'idle' ? (
        <View
          style={[
            styles.requestBanner,
            { backgroundColor: theme.brandSoft, borderBottomColor: theme.border },
          ]}>
          <View style={styles.groupCallBannerRow}>
            <Text style={[styles.requestText, { color: theme.text, flex: 1 }]}>
              Group {activeGroupCall.callType} call active ({activeGroupCall.participantCount}{' '}
              {activeGroupCall.participantCount === 1 ? 'participant' : 'participants'})
            </Text>
            <Pressable
              onPress={() => void joinGroupCall({ callId: activeGroupCall.id })}
              style={[styles.reqBtn, { backgroundColor: theme.primary }]}>
              <Text style={[styles.reqBtnText, { color: theme.primaryForeground }]}>Join</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <OfflineBanner visible={isOffline} />

      {chat?.type === 'private' && identityAlerts.length > 0 ? (
        <Pressable
          onPress={() => router.push('/settings/encryption')}
          style={[
            styles.offlineBanner,
            {
              backgroundColor: '#FFF3CD',
              borderBottomColor: '#FFE082',
            },
          ]}>
          <Text style={{ color: '#664D03', fontSize: 12, fontWeight: '600', flex: 1 }}>
            Security notice: {chat.participant?.name || 'Contact'}&apos;s encryption key changed on {identityAlerts.length} device(s). Tap to verify safety number.
          </Text>
        </Pressable>
      ) : null}

      {isPendingIncoming && chat ? (
        <View
          style={[
            styles.requestBanner,
            { backgroundColor: theme.brandSoft, borderBottomColor: theme.border },
          ]}>
          <Text style={[styles.requestText, { color: theme.text }]}>
            {chat.name} wants to send you a message.
          </Text>
          <View style={styles.requestActions}>
            <Pressable
              onPress={() =>
                void acceptMessageRequest(chat.id).then((updated) => {
                  setChat(updated);
                  void retryFailedEncryptedMessages(messagesRef.current);
                })
              }
              style={[styles.reqBtn, { backgroundColor: theme.primary }]}>
              <Text style={[styles.reqBtnText, { color: theme.primaryForeground }]}>Accept</Text>
            </Pressable>
            <Pressable
              onPress={() =>
                void rejectMessageRequest(chat.id).then(() => router.back())
              }
              style={[styles.reqBtn, { backgroundColor: theme.card }]}>
              <Text style={[styles.reqBtnText, { color: theme.error }]}>Decline</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={styles.flex}
        behavior="padding"
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}>
        {error && messages.length === 0 ? (
          <View style={styles.centered}>
            <Text style={[styles.errorText, { color: theme.error }]}>{error}</Text>
            <Pressable
              onPress={() => void loadChatAndMessages({ force: true })}
              style={[styles.retryBtn, { borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            inverted
            style={styles.flex}
            data={invertedMessages}
            keyExtractor={messageKeyExtractor}
            contentContainerStyle={styles.msgList}
            initialNumToRender={MESSAGE_PAGE_SIZE}
            windowSize={7}
            maxToRenderPerBatch={6}
            onScroll={handleScroll}
            onScrollToIndexFailed={(info) => {
              const offset = info.averageItemLength * info.index;
              isNearBottomRef.current = false;
              programmaticScrollUntilRef.current = Date.now() + 900;
              listRef.current?.scrollToOffset({ offset, animated: false });
              setTimeout(() => {
                listRef.current?.scrollToIndex({
                  index: info.index,
                  animated: true,
                  viewPosition: 0.4,
                });
              }, 100);
            }}
            scrollEventThrottle={16}
            maintainVisibleContentPosition={{
              minIndexForVisible: 0,
              autoscrollToTopThreshold: INVERTED_NEAR_BOTTOM_THRESHOLD,
            }}
            ListFooterComponent={
              loadingOlder ? (
                <View style={styles.olderLoading}>
                  <ActivityIndicator size="small" color={theme.primary} />
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <View style={styles.emptyInverted}>
                {loading ? (
                  <ChatDetailSkeleton />
                ) : (
                  <View style={styles.centered}>
                    <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                      No messages yet. Say hello!
                    </Text>
                  </View>
                )}
              </View>
            }
            renderItem={renderMessageItem}
          />
        )}

        {editingMessage ? (
          <View
            style={[
              styles.replyBar,
              { backgroundColor: theme.backgroundElement, borderTopColor: theme.border },
            ]}>
            <Text numberOfLines={1} style={[styles.replyText, { color: theme.primaryRing }]}>
              Editing: {editingMessage.content}
            </Text>
            <Pressable
              onPress={() => {
                setEditingMessage(null);
                setDraft('');
              }}
              hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={16}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>
        ) : replyingTo ? (
          (() => {
            const replyPreview = resolveReplyContext({
              replyToId: replyingTo.id,
              localOriginal: replyingTo,
              serverPreview: null,
              resolveSenderName,
            });
            return (
              <View
                style={[
                  styles.replyBar,
                  { backgroundColor: theme.backgroundElement, borderTopColor: theme.border },
                ]}>
                <View
                  style={[
                    styles.replyBarAccent,
                    { backgroundColor: theme.primaryRing },
                  ]}
                />
                <View style={styles.replyBarContent}>
                  <Text
                    numberOfLines={1}
                    style={[styles.replyBarSender, { color: theme.primaryRing }]}>
                    Replying to {replyPreview.senderName}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.replyText, { color: theme.textSecondary }]}>
                    {replyPreview.previewText}
                  </Text>
                </View>
                <Pressable onPress={() => setReplyingTo(null)} hitSlop={8}>
                  <SymbolView
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    size={16}
                    tintColor={theme.textSecondary}
                  />
                </Pressable>
              </View>
            );
          })()
        ) : null}

        {pendingAttachment ? (() => {
          const previewMeta = classifyAttachment(
            pendingAttachment.mimeType,
            pendingAttachment.fileName
          );
          return (
            <View
              style={[
                styles.attachmentPreviewBar,
                { backgroundColor: theme.backgroundElement, borderTopColor: theme.border },
              ]}>
              {pendingAttachment.isImage ? (
                <Image
                  source={{ uri: pendingAttachment.uri }}
                  style={styles.previewThumb}
                  contentFit="cover"
                />
              ) : (
                <AttachmentTypeBadge meta={previewMeta} isDark={isDark} size={42} />
              )}
              <View style={styles.previewMeta}>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={[styles.fileName, { color: theme.text }]}>
                  {pendingAttachment.fileName}
                </Text>
                <Text numberOfLines={1} style={[styles.fileSub, { color: theme.textSecondary }]}>
                  {previewMeta.typeLabel}
                  {pendingAttachment.byteSize > 0
                    ? ` · ${formatAttachmentBytes(pendingAttachment.byteSize)}`
                    : ''}
                </Text>
                {sending && uploadProgress > 0 ? (
                  <View style={[styles.progressTrack, { backgroundColor: theme.card }]}>
                    <View
                      style={[
                        styles.progressFill,
                        { width: `${uploadProgress}%`, backgroundColor: theme.primary },
                      ]}
                    />
                  </View>
                ) : null}
              </View>
              <Pressable
                disabled={sending}
                onPress={() => setPendingAttachment(null)}
                hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={18}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>
          );
        })() : null}

        {(recorderState.isRecording || voiceUploading) && !isConversationBlocked ? (
          <View
            style={[
              styles.composer,
              { backgroundColor: theme.card, borderTopColor: theme.border },
            ]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel voice recording"
              hitSlop={6}
              disabled={voiceUploading}
              onPress={() => void handleCancelRecording()}
              style={[
                styles.attachBtn,
                { backgroundColor: theme.backgroundElement, borderColor: theme.border },
              ]}>
              <SymbolView
                name={{ ios: 'trash.fill', android: 'delete', web: 'delete' }}
                size={18}
                tintColor={theme.error}
              />
            </Pressable>

            <View style={styles.recordingStatusBox}>
              <View style={styles.recordingDot} />
              <Text style={[styles.recordingText, { color: theme.text }]}>
                {voiceUploading
                  ? `Uploading… ${uploadProgress}%`
                  : `Recording ${formatDurationMs(recorderState.durationMillis)}`}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send voice message"
              hitSlop={6}
              disabled={voiceUploading}
              onPress={() => void handleSendRecording()}
              style={({ pressed }) => [
                styles.sendBtn,
                {
                  backgroundColor: theme.primary,
                  opacity: voiceUploading ? 0.5 : pressed ? 0.85 : 1,
                },
              ]}>
              {voiceUploading ? (
                <ActivityIndicator color={theme.primaryForeground} size="small" />
              ) : (
                <SymbolView
                  name={{ ios: 'arrow.up', android: 'send', web: 'send' }}
                  size={18}
                  tintColor={theme.primaryForeground}
                />
              )}
            </Pressable>
          </View>
        ) : (
          <View
            style={[
              styles.composer,
              { backgroundColor: theme.card, borderTopColor: theme.border },
            ]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add attachment"
              hitSlop={6}
              disabled={sending || isConversationBlocked}
              onPress={handleAttachPress}
              style={({ pressed }) => [
                styles.attachBtn,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  opacity:
                    sending || isConversationBlocked ? 0.45 : pressed ? 0.8 : 1,
                },
              ]}>
              <SymbolView
                name={{ ios: 'plus', android: 'add', web: 'add' }}
                size={20}
                tintColor={theme.text}
              />
            </Pressable>
            <TextInput
              value={isConversationBlocked ? '' : draft}
              onChangeText={handleDraftChange}
              editable={!isConversationBlocked}
              placeholder={
                isConversationBlocked
                  ? "You can't message this user because one of you has blocked the other."
                  : pendingAttachment
                    ? 'Add a caption (optional)...'
                    : 'Message...'
              }
              placeholderTextColor={theme.textSecondary}
              multiline
              style={[
                styles.composerInput,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                  opacity: isConversationBlocked ? 0.75 : 1,
                },
              ]}
            />
            {draft.trim() || pendingAttachment || editingMessage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send message"
                hitSlop={6}
                disabled={
                  isConversationBlocked ||
                  (!draft.trim() && !pendingAttachment) ||
                  sending
                }
                onPress={() => void handleSend()}
                style={({ pressed }) => [
                  styles.sendBtn,
                  {
                    backgroundColor: theme.primary,
                    opacity:
                      isConversationBlocked ||
                      (!draft.trim() && !pendingAttachment) ||
                      sending
                        ? 0.45
                        : pressed
                          ? 0.85
                          : 1,
                  },
                ]}>
                <SymbolView
                  name={{ ios: 'arrow.up', android: 'send', web: 'send' }}
                  size={18}
                  tintColor={theme.primaryForeground}
                />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Record voice message"
                hitSlop={6}
                disabled={sending || isConversationBlocked}
                onPress={() => void handleStartRecording()}
                style={({ pressed }) => [
                  styles.sendBtn,
                  {
                    backgroundColor: theme.primary,
                    opacity:
                      sending || isConversationBlocked ? 0.45 : pressed ? 0.85 : 1,
                  },
                ]}>
                <SymbolView
                  name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }}
                  size={18}
                  tintColor={theme.primaryForeground}
                />
              </Pressable>
            )}
          </View>
        )}
      </KeyboardAvoidingView>

      <Modal
        visible={profileModalOpen && chat?.type === 'group'}
        animationType="slide"
        transparent
        onRequestClose={() => setProfileModalOpen(false)}>
        <View style={styles.profileBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setProfileModalOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <View
            style={[
              styles.profileCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}>
            <View style={styles.profileTopBar}>
              <Text style={[styles.profileTitle, { color: theme.text }]}>
                Group Info
              </Text>
              <Pressable onPress={() => setProfileModalOpen(false)} hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>

            {chat?.type === 'group' ? (
              <ScrollView style={{ maxHeight: 380 }}>
                <View style={styles.profileBody}>
                  <AvatarBadge
                    uri={chat.avatar}
                    name={chat.name}
                    size={72}
                    isGroup
                  />
                  <Text style={[styles.profileName, { color: theme.text }]}>
                    {chat.name}
                  </Text>
                  <Text style={[styles.profileHandle, { color: theme.textSecondary }]}>
                    {chat.memberCount} members
                  </Text>
                  {chat.description ? (
                    <Text style={[styles.bioText, { color: theme.text }]}>
                      {chat.description}
                    </Text>
                  ) : null}
                </View>
                {profileLoading ? (
                  <ActivityIndicator
                    color={theme.primary}
                    style={{ marginVertical: 12 }}
                  />
                ) : (
                  <View style={styles.memberList}>
                    {groupParticipants.map((member) => (
                      <Pressable
                        key={member.id}
                        accessibilityRole="button"
                        accessibilityLabel={`View ${member.name} profile`}
                        onPress={() => {
                          setProfileModalOpen(false);
                          navigateToUserProfile(member);
                        }}
                        style={({ pressed }) => [
                          styles.memberRow,
                          { borderTopColor: theme.border },
                          pressed && { opacity: 0.72 },
                        ]}>
                        <AvatarBadge
                          uri={member.avatarUrl}
                          name={member.name}
                          size={34}
                          online={member.online}
                        />
                        <View style={styles.fileInfo}>
                          <Text style={[styles.fileName, { color: theme.text }]}>
                            {member.name}
                          </Text>
                          <Text style={[styles.fileSub, { color: theme.textSecondary }]}>
                            @{member.username} · {member.role}
                          </Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                )}
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>

      <DisappearingMessagesModal
        visible={disappearingOpen}
        busy={disappearingBusy}
        currentTtlSeconds={currentDisappearingTtl}
        isCustomActive={isCustomDisappearingActive}
        customOpen={customTtlOpen}
        customValue={customTtlValue}
        customUnit={customTtlUnit}
        customSeconds={customTtlSeconds}
        isCustomValid={isCustomTtlValid}
        onClose={() => setDisappearingOpen(false)}
        onSelectTtl={(ttlSeconds) => void handleSetDisappearing(ttlSeconds)}
        onToggleCustomOpen={() => setCustomTtlOpen((prev) => !prev)}
        onCustomValueChange={setCustomTtlValue}
        onCustomUnitChange={setCustomTtlUnit}
      />

      <Modal
        visible={Boolean(forwardTarget)}
        animationType="slide"
        transparent
        onRequestClose={() => {
          if (!forwardSending) setForwardTarget(null);
        }}>
        <View style={styles.profileBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!forwardSending) setForwardTarget(null);
            }}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <View
            style={[
              styles.profileCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}>
            <View style={styles.profileTopBar}>
              <Text style={[styles.profileTitle, { color: theme.text }]}>
                Forward Message
              </Text>
              <Pressable
                disabled={forwardSending}
                onPress={() => setForwardTarget(null)}
                hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>
            <ScrollView style={{ maxHeight: 300 }}>
              {forwardChats.map((c) => {
                const selected = forwardSelectedIds.includes(c.id);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => {
                      setForwardSelectedIds((prev) =>
                        prev.includes(c.id)
                          ? prev.filter((idVal) => idVal !== c.id)
                          : prev.length < 10
                            ? [...prev, c.id]
                            : prev
                      );
                    }}
                    style={[styles.memberRow, { borderTopColor: theme.border }]}>
                    <AvatarBadge
                      uri={c.avatar ?? c.participant?.avatarUrl ?? null}
                      name={c.name}
                      size={34}
                      isGroup={c.type === 'group'}
                    />
                    <View style={styles.fileInfo}>
                      <Text numberOfLines={1} style={[styles.fileName, { color: theme.text }]}>
                        {c.name}
                      </Text>
                    </View>
                    <SymbolView
                      name={
                        selected
                          ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
                          : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }
                      }
                      size={20}
                      tintColor={selected ? theme.primary : theme.textSecondary}
                    />
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable
              disabled={forwardSelectedIds.length === 0 || forwardSending}
              onPress={() => {
                if (!forwardTarget || forwardSelectedIds.length === 0) return;
                setForwardSending(true);
                void (async () => {
                  const targetChatMap = new Map(
                    forwardChats.map((c) => [c.id, c])
                  );
                  const isAttachment = Boolean(
                    forwardTarget.attachment &&
                      (forwardTarget.messageType === 'image' ||
                        forwardTarget.messageType === 'file')
                  );
                  let plainMediaBytes: Uint8Array | null = null;
                  let sourceFileName =
                    forwardTarget.e2eeMedia?.fileName ||
                    forwardTarget.attachment?.fileName ||
                    'attachment';
                  let sourceMime =
                    forwardTarget.e2eeMedia?.mimeType ||
                    forwardTarget.attachment?.mimeType ||
                    'application/octet-stream';
                  let sourceDurationMs = forwardTarget.e2eeMedia?.durationMs;
                  let sourceIsVoice = forwardTarget.e2eeMedia?.isVoice;

                  if (isAttachment && forwardTarget.attachment) {
                    const localRes = await ensureAttachmentLocalFile({
                      attachment: forwardTarget.attachment,
                      e2eeMedia: forwardTarget.e2eeMedia ?? undefined,
                    });
                    const buf = await readLocalFileAsArrayBuffer(localRes.fileUri);
                    plainMediaBytes = new Uint8Array(buf);
                  }

                  const textToForward =
                    forwardTarget.content || '[Encrypted message]';

                  for (const targetConvId of forwardSelectedIds) {
                    const targetChat =
                      targetChatMap.get(targetConvId) ??
                      (await getConversation(targetConvId));

                    let uploadedToken: string | undefined;
                    let mediaDescriptor:
                      | {
                          keyBase64: string;
                          ivBase64: string;
                          sha256Base64: string;
                          fileName: string;
                          mimeType: string;
                          byteSize: number;
                          durationMs?: number;
                          isVoice?: boolean;
                        }
                      | undefined;

                    if (plainMediaBytes) {
                      const reEncrypted = await encryptMediaBytes(plainMediaBytes);
                      mediaDescriptor = {
                        keyBase64: reEncrypted.keyBase64,
                        ivBase64: reEncrypted.ivBase64,
                        sha256Base64: reEncrypted.sha256Base64,
                        fileName: sourceFileName,
                        mimeType: sourceMime,
                        byteSize: plainMediaBytes.byteLength,
                        ...(sourceDurationMs !== undefined
                          ? { durationMs: sourceDurationMs }
                          : {}),
                        ...(sourceIsVoice !== undefined
                          ? { isVoice: sourceIsVoice }
                          : {}),
                      };
                      const uploaded = await uploadEncryptedMessageAttachment(
                        targetConvId,
                        reEncrypted.ciphertext,
                        sourceFileName,
                        undefined,
                        sourceMime
                      );
                      uploadedToken = uploaded.attachmentToken;
                    }

                    const msgType: 'text' | 'image' | 'file' =
                      forwardTarget.messageType === 'image'
                        ? 'image'
                        : isAttachment
                          ? 'file'
                          : 'text';

                    if (targetChat.type === 'private') {
                      const recipientId = targetChat.participant?.id;
                      if (!recipientId) {
                        throw new Error(
                          'Recipient unavailable for encrypted forwarding.'
                        );
                      }
                      const enc = mediaDescriptor
                        ? await encryptPrivateMediaMessage(
                            recipientId,
                            mediaDescriptor,
                            forwardTarget.content || undefined
                          )
                        : await encryptPrivateTextMessage(
                            recipientId,
                            textToForward
                          );
                      await sendMessage(targetConvId, {
                        content: '[Encrypted message]',
                        messageType: msgType,
                        ...(uploadedToken ? { attachmentToken: uploadedToken } : {}),
                        isEncrypted: true,
                        encryptionVersion: 1,
                        senderDeviceId: enc.senderDeviceId,
                        encryptedEnvelopes: enc.envelopes,
                        clientMessageId: createClientMessageId(),
                      });
                    } else {
                      const memberIds = await getGroupMemberIds(targetConvId);
                      const enc = mediaDescriptor
                        ? await encryptGroupMediaMessage(
                            targetConvId,
                            memberIds,
                            mediaDescriptor,
                            forwardTarget.content || undefined
                          )
                        : await encryptGroupTextMessage(
                            targetConvId,
                            memberIds,
                            textToForward
                          );
                      if (
                        enc.distributionEnvelopes &&
                        enc.distributionEnvelopes.length > 0
                      ) {
                        await sendMessage(targetConvId, {
                          content: '[Encrypted group key]',
                          messageType: 'text',
                          isEncrypted: true,
                          encryptionVersion: 1,
                          senderDeviceId: enc.senderDeviceId,
                          encryptedEnvelopes: enc.distributionEnvelopes,
                          clientMessageId: createClientMessageId(),
                        });
                      }
                      await sendMessage(targetConvId, {
                        content: '[Encrypted message]',
                        messageType: msgType,
                        ...(uploadedToken ? { attachmentToken: uploadedToken } : {}),
                        isEncrypted: true,
                        encryptionVersion: 1,
                        senderDeviceId: enc.senderDeviceId,
                        encryptedEnvelopes: enc.envelopes,
                        clientMessageId: createClientMessageId(),
                      });
                    }
                  }
                })()
                  .then(() => {
                    setForwardTarget(null);
                    setForwardSelectedIds([]);
                  })
                  .catch((err) => {
                    Alert.alert(
                      'Forward failed',
                      err instanceof Error ? err.message : 'Could not forward message.'
                    );
                  })
                  .finally(() => setForwardSending(false));
              }}
              style={[
                styles.profileActionBtn,
                {
                  backgroundColor: theme.primary,
                  alignItems: 'center',
                  opacity: forwardSelectedIds.length === 0 || forwardSending ? 0.5 : 1,
                },
              ]}>
              <Text style={[styles.profileActionPrimaryText, { color: theme.primaryForeground }]}>
                {forwardSending
                  ? 'Forwarding…'
                  : `Forward (${forwardSelectedIds.length})`}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <CallHistoryModal
        visible={callHistoryOpen}
        conversationId={conversationId}
        currentUserId={currentUserId}
        onClose={() => setCallHistoryOpen(false)}
      />

      <ChatOptionsModal
        visible={chatOptionsOpen && Boolean(chat)}
        anchor={chatOptionsAnchor}
        isPrivateChat={chat?.type === 'private'}
        canStartCall={canStartCall}
        callBusy={anyCallBusy}
        canChangeDisappearing={canChangeDisappearing}
        disappearingSummary={formatDisappearingDuration(currentDisappearingTtl)}
        disappearingActive={Boolean(
          currentDisappearingTtl && currentDisappearingTtl > 0
        )}
        isBlockedByMe={Boolean(
          peerProfile?.blockedByMe ?? (chat?.blockedBy === currentUserId)
        )}
        blockBusy={blockBusy}
        hasReportTarget={Boolean(peerProfile?.id ?? chat?.participant?.id)}
        onClose={() => setChatOptionsOpen(false)}
        onOpenCallHistory={() => setCallHistoryOpen(true)}
        onOpenDisappearing={() => {
          setCustomTtlValue('');
          setCustomTtlUnit(3600);
          setCustomTtlOpen(isCustomDisappearingActive);
          setDisappearingOpen(true);
        }}
        onStartVideoCall={() => handleStartCall('video')}
        onStartAudioCall={() => handleStartCall('audio')}
        onToggleBlock={() => void handleToggleBlock()}
        onOpenReport={() => {
          setReportReason(REPORT_REASONS[0]);
          setReportDetails('');
          setReportModalOpen(true);
        }}
      />

      <Modal
        visible={reportModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => {
          if (!reportSubmitting) setReportModalOpen(false);
        }}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={styles.profileBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!reportSubmitting) setReportModalOpen(false);
            }}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
          <View
            style={[
              styles.profileCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}>
            <View style={styles.profileTopBar}>
              <Text style={[styles.profileTitle, { color: theme.text }]}>
                Report {peerProfile?.name || chat?.name || 'User'}
              </Text>
              <Pressable
                disabled={reportSubmitting}
                onPress={() => setReportModalOpen(false)}
                hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>

            <Text style={[styles.bioLabel, { color: theme.textSecondary }]}>
              Select a reason
            </Text>
            <View style={styles.reportReasonsWrap}>
              {REPORT_REASONS.map((reason) => {
                const selected = reportReason === reason;
                return (
                  <Pressable
                    key={reason}
                    onPress={() => setReportReason(reason)}
                    style={[
                      styles.reportChip,
                      {
                        backgroundColor: selected
                          ? theme.primary
                          : theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: selected
                          ? theme.primaryForeground
                          : theme.text,
                        fontSize: 12,
                        fontWeight: '600',
                      }}>
                      {reason}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <TextInput
              value={reportDetails}
              onChangeText={setReportDetails}
              placeholder="Additional details (optional)"
              placeholderTextColor={theme.textSecondary}
              multiline
              maxLength={1000}
              style={[
                styles.reportInput,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />

            <Pressable
              disabled={reportSubmitting}
              onPress={() => {
                const targetId = peerProfile?.id ?? chat?.participant?.id;
                if (!targetId) return;
                setReportSubmitting(true);
                void reportUser(targetId, {
                  reason: reportReason,
                  details: reportDetails.trim(),
                  conversationId,
                })
                  .then(() => {
                    setReportModalOpen(false);
                    Alert.alert(
                      'Report submitted',
                      'Thank you. Our team will review your report.'
                    );
                  })
                  .catch((err) => {
                    Alert.alert(
                      'Report failed',
                      err instanceof Error ? err.message : 'Could not submit report.'
                    );
                  })
                  .finally(() => setReportSubmitting(false));
              }}
              style={[
                styles.profileActionBtn,
                {
                  backgroundColor: theme.error,
                  alignItems: 'center',
                  opacity: reportSubmitting ? 0.5 : 1,
                },
              ]}>
              <Text style={{ color: theme.onMedia, fontSize: 13, fontWeight: '700' }}>
                {reportSubmitting ? 'Submitting…' : 'Submit Report'}
              </Text>
            </Pressable>
          </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>

      {imagePreview ? (
        <ImagePreviewModal
          key={imagePreview.attachment.id}
          visible
          attachment={imagePreview.attachment}
          e2eeMedia={imagePreview.e2eeMedia}
          localUri={imagePreview.localUri}
          authToken={getApiAccessToken()}
          onClose={handleCloseImagePreview}
        />
      ) : null}

      <MessageActionModal
        visible={Boolean(actionMenuTarget)}
        message={actionMenuTarget}
        isMine={Boolean(actionMenuTarget && actionMenuTarget.senderId === currentUserId)}
        currentUserId={currentUserId}
        onClose={() => setActionMenuTarget(null)}
        onSelectEmoji={handleReactToMessage}
        onReply={(msg) => {
          setEditingMessage(null);
          setReplyingTo(msg);
        }}
        onTogglePin={handleTogglePinAction}
        onForward={handleForwardAction}
        onToggleStar={handleToggleStarAction}
        onEdit={handleEditAction}
        onDelete={handleDeleteAction}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1, minHeight: 0 },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backBtn: { padding: 4 },
  headerMeta: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10 },
  headerTitles: { flex: 1, minWidth: 0 },
  headerName: { fontSize: 16, fontWeight: '700' },
  headerSub: { fontSize: 12 },
  headerCallActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  callIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callIconBtnDisabled: { opacity: 0.45 },
  requestBanner: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
    padding: 12,
  },
  requestText: { fontSize: 13, fontWeight: '600' },
  requestActions: { flexDirection: 'row', gap: 8 },
  reqBtn: { borderRadius: 10, paddingHorizontal: 14, paddingVertical: 7 },
  reqBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 10,
    justifyContent: 'center',
    padding: 24,
  },
  errorText: { fontSize: 14, textAlign: 'center' },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  msgList: {
    flexGrow: 1,
    gap: 8,
    paddingBottom: 12,
    paddingHorizontal: 12,
    paddingTop: 20,
  },
  emptyInverted: {
    flex: 1,
    transform: [{ scaleY: -1 }],
  },
  olderLoading: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  replyBar: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  replyBarAccent: {
    alignSelf: 'stretch',
    borderRadius: 2,
    width: 3,
  },
  replyBarContent: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  replyBarSender: {
    fontSize: 11,
    fontWeight: '700',
  },
  replyText: { fontSize: 12 },
  composer: {
    alignItems: 'flex-end',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  composerInput: {
    borderRadius: 20,
    borderWidth: 1,
    flex: 1,
    fontSize: 14,
    maxHeight: 100,
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  sendBtn: {
    alignItems: 'center',
    borderRadius: 20,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  attachBtn: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  attachmentPreviewBar: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  previewThumb: {
    borderRadius: 8,
    height: 44,
    width: 44,
  },
  previewMeta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  progressTrack: {
    borderRadius: 999,
    height: 4,
    marginTop: 4,
    overflow: 'hidden',
    width: '100%',
  },
  progressFill: { height: '100%' },
  fileInfo: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  fileName: { fontSize: 13, fontWeight: '600' },
  fileSub: { fontSize: 11 },
  offlineBanner: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  offlineText: { fontSize: 12, fontWeight: '600' },
  profileBackdrop: {
    backgroundColor: Colors.light.backdrop,
    flex: 1,
    justifyContent: 'flex-end',
  },
  profileCard: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    gap: 12,
    maxHeight: '85%',
    padding: 18,
  },
  profileTopBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  profileTitle: { fontSize: 17, fontWeight: '700' },
  profileBody: {
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  profileName: { fontSize: 20, fontWeight: '700', marginTop: 4 },
  profileHandle: { fontSize: 13, fontWeight: '500' },
  bioLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  bioText: { fontSize: 13, lineHeight: 19 },
  profileActionBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  profileActionPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  memberList: {
    marginTop: 8,
  },
  memberRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 8,
  },
  recordingStatusBox: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    paddingHorizontal: 10,
  },
  recordingDot: {
    backgroundColor: Colors.light.dangerSolid,
    borderRadius: 5,
    height: 10,
    width: 10,
  },
  recordingText: {
    fontSize: 14,
    fontWeight: '600',
  },
  groupCallBannerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  reportReasonsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reportChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  reportInput: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 13,
    minHeight: 84,
    padding: 12,
    textAlignVertical: 'top',
  },
});
