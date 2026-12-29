import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAppDispatch } from '@/store/hooks';
import { baseApi } from '@/store/api/baseApi';
import type { PublicUser } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { SearchSkeleton } from '@/components/shared/SkeletonLayouts';
import { VerifiedSeal } from '@/components/shared/VerifiedSeal';

type StatusUserSearchModalProps = {
  visible: boolean;
  onClose: () => void;
  /** Opens the search-results page for the given user(s). */
  onOpenPosts: (users: PublicUser[]) => void;
};

/**
 * User search for the Status page. Reuses the same `searchUsers` API
 * (`GET /users/search?q=`) and debounce pattern as the Group Create flow.
 * Name searches can match many users (their posts can be viewed together);
 * `@username` searches are treated as a single-user username lookup.
 */
export function StatusUserSearchModal({
  visible,
  onClose,
  onOpenPosts,
}: StatusUserSearchModalProps) {
  const theme = useTheme();
  const dispatch = useAppDispatch();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const searchSeqRef = useRef(0);

  const rawQuery = query.trim();
  const isUsernameSearch = rawQuery.startsWith('@');
  const searchTerm = isUsernameSearch ? rawQuery.slice(1).trim() : rawQuery;

  useEffect(() => {
    if (!visible) return;
    if (!searchTerm) {
      // Nothing to search: invalidate any in-flight response. The render
      // derives empty display values from the empty term, so no state
      // writes are needed here.
      searchSeqRef.current += 1;
      return;
    }
    const seq = ++searchSeqRef.current;
    const timer = setTimeout(() => {
      setLoading(true);
      setError(null);
      void dispatch(
        baseApi.endpoints.searchUsers.initiate({ query: searchTerm, limit: 25 }),
      )
        .unwrap()
        .then((users) => {
          if (seq !== searchSeqRef.current) return;
          const seen = new Set<string>();
          const deduped = (Array.isArray(users) ? users : []).filter(
            (user) => {
              if (!user?.id || typeof user.id !== 'string') return false;
              if (user.isBlocked) return false;
              if (seen.has(user.id)) return false;
              seen.add(user.id);
              return true;
            }
          );
          setResults(deduped);
          setSearched(true);
        })
        .catch((err) => {
          if (seq !== searchSeqRef.current) return;
          setResults([]);
          setError(
            err instanceof Error ? err.message : 'Could not search users.'
          );
          setSearched(true);
        })
        .finally(() => {
          if (seq === searchSeqRef.current) setLoading(false);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [visible, searchTerm, retryNonce]);

  const handleClose = () => {
    searchSeqRef.current += 1;
    setQuery('');
    setResults([]);
    setError(null);
    setSearched(false);
    setLoading(false);
    onClose();
  };

  // Display values are derived from the current term so clearing the
  // input immediately empties the list without effect-driven setState.
  const displayResults = searchTerm ? results : [];
  const displayError = searchTerm ? error : null;
  const displaySearched = searchTerm ? searched : false;

  // `@username` searches identify one user: prefer an exact username
  // match, otherwise fall back to the top result only. Name searches
  // aggregate every match.
  const exactUsernameMatches = isUsernameSearch
    ? displayResults.filter(
        (user) =>
          user.username?.toLowerCase() === searchTerm.toLowerCase()
      )
    : [];
  const aggregateUsers = isUsernameSearch
    ? exactUsernameMatches.length > 0
      ? exactUsernameMatches
      : displayResults.slice(0, 1)
    : displayResults;
  const showAggregate =
    displayResults.length > 1 && aggregateUsers.length > 0;
  const aggregateLabel = isUsernameSearch
    ? `Show posts by @${aggregateUsers[0]?.username ?? searchTerm}`
    : `Show posts from all ${displayResults.length} users`;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>
              Search users
            </Text>
            <Pressable onPress={handleClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search by name or @username"
            placeholderTextColor={theme.textSecondary}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            style={[
              styles.input,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
                color: theme.text,
              },
            ]}
          />

          {showAggregate ? (
            <Pressable
              onPress={() => onOpenPosts(aggregateUsers)}
              style={[
                styles.aggregateBtn,
                { backgroundColor: theme.primary },
              ]}
            >
              <Text
                style={[
                  styles.aggregateBtnText,
                  { color: theme.primaryForeground },
                ]}
              >
                {aggregateLabel}
              </Text>
            </Pressable>
          ) : null}

          {loading && searchTerm ? (
            <SearchSkeleton count={4} />
          ) : displayError ? (
            <View style={styles.stateWrap}>
              <Text style={[styles.errorText, { color: theme.error }]}>
                {displayError}
              </Text>
              <Pressable
                onPress={() => setRetryNonce((n) => n + 1)}
                hitSlop={8}
              >
                <Text style={[styles.retryText, { color: theme.primary }]}>
                  Retry
                </Text>
              </Pressable>
            </View>
          ) : displaySearched && displayResults.length === 0 ? (
            <View style={styles.stateWrap}>
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                No users found
              </Text>
            </View>
          ) : (
            <FlatList
              data={displayResults}
              keyExtractor={(u) => u.id}
              windowSize={7}
              maxToRenderPerBatch={6}
              removeClippedSubviews={Platform.OS === 'android'}
              style={styles.list}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <Pressable
                  accessibilityLabel={`Show posts by ${item.name}`}
                  onPress={() => onOpenPosts([item])}
                  style={styles.row}
                >
                  <AvatarBadge
                    uri={item.avatarUrl}
                    name={item.name}
                    size={36}
                  />
                  <View style={styles.meta}>
                    <View style={styles.nameRow}>
                      <Text
                        numberOfLines={1}
                        style={[styles.name, { color: theme.text }]}
                      >
                        {item.name}
                      </Text>
                      {item.isVerified ? <VerifiedSeal size={15} /> : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.sub, { color: theme.textSecondary }]}
                    >
                      @{item.username}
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
              )}
            />
          )}
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: Colors.light.mediaOverlayBg,
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 10,
    maxHeight: '85%',
    padding: 16,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: { fontSize: 18, fontWeight: '700' },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    height: 42,
    paddingHorizontal: 12,
  },
  aggregateBtn: {
    alignItems: 'center',
    borderRadius: 12,
    paddingVertical: 12,
  },
  aggregateBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  list: { maxHeight: 280 },
  row: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  meta: { flex: 1 },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  name: { flexShrink: 1, fontSize: 14, fontWeight: '600' },
  sub: { fontSize: 12 },
  stateWrap: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 20,
  },
  errorText: { fontSize: 13, textAlign: 'center' },
  retryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptyText: { fontSize: 13 },
});
