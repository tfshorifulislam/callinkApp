import { useRouter } from 'expo-router';
import { ChevronLeft, Search, Users, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/use-theme';
import {
  addRecentSpace,
  getRecentSpaces,
  listSpaces,
} from '@/services/api/spaces.api';
import { consumePendingSpacePickerCallback } from '@/services/spaces/space-picker-bus';
import type { SpaceItem, SpaceSummary } from '@/types/chat';

export default function SpacePickerScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [recentSpaces, setRecentSpaces] = useState<SpaceSummary[]>([]);
  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    getRecentSpaces()
      .then((recent) => {
        if (active) setRecentSpaces(recent);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fetchSpaces = useCallback(async (searchText: string) => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await listSpaces({
        q: searchText.trim() || undefined,
        page: 1,
        limit: 30,
      });
      if (seq === requestSeqRef.current) {
        setSpaces(res.items);
      }
    } catch (err) {
      if (seq === requestSeqRef.current) {
        setError(
          err instanceof Error ? err.message : 'Could not load Spaces.'
        );
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchSpaces(query);
    }, query.trim() ? 220 : 0);
    return () => clearTimeout(timer);
  }, [query, fetchSpaces]);

  const handleSelectSpace = useCallback(
    async (space: SpaceSummary) => {
      await addRecentSpace(space);
      consumePendingSpacePickerCallback(space);
      router.back();
    },
    [router]
  );

  const trimmedQuery = query.trim();
  const showRecents = trimmedQuery.length === 0 && recentSpaces.length > 0;

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: theme.background }]}
      edges={['top', 'bottom']}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ChevronLeft size={24} color={theme.text} strokeWidth={2.2} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: theme.text }]}>
          Tag a Space
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.searchWrap}>
        <View
          style={[
            styles.searchBox,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Search size={16} color={theme.textSecondary} strokeWidth={2} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={setQuery}
            placeholder="Search Spaces..."
            placeholderTextColor={theme.textSecondary}
            cursorColor={theme.primary}
            selectionColor={theme.primary}
            style={[styles.searchInput, { color: theme.text }]}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable
              accessibilityLabel="Clear search"
              hitSlop={8}
              onPress={() => setQuery('')}
            >
              <X size={16} color={theme.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        data={spaces}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <>
            {showRecents ? (
              <View style={styles.sectionBlock}>
                <Text
                  style={[styles.sectionTitle, { color: theme.textSecondary }]}
                >
                  Recent
                </Text>
                {recentSpaces.map((recent) => (
                  <Pressable
                    key={recent.id}
                    onPress={() => void handleSelectSpace(recent)}
                    style={({ pressed }) => [
                      styles.row,
                      { borderBottomColor: theme.border },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.spaceIcon,
                        { backgroundColor: theme.backgroundElement },
                      ]}
                    >
                      <Users size={16} color={theme.primary} strokeWidth={2} />
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.spaceName, { color: theme.text }]}
                    >
                      {recent.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Text
              style={[
                styles.sectionTitle,
                { color: theme.textSecondary },
                showRecents && styles.sectionTitleSpaced,
              ]}
            >
              {trimmedQuery ? 'Results' : 'Spaces'}
            </Text>
          </>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() =>
              void handleSelectSpace({ id: item.id, name: item.name })
            }
            style={({ pressed }) => [
              styles.row,
              { borderBottomColor: theme.border },
              pressed && styles.pressed,
            ]}
          >
            <View
              style={[
                styles.spaceIcon,
                { backgroundColor: theme.backgroundElement },
              ]}
            >
              <Users size={16} color={theme.textSecondary} strokeWidth={2} />
            </View>
            <View style={styles.rowBody}>
              <Text
                numberOfLines={1}
                style={[styles.spaceName, { color: theme.text }]}
              >
                {item.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.spaceMeta, { color: theme.textSecondary }]}
              >
                {item.memberCount}{' '}
                {item.memberCount === 1 ? 'member' : 'members'}
                {item.description ? ` · ${item.description}` : ''}
              </Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={theme.primary} />
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <Text style={[styles.emptyText, { color: theme.error }]}>
                {error}
              </Text>
            </View>
          ) : (
            <View style={styles.centerBox}>
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                No Spaces found
              </Text>
            </View>
          )
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerSpacer: {
    width: 32,
  },
  searchWrap: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  searchBox: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  listContent: {
    paddingBottom: 24,
    paddingHorizontal: 16,
  },
  sectionBlock: {
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  sectionTitleSpaced: {
    marginTop: 10,
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
  },
  spaceIcon: {
    alignItems: 'center',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  spaceName: {
    fontSize: 15,
    fontWeight: '600',
  },
  spaceMeta: {
    fontSize: 12.5,
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: 28,
  },
  emptyText: {
    fontSize: 14,
  },
  pressed: {
    opacity: 0.7,
  },
});
