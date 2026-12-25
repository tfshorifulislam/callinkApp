import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Message } from '@/types/chat';
import { MESSAGE_REACTION_EMOJIS } from './message-helpers';

type MessageActionModalProps = {
  visible: boolean;
  message: Message | null;
  isMine: boolean;
  currentUserId: string;
  onClose: () => void;
  onSelectEmoji: (msg: Message, emoji: string) => void;
  onReply: (msg: Message) => void;
  onTogglePin: (msg: Message) => void;
  onForward: (msg: Message) => void;
  onToggleStar: (msg: Message) => void;
  onEdit?: (msg: Message) => void;
  onDelete?: (msg: Message) => void;
};

export function MessageActionModal({
  visible,
  message,
  isMine,
  currentUserId,
  onClose,
  onSelectEmoji,
  onReply,
  onTogglePin,
  onForward,
  onToggleStar,
  onEdit,
  onDelete,
}: MessageActionModalProps) {
  const theme = useTheme();
  if (!visible || !message) return null;

  const reactions = message.reactions ?? [];
  const activeEmoji =
    reactions.find(
      (r) =>
        r.reactedByMe ||
        (currentUserId ? r.userIds.includes(currentUserId) : false)
    )?.emoji ?? null;

  const canEdit =
    isMine &&
    message.messageType === 'text' &&
    !message.isEncrypted &&
    Boolean(message.content);

  return (
    <Modal
      visible
      animationType="fade"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel="Close message actions"
          onPress={onClose}
        />

        <View style={styles.sheetWrap}>
          {/* 7-emoji Unicode reaction bar: horizontally scrollable on extra-narrow
              screens so all 7 options remain accessible without clipping. */}
          <View
            style={[
              styles.reactionBarCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.reactionBarContent}
            >
              {MESSAGE_REACTION_EMOJIS.map((emoji) => {
                const selected = activeEmoji === emoji;
                return (
                  <Pressable
                    key={emoji}
                    accessibilityRole="button"
                    accessibilityLabel={`React with ${emoji}${selected ? ', selected' : ''}`}
                    hitSlop={4}
                    onPress={() => {
                      onClose();
                      onSelectEmoji(message, emoji);
                    }}
                    style={({ pressed }) => [
                      styles.emojiBtn,
                      {
                        backgroundColor: selected
                          ? theme.brandSoft
                          : theme.backgroundElement,
                        borderColor: selected
                          ? Brand.colors.primaryRing
                          : 'transparent',
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    <Text style={styles.emojiGlyph}>{emoji}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View
            style={[
              styles.menuCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Pressable
              onPress={() => {
                onClose();
                onReply(message);
              }}
              style={styles.menuItem}
            >
              <Text style={[styles.menuText, { color: theme.text }]}>Reply</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                onClose();
                onTogglePin(message);
              }}
              style={[styles.menuItem, { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <Text style={[styles.menuText, { color: theme.text }]}>
                {message.isPinned ? 'Unpin' : 'Pin'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                onClose();
                onForward(message);
              }}
              style={[styles.menuItem, { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <Text style={[styles.menuText, { color: theme.text }]}>Forward</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                onClose();
                onToggleStar(message);
              }}
              style={[styles.menuItem, { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <Text style={[styles.menuText, { color: theme.text }]}>
                {message.isStarred ? 'Unstar' : 'Star'}
              </Text>
            </Pressable>

            {canEdit && onEdit ? (
              <Pressable
                onPress={() => {
                  onClose();
                  onEdit(message);
                }}
                style={[styles.menuItem, { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}
              >
                <Text style={[styles.menuText, { color: theme.text }]}>Edit</Text>
              </Pressable>
            ) : null}

            {isMine && onDelete ? (
              <Pressable
                onPress={() => {
                  onClose();
                  onDelete(message);
                }}
                style={[styles.menuItem, { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}
              >
                <Text style={[styles.menuDanger, { color: theme.error }]}>
                  Delete
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={onClose}
              style={[styles.menuItem, { borderTopColor: theme.border, borderTopWidth: StyleSheet.hairlineWidth }]}
            >
              <Text style={[styles.menuCancel, { color: theme.textSecondary }]}>
                Cancel
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    alignItems: 'center',
    backgroundColor: Colors.light.backdropLight,
    flex: 1,
    justifyContent: 'flex-end',
    padding: 16,
  },
  sheetWrap: {
    gap: 10,
    maxWidth: 420,
    width: '100%',
  },
  reactionBarCard: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  reactionBarContent: {
    alignItems: 'center',
    flexGrow: 1,
    gap: 8,
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  emojiBtn: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1.5,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  emojiGlyph: {
    fontSize: 22,
  },
  menuCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  menuItem: {
    paddingHorizontal: 18,
    paddingVertical: 13,
  },
  menuText: {
    fontSize: 15,
    fontWeight: '600',
  },
  menuDanger: {
    fontSize: 15,
    fontWeight: '600',
  },
  menuCancel: {
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
});
