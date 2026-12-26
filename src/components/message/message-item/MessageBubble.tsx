import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AttachmentCard } from '@/components/message/chat/AttachmentCard';
import { VoiceMessageBubble } from '@/components/message/chat/VoiceMessageBubble';
import { UploadProgressRing } from '@/components/shared/loaders/UploadProgressRing';
import { Colors, withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Message } from '@/types/chat';
import { resolveReplyContext } from './message-helpers';

export { formatAttachmentBytes as formatBytes } from '@/components/message/chat/attachment-helpers';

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
  downloadProgress?: number;
  isDownloaded?: boolean;
  authToken: string | null;
  onLongPress: (msg: Message) => void;
  onPressReply?: (replyToId: string) => void;
  onPressReaction?: (msg: Message, emoji: string) => void;
  onOpenAttachment: (
    attachment: NonNullable<Message['attachment']>,
    e2eeMedia?: Message['e2eeMedia']
  ) => void;
  onPressImage?: (
    attachment: NonNullable<Message['attachment']>,
    e2eeMedia?: Message['e2eeMedia'],
    localUri?: string | null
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
  downloadProgress,
  isDownloaded,
  authToken,
  onLongPress,
  onPressReply,
  onPressReaction,
  onOpenAttachment,
  onPressImage,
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
  const canRenderMedia =
    !isDeleted && !(item.isEncrypted && Boolean(item.decryptionError));
  const isEncryptedVoice =
    canRenderMedia &&
    Boolean(item.isEncrypted && item.e2eeMedia?.isVoice && item.attachment);
  const attachment = canRenderMedia && !isEncryptedVoice ? item.attachment : null;
  const voice = canRenderMedia && !item.isEncrypted ? item.voice : null;
  const showTextLine =
    isDeleted ||
    Boolean(item.decryptionError) ||
    Boolean(item.content) ||
    (!attachment && !voice && !isEncryptedVoice);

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
          borderColor: isHighlighted ? theme.primary : theme.border,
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
                ? withAlpha(theme.shadow, 0.08)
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
                  : theme.primaryRing,
              },
            ]}
          />
          <View style={styles.replyQuoteBody}>
            {!replyContext.isUnavailable ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.replyQuoteSender,
                  { color: theme.primaryRing },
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
          <AttachmentCard
            attachment={attachment}
            e2eeMedia={item.e2eeMedia}
            isMine={isMine}
            theme={theme}
            authToken={authToken}
            isDownloading={isDownloading}
            downloadProgress={downloadProgress}
            isDownloaded={isDownloaded}
            onOpenAttachment={onOpenAttachment}
            onPressImage={onPressImage}
            onLongPress={() => onLongPress(item)}
          />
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
                tintColor={theme.onMedia}
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {isEncryptedVoice && item.attachment && item.e2eeMedia ? (
        <VoiceMessageBubble
          attachment={item.attachment}
          e2eeMedia={item.e2eeMedia}
        />
      ) : voice ? (
        <VoiceMessageBubble voice={voice} />
      ) : null}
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
                    ? theme.primaryRing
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
          <Text style={[styles.msgTime, { color: theme.primaryRing }]}>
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
          <Text style={[styles.msgTime, { color: theme.primaryRing }]}>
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
  bubble: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 5,
    maxWidth: '80%',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  bubbleMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'flex-end',
  },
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
    backgroundColor: Colors.light.backdrop,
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
