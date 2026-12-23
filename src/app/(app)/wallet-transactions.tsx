import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { WalletTransactionRow } from '@/components/home/WalletTransactionRow';
import { ListSkeleton } from '@/components/shared/SkeletonLayouts';
import { useTheme } from '@/hooks/use-theme';
import {
  getWalletTransactions,
  type WalletTransaction,
} from '@/services/api/wallet.api';

const PAGE_LIMIT = 20;

export default function WalletTransactionsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [total, setTotal] = useState(0);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const pageRef = useRef(1);
  const totalPagesRef = useRef(0);
  const loadingRef = useRef(false);

  const loadPage = useCallback(
    async (nextPage: number, mode: 'initial' | 'append' | 'refresh') => {
      if (loadingRef.current) return;
      if (mode === 'append' && nextPage > totalPagesRef.current) return;

      loadingRef.current = true;
      if (mode === 'append') {
        setLoadingMore(true);
      } else if (mode === 'refresh') {
        setRefreshing(true);
      } else {
        setLoadingInitial(true);
      }

      try {
        const result = await getWalletTransactions({
          page: nextPage,
          limit: PAGE_LIMIT,
        });

        pageRef.current = result.pagination.page;
        totalPagesRef.current = result.pagination.totalPages;
        setPage(result.pagination.page);
        setTotalPages(result.pagination.totalPages);
        setTotal(result.pagination.total);
        setTransactions((current) => {
          if (mode !== 'append') return result.items;
          const seenIds = new Set(current.map((item) => item.id));
          return [
            ...current,
            ...result.items.filter((item) => !seenIds.has(item.id)),
          ];
        });
        setError(null);
        setLoadMoreError(null);
      } catch {
        if (mode === 'append') {
          setLoadMoreError("Couldn't load more transactions");
        } else {
          setError("Couldn't load transaction history");
        }
      } finally {
        loadingRef.current = false;
        setLoadingInitial(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    },
    []
  );

  useFocusEffect(
    useCallback(() => {
      void loadPage(1, 'initial');
    }, [loadPage])
  );

  const handleEndReached = useCallback(() => {
    if (pageRef.current < totalPagesRef.current) {
      void loadPage(pageRef.current + 1, 'append');
    }
  }, [loadPage]);

  const renderFooter = () => {
    if (loadingMore) {
      return (
        <View style={styles.footerState}>
          <ActivityIndicator color={theme.primary} />
        </View>
      );
    }

    if (loadMoreError) {
      return (
        <View style={styles.footerState}>
          <Text style={[styles.footerError, { color: theme.textSecondary }]}>
            {loadMoreError}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading more transactions"
            onPress={() => void loadPage(pageRef.current + 1, 'append')}
            style={[styles.retryButton, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      );
    }

    if (total > 0 && page >= totalPages) {
      return (
        <Text style={[styles.endText, { color: theme.textSecondary }]}>
          Showing {transactions.length} of {total} transactions
        </Text>
      );
    }

    return null;
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => router.back()}
          style={[
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}>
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
        <Text style={[styles.title, { color: theme.text }]}>
          Transaction History
        </Text>
      </View>

      {loadingInitial && transactions.length === 0 ? (
        <ListSkeleton count={7} showAvatar={false} showTrailing />
      ) : error && transactions.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.stateTitle, { color: theme.text }]}>
            {error}
          </Text>
          <Text style={[styles.stateSub, { color: theme.textSecondary }]}>
            Check your connection and try again.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading transaction history"
            onPress={() => void loadPage(1, 'initial')}
            style={[styles.retryButton, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          contentContainerStyle={styles.listContent}
          data={transactions}
          initialNumToRender={12}
          ItemSeparatorComponent={() => <View style={styles.separator} />}
          keyExtractor={(item) => item.id}
          ListEmptyComponent={
            <View
              style={[
                styles.emptyCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <SymbolView
                name={{
                  ios: 'receipt',
                  android: 'receipt_long',
                  web: 'receipt_long',
                }}
                size={30}
                tintColor={theme.textSecondary}
              />
              <Text style={[styles.stateTitle, { color: theme.text }]}>
                No transactions yet
              </Text>
              <Text style={[styles.stateSub, { color: theme.textSecondary }]}>
                Your wallet transactions will appear here.
              </Text>
            </View>
          }
          ListFooterComponent={renderFooter}
          maxToRenderPerBatch={8}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.45}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadPage(1, 'refresh')}
              tintColor={theme.primary}
              colors={[theme.primary]}
            />
          }
          renderItem={({ item }) => (
            <WalletTransactionRow transaction={item} />
          )}
          showsVerticalScrollIndicator={false}
          windowSize={7}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  title: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  listContent: { padding: 16, paddingBottom: 28 },
  separator: { height: 10 },
  emptyCard: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    gap: 7,
    padding: 28,
  },
  stateTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  stateSub: { fontSize: 13, textAlign: 'center' },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
  footerState: { alignItems: 'center', gap: 10, paddingVertical: 18 },
  footerError: { fontSize: 13, textAlign: 'center' },
  endText: { fontSize: 12, paddingVertical: 18, textAlign: 'center' },
});
