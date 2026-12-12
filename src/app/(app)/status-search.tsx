import { SymbolView } from 'expo-symbols';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useRef } from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { StatusPanel } from '@/components/home/StatusPanel';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { createConversation } from '@/services/api/conversations.api';

/**
 * Dedicated search-results page opened from the Status user-search modal.
 * Shows posts authored by the matched user(s) using the existing post UI
 * (StatusPanel in author-filter mode, backed by the per-author statuses
 * API). `userIds` is a comma-separated list: one id for a `@username`
 * search, many ids for a name search.
 */
export default function StatusSearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const currentUserId = session?.user.id ?? '';
  const params = useLocalSearchParams<{
    userIds?: string | string[];
    label?: string | string[];
  }>();
  const openingChatRef = useRef(false);

  const userIds = useMemo(() => {
    const raw = Array.isArray(params.userIds)
      ? params.userIds[0]
      : params.userIds;
    if (!raw) return [];
    return raw
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0 && id !== 'undefined' && id !== 'null');
  }, [params.userIds]);

  const labelParam = Array.isArray(params.label)
    ? params.label[0]
    : params.label;
  const title =
    labelParam && labelParam.length > 0
      ? labelParam
      : userIds.length === 1
        ? 'User posts'
        : `Posts from ${userIds.length} users`;

  const openChatWithUser = (userId: string) => {
    if (openingChatRef.current || !userId) return;
    openingChatRef.current = true;
    void (async () => {
      try {
        const { conversation } = await createConversation({
          participantId: userId,
        });
        router.push(`/(app)/chat/${conversation.id}` as never);
      } catch (err) {
        Alert.alert(
          'Status',
          err instanceof Error
            ? err.message
            : 'Could not open chat. Please try again.'
        );
      } finally {
        openingChatRef.current = false;
      }
    })();
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={({ pressed }) => [
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
            pressed && { opacity: 0.7 },
          ]}
        >
          <SymbolView
            name={{
              ios: 'chevron.left',
              android: 'arrow_back',
              web: 'arrow_back',
            }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>
        <View style={styles.headerText}>
          <Text
            numberOfLines={1}
            style={[styles.title, { color: theme.text }]}
          >
            {title}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.subtitle, { color: theme.textSecondary }]}
          >
            {userIds.length === 1
              ? 'Posts from this user'
              : `Posts from ${userIds.length} users`}
          </Text>
        </View>
      </View>

      {userIds.length > 0 ? (
        <StatusPanel
          currentUserId={currentUserId}
          chats={[]}
          onOpenChatWithUser={openChatWithUser}
          authorFilterUserIds={userIds}
          hideFeedHeader
        />
      ) : (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            No user selected
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Go back and search again.
          </Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 10,
    paddingHorizontal: 10,
    paddingTop: 8,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  headerText: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, fontWeight: '700' },
  subtitle: { fontSize: 12 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  emptySub: { fontSize: 13, textAlign: 'center' },
});
