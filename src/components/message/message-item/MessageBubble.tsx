import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { EncryptedAttachmentImage } from '@/components/message/chat/EncryptedAttachmentImage';
import { VoiceMessageBubble } from '@/components/message/chat/VoiceMessageBubble';
import { ManagedRemoteImage } from '@/components/shared/ManagedRemoteImage';
import { UploadProgressRing } from '@/components/shared/loaders/UploadProgressRing';
import { StatusVideoPlayer } from '@/components/shared/video/StatusVideoPlayer';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { resolveAttachmentUrl } from '@/services/api/messages.api';
import type { Message } from '@/types/chat';
import { resolveReplyContext } from './message-helpers';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isLocalAttachmentUri(url: string): boolean {
  return /^(file|content|ph|assets-library):\/\//i.test(url);
}

type ChatThemeColors = ReturnType<typeof useTheme>;

export type MessageBubbleProps = {
  item: Message;
  theme: ChatThemeColors;
  isMine: boolean;
  replyOriginal?: Message | null;
  replySenderName?: string;
  isHighlighted?: boolean;
  optimisticPercent?: number;
  isOptimisticFailed: boolean;
  isDownloading: boolean;
  authToken: string | null;
  onLongPress: (msg: Message) => void;
  onPressReply?: (replyToId: string) => void;
  onPressReaction?: (msg: Message, emoji: string) => void;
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
export const MessageBubble = memo(function MessageBubble({
  item,
  theme,
  isMine,
  replyOriginal,
  replySenderName,
  isHighlighted,
  optimisticPercent,
  isOptimisticFailed,
  isDownloading,
  authToken,
  onLongPress,
  onPressReply,
  onPressReaction,
  onOpenAttachment,
  onRetryOptimistic,
}: MessageBubbleProps) {
  const isDeleted = Boolean(item.deletedAt);
  const replyContext =
    !isDeleted && item.replyToId
      ? resolveReplyContext({
          replyToId: item.replyToId,
          localOriginal: replyOriginal,
          serverPreview: item.replyTo,
          resolveSenderName: () => replySenderName || 'User',
        })
      : null;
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
          backgroundColor: isHighlighted
            ? isMine
              ? theme.brandSoft
              : theme.backgroundSelected
            : isMine
              ? theme.bubbleOut
              : theme.bubbleIn,
          borderColor: isHighlighted ? Brand.colors.primary : theme.border,
          borderWidth: isHighlighted ? 1.5 : StyleSheet.hairlineWidth,
        },
      ]}>
      {replyContext && item.replyToId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            replyContext.isUnavailable
              ? 'Original message unavailable'
              : `Reply to ${replyContext.senderName}: ${replyContext.previewText}`
          }
          onPress={() => onPressReply?.(item.replyToId!)}
          onLongPress={() => onLongPress(item)}
          style={({ pressed }) => [
            styles.replyQuote,
            {
              backgroundColor: isMine
                ? 'rgba(0, 0, 0, 0.08)'
                : theme.backgroundElement,
              opacity: pressed ? 0.78 : 1,
            },
          ]}>
          <View
            style={[
              styles.replyAccentBar,
              {
                backgroundColor: replyContext.isUnavailable
                  ? theme.textSecondary
                  : Brand.colors.primaryRing,
              },
            ]}
          />
          <View style={styles.replyQuoteBody}>
            {!replyContext.isUnavailable ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.replyQuoteSender,
                  { color: Brand.colors.primaryRing },
                ]}>
                {replyContext.senderName}
              </Text>
            ) : null}
            <Text
              numberOfLines={2}
              style={[
                styles.replyQuoteText,
                {
                  color: replyContext.isUnavailable
                    ? theme.textSecondary
                    : theme.text,
                  fontStyle: replyContext.isUnavailable ? 'italic' : 'normal',
                },
              ]}>
              {replyContext.previewText}
            </Text>
          </View>
        </Pressable>
      ) : null}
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
      {!isDeleted && item.reactions && item.reactions.length > 0 ? (
        <View style={styles.reactionsRow}>
          {item.reactions.map((r) => (
            <Pressable
              key={r.emoji}
              accessibilityRole="button"
              accessibilityLabel={`${r.emoji} ${r.count}${r.reactedByMe ? ', selected' : ''}`}
              hitSlop={4}
              onPress={() => onPressReaction?.(item, r.emoji)}
              onLongPress={() => onLongPress(item)}
              style={({ pressed }) => [
                styles.reactionChip,
                {
                  backgroundColor: r.reactedByMe
                    ? theme.brandSoft
                    : theme.backgroundElement,
                  borderColor: r.reactedByMe
                    ? Brand.colors.primaryRing
                    : theme.border,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}>
              <Text style={styles.reactionEmoji}>{r.emoji}</Text>
              <Text
                style={[
                  styles.reactionCount,
                  {
                    color: r.reactedByMe ? theme.text : theme.textSecondary,
                  },
                ]}>
                {r.count}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.bubbleMeta}>
        {item.isPinned ? (
          <Text style={[styles.msgTime, { color: Brand.colors.primaryRing }]}>
            Pinned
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

const styles = StyleSheet.create({
  attachmentImage: {
    borderRadius: 10,
    height: 180,
    width: 220,
  },
  attachmentImageFooter: {
    paddingHorizontal: 2,
  },
  attachmentImageWrap: {
    gap: 4,
  },
  attachmentMetaSmall: { fontSize: 11 },
  bubble: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
    maxWidth: '80%',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  bubbleMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'flex-end',
  },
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
  msgContent: { fontSize: 14, lineHeight: 20 },
  msgTime: { fontSize: 10 },
  optimisticMediaWrap: {
    position: 'relative',
  },
  reactionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 2,
  },
  reactionChip: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { fontSize: 11, fontWeight: '700' },
  replyAccentBar: {
    borderRadius: 2,
    width: 3,
  },
  replyQuote: {
    borderRadius: 10,
    flexDirection: 'row',
    gap: 8,
    marginBottom: 2,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  replyQuoteBody: {
    flexShrink: 1,
    gap: 1,
    minWidth: 0,
  },
  replyQuoteSender: {
    fontSize: 11,
    fontWeight: '700',
  },
  replyQuoteText: {
    fontSize: 12,
    lineHeight: 16,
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
  uploadRingWrap: {
    position: 'absolute',
    right: 6,
    bottom: 6,
  },
});
