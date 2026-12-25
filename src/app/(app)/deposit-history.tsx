import {
  ArrowLeft,
  Check,
  Clock,
  History,
  Plus,
  X,
} from 'lucide-react-native';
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

import { ListSkeleton } from '@/components/shared/SkeletonLayouts';
import { useTheme } from '@/hooks/use-theme';
import {
  getDepositRequests,
  type DepositRequest,
} from '@/services/api/wallet.api';
import {
  formatBdtFromPoisha,
  formatWalletDateTime,
} from '@/services/api/wallet-format';

const PAGE_LIMIT = 10;

const METHOD_LABELS: Record<DepositRequest['paymentMethod'], string> = {
  bkash: 'bKash',
  nagad: 'Nagad',
};

export default function DepositHistoryScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [requests, setRequests] = useState<DepositRequest[]>([]);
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
        const result = await getDepositRequests({
          page: nextPage,
          limit: PAGE_LIMIT,
        });

        pageRef.current = result.pagination.page;
        totalPagesRef.current = result.pagination.totalPages;
        setRequests((current) => {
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
          setLoadMoreError("Couldn't load more deposits");
        } else {
          setError("Couldn't load deposit history");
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

  const renderStatusChip = (request: DepositRequest) => {
    if (request.status === 'approved') {
      return (
        <View
          style={[styles.statusChip, { backgroundColor: theme.primary }]}>
          <Check size={12} color={theme.primaryForeground} />
          <Text
            style={[
              styles.statusChipText,
              { color: theme.primaryForeground },
            ]}>
            Approved
          </Text>
        </View>
      );
    }
    if (request.status === 'rejected') {
      return (
        <View
          style={[
            styles.statusChip,
            styles.statusChipRejected,
            { borderColor: theme.error },
          ]}>
          <X size={12} color={theme.error} />
          <Text style={[styles.statusChipText, { color: theme.error }]}>
            Rejected
          </Text>
        </View>
      );
    }
    return (
      <View
        style={[
          styles.statusChip,
          { backgroundColor: theme.brandSoft },
        ]}>
        <Clock size={12} color={theme.text} />
        <Text style={[styles.statusChipText, { color: theme.text }]}>
          Pending
        </Text>
      </View>
    );
  };

  const renderItem = ({ item }: { item: DepositRequest }) => (
    <View
      style={[
        styles.row,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
        },
      ]}>
      <View style={styles.rowTop}>
        <Text style={[styles.methodLabel, { color: theme.text }]}>
          {METHOD_LABELS[item.paymentMethod]}
        </Text>
        <Text style={[styles.amount, { color: theme.text }]}>
          {formatBdtFromPoisha(item.amountPoisha)}
        </Text>
      </View>
      <View style={styles.rowMiddle}>
        <Text
          style={[styles.metaText, { color: theme.textSecondary }]}>
          TrxID: {item.transactionId}
        </Text>
        {renderStatusChip(item)}
      </View>
      <Text style={[styles.metaText, { color: theme.textSecondary }]}>
        {formatWalletDateTime(item.createdAt)}
      </Text>
      {item.status === 'rejected' && item.rejectionReason ? (
        <Text style={[styles.rejectionReason, { color: theme.error }]}>
          Reason: {item.rejectionReason}
        </Text>
      ) : null}
    </View>
  );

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
            accessibilityLabel="Retry loading more deposits"
            onPress={() => void loadPage(pageRef.current + 1, 'append')}
            style={({ pressed }) => [
              styles.retryButton,
              { borderColor: theme.border, opacity: pressed ? 0.7 : 1 },
            ]}>
            <Text style={[styles.retryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      );
    }
    return null;
  };

  const renderEmpty = () => {
    if (loadingInitial) {
      return <ListSkeleton count={6} showAvatar={false} showTrailing />;
    }
    if (error) {
      return (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {error}
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Check your connection and try again.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading deposit history"
            onPress={() => void loadPage(1, 'initial')}
            style={[styles.retryButton, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.centered}>
        <History size={36} color={theme.textSecondary} />
        <Text style={[styles.emptyTitle, { color: theme.text }]}>
          No deposits yet
        </Text>
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          Your bKash and Nagad deposit requests will appear here.
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add money"
          onPress={() => void router.push('/deposit')}
          style={({ pressed }) => [
            styles.addButton,
            {
              backgroundColor: theme.primary,
              opacity: pressed ? 0.8 : 1,
            },
          ]}>
          <Plus size={16} color={theme.primaryForeground} />
          <Text
            style={[
              styles.addButtonText,
              { color: theme.primaryForeground },
            ]}>
            Add Money
          </Text>
        </Pressable>
      </View>
    );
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
          <ArrowLeft size={18} color={theme.text} />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>
          Deposit History
        </Text>
      </View>

      <FlatList
        data={requests}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListEmptyComponent={renderEmpty}
        ListFooterComponent={renderFooter}
        onEndReached={handleEndReached}
        onEndReachedThreshold={0.4}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadPage(1, 'refresh')}
            tintColor={theme.primary}
            colors={[theme.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
      />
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
  listContent: { padding: 16, paddingBottom: 32 },
  separator: { height: 10 },
  row: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
    padding: 14,
  },
  rowTop: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  methodLabel: { fontSize: 15, fontWeight: '700' },
  amount: { fontSize: 16, fontWeight: '800' },
  rowMiddle: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  metaText: { fontSize: 12, lineHeight: 17 },
  rejectionReason: { fontSize: 12, fontWeight: '600', lineHeight: 17 },
  statusChip: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  statusChipRejected: { borderWidth: 1 },
  statusChipText: { fontSize: 11, fontWeight: '700' },
  centered: {
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, textAlign: 'center' },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
  addButton: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  addButtonText: { fontSize: 14, fontWeight: '700' },
  footerState: { alignItems: 'center', gap: 8, paddingVertical: 16 },
  footerError: { fontSize: 13, textAlign: 'center' },
});
