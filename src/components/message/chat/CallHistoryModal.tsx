import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { listConversationCalls } from '@/services/api/calls.api';
import type { CallRecord } from '@/types/chat';

type CallHistoryModalProps = {
  visible: boolean;
  conversationId: string;
  currentUserId: string;
  onClose: () => void;
};

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatCallStatus(status: CallRecord['status']): string {
  switch (status) {
    case 'completed':
    case 'ended':
      return 'Completed';
    case 'missed':
      return 'Missed';
    case 'rejected':
      return 'Declined';
    case 'cancelled':
      return 'Cancelled';
    case 'busy':
      return 'Busy';
    case 'failed':
      return 'Failed';
    case 'ringing':
      return 'Ringing';
    case 'accepted':
    case 'connected':
      return 'Ongoing';
    default:
      return status;
  }
}

export function CallHistoryModal({
  visible,
  conversationId,
  currentUserId,
  onClose,
}: CallHistoryModalProps) {
  const theme = useTheme();
  const [items, setItems] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchHistory = useCallback(
    async (nextPage = 1, append = false) => {
      if (!conversationId) return;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await listConversationCalls(conversationId, {
          page: nextPage,
          limit: 20,
        });
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to load call history.'
        );
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [conversationId]
  );

  useEffect(() => {
    if (!visible || !conversationId) return;
    const timer = setTimeout(() => {
      void fetchHistory(1, false);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [conversationId, fetchHistory, visible]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>Call History</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          {loading && items.length === 0 ? (
            <View style={styles.centered}>
              <ActivityIndicator color={Brand.colors.primary} />
            </View>
          ) : error && items.length === 0 ? (
            <View style={styles.centered}>
              <Text style={{ color: theme.error, fontSize: 13, textAlign: 'center' }}>
                {error}
              </Text>
              <Pressable
                onPress={() => void fetchHistory(1, false)}
                style={[styles.retryBtn, { borderColor: theme.border }]}>
                <Text style={{ color: theme.text, fontWeight: '600' }}>Retry</Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              data={items}
              keyExtractor={(item) => item.id}
              windowSize={7}
              maxToRenderPerBatch={6}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={styles.list}
              onEndReached={() => {
                if (!loadingMore && page < totalPages) {
                  void fetchHistory(page + 1, true);
                }
              }}
              onEndReachedThreshold={0.4}
              ListEmptyComponent={
                <View style={styles.centered}>
                  <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                    No calls in this conversation yet.
                  </Text>
                </View>
              }
              ListFooterComponent={
                loadingMore ? (
                  <View style={{ paddingVertical: 12 }}>
                    <ActivityIndicator color={Brand.colors.primary} />
                  </View>
                ) : error && items.length > 0 ? (
                  <View style={styles.footerError}>
                    <Text
                      style={[
                        styles.footerErrorText,
                        { color: theme.error },
                      ]}>
                      {error}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Retry loading more call history"
                      onPress={() => void fetchHistory(page + 1, true)}
                      style={[styles.retryBtn, { borderColor: theme.border }]}>
                      <Text style={{ color: theme.text, fontWeight: '600' }}>
                        Retry
                      </Text>
                    </Pressable>
                  </View>
                ) : undefined
              }
              renderItem={({ item }) => {
                const isOutgoing = item.callerId === currentUserId;
                const isMissedOrFailed =
                  item.status === 'missed' ||
                  item.status === 'rejected' ||
                  item.status === 'failed';
                const participantsLabel = item.isGroup
                  ? `${item.caller?.name || 'Member'} started group call`
                  : `${item.caller?.name || 'Unknown'} → ${item.receiver?.name || 'Unknown'}`;
                const timestamp = item.startedAt ?? item.createdAt;

                return (
                  <View
                    style={[
                      styles.row,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <View
                      style={[
                        styles.iconWrap,
                        { backgroundColor: theme.card },
                      ]}>
                      <SymbolView
                        name={
                          item.callType === 'video'
                            ? { ios: 'video.fill', android: 'videocam', web: 'videocam' }
                            : { ios: 'phone.fill', android: 'call', web: 'call' }
                        }
                        size={18}
                        tintColor={
                          isMissedOrFailed ? theme.error : Brand.colors.primaryRing
                        }
                      />
                    </View>

                    <View style={styles.info}>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowTitle, { color: theme.text }]}>
                        {isOutgoing ? 'Outgoing' : 'Incoming'}{' '}
                        {item.callType === 'video' ? 'Video' : 'Audio'} Call
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowSub, { color: theme.textSecondary }]}>
                        {participantsLabel}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowSub, { color: theme.textSecondary }]}>
                        {timestamp
                          ? new Date(timestamp).toLocaleString()
                          : 'Unknown time'}
                      </Text>
                    </View>

                    <View style={styles.rightCol}>
                      <Text
                        style={[
                          styles.statusText,
                          {
                            color: isMissedOrFailed
                              ? theme.error
                              : Brand.colors.primaryRing,
                          },
                        ]}>
                        {formatCallStatus(item.status)}
                      </Text>
                      <Text style={[styles.durationText, { color: theme.textSecondary }]}>
                        {formatDuration(item.durationSeconds)}
                      </Text>
                    </View>
                  </View>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    maxHeight: '82%',
    minHeight: 280,
    padding: 16,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: { fontSize: 18, fontWeight: '700' },
  centered: {
    alignItems: 'center',
    gap: 10,
    justifyContent: 'center',
    paddingVertical: 40,
  },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  footerError: { alignItems: 'center', gap: 8, paddingVertical: 12 },
  footerErrorText: { fontSize: 12, textAlign: 'center' },
  list: { gap: 8, paddingBottom: 16 },
  row: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  iconWrap: {
    alignItems: 'center',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  info: { flex: 1, gap: 2, minWidth: 0 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  rowSub: { fontSize: 11 },
  rightCol: { alignItems: 'flex-end', gap: 2 },
  statusText: { fontSize: 12, fontWeight: '700' },
  durationText: { fontSize: 11, fontWeight: '600' },
});
