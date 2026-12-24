import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CheckCheck,
  LogOut,
  Pin,
  PinOff,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react-native";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useColorScheme } from "@/hooks/use-color-scheme";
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

type MenuOption = {
  key: string;
  title: string;
  subtitle: string;
  Icon: LucideIcon;
  destructive?: boolean;
  onPress: () => void;
};

const SHEET_INITIAL_OFFSET = 460;
const SWIPE_DISMISS_DISTANCE = 76;
const SWIPE_DISMISS_VELOCITY = 0.65;

/**
 * Conversation action bottom sheet for pinning, muting, marking as read,
 * archiving, leaving a group, or deleting a chat.
 */
export function ConversationMenuModal({
  chat,
  onClose,
  onRefreshConversations,
  onMarkedRead,
}: ConversationMenuModalProps) {
  const theme = useTheme();
  const isDark = useColorScheme() === "dark";
  const insets = useSafeAreaInsets();

  const [renderedChat, setRenderedChat] = useState<Chat | null>(chat);
  const [translateY] = useState(() => new Animated.Value(SHEET_INITIAL_OFFSET));
  const [backdropOpacity] = useState(() => new Animated.Value(0));

  if (chat && chat !== renderedChat) {
    setRenderedChat(chat);
  }

  useEffect(() => {
    if (chat) {
      translateY.setValue(SHEET_INITIAL_OFFSET);
      backdropOpacity.setValue(0);
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.spring(translateY, {
          toValue: 0,
          damping: 26,
          stiffness: 290,
          mass: 0.9,
          useNativeDriver: true,
        }),
      ]).start();
    } else if (renderedChat) {
      Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 0,
          duration: 180,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: SHEET_INITIAL_OFFSET,
          duration: 200,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start(() => {
        setRenderedChat(null);
      });
    }
  }, [chat, renderedChat, translateY, backdropOpacity]);

  const animateClose = useCallback(() => {
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 180,
        easing: Easing.in(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: SHEET_INITIAL_OFFSET,
        duration: 200,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      setRenderedChat(null);
      onClose();
    });
  }, [backdropOpacity, onClose, translateY]);

  const runAction = useCallback(
    (action: (target: Chat) => void) => {
      if (!renderedChat) return;
      const target = renderedChat;
      animateClose();
      action(target);
    },
    [animateClose, renderedChat],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) =>
          gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => {
          if (gesture.dy > 0) {
            translateY.setValue(gesture.dy);
          }
        },
        onPanResponderRelease: (_, gesture) => {
          if (
            gesture.dy > SWIPE_DISMISS_DISTANCE ||
            gesture.vy > SWIPE_DISMISS_VELOCITY
          ) {
            animateClose();
            return;
          }
          Animated.spring(translateY, {
            toValue: 0,
            damping: 26,
            stiffness: 300,
            useNativeDriver: true,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateY, {
            toValue: 0,
            damping: 26,
            stiffness: 300,
            useNativeDriver: true,
          }).start();
        },
      }),
    [animateClose, translateY],
  );

  const options: MenuOption[] = renderedChat
    ? (() => {
        const isGroupAdmin =
          renderedChat.type === "group" &&
          renderedChat.currentUserRole === "admin";
        const isGroup = renderedChat.type === "group";

        const items: MenuOption[] = [
          {
            key: "pin",
            title: renderedChat.pinned
              ? "Unpin conversation"
              : "Pin conversation",
            subtitle: renderedChat.pinned
              ? "Remove from top of your messages"
              : "Keep at the top of your messages",
            Icon: renderedChat.pinned ? PinOff : Pin,
            onPress: () =>
              runAction((target) => {
                void pinConversation(target.id, !target.pinned).then(
                  onRefreshConversations,
                );
              }),
          },
          {
            key: "mute",
            title: renderedChat.muted
              ? "Unmute notifications"
              : "Mute notifications",
            subtitle: renderedChat.muted
              ? "Resume alerts for new messages"
              : "Silence alerts for this conversation",
            Icon: renderedChat.muted ? Bell : BellOff,
            onPress: () =>
              runAction((target) => {
                void muteConversation(target.id, !target.muted).then(
                  onRefreshConversations,
                );
              }),
          },
        ];

        if (renderedChat.unreadCount > 0) {
          items.push({
            key: "read",
            title: "Mark as read",
            subtitle: "Clear unread badge for this chat",
            Icon: CheckCheck,
            onPress: () =>
              runAction((target) => {
                void markConversationRead(target.id).then(() =>
                  onMarkedRead(target.id),
                );
              }),
          });
        }

        items.push({
          key: "archive",
          title: renderedChat.archived
            ? "Unarchive"
            : "Archive conversation",
          subtitle: renderedChat.archived
            ? "Return conversation to main inbox"
            : "Move out of your main inbox",
          Icon: renderedChat.archived ? ArchiveRestore : Archive,
          onPress: () =>
            runAction((target) => {
              void archiveConversation(target.id, !target.archived).then(
                onRefreshConversations,
              );
            }),
        });

        items.push({
          key: "destructive",
          title: isGroup
            ? isGroupAdmin
              ? "Delete group"
              : "Leave group"
            : "Delete conversation",
          subtitle: isGroup
            ? isGroupAdmin
              ? "Permanently remove group for all members"
              : "Exit this group conversation"
            : "Remove this conversation from your list",
          Icon: isGroup && !isGroupAdmin ? LogOut : Trash2,
          destructive: true,
          onPress: () =>
            runAction((target) => {
              if (
                target.type === "group" &&
                target.currentUserRole === "admin"
              ) {
                void deleteGroup(target.id).then(onRefreshConversations);
              } else if (target.type === "group") {
                void leaveGroup(target.id).then(onRefreshConversations);
              } else {
                void deleteConversation(target.id).then(onRefreshConversations);
              }
            }),
        });

        return items;
      })()
    : [];

  const sheetBg = isDark ? "#131518" : theme.card;
  const optionBg = isDark ? "#1B1E23" : theme.backgroundElement;
  const optionBorder = isDark
    ? "rgba(255, 255, 255, 0.08)"
    : "rgba(15, 23, 42, 0.08)";
  const iconBadgeBg = isDark
    ? "rgba(255, 255, 255, 0.06)"
    : "rgba(15, 23, 42, 0.06)";
  const destructiveBg = isDark
    ? "rgba(239, 68, 68, 0.10)"
    : "rgba(220, 38, 38, 0.07)";
  const destructiveBorder = isDark
    ? "rgba(239, 68, 68, 0.28)"
    : "rgba(220, 38, 38, 0.22)";
  const destructiveBadgeBg = isDark
    ? "rgba(239, 68, 68, 0.18)"
    : "rgba(220, 38, 38, 0.12)";

  return (
    <Modal
      visible={Boolean(renderedChat)}
      animationType="none"
      transparent
      statusBarTranslucent
      onRequestClose={animateClose}
    >
      <View style={styles.root}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.backdrop,
            { opacity: backdropOpacity },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={animateClose}
            accessibilityRole="button"
            accessibilityLabel="Close menu"
          />
        </Animated.View>

        {renderedChat ? (
          <Animated.View
            {...panResponder.panHandlers}
            style={[
              styles.sheet,
              {
                backgroundColor: sheetBg,
                borderColor: optionBorder,
                paddingBottom: Math.max(insets.bottom, 16) + 8,
                transform: [{ translateY }],
              },
            ]}
          >
            <View style={styles.handleWrap}>
              <View
                style={[
                  styles.handle,
                  {
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.24)"
                      : "rgba(15, 23, 42, 0.2)",
                  },
                ]}
              />
            </View>

            <View style={styles.headerRow}>
              <Text
                numberOfLines={1}
                style={[styles.title, { color: theme.text }]}
              >
                {renderedChat.name}
              </Text>
              <Pressable
                onPress={animateClose}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close conversation menu"
                style={({ pressed }) => [
                  styles.closeBtn,
                  { backgroundColor: iconBadgeBg },
                  pressed && styles.pressed,
                ]}
              >
                <X size={16} color={theme.textSecondary} strokeWidth={2.2} />
              </Pressable>
            </View>

            <View style={styles.cardsList}>
              {options.map((option) => {
                const { Icon } = option;
                const isDestructive = Boolean(option.destructive);
                return (
                  <Pressable
                    key={option.key}
                    onPress={option.onPress}
                    accessibilityRole="button"
                    accessibilityLabel={option.title}
                    style={({ pressed }) => [
                      styles.optionCard,
                      {
                        backgroundColor: isDestructive
                          ? destructiveBg
                          : optionBg,
                        borderColor: isDestructive
                          ? destructiveBorder
                          : optionBorder,
                      },
                      pressed && styles.optionPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.iconBadge,
                        {
                          backgroundColor: isDestructive
                            ? destructiveBadgeBg
                            : iconBadgeBg,
                        },
                      ]}
                    >
                      <Icon
                        size={18}
                        color={isDestructive ? theme.error : theme.text}
                        strokeWidth={2}
                      />
                    </View>
                    <View style={styles.optionCopy}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.optionTitle,
                          {
                            color: isDestructive ? theme.error : theme.text,
                          },
                        ]}
                      >
                        {option.title}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.optionSubtitle,
                          { color: theme.textSecondary },
                        ]}
                      >
                        {option.subtitle}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </Animated.View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    backgroundColor: "rgba(0, 0, 0, 0.56)",
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handleWrap: {
    alignItems: "center",
    paddingBottom: 12,
    paddingTop: 2,
  },
  handle: {
    borderRadius: 999,
    height: 4,
    width: 38,
  },
  headerRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
    marginBottom: 14,
    paddingHorizontal: 4,
  },
  title: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  closeBtn: {
    alignItems: "center",
    borderRadius: 999,
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  cardsList: {
    gap: 10,
  },
  optionCard: {
    alignItems: "center",
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    gap: 13,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  optionPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.99 }],
  },
  pressed: {
    opacity: 0.65,
  },
  iconBadge: {
    alignItems: "center",
    borderRadius: 11,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  optionCopy: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  optionTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  optionSubtitle: {
    fontSize: 12,
    fontWeight: "400",
  },
});
