import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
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

import { CallHistoryModal } from '@/components/chat/CallHistoryModal';
import { EncryptedAttachmentImage } from '@/components/chat/EncryptedAttachmentImage';
import { VoiceMessageBubble } from '@/components/chat/VoiceMessageBubble';
import { ManagedRemoteImage } from '@/components/ManagedRemoteImage';
import { AvatarBadge } from '@/components/home/AvatarBadge';
import { OfflineBanner } from '@/components/home/OfflineBanner';
import { StatusVideoPlayer } from '@/components/home/StatusVideoPlayer';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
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
  forwardMessage,
  getMessages,
  markConversationRead,
  MAX_ATTACHMENT_BYTES,
  pinMessage,
  resolveAttachmentUrl,
  sendMessage,
  sendVoiceMessage,
  starMessage,
  toggleMessageReaction,
  unstarMessage,
  uploadEncryptedMessageAttachment,
} from '@/services/api/messages.api';
import { decryptMediaBytes, encryptMediaBytes } from '@/services/e2ee/media-crypto';
import {
  getMemoryCachedConversationDetail,
  getMemoryCachedMessages,
  isNetworkError,
  loadCachedConversationDetail,
  loadCachedMessages,
  mergeMessages,
  registerCachedMediaFile,
  runDeduped,
  saveCachedConversationDetail,
  saveCachedMessages,
  type CacheMediaKind,
} from '@/services/cache/offline-cache';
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
import { setActivePushConversationId } from '@/services/notifications/push-notifications';
import type { Chat, ConversationParticipant, Message, PublicUser } from '@/types/chat';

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

function isLocalAttachmentUri(url: string): boolean {
  return /^(file|content|ph|assets-library):\/\//i.test(url);
}

/** Everything needed to (re)attempt an optimistic send without
 * re-uploading media that already reached the server. */
type OptimisticRetryContext = {
  text: string;
  attachment: PendingAttachment | null;
  replyToId?: string;
  uploadedToken?: string;
  mediaDescriptor?: NonNullable<Message['e2eeMedia']>;
  distributionSent?: boolean;
  /** Stable across retries of this optimistic message (server dedupe). */
  clientMessageId: string;
  /** Separate stable id for the group-key distribution message. */
  distributionClientMessageId: string;
};

/** Small segmented circular ring showing real upload progress
 * (0–100% of bytes). Pointer-transparent so the preview underneath
 * stays tappable/visible. */
function UploadProgressRing({ percent }: { percent: number }) {
  const size = 28;
  const dotSize = 3;
  const radius = 10;
  const segments = 28;
  const clamped = Math.min(100, Math.max(0, percent));
  const filledCount = Math.round((clamped / 100) * segments);
  return (
    <View
      pointerEvents="none"
      accessibilityLabel={`Uploading ${Math.round(clamped)}%`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: 'rgba(0,0,0,0.35)',
      }}>
      {Array.from({ length: segments }, (_, i) => {
        const angle = (i / segments) * Math.PI * 2 - Math.PI / 2;
        return (
          <View
            key={i}
            style={{
              position: 'absolute',
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              left: size / 2 + radius * Math.cos(angle) - dotSize / 2,
              top: size / 2 + radius * Math.sin(angle) - dotSize / 2,
              backgroundColor:
                i < filledCount ? Brand.colors.primary : 'rgba(255,255,255,0.45)',
            }}
          />
        );
      })}
    </View>
  );
}

const REPORT_REASONS = [
  'Spam',
  'Harassment',
  'Impersonation',
  'Inappropriate content',
  'Scam or fraud',
  'Other',
] as const;

// Mirrors the backend's authoritative bounds (conversations.validation):
// whole seconds, 30s minimum, 365 days maximum; null means off. The
// backend re-validates every submission — these constants only drive
// client-side validation/UX.
const DISAPPEARING_MIN_SECONDS = 30;
const DISAPPEARING_MAX_SECONDS = 31_536_000;

const DISAPPEARING_PRESETS: { label: string; ttlSeconds: number | null }[] = [
  { label: 'Off', ttlSeconds: null },
  { label: '30 Seconds', ttlSeconds: 30 },
  { label: '1 Minute', ttlSeconds: 60 },
  { label: '5 Minutes', ttlSeconds: 300 },
  { label: '10 Minutes', ttlSeconds: 600 },
  { label: '30 Minutes', ttlSeconds: 1800 },
  { label: '1 Hour', ttlSeconds: 3600 },
  { label: '6 Hours', ttlSeconds: 21600 },
  { label: '12 Hours', ttlSeconds: 43200 },
  { label: '24 Hours', ttlSeconds: 86400 },
  { label: '7 Days', ttlSeconds: 604800 },
  { label: '30 Days', ttlSeconds: 2592000 },
];

const DISAPPEARING_CUSTOM_UNITS = [
  { label: 'Seconds', multiplier: 1 },
  { label: 'Minutes', multiplier: 60 },
  { label: 'Hours', multiplier: 3600 },
  { label: 'Days', multiplier: 86400 },
];

