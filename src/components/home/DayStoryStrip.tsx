import { SymbolView } from 'expo-symbols';
import { memo, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import type { StatusAuthor, StatusItem } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';

/**
 * Home "Day" story strip.
 *
 * A Day is not a separate content type: it is an ordinary text/image
 * status viewed inside its 24-hour lifetime. The strip normally renders
 * groups from the backend active-Day summary (one lightweight request,
 * metadata only — no media downloads); when that is unavailable it falls
 * back to groups derived from the already-loaded feed items via
 * `buildDayGroups`. The viewer/composer reuse the existing status APIs.
 */

export const DAY_TTL_MS = 24 * 60 * 60 * 1000;

/** One author's active Days, chronological (oldest first). */
export type DayGroup = {
  author: StatusAuthor;
  days: StatusItem[];
};

/**
 * A status counts as an active Day when it is text/image (video creation
 * is intentionally not part of the Day feature) and has not expired.
 * `expiresAt` is authoritative when present; legacy rows created before
 * the backend stamped expiry fall back to createdAt + 24h so they age
 * out the same way.
 */
export function isActiveDay(item: StatusItem, now: number = Date.now()): boolean {
  if (item.type !== 'text' && item.type !== 'image') return false;
  const expiresAt = item.expiresAt ? Date.parse(item.expiresAt) : NaN;
  if (Number.isFinite(expiresAt)) return expiresAt > now;
  const createdAt = Date.parse(item.createdAt);
  return Number.isFinite(createdAt) && createdAt + DAY_TTL_MS > now;
}

/**
 * Groups active Days by author (including the current user, whose group
 * drives the "Your Day" viewer). Group order follows the feed order
 * (newest activity first); days within a group are oldest first for
 * chronological viewing. Duplicate ids (e.g. feed + my-statuses merged
 * sources) are ignored after the first occurrence.
 */
export function buildDayGroups(
  items: StatusItem[],
  currentUserId: string,
  now: number = Date.now()
): DayGroup[] {
  void currentUserId;
  const byAuthor = new Map<string, DayGroup>();
  const seenIds = new Set<string>();
  for (const item of items) {
    if (!item?.id || !item.author?.id || seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    if (!isActiveDay(item, now)) continue;
    let group = byAuthor.get(item.author.id);
    if (!group) {
      group = { author: item.author, days: [] };
      byAuthor.set(item.author.id, group);
    }
    group.days.push(item);
  }
  // Feed items arrive newest-first; viewing is chronological.
  for (const group of byAuthor.values()) {
    group.days.reverse();
  }
  return Array.from(byAuthor.values());
}

type DayStoryStripProps = {
  currentUserId: string;
  myName: string;
  myAvatarUrl: string | null;
  groups: DayGroup[];
  viewedIds: readonly string[];
  onCreateDay: () => void;
  onOpenDay: (authorId: string) => void;
};

export const DayStoryStrip = memo(function DayStoryStrip({
  currentUserId,
  myName,
  myAvatarUrl,
  groups,
  viewedIds,
  onCreateDay,
  onOpenDay,
}: DayStoryStripProps) {
  const theme = useTheme();
  const viewedSet = useMemo(() => new Set(viewedIds), [viewedIds]);
  const ownGroup = groups.find((g) => g.author.id === currentUserId);
  const hasOwnDay = Boolean(ownGroup && ownGroup.days.length > 0);
  const ownHasUnviewed = ownGroup
    ? ownGroup.days.some((day) => !viewedSet.has(day.id))
    : false;
  const otherGroups = groups.filter((g) => g.author.id !== currentUserId);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      accessibilityLabel="Days">
      {/* Always first: the current user's own Day. Tapping opens their
          viewer when they have an active Day, otherwise the composer.
          The + badge is the separate always-create action. */}
      <Pressable
        onPress={() => (hasOwnDay ? onOpenDay(currentUserId) : onCreateDay())}
        accessibilityRole="button"
        accessibilityLabel={hasOwnDay ? 'View your Day' : 'Add to your Day'}
        style={styles.item}>
        <View style={styles.avatarWrap}>
          <View
            style={[
              styles.ring,
              {
                borderColor: !hasOwnDay
                  ? 'transparent'
                  : ownHasUnviewed
                    ? Brand.colors.primary
                    : theme.border,
                backgroundColor: theme.background,
              },
            ]}>
            <AvatarBadge uri={myAvatarUrl} name={myName || 'You'} size={54} />
          </View>
          <Pressable
            onPress={onCreateDay}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel="Add another Day"
            style={[
              styles.plusBadge,
              { backgroundColor: Brand.colors.primary, borderColor: theme.background },
            ]}>
            <SymbolView
              name={{ ios: 'plus', android: 'add', web: 'add' }}
              size={11}
              tintColor={Brand.colors.primaryForeground}
            />
          </Pressable>
        </View>
        <Text
          style={[styles.label, { color: theme.text }]}
          numberOfLines={1}>
          Your Day
        </Text>
      </Pressable>

      {otherGroups.map((group) => {
        const hasUnviewed = group.days.some((day) => !viewedSet.has(day.id));
        return (
          <Pressable
            key={group.author.id}
            onPress={() => onOpenDay(group.author.id)}
            accessibilityRole="button"
            accessibilityLabel={`View ${group.author.name}'s Day`}
            style={styles.item}>
            <View
              style={[
                styles.ring,
                {
                  borderColor: hasUnviewed
                    ? Brand.colors.primary
                    : theme.border,
                  backgroundColor: theme.background,
                },
              ]}>
              <AvatarBadge
                uri={group.author.avatarUrl}
                name={group.author.name}
                size={54}
              />
            </View>
            <Text
              style={[styles.label, { color: theme.text }]}
              numberOfLines={1}>
              {group.author.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
});

const styles = StyleSheet.create({
  content: {
    gap: 14,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  item: {
    alignItems: 'center',
    width: 68,
  },
  avatarWrap: {
    alignItems: 'center',
    height: 66,
    justifyContent: 'center',
    width: 66,
  },
  plusBadge: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 2,
    bottom: 1,
    height: 20,
    justifyContent: 'center',
    position: 'absolute',
    right: 1,
    width: 20,
  },
  ring: {
    borderRadius: 999,
    borderWidth: 2.5,
    padding: 2.5,
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 4,
    textAlign: 'center',
    width: 68,
  },
});
