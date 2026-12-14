import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { resolveStatusMediaUrl } from '@/services/api/statuses.api';
import type { StatusItem } from '@/types/chat';
import type { DayGroup } from './DayStoryStrip';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';

/**
 * Full-screen Day viewer. Days are ordinary text/image statuses inside
 * their 24-hour lifetime (see DayStoryStrip), so this renders the
 * already-loaded status objects directly — no separate fetch per Day.
 * Groups/days arrive chronological per author; navigation moves day by
 * day, then author by author. Each displayed Day is marked viewed via
 * `onMarkViewed` (persisted locally by the parent; the backend has no
 * viewed endpoint).
 */

const DAY_DURATION_MS = 5000;
const TICK_MS = 50;
const SWIPE_THRESHOLD = 60;

function formatTimeAgo(createdAt: string): string {
  const ts = Date.parse(createdAt);
  if (!Number.isFinite(ts)) return '';
  const diffMs = Math.max(0, Date.now() - ts);
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function textColorForBackground(hex: string | null | undefined): string {
  const clean = (hex ?? '').replace('#', '');
  if (clean.length !== 6) return '#FFFFFF';
  const luminance =
    (0.2126 * parseInt(clean.slice(0, 2), 16) +
      0.7152 * parseInt(clean.slice(2, 4), 16) +
      0.0722 * parseInt(clean.slice(4, 6), 16)) /
    255;
  return luminance > 0.6 ? '#17232C' : '#FFFFFF';
}

type DayStoryViewerProps = {
  visible: boolean;
  groups: DayGroup[];
  initialAuthorId: string | null;
  onClose: () => void;
  onMarkViewed: (dayId: string) => void;
};

export function DayStoryViewer(props: DayStoryViewerProps) {
  if (!props.visible) return null;
  // Remount per opening (keyed by the tapped author) so navigation state
  // always initializes from the tapped circle without effect-synced resets.
  return (
    <DayStoryViewerInner
      key={props.initialAuthorId ?? 'day-viewer'}
      groups={props.groups}
      initialAuthorId={props.initialAuthorId}
      onClose={props.onClose}
      onMarkViewed={props.onMarkViewed}
    />
  );
}

function DayStoryViewerInner({
  groups,
  initialAuthorId,
  onClose,
  onMarkViewed,
}: Omit<DayStoryViewerProps, 'visible'>) {
  const insets = useSafeAreaInsets();
  const startIndex = Math.max(
    0,
    groups.findIndex((g) => g.author.id === initialAuthorId)
  );
  const [userIndex, setUserIndex] = useState(startIndex);
  const [dayIndex, setDayIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);

  const group: DayGroup | undefined = groups[userIndex];
  const day: StatusItem | undefined = group?.days[dayIndex];

  const advance = useCallback(() => {
    if (!group) {
      onClose();
      return;
    }
    if (dayIndex < group.days.length - 1) {
      setDayIndex(dayIndex + 1);
    } else if (userIndex < groups.length - 1) {
      setUserIndex(userIndex + 1);
      setDayIndex(0);
    } else {
      onClose();
      return;
    }
    setProgress(0);
  }, [group, dayIndex, userIndex, groups.length, onClose]);

  const goBack = useCallback(() => {
    if (dayIndex > 0) {
      setDayIndex(dayIndex - 1);
    } else if (userIndex > 0) {
      const prev = groups[userIndex - 1];
      setUserIndex(userIndex - 1);
      setDayIndex(Math.max(0, prev.days.length - 1));
    }
    setProgress(0);
  }, [dayIndex, userIndex, groups]);

  const goToUser = useCallback(
    (delta: 1 | -1) => {
      const next = userIndex + delta;
      if (next < 0 || next >= groups.length) return;
      setUserIndex(next);
      setDayIndex(delta === -1 ? Math.max(0, groups[next].days.length - 1) : 0);
      setProgress(0);
    },
    [userIndex, groups]
  );

  // Mark the currently displayed Day as viewed.
  useEffect(() => {
    if (day?.id) onMarkViewed(day.id);
  }, [day?.id, onMarkViewed]);

  // Auto-advance timer with progress bar fill.
  const currentDayId = day?.id;
  useEffect(() => {
    if (paused || !currentDayId) return;
    const timer = setInterval(() => {
      setProgress((p) => {
        const next = p + TICK_MS / DAY_DURATION_MS;
        if (next >= 1) {
          advance();
          return 0;
        }
        return next;
      });
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [paused, currentDayId, advance]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.abs(gesture.dx) > 12 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy),
        onPanResponderRelease: (_evt, gesture) => {
          if (gesture.dx < -SWIPE_THRESHOLD) goToUser(1);
          else if (gesture.dx > SWIPE_THRESHOLD) goToUser(-1);
        },
      }),
    [goToUser]
  );

  if (!group || !day) return null;

  const imageUri =
    day.type === 'image' ? resolveStatusMediaUrl(day.imageUrl) : null;

  return (
    <Modal
      visible
      animationType="fade"
      transparent={false}
      onRequestClose={onClose}
      statusBarTranslucent>
      <View style={styles.container} {...panResponder.panHandlers}>
        {/* Day content */}
        {day.type === 'image' && imageUri ? (
          <View style={styles.mediaWrap}>
            <Image
              source={{ uri: imageUri }}
              style={styles.mediaFill}
              contentFit="contain"
              recyclingKey={day.id}
            />
            {day.textContent ? (
              <View style={styles.captionBar}>
                <Text style={styles.captionText}>{day.textContent}</Text>
              </View>
            ) : null}
          </View>
        ) : (
          <View
            style={[
              styles.textWrap,
              { backgroundColor: day.backgroundColor ?? '#273A48' },
            ]}>
            <Text
              style={[
                styles.textDay,
                { color: textColorForBackground(day.backgroundColor) },
              ]}>
              {day.textContent}
            </Text>
          </View>
        )}

        {/* Tap navigation zones */}
        <Pressable
          style={[styles.tapZone, styles.tapLeft]}
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel="Previous Day"
        />
        <Pressable
          style={[styles.tapZone, styles.tapRight]}
          onPress={advance}
          accessibilityRole="button"
          accessibilityLabel="Next Day"
        />
        <Pressable
          style={[styles.tapZone, styles.tapCenter]}
          onPressIn={() => setPaused(true)}
          onPressOut={() => setPaused(false)}
          accessibilityRole="button"
          accessibilityLabel="Hold to pause"
        />

        {/* Header: progress, author, close */}
        <View
          style={[
            styles.header,
            { paddingTop: Math.max(insets.top, 12) + 4 },
          ]}>
          <View style={styles.progressRow}>
            {group.days.map((d, i) => (
              <View key={d.id} style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    i < dayIndex && styles.progressDone,
                    i === dayIndex && {
                      width: `${Math.round(progress * 100)}%`,
                    },
                  ]}
                />
              </View>
            ))}
          </View>
          <View style={styles.authorRow}>
            <AvatarBadge
              uri={group.author.avatarUrl}
              name={group.author.name}
              size={36}
            />
            <Text style={styles.authorName} numberOfLines={1}>
              {group.author.name}
            </Text>
            <Text style={styles.authorTime}>
              {formatTimeAgo(day.createdAt)}
            </Text>
            <View style={styles.headerSpacer} />
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close Day viewer">
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={22}
                tintColor="#FFFFFF"
              />
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#000000',
    flex: 1,
  },
  mediaWrap: {
    flex: 1,
  },
  mediaFill: {
    height: '100%',
    width: '100%',
  },
  captionBar: {
    alignSelf: 'stretch',
    backgroundColor: 'rgba(0,0,0,0.35)',
    bottom: 36,
    left: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    position: 'absolute',
    right: 16,
  },
  captionText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '500',
  },
  textWrap: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  textDay: {
    fontSize: 26,
    fontWeight: '700',
    textAlign: 'center',
  },
  tapZone: {
    bottom: 0,
    position: 'absolute',
    top: 0,
  },
  tapLeft: {
    left: 0,
    width: '32%',
  },
  tapCenter: {
    left: '32%',
    width: '36%',
  },
  tapRight: {
    right: 0,
    width: '32%',
  },
  header: {
    left: 0,
    paddingHorizontal: 16,
    paddingBottom: 10,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 4,
    marginBottom: 12,
  },
  progressTrack: {
    backgroundColor: 'rgba(255,255,255,0.35)',
    borderRadius: 999,
    flex: 1,
    height: 3,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: '#FFFFFF',
    height: '100%',
    width: 0,
  },
  progressDone: {
    width: '100%',
  },
  authorRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  authorName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    maxWidth: 180,
  },
  authorTime: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 12,
  },
  headerSpacer: {
    flex: 1,
  },
});
