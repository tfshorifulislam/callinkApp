import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import type { Chat } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';

function formatListTime(isoString: string | null): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);

  if (dayDiff <= 0) {
    return date.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  if (dayDiff === 1) return 'Yesterday';
  if (dayDiff < 7) {
    return date.toLocaleDateString('en-US', { weekday: 'short' });
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

type ConversationRowProps = {
  chat: Chat;
  onPress: (chat: Chat) => void;
  onOpenMenu: (chat: Chat) => void;
};

export const ConversationRow = memo(function ConversationRow({
  chat,
  onPress,
  onOpenMenu,
}: ConversationRowProps) {
  const theme = useTheme();
  const isGroup = chat.type === 'group';
  const isBlocked =
    !isGroup &&
    (chat.relationshipStatus === 'blocked' || chat.requestStatus === 'rejected');
  const avatarUrl = chat.avatar ?? chat.participant?.avatarUrl ?? null;
  const isOnline = !isGroup && !isBlocked && chat.online;
  const hasUnread = chat.unreadCount > 0;
  const timeLabel = formatListTime(chat.lastMessageAt ?? chat.updatedAt);

  const previewText = isBlocked
    ? 'Blocked conversation'
    : chat.requestStatus === 'pending'
      ? 'Message request'
      : chat.lastMessage || (isGroup ? `${chat.memberCount} members` : 'Say hello');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open conversation with ${chat.name}`}
      onPress={() => onPress(chat)}
      onLongPress={() => onOpenMenu(chat)}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: hasUnread ? theme.card : 'transparent',
          borderColor: hasUnread ? theme.border : 'transparent',
        },
        pressed && { backgroundColor: theme.backgroundElement },
      ]}>
      <AvatarBadge
        uri={avatarUrl}
        name={chat.name}
        size={46}
        online={isOnline}
        isGroup={isGroup}
      />

      <View style={styles.body}>
        <View style={styles.topLine}>
          <View style={styles.nameWrap}>
            <Text
              numberOfLines={1}
              style={[
                styles.name,
                { color: theme.text, fontWeight: hasUnread ? '700' : '600' },
              ]}>
              {chat.name}
            </Text>
            {chat.pinned ? (
              <SymbolView
                name={{ ios: 'pin.fill', android: 'push_pin', web: 'push_pin' }}
                size={12}
                tintColor={Brand.colors.primaryRing}
              />
            ) : null}
            {chat.muted ? (
              <SymbolView
                name={{ ios: 'bell.slash.fill', android: 'notifications_off', web: 'notifications_off' }}
                size={12}
                tintColor={theme.textSecondary}
              />
            ) : null}
          </View>
          {timeLabel ? (
            <Text
              style={[
                styles.time,
                { color: hasUnread ? Brand.colors.primaryRing : theme.textSecondary },
              ]}>
              {timeLabel}
            </Text>
          ) : null}
        </View>

        <View style={styles.bottomLine}>
          <Text
            numberOfLines={1}
            style={[
              styles.preview,
              {
                color: hasUnread ? theme.text : theme.textSecondary,
                fontWeight: hasUnread ? '600' : '400',
              },
            ]}>
            {previewText}
          </Text>

          <View style={styles.rightMeta}>
            {hasUnread ? (
              <View style={styles.unreadPill}>
                <Text
                  style={[
                    styles.unreadText,
                    { color: theme.primaryForeground },
                  ]}>
                  {chat.unreadCount > 99 ? '99+' : chat.unreadCount}
                </Text>
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Conversation actions for ${chat.name}`}
              hitSlop={8}
              onPress={() => onOpenMenu(chat)}
              style={({ pressed }) => [styles.menuBtn, pressed && { opacity: 0.6 }]}>
              <SymbolView
                name={{ ios: 'ellipsis', android: 'more_vert', web: 'more_vert' }}
                size={16}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  body: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  topLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  nameWrap: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    minWidth: 0,
  },
  name: {
    flexShrink: 1,
    fontSize: 15,
  },
  time: {
    fontSize: 11,
    fontWeight: '500',
  },
  bottomLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  preview: {
    flex: 1,
    fontSize: 13,
  },
  rightMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  unreadPill: {
    alignItems: 'center',
    backgroundColor: Brand.colors.primary,
    borderRadius: 999,
    justifyContent: 'center',
    minWidth: 20,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  unreadText: {
    fontSize: 11,
    fontWeight: '700',
  },
  menuBtn: {
    alignItems: 'center',
    borderRadius: 12,
    height: 28,
    justifyContent: 'center',
    width: 24,
  },
});