function formatDisappearingDuration(
  ttlSeconds: number | null | undefined
): string {
  if (!ttlSeconds) return 'Off';
  if (ttlSeconds % 86400 === 0) {
    const value = ttlSeconds / 86400;
    return `${value} ${value === 1 ? 'Day' : 'Days'}`;
  }
  if (ttlSeconds % 3600 === 0) {
    const value = ttlSeconds / 3600;
    return `${value} ${value === 1 ? 'Hour' : 'Hours'}`;
  }
  if (ttlSeconds % 60 === 0) {
    const value = ttlSeconds / 60;
    return `${value} ${value === 1 ? 'Minute' : 'Minutes'}`;
  }
  return `${ttlSeconds} ${ttlSeconds === 1 ? 'Second' : 'Seconds'}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

type ChatThemeColors = ReturnType<typeof useTheme>;

type MessageBubbleProps = {
  item: Message;
  theme: ChatThemeColors;
  isMine: boolean;
  optimisticPercent?: number;
  isOptimisticFailed: boolean;
  isDownloading: boolean;
  authToken: string | null;
  onLongPress: (msg: Message) => void;
  onOpenAttachment: (
    attachment: NonNullable<Message['attachment']>,
    e2eeMedia?: Message['e2eeMedia']
  ) => void;
  onRetryOptimistic: (tempId: string) => void;
};

/**
 * One chat message bubble. Memoized with primitive/derived props so
 * upload-progress ticks and unrelated screen state changes only
 * re-render the affected message instead of the whole list.
 */
const MessageBubble = memo(function MessageBubble({
  item,
  theme,
  isMine,
  optimisticPercent,
  isOptimisticFailed,
  isDownloading,
  authToken,
  onLongPress,
  onOpenAttachment,
  onRetryOptimistic,
}: MessageBubbleProps) {
              const isDeleted = Boolean(item.deletedAt);
              const attachment = !isDeleted ? item.attachment : null;
              const attachmentUrl = attachment
                ? resolveAttachmentUrl(attachment.url)
                : null;
              const isImageAttachment = Boolean(
                attachment?.mimeType?.startsWith('image/') && attachmentUrl
              );
              const isLocalAttachment = Boolean(
                attachment && isLocalAttachmentUri(attachment.url)
              );
              const isLocalVideo = Boolean(
                attachment?.mimeType?.startsWith('video/') && isLocalAttachment
              );
              const voice = !isDeleted ? item.voice : null;
              const showTextLine =
                isDeleted ||
                Boolean(item.decryptionError) ||
                Boolean(item.content) ||
                (!attachment && !voice);

              return (
                <Pressable
                  onLongPress={() => onLongPress(item)}
                  style={[
                    styles.bubble,
                    {
                      alignSelf: isMine ? 'flex-end' : 'flex-start',
                      backgroundColor: isMine ? theme.bubbleOut : theme.bubbleIn,
                      borderColor: theme.border,
                    },
                  ]}>
                  {attachment ? (
                    <View style={styles.optimisticMediaWrap}>
                    {isLocalAttachment && attachment.mimeType.startsWith('image/') ? (
                      <Pressable
                        onPress={() =>
                          void onOpenAttachment(attachment, item.e2eeMedia)
                        }
                        style={styles.attachmentImageWrap}>
                        <Image
                          source={{ uri: attachment.url }}
                          style={styles.attachmentImage}
                          contentFit="cover"
                        />
                        <View style={styles.attachmentImageFooter}>
                          <Text
                            numberOfLines={1}
                            style={[styles.attachmentMetaSmall, { color: theme.textSecondary }]}>
                            {attachment.fileName} · {formatBytes(attachment.byteSize)}
                          </Text>
                        </View>
                      </Pressable>
                    ) : isLocalVideo ? (
                      <Pressable
                        onPress={() =>
                          void onOpenAttachment(attachment, item.e2eeMedia)
                        }
                        style={styles.attachmentImageWrap}>
                        <StatusVideoPlayer
                          uri={attachment.url}
                          style={styles.attachmentImage}
                          contentFit="cover"
                          autoplay={false}
                          muted
                        />
                        <View style={styles.attachmentImageFooter}>
                          <Text
                            numberOfLines={1}
                            style={[styles.attachmentMetaSmall, { color: theme.textSecondary }]}>
                            {attachment.fileName} · {formatBytes(attachment.byteSize)}
                          </Text>
                        </View>
                      </Pressable>
                    ) : isImageAttachment && attachmentUrl ? (
                      <Pressable
                        onPress={() =>
                          void onOpenAttachment(attachment, item.e2eeMedia)
                        }
                        style={styles.attachmentImageWrap}>
                        {item.e2eeMedia ? (
                          <EncryptedAttachmentImage
                            attachmentId={attachment.id}
                            url={attachmentUrl}
                            media={item.e2eeMedia}
                            style={styles.attachmentImage}
                          />
                        ) : (
                          <ManagedRemoteImage
                            cacheKey={`chat-attachment:${attachment.id}`}
                            url={attachmentUrl}
                            scope="chat"
                            headers={
                              authToken
                                ? { Authorization: `Bearer ${authToken}` }
                                : undefined
                            }
                            style={styles.attachmentImage}
                            contentFit="cover"
                          />
                        )}
                        <View style={styles.attachmentImageFooter}>
                          <Text
                            numberOfLines={1}
                            style={[styles.attachmentMetaSmall, { color: theme.textSecondary }]}>
                            {attachment.fileName} · {formatBytes(attachment.byteSize)}
                          </Text>
                        </View>
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={() =>
                          void onOpenAttachment(attachment, item.e2eeMedia)
                        }
                        style={[
                          styles.fileCard,
                          {
                            backgroundColor: theme.backgroundElement,
                            borderColor: theme.border,
                          },
                        ]}>
                        <View style={styles.fileIconWrap}>
                          {isDownloading ? (
                            <ActivityIndicator size="small" color={Brand.colors.primary} />
                          ) : (
                            <SymbolView
                              name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
                              size={20}
                              tintColor={Brand.colors.primary}
                            />
                          )}
                        </View>
                        <View style={styles.fileInfo}>
                          <Text
                            numberOfLines={1}
                            style={[styles.fileName, { color: theme.text }]}>
                            {attachment.fileName}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={[styles.fileSub, { color: theme.textSecondary }]}>
                            {attachment.mimeType} · {formatBytes(attachment.byteSize)}
                          </Text>
                        </View>
                        <SymbolView
                          name={{
                            ios: 'arrow.down.circle',
                            android: 'download',
                            web: 'download',
                          }}
                          size={18}
                          tintColor={theme.textSecondary}
                        />
                      </Pressable>
                    )}
                    {typeof optimisticPercent === 'number' && !isOptimisticFailed ? (
                      <View style={styles.uploadRingWrap}>
                        <UploadProgressRing percent={optimisticPercent} />
                      </View>
                    ) : null}
                    {isOptimisticFailed ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Retry sending"
                        hitSlop={6}
                        onPress={() => void onRetryOptimistic(item.id)}
                        style={styles.uploadRetryBtn}>
                        <SymbolView
                          name={{
                            ios: 'arrow.clockwise',
                            android: 'refresh',
                            web: 'refresh',
                          }}
                          size={16}
                          tintColor="#FFFFFF"
                        />
                      </Pressable>
                    ) : null}
                    </View>
                  ) : null}
                  {voice ? <VoiceMessageBubble voice={voice} /> : null}
                  {showTextLine ? (
                    <Text
                      style={[
                        styles.msgContent,
                        {
                          color: item.decryptionError ? theme.textSecondary : theme.text,
                          fontStyle:
                            isDeleted || Boolean(item.decryptionError) ? 'italic' : 'normal',
                          opacity: isDeleted || Boolean(item.decryptionError) ? 0.65 : 1,
                        },
                      ]}>
                      {isDeleted
                        ? 'This message was deleted'
                        : item.isEncrypted && item.decryptionError
                          ? 'Unable to decrypt message on this device'
                          : item.isEncrypted && !item.content
                            ? 'Encrypted message'
                            : item.content || `[${item.messageType}]`}
                    </Text>
                  ) : null}
                  <View style={styles.bubbleMeta}>
                    {item.isPinned ? (
                      <Text style={[styles.msgTime, { color: Brand.colors.primaryRing }]}>
                        Pinned
                      </Text>
                    ) : null}
                    {item.reactions && item.reactions.length > 0 ? (
                      <Text
                        style={[styles.reactionTag, { color: theme.textSecondary }]}>
                        {item.reactions.map((r) => `${r.emoji} ${r.count}`).join(' ')}
                      </Text>
                    ) : null}
                    {isMine && isOptimisticFailed ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Retry sending"
                        hitSlop={6}
                        onPress={() => void onRetryOptimistic(item.id)}>
                        <Text style={[styles.msgTime, { color: theme.error }]}>
                          Failed · Retry
                        </Text>
                      </Pressable>
                    ) : isMine && item.status === 'sending' ? (
                      <Text style={[styles.msgTime, { color: theme.textSecondary }]}>
                        Sending...
                      </Text>
                    ) : isMine && item.status === 'sent' ? (
                      <Text style={[styles.msgTime, { color: theme.textSecondary }]}>
                        Sent
                      </Text>
                    ) : isMine && item.status === 'delivered' ? (
                      <Text style={[styles.msgTime, { color: theme.textSecondary }]}>
                        Delivered
                      </Text>
                    ) : isMine && item.status === 'read' ? (
                      <Text style={[styles.msgTime, { color: Brand.colors.primaryRing }]}>
                        Seen
                      </Text>
                    ) : null}
                    {item.expiresAt && !isDeleted ? (
                      <Text
                        style={[styles.msgTime, { color: theme.textSecondary }]}>
                        Disappears{' '}
                        {new Date(item.expiresAt).toLocaleString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </Text>
                    ) : null}
                    <Text style={[styles.msgTime, { color: theme.textSecondary }]}>
                      {new Date(item.createdAt).toLocaleTimeString('en-US', {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>
                </Pressable>
              );
});

const messageKeyExtractor = (item: Message) => item.id;

export default function ChatRoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = typeof id === 'string' ? id : '';
  const theme = useTheme();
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
    encryptPrivateTextMessage,
    encryptGroupTextMessage,
    encryptPrivateMediaMessage,
    encryptGroupMediaMessage,
    decryptMessage,
    decryptMessages,
    cacheSentMessagePlaintext,
    cacheSentMediaPlaintext,
  } = useE2ee();
  const currentUserId = session?.user.id ?? '';

  // Tier 1 (RAM) seeds for instant reopen; effects below then apply
  // tier 2 (disk) and revalidate from the API in the background.
  const memoryChatPreview = getMemoryCachedConversationDetail(
    currentUserId,
    conversationId
  );
  const memoryMessagesPreview = getMemoryCachedMessages(
    currentUserId,
    conversationId
  );
  const [chat, setChat] = useState<Chat | null>(memoryChatPreview);
  // Instant cache-first seed: RAM tier synchronously, disk tier in the
  // effect below, API revalidation in the background. Optimistic temps
  // are never seeded from cache (they only live in-memory while sending).
  const memoryMessagesSeed = (memoryMessagesPreview ?? []).filter(
    (m) => !isOptimisticMessageId(m.id)
  );
  const [messages, setMessages] = useState<Message[]>(memoryMessagesSeed);
  const [loading, setLoading] = useState(!(memoryMessagesSeed.length > 0));
  // Older-message pagination (scroll-up only). The initial load fetches
  // the latest page; older pages load on demand via loadOlderMessages.
  // `loading` above only drives the empty-state indicator — the message
  // list (header/composer included) is never replaced by a spinner.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const olderPageRef = useRef(1);
  const hasOlderRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const loadGenerationRef = useRef(0);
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
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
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
  const [forwardTarget, setForwardTarget] = useState<Message | null>(null);
  const [forwardChats, setForwardChats] = useState<Chat[]>([]);
  const [forwardSelectedIds, setForwardSelectedIds] = useState<string[]>([]);
  const [forwardSending, setForwardSending] = useState(false);
  const [voiceUploading, setVoiceUploading] = useState(false);
  const [callHistoryOpen, setCallHistoryOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(audioRecorder, 250);

  const listRef = useRef<FlatList<Message> | null>(null);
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

  const loadChatAndMessages = useCallback(async () => {
    if (!conversationId) return;
    loadGenerationRef.current += 1;
    olderPageRef.current = 1;
    hasOlderRef.current = false;
    setLoading(true);
    setError(null);
    const [cachedChat, cachedMessages] = await Promise.all([
      loadCachedConversationDetail(currentUserId, conversationId),
      loadCachedMessages(currentUserId, conversationId),
    ]);
    if (cachedChat) setChat(cachedChat);
    if (cachedMessages.length > 0) {
      // Union with what is already on screen (memory seed, socket
      // arrivals, optimistic sends) instead of replacing it.
      setMessages((prev) => mergeMessages(prev, cachedMessages));
      setLoading(false);
    }

    try {
      const [conv, msgRes] = await Promise.all([
        runDeduped(`conversation:${conversationId}`, () =>
          getConversation(conversationId)
        ),
        runDeduped(`messages:${conversationId}:1:50`, () =>
          getMessages(conversationId, { page: 1, limit: 50 })
        ),
      ]);
      const decryptedItems = (await decryptMessages(msgRes.items)).filter(
        (m) => !m.isKeyDistribution
      );
      olderPageRef.current = 1;
      hasOlderRef.current = msgRes.pagination?.totalPages
        ? msgRes.pagination.totalPages > 1
        : msgRes.items.length >= 50;
      setChat(conv);
      // Merge against current state, not just the cache snapshot, so
      // messages that arrived (socket) or were sent (optimistic) while
      // the request was in flight are preserved and deduped by
      // id/clientKey. The union also means an incomplete response can
      // never overwrite cached messages with a shorter list.
      setMessages((prev) => {
        const merged = mergeMessages(
          mergeMessages(prev, cachedMessages),
          decryptedItems
        );
        void saveCachedMessages(currentUserId, conversationId, merged);
        return merged;
      });
      setIsOffline(false);
      void saveCachedConversationDetail(currentUserId, conv);
      if (conv.unreadCount > 0) {
        void markConversationRead(conversationId).catch(() => {});
      }
    } catch (err) {
      if (cachedMessages.length > 0 || cachedChat || isNetworkError(err)) {
        setIsOffline(true);
        if (cachedMessages.length === 0 && !cachedChat) {
          setError(err instanceof Error ? err.message : 'Failed to load conversation');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Failed to load conversation');
      }
    } finally {
      setLoading(false);
    }
  }, [conversationId, currentUserId, decryptMessages, setChat]);

  useEffect(() => {
    if (!conversationId) return;
    loadGenerationRef.current += 1;
    olderPageRef.current = 1;
    hasOlderRef.current = false;
    loadingOlderRef.current = false;
    setActivePushConversationId(conversationId);
    return () => {
      loadGenerationRef.current += 1;
      setActivePushConversationId(null);
    };
  }, [conversationId]);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    let cachedMessagesSnapshot: Message[] = [];
    let hasCachedChat = false;

    void Promise.all([
      loadCachedConversationDetail(currentUserId, conversationId),
      loadCachedMessages(currentUserId, conversationId),
    ]).then(([cachedChat, cachedMsgs]) => {
      if (!active) return;
      cachedMessagesSnapshot = cachedMsgs;
      hasCachedChat = Boolean(cachedChat);
      if (cachedChat) setChat(cachedChat);
      if (cachedMsgs.length > 0) {
        // Disk tier applying over the RAM seed / early socket arrivals:
        // union-merge (deduped by id/clientKey) rather than replace.
        setMessages((prev) => mergeMessages(prev, cachedMsgs));
        setLoading(false);
      }
    });

    void Promise.all([
      runDeduped(`conversation:${conversationId}`, () =>
        getConversation(conversationId)
      ),
      runDeduped(`messages:${conversationId}:1:50`, () =>
        getMessages(conversationId, { page: 1, limit: 50 })
      ),
    ])
      .then(async ([conv, msgRes]) => {
        const decryptedItems = (await decryptMessages(msgRes.items)).filter(
          (m) => !m.isKeyDistribution
        );
        if (!active) return;
        olderPageRef.current = 1;
        hasOlderRef.current = msgRes.pagination?.totalPages
          ? msgRes.pagination.totalPages > 1
          : msgRes.items.length >= 50;
        setChat(conv);
        // Background revalidation merge: union fresh page with the disk
        // snapshot AND whatever is currently displayed (RAM seed,
        // socket arrivals, optimistic sends) — deduped by id/clientKey,
        // sorted, cached. Never replaces the list wholesale, so scroll
        // position and in-flight optimistic messages are preserved.
        setMessages((prev) => {
          const merged = mergeMessages(
            mergeMessages(prev, cachedMessagesSnapshot),
            decryptedItems
          );
          void saveCachedMessages(currentUserId, conversationId, merged);
          return merged;
        });
        setIsOffline(false);
        setError(null);
        void saveCachedConversationDetail(currentUserId, conv);
        if (conv.unreadCount > 0) {
          void markConversationRead(conversationId).catch(() => {});
        }
      })
      .catch((err) => {
        if (!active) return;
        if (cachedMessagesSnapshot.length > 0 || hasCachedChat || isNetworkError(err)) {
          setIsOffline(true);
          if (cachedMessagesSnapshot.length > 0 || hasCachedChat) {
            setError(null);
            return;
          }
        }
        setError(err instanceof Error ? err.message : 'Failed to load conversation');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conversationId, currentUserId, decryptMessages]);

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
            void saveCachedMessages(currentUserId, conversationId, next);
            return next;
          });
        });
      if (msg.senderId !== currentUserId) {
        void markConversationRead(conversationId).catch(() => {});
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
            void saveCachedMessages(currentUserId, conversationId, next);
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
        void saveCachedMessages(currentUserId, conversationId, next);
        return next;
      });
    };

    const handleExpired = (payload: MessageExpiredPayload) => {
      if (payload.conversationId !== conversationId) return;
      const expiredIds = new Set(payload.messageIds ?? []);
      if (expiredIds.size === 0) return;
      setMessages((prev) => {
        const next = prev.filter((m) => !expiredIds.has(m.id));
        if (next.length !== prev.length) {
          void saveCachedMessages(currentUserId, conversationId, next);
        }
        return next;
      });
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
        void saveCachedConversationDetail(currentUserId, next);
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

    void connectMobileSocket().then((sock) => {
      if (!sock || !active) return;
      activeSocket = sock;
      joinConversationRoom(conversationId);
      sock.on('connect', handleSocketReconnect);
      sock.on('disconnect', handleSocketDisconnect);
      sock.on(SOCKET_EVENTS.MESSAGE_NEW, handleNew);
      sock.on(SOCKET_EVENTS.MESSAGE_UPDATED, handleUpdated);
      sock.on(SOCKET_EVENTS.MESSAGE_DELETED, handleDeleted);
      sock.on(SOCKET_EVENTS.MESSAGE_EXPIRED, handleExpired);
      sock.on(
        SOCKET_EVENTS.CONVERSATION_DISAPPEARING_UPDATED,
        handleDisappearingUpdated
      );
      sock.on(SOCKET_EVENTS.TYPING_START, handleTypingStart);
      sock.on(SOCKET_EVENTS.TYPING_STOP, handleTypingStop);
    });

    // Foreground: re-kick the socket so missed reconnects resume immediately.
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || !active) return;
      void connectMobileSocket().then((sock) => {
        if (sock && active) joinConversationRoom(conversationId);
      });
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
        activeSocket.off(
          SOCKET_EVENTS.CONVERSATION_DISAPPEARING_UPDATED,
          handleDisappearingUpdated
        );
        activeSocket.off(SOCKET_EVENTS.TYPING_START, handleTypingStart);
        activeSocket.off(SOCKET_EVENTS.TYPING_STOP, handleTypingStop);
      }
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, [conversationId, currentUserId, decryptMessage, loadChatAndMessages, mergeIncomingMessage]);

  const handleDraftChange = (val: string) => {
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
    if (byteSize > MAX_ATTACHMENT_BYTES) {
      Alert.alert('File too large', 'Images must be 25 MB or smaller.');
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
    if (byteSize > MAX_ATTACHMENT_BYTES) {
      Alert.alert('File too large', 'Files must be 25 MB or smaller.');
      return;
    }
    const mimeType = asset.mimeType || 'application/octet-stream';
    setPendingAttachment({
      uri: asset.uri,
      fileName: asset.name || `file-${Date.now()}`,
      mimeType,
      byteSize,
      isImage: mimeType.startsWith('image/'),
    });
  };

  const handleAttachPress = () => {
    if (sending) return;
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
    const url = resolveAttachmentUrl(attachment.url);
    if (!url || downloadingId) return;
    setDownloadingId(attachment.id);
    try {
      const token = getApiAccessToken();
      const targetName = e2eeMedia?.fileName || attachment.fileName;
      const targetMime = e2eeMedia?.mimeType || attachment.mimeType;
      const safeName = targetName.replace(/[^A-Za-z0-9._-]/g, '_');
      const mediaKind: CacheMediaKind = targetMime.startsWith('image/')
        ? 'image'
        : targetMime.startsWith('video/')
          ? 'video'
          : targetMime.startsWith('audio/')
            ? 'audio'
            : 'file';
      const cacheKey = `chat-attachment:${attachment.id}`;

      let fileUri: string;
      if (e2eeMedia) {
        const destination = new File(
          Paths.cache,
          `dec_${attachment.id}_${safeName}`
        );
        if (!destination.exists) {
          const response = await fetch(url, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          });
          if (!response.ok) {
            throw new Error(`Failed to fetch encrypted attachment (${response.status})`);
          }
          const cipherBuffer = await response.arrayBuffer();
          const plainBytes = await decryptMediaBytes(
            new Uint8Array(cipherBuffer),
            e2eeMedia.keyBase64,
            e2eeMedia.ivBase64,
            e2eeMedia.sha256Base64
          );
          destination.write(plainBytes);
        }
        void registerCachedMediaFile({
          key: cacheKey,
          localUri: destination.uri,
          kind: mediaKind,
          scope: 'chat',
          url,
        });
        fileUri = destination.uri;
      } else {
        const destination = new File(Paths.cache, `${attachment.id}_${safeName}`);
        if (destination.exists) {
          void registerCachedMediaFile({
            key: cacheKey,
            localUri: destination.uri,
            kind: mediaKind,
            scope: 'chat',
            url,
          });
          fileUri = destination.uri;
        } else {
          const downloaded = await File.downloadFileAsync(url, destination, {
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            idempotent: true,
          });
          void registerCachedMediaFile({
            key: cacheKey,
            localUri: downloaded.uri,
            kind: mediaKind,
            scope: 'chat',
            url,
          });
          fileUri = downloaded.uri;
        }
      }

      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        Alert.alert('Downloaded', `Saved to ${fileUri}`);
        return;
      }
      await Sharing.shareAsync(fileUri, {
        mimeType: targetMime,
        dialogTitle: targetName,
      });
    } catch (err) {
      Alert.alert(
        'Open failed',
        err instanceof Error ? err.message : 'Could not download attachment.'
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const handleStartRecording = async () => {
    if (sending || voiceUploading || recorderState.isRecording || !conversationId) {
      return;
    }
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Permission required',
          'Please allow microphone access to record voice messages.'
        );
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (err) {
      Alert.alert(
        'Recording failed',
        err instanceof Error ? err.message : 'Could not start voice recording.'
      );
    }
  };

  const handleCancelRecording = async () => {
    try {
      if (recorderState.isRecording) {
        await audioRecorder.stop();
      }
      await setAudioModeAsync({ allowsRecording: false });
    } catch {
      // Ignore stop errors
    }
  };

  const handleSendRecording = async () => {
    if (!conversationId || voiceUploading) return;
    const durationMs = Math.max(500, recorderState.durationMillis || 0);
    setVoiceUploading(true);
    setUploadProgress(0);
    try {
      await audioRecorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      const uri = audioRecorder.uri;
      if (!uri) {
        throw new Error('Voice recording file unavailable.');
      }
      const sent = await sendVoiceMessage(
        conversationId,
        {
          uri,
          durationMs,
          mimeType: 'audio/mp4',
          replyToId: replyingTo?.id,
          clientMessageId: createClientMessageId(),
        },
        setUploadProgress
      );
      setReplyingTo(null);
      setMessages((prev) => {
        const next = mergeMessages(prev, [sent]);
        void saveCachedMessages(currentUserId, conversationId, next);
        return next;
      });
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
        const sourceRes = await fetch(attachmentToSend.uri);
        const plainBuffer = await sourceRes.arrayBuffer();
        const encryptedMedia = await encryptMediaBytes(
          new Uint8Array(plainBuffer)
        );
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
          }
        );
        ctx.uploadedToken = uploaded.attachmentToken;
        ctx.mediaDescriptor = mediaDescriptor;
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
      void saveCachedMessages(currentUserId, conversationId, next);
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
          void saveCachedMessages(currentUserId, conversationId, next);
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

  const handleMessageLongPress = (msg: Message) => {
    if (msg.deletedAt) return;
    if (isOptimisticMessageId(msg.id)) {
      if (failedOptimisticRef.current.has(msg.id)) {
        void handleRetryOptimistic(msg.id);
      }
      return;
    }
    const isMine = msg.senderId === currentUserId;
    const buttons: Parameters<typeof Alert.alert>[2] = [
      { text: 'Reply', onPress: () => setReplyingTo(msg) },
      {
        text: 'React ❤️',
        onPress: () => {
          void toggleMessageReaction(msg.id, '❤️')
            .then((res) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === res.messageId ? { ...m, reactions: res.reactions } : m
                )
              );
            })
            .catch(() => {});
        },
      },
      {
        text: msg.isPinned ? 'Unpin' : 'Pin',
        onPress: () => {
          void pinMessage(msg.id, !msg.isPinned)
            .then((updated) => {
              setMessages((prev) => {
                const next = prev.map((m) =>
                  m.id === msg.id ? { ...m, isPinned: updated.isPinned ?? !msg.isPinned } : m
                );
                void saveCachedMessages(currentUserId, conversationId, next);
                return next;
              });
            })
            .catch(() => {});
        },
      },
      {
        text: 'Forward',
        onPress: () => {
          setForwardTarget(msg);
          setForwardSelectedIds([]);
          void listConversations({ page: 1, limit: 50 })
            .then((res) => setForwardChats(res.items))
            .catch(() => {});
        },
      },
      {
        text: msg.isStarred ? 'Unstar' : 'Star',
        onPress: () => {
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
        },
      },
    ];
    if (isMine && msg.messageType === 'text' && !msg.isEncrypted && msg.content) {
      buttons.push({
        text: 'Edit',
        onPress: () => {
          setReplyingTo(null);
          setPendingAttachment(null);
          setEditingMessage(msg);
          setDraft(msg.content);
        },
      });
    }
    if (isMine) {
      buttons.push({
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void deleteMessage(msg.id)
            .then((deleted) => {
              setMessages((prev) =>
                prev.map((m) => (m.id === deleted.id ? deleted : m))
              );
            })
            .catch(() => {});
        },
      });
    }
    buttons.push({ text: 'Cancel', style: 'cancel' });
    Alert.alert('Message actions', undefined, buttons);
  };

  const isPendingIncoming =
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

  const handleOpenProfile = async () => {
    if (!chat) return;
    setProfileModalOpen(true);
    setProfileLoading(true);
    try {
      if (chat.type === 'private') {
        const handle = chat.participant?.username || chat.username;
        if (handle) {
          const user = await getPublicUser(handle);
          setPeerProfile(user);
        }
      } else {
        const members = await getConversationParticipants(chat.id);
        setGroupParticipants(members);
      }
    } catch {
      // Fall back to cached chat header info if offline
    } finally {
      setProfileLoading(false);
    }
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
      void saveCachedConversationDetail(currentUserId, {
        ...chat,
        disappearingTtlSeconds: data.disappearingTtlSeconds,
      });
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
  // True while the user is at/near the bottom. Background syncs (cache
  // merges, socket arrivals, older-page prepends) must not yank a user
  // who scrolled up to read history down to the newest message; only a
  // user already at the bottom (or the initial open) auto-scrolls.
  const isNearBottomRef = useRef(true);

  const loadOlderMessages = useCallback(async () => {
    if (
      !conversationId ||
      loadingOlderRef.current ||
      !hasOlderRef.current
    ) {
      return;
    }
    const generation = loadGenerationRef.current;
    const nextPage = olderPageRef.current + 1;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const res = await runDeduped(
        `messages:${conversationId}:${nextPage}:50`,
        () => getMessages(conversationId, { page: nextPage, limit: 50 })
      );
      const decrypted = (await decryptMessages(res.items)).filter(
        (m) => !m.isKeyDistribution
      );
      // Conversation switched (or a fresh initial load restarted)
      // while this page was in flight: discard the stale response.
      if (generation !== loadGenerationRef.current) return;
      olderPageRef.current = nextPage;
      hasOlderRef.current =
        decrypted.length > 0 &&
        (res.pagination?.totalPages
          ? res.pagination.totalPages > nextPage
          : res.items.length >= 50);
      if (decrypted.length > 0) {
        // Prepend-only union merge; maintainVisibleContentPosition on
        // the list keeps the reading position stable. Not written to
        // the disk cache (it stores the latest window only).
        setMessages((prev) => mergeMessages(prev, decrypted));
      }
    } catch {
      // Keep hasOlderRef set so a later scroll-up can retry this page.
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [conversationId, decryptMessages]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      isNearBottomRef.current =
        contentSize.height -
          (contentOffset.y + layoutMeasurement.height) <
        120;
      if (contentOffset.y < 80) {
        void loadOlderMessages();
      }
    },
    [loadOlderMessages]
  );

  const handleContentSizeChange = useCallback(() => {
    if (isNearBottomRef.current) {
      listRef.current?.scrollToEnd({ animated: false });
    }
  }, []);

  const renderMessageItem = useCallback(
    ({ item }: { item: Message }) => (
      <MessageBubble
        item={item}
        theme={theme}
        isMine={item.senderId === currentUserId}
        optimisticPercent={optimisticProgress[item.id]}
        isOptimisticFailed={failedOptimisticIds.has(item.id)}
        isDownloading={downloadingId === item.attachment?.id}
        authToken={getApiAccessToken()}
        onLongPress={handleMessageLongPressStable}
        onOpenAttachment={handleOpenAttachmentStable}
        onRetryOptimistic={handleRetryOptimisticStable}
      />
    ),
    [
      theme,
      currentUserId,
      optimisticProgress,
      failedOptimisticIds,
      downloadingId,
      handleMessageLongPressStable,
      handleOpenAttachmentStable,
      handleRetryOptimisticStable,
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View call history"
              onPress={() => setCallHistoryOpen(true)}
              hitSlop={6}
              style={({ pressed }) => [
                styles.callIconBtn,
                { backgroundColor: theme.background },
                pressed && { opacity: 0.7 },
              ]}>
              <SymbolView
                name={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
                size={18}
                tintColor={theme.text}
              />
            </Pressable>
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
              style={[styles.reqBtn, { backgroundColor: Brand.colors.primary }]}>
              <Text style={styles.reqBtnText}>Join</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <OfflineBanner visible={isOffline} />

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
                void acceptMessageRequest(chat.id).then((updated) => setChat(updated))
              }
              style={[styles.reqBtn, { backgroundColor: Brand.colors.primary }]}>
              <Text style={styles.reqBtnText}>Accept</Text>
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
              onPress={() => void loadChatAndMessages()}
              style={[styles.retryBtn, { borderColor: theme.border }]}>
              <Text style={{ color: theme.text, fontWeight: '600' }}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={messageKeyExtractor}
            contentContainerStyle={styles.msgList}
            windowSize={7}
            maxToRenderPerBatch={6}
            removeClippedSubviews={Platform.OS === 'android'}
            onContentSizeChange={handleContentSizeChange}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            ListHeaderComponent={
              loadingOlder ? (
                <View style={styles.olderLoading}>
                  <ActivityIndicator size="small" color={Brand.colors.primary} />
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              loading ? (
                <View style={styles.centered}>
                  <ActivityIndicator color={Brand.colors.primary} />
                </View>
              ) : (
                <View style={styles.centered}>
                  <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                    No messages yet. Say hello!
                  </Text>
                </View>
              )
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
            <Text numberOfLines={1} style={[styles.replyText, { color: Brand.colors.primaryRing }]}>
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
          <View
            style={[
              styles.replyBar,
              { backgroundColor: theme.backgroundElement, borderTopColor: theme.border },
            ]}>
            <Text numberOfLines={1} style={[styles.replyText, { color: theme.textSecondary }]}>
              Replying to: {replyingTo.content || '[Media]'}
            </Text>
            <Pressable onPress={() => setReplyingTo(null)} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={16}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>
        ) : null}

        {pendingAttachment ? (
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
              <View
                style={[
                  styles.previewFileIcon,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}>
                <SymbolView
                  name={{ ios: 'doc.fill', android: 'description', web: 'description' }}
                  size={20}
                  tintColor={Brand.colors.primary}
                />
              </View>
            )}
            <View style={styles.previewMeta}>
              <Text numberOfLines={1} style={[styles.fileName, { color: theme.text }]}>
                {pendingAttachment.fileName}
              </Text>
              <Text numberOfLines={1} style={[styles.fileSub, { color: theme.textSecondary }]}>
                {pendingAttachment.mimeType}
                {pendingAttachment.byteSize > 0
                  ? ` · ${formatBytes(pendingAttachment.byteSize)}`
                  : ''}
              </Text>
              {sending && uploadProgress > 0 ? (
                <View style={[styles.progressTrack, { backgroundColor: theme.card }]}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${uploadProgress}%`, backgroundColor: Brand.colors.primary },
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
        ) : null}

        {recorderState.isRecording || voiceUploading ? (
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
                  backgroundColor: Brand.colors.primary,
                  opacity: voiceUploading ? 0.5 : pressed ? 0.85 : 1,
                },
              ]}>
              {voiceUploading ? (
                <ActivityIndicator color={Brand.colors.primaryForeground} size="small" />
              ) : (
                <SymbolView
                  name={{ ios: 'arrow.up', android: 'send', web: 'send' }}
                  size={18}
                  tintColor={Brand.colors.primaryForeground}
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
              disabled={sending}
              onPress={handleAttachPress}
              style={({ pressed }) => [
                styles.attachBtn,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  opacity: sending ? 0.5 : pressed ? 0.8 : 1,
                },
              ]}>
              <SymbolView
                name={{ ios: 'plus', android: 'add', web: 'add' }}
                size={20}
                tintColor={theme.text}
              />
            </Pressable>
            <TextInput
              value={draft}
              onChangeText={handleDraftChange}
              onFocus={() => {
                // Keyboard opening shrinks the list viewport (KAV
                // padding); keep the latest messages visible above
                // the keyboard once the adjustment settles.
                setTimeout(() => {
                  listRef.current?.scrollToEnd({ animated: false });
                }, 250);
              }}
              placeholder={pendingAttachment ? 'Add a caption (optional)...' : 'Message...'}
              placeholderTextColor={theme.textSecondary}
              multiline
              style={[
                styles.composerInput,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            {draft.trim() || pendingAttachment || editingMessage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send message"
                hitSlop={6}
                disabled={(!draft.trim() && !pendingAttachment) || sending}
                onPress={() => void handleSend()}
                style={({ pressed }) => [
                  styles.sendBtn,
                  {
                    backgroundColor: Brand.colors.primary,
                    opacity:
                      (!draft.trim() && !pendingAttachment) || sending
                        ? 0.5
                        : pressed
                          ? 0.85
                          : 1,
                  },
                ]}>
                <SymbolView
                  name={{ ios: 'arrow.up', android: 'send', web: 'send' }}
                  size={18}
                  tintColor={Brand.colors.primaryForeground}
                />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Record voice message"
                hitSlop={6}
                disabled={sending}
                onPress={() => void handleStartRecording()}
                style={({ pressed }) => [
                  styles.sendBtn,
                  {
                    backgroundColor: Brand.colors.primary,
                    opacity: sending ? 0.5 : pressed ? 0.85 : 1,
                  },
                ]}>
                <SymbolView
                  name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }}
                  size={18}
                  tintColor={Brand.colors.primaryForeground}
                />
              </Pressable>
            )}
          </View>
        )}
      </KeyboardAvoidingView>

      <Modal
        visible={profileModalOpen}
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
                {chat?.type === 'group' ? 'Group Info' : 'User Profile'}
              </Text>
              <Pressable onPress={() => setProfileModalOpen(false)} hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>

            {chat?.type === 'private' ? (
              <ScrollView style={{ maxHeight: 340 }}>
              <View style={styles.profileBody}>
                <AvatarBadge
                  uri={
                    peerProfile?.avatarUrl ??
                    chat.avatar ??
                    chat.participant?.avatarUrl ??
                    null
                  }
                  name={peerProfile?.name || chat.name}
                  size={76}
                  online={peerProfile?.online ?? chat.online}
                />
                <Text style={[styles.profileName, { color: theme.text }]}>
                  {peerProfile?.name || chat.name}
                </Text>
                <Text style={[styles.profileHandle, { color: theme.textSecondary }]}>
                  @{peerProfile?.username || chat.username}
                </Text>
                <Text style={[styles.profileStatus, { color: Brand.colors.primaryRing }]}>
                  {peerProfile?.online ?? chat.online
                    ? 'Online'
                    : peerProfile?.lastSeen
                      ? `Last seen ${new Date(peerProfile.lastSeen).toLocaleString()}`
                      : 'Offline'}
                </Text>
                {profileLoading ? (
                  <ActivityIndicator
                    color={Brand.colors.primary}
                    style={{ marginTop: 8 }}
                  />
                ) : peerProfile?.bio ? (
                  <View
                    style={[
                      styles.bioBox,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Text style={[styles.bioLabel, { color: theme.textSecondary }]}>
                      Bio
                    </Text>
                    <Text style={[styles.bioText, { color: theme.text }]}>
                      {peerProfile.bio}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.profileActions}>
                  {canStartCall ? (
                    <>
                      <Pressable
                        onPress={() => {
                          setProfileModalOpen(false);
                          handleStartCall('audio');
                        }}
                        style={[
                          styles.profileActionBtn,
                          { backgroundColor: Brand.colors.primary },
                        ]}>
                        <Text style={styles.profileActionPrimaryText}>
                          Audio Call
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => {
                          setProfileModalOpen(false);
                          handleStartCall('video');
                        }}
                        style={[
                          styles.profileActionBtn,
                          { backgroundColor: Brand.colors.primary },
                        ]}>
                        <Text style={styles.profileActionPrimaryText}>
                          Video Call
                        </Text>
                      </Pressable>
                    </>
                  ) : null}
                  <Pressable
                    disabled={blockBusy}
                    onPress={() => void handleToggleBlock()}
                    style={[
                      styles.profileActionBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                        borderWidth: 1,
                      },
                    ]}>
                    <Text style={{ color: theme.error, fontWeight: '700', fontSize: 13 }}>
                      {blockBusy
                        ? 'Updating…'
                        : peerProfile?.blockedByMe || chat.blockedBy === currentUserId
                          ? 'Unblock'
                          : 'Block'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setProfileModalOpen(false);
                      setReportReason(REPORT_REASONS[0]);
                      setReportDetails('');
                      setReportModalOpen(true);
                    }}
                    style={[
                      styles.profileActionBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                        borderWidth: 1,
                      },
                    ]}>
                    <Text style={{ color: theme.error, fontWeight: '700', fontSize: 13 }}>
                      Report
                    </Text>
                  </Pressable>
                </View>
              </View>
              </ScrollView>
            ) : chat?.type === 'group' ? (
              <ScrollView style={{ maxHeight: 340 }}>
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
                    color={Brand.colors.primary}
                    style={{ marginVertical: 12 }}
                  />
                ) : (
                  <View style={styles.memberList}>
                    {groupParticipants.map((member) => (
                      <View
                        key={member.id}
                        style={[styles.memberRow, { borderTopColor: theme.border }]}>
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
                      </View>
                    ))}
                  </View>
                )}
              </ScrollView>
            ) : null}

            {chat ? (
              <Pressable
                disabled={!canChangeDisappearing}
                onPress={() => {
                  setCustomTtlValue('');
                  setCustomTtlUnit(3600);
                  setCustomTtlOpen(isCustomDisappearingActive);
                  setDisappearingOpen(true);
                }}
                style={[
                  styles.disappearingSettingsRow,
                  { borderTopColor: theme.border },
                ]}>
                <View style={styles.fileInfo}>
                  <Text style={[styles.fileName, { color: theme.text }]}>
                    Disappearing Messages
                  </Text>
                  <Text
                    style={[styles.fileSub, { color: theme.textSecondary }]}>
                    {chat.type === 'group' && !canChangeDisappearing
                      ? `${formatDisappearingDuration(currentDisappearingTtl)} · Only admins can change`
                      : formatDisappearingDuration(currentDisappearingTtl)}
                  </Text>
                </View>
                <SymbolView
                  name={{
                    ios: 'chevron.right',
                    android: 'chevron_right',
                    web: 'chevron_right',
                  }}
                  size={18}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={disappearingOpen}
        animationType="slide"
        transparent
        onRequestClose={() => {
          if (!disappearingBusy) setDisappearingOpen(false);
        }}>
        <View style={styles.profileBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            disabled={disappearingBusy}
            onPress={() => setDisappearingOpen(false)}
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
                Disappearing Messages
              </Text>
              <Pressable
                disabled={disappearingBusy}
                onPress={() => setDisappearingOpen(false)}
                hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>
            <Text style={[styles.fileSub, { color: theme.textSecondary }]}>
              New messages disappear after the selected time once everyone
              has read them. Messages already sent keep their original
              timer.
            </Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {DISAPPEARING_PRESETS.map((preset) => {
                const selected =
                  currentDisappearingTtl === preset.ttlSeconds;
                return (
                  <Pressable
                    key={preset.label}
                    disabled={disappearingBusy}
                    onPress={() => void handleSetDisappearing(preset.ttlSeconds)}
                    style={[styles.memberRow, { borderTopColor: theme.border }]}>
                    <View style={styles.fileInfo}>
                      <Text
                        style={[styles.fileName, { color: theme.text }]}>
                        {preset.label}
                      </Text>
                    </View>
                    <SymbolView
                      name={
                        selected
                          ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
                          : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }
                      }
                      size={20}
                      tintColor={
                        selected
                          ? Brand.colors.primary
                          : theme.textSecondary
                      }
                    />
                  </Pressable>
                );
              })}
              <Pressable
                disabled={disappearingBusy}
                onPress={() => setCustomTtlOpen((prev) => !prev)}
                style={[styles.memberRow, { borderTopColor: theme.border }]}>
                <View style={styles.fileInfo}>
                  <Text style={[styles.fileName, { color: theme.text }]}>
                    Custom
                  </Text>
                  {isCustomDisappearingActive ? (
                    <Text
                      style={[styles.fileSub, { color: theme.textSecondary }]}>
                      {formatDisappearingDuration(currentDisappearingTtl)}
                    </Text>
                  ) : null}
                </View>
                <SymbolView
                  name={
                    isCustomDisappearingActive
                      ? { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }
                      : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }
                  }
                  size={20}
                  tintColor={
                    isCustomDisappearingActive
                      ? Brand.colors.primary
                      : theme.textSecondary
                  }
                />
              </Pressable>
            </ScrollView>
            {customTtlOpen ? (
              <View style={styles.customTtlSection}>
                <View style={styles.customTtlRow}>
                  <TextInput
                    value={customTtlValue}
                    onChangeText={setCustomTtlValue}
                    keyboardType="decimal-pad"
                    placeholder="Duration"
                    placeholderTextColor={theme.textSecondary}
                    editable={!disappearingBusy}
                    style={[
                      styles.customTtlInput,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                        color: theme.text,
                      },
                    ]}
                  />
                  <View style={styles.customTtlUnits}>
                    {DISAPPEARING_CUSTOM_UNITS.map((unit) => {
                      const unitSelected = customTtlUnit === unit.multiplier;
                      return (
                        <Pressable
                          key={unit.label}
                          disabled={disappearingBusy}
                          onPress={() => setCustomTtlUnit(unit.multiplier)}
                          style={[
                            styles.customTtlUnitChip,
                            {
                              backgroundColor: unitSelected
                                ? Brand.colors.primary
                                : theme.backgroundElement,
                              borderColor: theme.border,
                            },
                          ]}>
                          <Text
                            style={{
                              color: unitSelected
                                ? Brand.colors.primaryForeground
                                : theme.text,
                              fontSize: 12,
                              fontWeight: '700',
                            }}>
                            {unit.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
                <Text
                  style={[
                    styles.fileSub,
                    {
                      color: isCustomTtlValid
                        ? theme.textSecondary
                        : theme.error,
                    },
                  ]}>
                  {isCustomTtlValid && customTtlSeconds !== null
                    ? `= ${formatDisappearingDuration(customTtlSeconds)}`
                    : 'Enter a duration between 30 seconds and 365 days.'}
                </Text>
                <Pressable
                  disabled={!isCustomTtlValid || disappearingBusy}
                  onPress={() => void handleSetDisappearing(customTtlSeconds)}
                  style={[
                    styles.profileActionBtn,
                    {
                      backgroundColor: Brand.colors.primary,
                      alignItems: 'center',
                      opacity: !isCustomTtlValid || disappearingBusy ? 0.5 : 1,
                    },
                  ]}>
                  <Text style={styles.profileActionPrimaryText}>
                    {disappearingBusy ? 'Updating…' : 'Set Custom Duration'}
                  </Text>
                </Pressable>
              </View>
            ) : disappearingBusy ? (
              <ActivityIndicator
                color={Brand.colors.primary}
                style={{ marginTop: 8 }}
              />
            ) : null}
          </View>
        </View>
      </Modal>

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
                      tintColor={selected ? Brand.colors.primary : theme.textSecondary}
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
                void forwardMessage(forwardTarget.id, forwardSelectedIds)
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
                  backgroundColor: Brand.colors.primary,
                  alignItems: 'center',
                  opacity: forwardSelectedIds.length === 0 || forwardSending ? 0.5 : 1,
                },
              ]}>
              <Text style={styles.profileActionPrimaryText}>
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
                          ? Brand.colors.primary
                          : theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: selected
                          ? Brand.colors.primaryForeground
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
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
                {reportSubmitting ? 'Submitting…' : 'Submit Report'}
              </Text>
            </Pressable>
          </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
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
    color: Brand.colors.primaryForeground,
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
  msgList: { flexGrow: 1, gap: 8, padding: 12 },
  olderLoading: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  bubble: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
    maxWidth: '80%',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  msgContent: { fontSize: 14, lineHeight: 20 },
  bubbleMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'flex-end',
  },
  reactionTag: { fontSize: 11 },
  msgTime: { fontSize: 10 },
  replyBar: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  replyText: { flex: 1, fontSize: 12 },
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
  previewFileIcon: {
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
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
  attachmentImageWrap: {
    gap: 4,
  },
  optimisticMediaWrap: {
    position: 'relative',
  },
  uploadRingWrap: {
    position: 'absolute',
    right: 6,
    bottom: 6,
  },
  uploadRetryBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 999,
    height: 28,
    justifyContent: 'center',
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 28,
  },
  attachmentImage: {
    borderRadius: 10,
    height: 180,
    width: 220,
  },
  attachmentImageFooter: {
    paddingHorizontal: 2,
  },
  attachmentMetaSmall: { fontSize: 11 },
  fileCard: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    minWidth: 200,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  fileIconWrap: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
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
    backgroundColor: 'rgba(0,0,0,0.55)',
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
  disappearingSettingsRow: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    paddingTop: 12,
  },
  customTtlSection: {
    gap: 10,
  },
  customTtlRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  customTtlInput: {
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  customTtlUnits: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  customTtlUnitChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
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
  profileStatus: { fontSize: 12, fontWeight: '600' },
  bioBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
    marginTop: 8,
    padding: 12,
    width: '100%',
  },
  bioLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  bioText: { fontSize: 13, lineHeight: 19 },
  profileActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
    marginTop: 12,
  },
  profileActionBtn: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  profileActionPrimaryText: {
    color: Brand.colors.primaryForeground,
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
    backgroundColor: '#EF4444',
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
