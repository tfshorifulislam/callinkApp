import {
  ArrowDownLeft,
  ArrowUpRight,
  History,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Video,
  X,
} from 'lucide-react-native';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Brand } from '@/constants/brand';
import { Colors } from '@/constants/theme';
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

function formatCallTimestamp(raw: string | null | undefined): string {
  if (!raw) return 'Unknown time';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return 'Unknown time';

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000);
  const timeLabel = date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });

  if (dayDiff === 0) return `Today, ${timeLabel}`;
  if (dayDiff === 1) return `Yesterday, ${timeLabel}`;
  const dateLabel = date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
  return `${dateLabel}, ${timeLabel}`;
}

export function CallHistoryModal({
  visible,
  conversationId,
  currentUserId,
  onClose,
}: CallHistoryModalProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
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
          limit: 10,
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
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
              paddingBottom: Math.max(16, insets.bottom + 8),
            },
          ]}>
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
          </View>

          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View
                style={[
                  styles.headerIconBadge,
                  { backgroundColor: theme.backgroundElement },
                ]}>
                <History size={18} color={theme.text} strokeWidth={2.1} />
              </View>
              <View style={styles.headerTextCol}>
                <Text style={[styles.title, { color: theme.text }]}>
                  Call History
                </Text>
                <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                  {items.length > 0
                    ? `${items.length} ${items.length === 1 ? 'call' : 'calls'} recorded`
                    : 'Voice and video activity'}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={({ pressed }) => [
                styles.closeBtn,
                { backgroundColor: theme.backgroundElement },
                pressed && { opacity: 0.72 },
              ]}>
              <X size={18} color={theme.textSecondary} strokeWidth={2.2} />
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
              showsVerticalScrollIndicator={false}
              onEndReached={() => {
                if (!loadingMore && page < totalPages) {
                  void fetchHistory(page + 1, true);
                }
              }}
              onEndReachedThreshold={0.4}
              ListEmptyComponent={
                <View style={styles.emptyState}>
                  <View
                    style={[
                      styles.emptyIconCircle,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Phone
                      size={22}
                      color={theme.textSecondary}
                      strokeWidth={2}
                    />
                  </View>
                  <Text style={[styles.emptyTitle, { color: theme.text }]}>
                    No calls yet
                  </Text>
                  <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                    Audio and video calls in this conversation will appear here.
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
                const isVideo = item.callType === 'video';
                const isMissedOrFailed =
                  item.status === 'missed' ||
                  item.status === 'rejected' ||
                  item.status === 'failed';
                const isIncomingMissed = !isOutgoing && item.status === 'missed';
                const isNeutralEnd =
                  item.status === 'cancelled' || item.status === 'busy';

                const iconTint = isMissedOrFailed
                  ? theme.error
                  : isNeutralEnd
                    ? theme.textSecondary
                    : Brand.colors.primaryRing;
                const iconBg = isMissedOrFailed
                  ? theme.dangerSoft
                  : isNeutralEnd
                    ? theme.card
                    : theme.brandSoft;

                const statusText = formatCallStatus(item.status);
                const statusColor = isMissedOrFailed
                  ? theme.error
                  : isNeutralEnd
                    ? theme.textSecondary
                    : Brand.colors.primaryRing;
                const statusPillBg = isMissedOrFailed
                  ? theme.dangerSoft
                  : isNeutralEnd
                    ? theme.card
                    : theme.brandSoft;

                const DirectionIcon = isOutgoing ? ArrowUpRight : ArrowDownLeft;
                const MediaIcon = isVideo ? Video : Phone;
                const AudioMainIcon = isMissedOrFailed
                  ? PhoneMissed
                  : isOutgoing
                    ? PhoneOutgoing
                    : PhoneIncoming;

                const callHeadline = isIncomingMissed
                  ? `Missed ${isVideo ? 'Video' : 'Audio'} Call`
                  : `${isOutgoing ? 'Outgoing' : 'Incoming'} ${isVideo ? 'Video' : 'Audio'} Call`;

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
                        { backgroundColor: iconBg, borderColor: theme.border },
                      ]}>
                      {isVideo ? (
                        <Video size={19} color={iconTint} strokeWidth={2.1} />
                      ) : (
                        <AudioMainIcon
                          size={18}
                          color={iconTint}
                          strokeWidth={2.1}
                        />
                      )}
                      {isVideo ? (
                        <View
                          style={[
                            styles.dirCornerBadge,
                            {
                              backgroundColor: theme.card,
                              borderColor: theme.border,
                            },
                          ]}>
                          <DirectionIcon
                            size={10}
                            color={iconTint}
                            strokeWidth={2.6}
                          />
                        </View>
                      ) : null}
                    </View>

                    <View style={styles.info}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rowTitle,
                          {
                            color: isIncomingMissed ? theme.error : theme.text,
                          },
                        ]}>
                        {callHeadline}
                      </Text>

                      <View style={styles.metaTagsRow}>
                        <View style={styles.inlineMeta}>
                          <DirectionIcon
                            size={11}
                            color={
                              isMissedOrFailed
                                ? theme.error
                                : theme.textSecondary
                            }
                            strokeWidth={2.3}
                          />
                          <Text
                            style={[
                              styles.metaTagText,
                              { color: theme.textSecondary },
                            ]}>
                            {isOutgoing ? 'Outgoing' : 'Incoming'}
                          </Text>
                        </View>
                        <Text
                          style={[
                            styles.metaDot,
                            { color: theme.textSecondary },
                          ]}>
                          ·
                        </Text>
                        <View style={styles.inlineMeta}>
                          <MediaIcon
                            size={11}
                            color={theme.textSecondary}
                            strokeWidth={2.2}
                          />
                          <Text
                            style={[
                              styles.metaTagText,
                              { color: theme.textSecondary },
                            ]}>
                            {isVideo ? 'Video' : 'Audio'}
                          </Text>
                        </View>
                      </View>

                      <Text
                        numberOfLines={1}
                        style={[styles.rowSub, { color: theme.textSecondary }]}>
                        {participantsLabel}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.timestampText,
                          { color: theme.textSecondary },
                        ]}>
                        {formatCallTimestamp(timestamp)}
                      </Text>
                    </View>

                    <View style={styles.rightCol}>
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor: statusPillBg,
                            borderColor: isNeutralEnd
                              ? theme.border
                              : 'transparent',
                          },
                        ]}>
                        <Text
                          style={[
                            styles.statusText,
                            { color: statusColor },
                          ]}>
                          {statusText}
                        </Text>
                      </View>
                      <Text
                        style={[
                          styles.durationText,
                          { color: theme.textSecondary },
                        ]}>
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
    backgroundColor: Colors.light.backdrop,
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: '84%',
    minHeight: 300,
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  centered: {
    alignItems: 'center',
    gap: 10,
    justifyContent: 'center',
    paddingVertical: 44,
  },
  closeBtn: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  dirCornerBadge: {
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    bottom: -2,
    height: 16,
    justifyContent: 'center',
    position: 'absolute',
    right: -2,
    width: 16,
  },
  durationText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    fontWeight: '600',
  },
  emptyIconCircle: {
    alignItems: 'center',
    borderRadius: 26,
    borderWidth: 1,
    height: 52,
    justifyContent: 'center',
    marginBottom: 4,
    width: 52,
  },
  emptyState: {
    alignItems: 'center',
    gap: 6,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 42,
  },
  emptySub: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  footerError: { alignItems: 'center', gap: 8, paddingVertical: 12 },
  footerErrorText: { fontSize: 12, textAlign: 'center' },
  handle: {
    borderRadius: 2,
    height: 4,
    width: 38,
  },
  handleWrap: {
    alignItems: 'center',
    paddingBottom: 6,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  headerIconBadge: {
    alignItems: 'center',
    borderRadius: 12,
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  headerLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    minWidth: 0,
  },
  headerTextCol: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  iconWrap: {
    alignItems: 'center',
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    height: 44,
    justifyContent: 'center',
    position: 'relative',
    width: 44,
  },
  info: { flex: 1, gap: 3, minWidth: 0 },
  inlineMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 3,
  },
  list: { gap: 8, paddingBottom: 12 },
  metaDot: {
    fontSize: 11,
    fontWeight: '700',
  },
  metaTagText: {
    fontSize: 11,
    fontWeight: '600',
  },
  metaTagsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  rightCol: {
    alignItems: 'flex-end',
    gap: 5,
    justifyContent: 'center',
  },
  row: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  rowSub: { fontSize: 11.5 },
  rowTitle: { fontSize: 14, fontWeight: '700' },
  statusPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusText: { fontSize: 11, fontWeight: '700' },
  subtitle: { fontSize: 12 },
  timestampText: { fontSize: 11, opacity: 0.9 },
  title: { fontSize: 17, fontWeight: '700' },
});
