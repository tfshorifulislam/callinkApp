import type {
  Message,
  MessageReactionSummary,
  MessageReplyPreview,
} from '@/types/chat';

export const MESSAGE_REACTION_EMOJIS = [
  '❤️',
  '😂',
  '😮',
  '😢',
  '😡',
  '👍',
  '👎',
] as const;

export type ResolvedReplyContext = {
  isUnavailable: boolean;
  senderName: string;
  previewText: string;
};

function formatDurationShort(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function normalizeCaptionIfDistinct(
  content: string | null | undefined,
  fileName: string | null | undefined
): string | null {
  const trimmed = (content ?? '').trim();
  if (!trimmed) return null;
  if (trimmed === '[Encrypted message]' || trimmed === '[Encrypted attachment]') {
    return null;
  }
  if (fileName && trimmed === fileName.trim()) {
    return null;
  }
  return trimmed;
}

/**
 * Resolves display context for a quoted reply target across both locally
 * loaded messages (which carry decrypted E2EE plaintext) and backend-supplied
 * `replyTo` previews (which resolve older paginated / un-loaded targets and
 * server-side deletion/expiry).
 */
export function resolveReplyContext(opts: {
  replyToId: string;
  localOriginal?: Message | null;
  serverPreview?: MessageReplyPreview | null;
  resolveSenderName: (
    senderId: string | null | undefined,
    fallbackName?: string | null
  ) => string;
}): ResolvedReplyContext {
  const { localOriginal, serverPreview, resolveSenderName } = opts;
  const unavailable = localOriginal
    ? Boolean(localOriginal.deletedAt)
    : serverPreview
      ? Boolean(serverPreview.isUnavailable || serverPreview.deletedAt)
      : true;

  const senderId = localOriginal?.senderId ?? serverPreview?.senderId;
  const senderName = resolveSenderName(senderId, serverPreview?.senderName);

  if (unavailable) {
    return {
      isUnavailable: true,
      senderName: senderId ? senderName : 'Message',
      previewText: 'Original message unavailable',
    };
  }

  const source = localOriginal ?? serverPreview!;
  const attachment = source.attachment;
  const voice = source.voice;

  if (source.messageType === 'voice' || voice) {
    const dur =
      voice && voice.durationMs > 0 ? ` (${formatDurationShort(voice.durationMs)})` : '';
    return {
      isUnavailable: false,
      senderName,
      previewText: `🎤 Voice message${dur}`,
    };
  }

  if (attachment) {
    const mime = (attachment.mimeType || '').toLowerCase();
    const caption = normalizeCaptionIfDistinct(source.content, attachment.fileName);
    if (mime.startsWith('image/')) {
      return {
        isUnavailable: false,
        senderName,
        previewText: caption ? `📷 Photo: ${caption}` : '📷 Photo',
      };
    }
    if (mime.startsWith('video/')) {
      return {
        isUnavailable: false,
        senderName,
        previewText: caption ? `🎥 Video: ${caption}` : '🎥 Video',
      };
    }
    return {
      isUnavailable: false,
      senderName,
      previewText: caption
        ? `📎 ${attachment.fileName}: ${caption}`
        : `📎 ${attachment.fileName || 'Attachment'}`,
    };
  }

  if (source.messageType === 'image') {
    const caption = normalizeCaptionIfDistinct(source.content, null);
    return {
      isUnavailable: false,
      senderName,
      previewText: caption ? `📷 Photo: ${caption}` : '📷 Photo',
    };
  }

  if (localOriginal?.isEncrypted && localOriginal.decryptionError) {
    return {
      isUnavailable: false,
      senderName,
      previewText: 'Unable to decrypt message',
    };
  }

  if (source.isEncrypted && (!source.content || source.content === '[Encrypted message]')) {
    return {
      isUnavailable: false,
      senderName,
      previewText: 'Encrypted message',
    };
  }

  if (localOriginal?.sharedStatus && !source.content) {
    return {
      isUnavailable: false,
      senderName,
      previewText: 'Shared a post',
    };
  }

  return {
    isUnavailable: false,
    senderName,
    previewText: (source.content || '').trim() || 'Message',
  };
}

/**
 * Optimistically toggles/switches a single user's reaction on a message,
 * matching backend single-reaction-per-user semantics:
 * - Tapping an already-active emoji removes it.
 * - Tapping a different emoji removes any prior reaction by this user and selects the new one.
 */
export function applyOptimisticReaction(
  reactions: MessageReactionSummary[] | undefined,
  emoji: string,
  currentUserId: string
): MessageReactionSummary[] {
  const list = Array.isArray(reactions) ? reactions : [];
  const wasSameActive = list.some(
    (r) =>
      r.emoji === emoji &&
      (r.reactedByMe || (currentUserId ? r.userIds.includes(currentUserId) : false))
  );

  const next: MessageReactionSummary[] = [];
  for (const r of list) {
    const hasMe =
      r.reactedByMe || (currentUserId ? r.userIds.includes(currentUserId) : false);
    if (!hasMe) {
      next.push(r);
      continue;
    }
    const filteredIds = currentUserId
      ? r.userIds.filter((id) => id !== currentUserId)
      : r.userIds;
    const nextCount = Math.max(0, r.count - 1);
    if (nextCount > 0) {
      next.push({
        emoji: r.emoji,
        count: nextCount,
        userIds: filteredIds,
        reactedByMe: false,
      });
    }
  }

  if (wasSameActive) {
    return next;
  }

  const targetIdx = next.findIndex((r) => r.emoji === emoji);
  if (targetIdx >= 0) {
    const target = next[targetIdx];
    const nextUserIds =
      currentUserId && !target.userIds.includes(currentUserId)
        ? [...target.userIds, currentUserId]
        : target.userIds;
    next[targetIdx] = {
      emoji,
      count: target.count + 1,
      userIds: nextUserIds,
      reactedByMe: true,
    };
  } else {
    next.push({
      emoji,
      count: 1,
      userIds: currentUserId ? [currentUserId] : [],
      reactedByMe: true,
    });
  }

  return next;
}
