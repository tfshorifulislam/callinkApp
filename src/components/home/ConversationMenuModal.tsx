import { Modal, Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";
import {
  archiveConversation,
  deleteConversation,
  deleteGroup,
  leaveGroup,
  muteConversation,
  pinConversation,
} from "@/services/api/conversations.api";
import { markConversationRead } from "@/services/api/messages.api";
import type { Chat } from "@/types/chat";

export interface ConversationMenuModalProps {
  chat: Chat | null;
  onClose: () => void;
  onRefreshConversations: () => void;
  onMarkedRead: (conversationId: string) => void;
}

/**
 * Conversation action menu modal for pinning, muting, marking as read,
 * archiving, leaving a group, or deleting a chat.
 */
export function ConversationMenuModal({
  chat,
  onClose,
  onRefreshConversations,
  onMarkedRead,
}: ConversationMenuModalProps) {
  const theme = useTheme();

  return (
    <Modal
      visible={Boolean(chat)}
      animationType="fade"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close menu"
        />
        {chat ? (
          <View
            style={[
              styles.card,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[styles.title, { color: theme.text }]}
            >
              {chat.name}
            </Text>

            <Pressable
              onPress={() => {
                const target = chat;
                onClose();
                void pinConversation(target.id, !target.pinned).then(
                  onRefreshConversations,
                );
              }}
              style={styles.action}
            >
              <Text style={[styles.actionText, { color: theme.text }]}>
                {chat.pinned ? "Unpin conversation" : "Pin conversation"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const target = chat;
                onClose();
                void muteConversation(target.id, !target.muted).then(
                  onRefreshConversations,
                );
              }}
              style={styles.action}
            >
              <Text style={[styles.actionText, { color: theme.text }]}>
                {chat.muted ? "Unmute notifications" : "Mute notifications"}
              </Text>
            </Pressable>

            {chat.unreadCount > 0 ? (
              <Pressable
                onPress={() => {
                  const target = chat;
                  onClose();
                  void markConversationRead(target.id).then(() =>
                    onMarkedRead(target.id),
                  );
                }}
                style={styles.action}
              >
                <Text style={[styles.actionText, { color: theme.text }]}>
                  Mark as read
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={() => {
                const target = chat;
                onClose();
                void archiveConversation(target.id, !target.archived).then(
                  onRefreshConversations,
                );
              }}
              style={styles.action}
            >
              <Text style={[styles.actionText, { color: theme.text }]}>
                {chat.archived ? "Unarchive" : "Archive conversation"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const target = chat;
                onClose();
                if (
                  target.type === "group" &&
                  target.currentUserRole === "admin"
                ) {
                  void deleteGroup(target.id).then(onRefreshConversations);
                } else if (target.type === "group") {
                  void leaveGroup(target.id).then(onRefreshConversations);
                } else {
                  void deleteConversation(target.id).then(
                    onRefreshConversations,
                  );
                }
              }}
              style={styles.action}
            >
              <Text style={[styles.actionText, { color: theme.error }]}>
                {chat.type === "group"
                  ? chat.currentUserRole === "admin"
                    ? "Delete group"
                    : "Leave group"
                  : "Delete conversation"}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: "rgba(0,0,0,0.45)",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    gap: 4,
    padding: 14,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 6,
    paddingHorizontal: 6,
  },
  action: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 11,
  },
  actionText: { fontSize: 14, fontWeight: "600" },
});
