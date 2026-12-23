import { ScrollView, StyleSheet, View } from 'react-native';

import {
  SkeletonBox,
  SkeletonCircle,
  SkeletonText,
} from '@/components/shared/Skeleton';
import { useTheme } from '@/hooks/use-theme';

/**
 * Threads-inspired status/feed skeleton: avatar, author & timestamp,
 * caption lines, and alternating 16:9 media placeholders.
 */
export function FeedSkeleton({ count = 4 }: { count?: number }) {
  const theme = useTheme();

  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.feedContainer}
    >
      {Array.from({ length: count }).map((_, index) => {
        const showMedia = index % 2 === 0;
        return (
          <View
            key={index}
            style={[styles.feedItem, { borderBottomColor: theme.border }]}
          >
            <View style={styles.feedRow}>
              <SkeletonCircle size={40} />
              <View style={styles.feedBody}>
                <View style={styles.feedMetaRow}>
                  <SkeletonText width={116} height={13} />
                  <SkeletonText width={42} height={11} />
                </View>
                <SkeletonText width="92%" height={12} style={styles.mt8} />
                <SkeletonText width="68%" height={12} style={styles.mt6} />
                {showMedia ? (
                  <SkeletonBox
                    height={186}
                    borderRadius={14}
                    style={styles.mt12}
                  />
                ) : null}
                <View style={styles.feedActionsRow}>
                  <SkeletonBox width={36} height={12} borderRadius={6} />
                  <SkeletonBox width={36} height={12} borderRadius={6} />
                  <SkeletonBox width={36} height={12} borderRadius={6} />
                </View>
              </View>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

/**
 * Chat conversation list skeleton: avatar circle, name + time, message preview.
 */
export function ChatListSkeleton({ count = 8 }: { count?: number }) {
  const theme = useTheme();

  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.listContainer}
    >
      {Array.from({ length: count }).map((_, index) => (
        <View
          key={index}
          style={[styles.chatRow, { borderBottomColor: theme.border }]}
        >
          <SkeletonCircle size={50} />
          <View style={styles.chatBody}>
            <View style={styles.chatTopRow}>
              <SkeletonText width={index % 2 === 0 ? 132 : 108} height={14} />
              <SkeletonText width={38} height={11} />
            </View>
            <SkeletonText
              width={index % 3 === 0 ? '82%' : '64%'}
              height={12}
              style={styles.mt8}
            />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * Generic list-row skeleton for notifications, mutuals, contacts,
 * transactions, deposit history, and contribution lists.
 */
export function ListSkeleton({
  count = 7,
  showAvatar = true,
  showTrailing = false,
}: {
  count?: number;
  showAvatar?: boolean;
  showTrailing?: boolean;
}) {
  const theme = useTheme();

  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.listContainer}
    >
      {Array.from({ length: count }).map((_, index) => (
        <View
          key={index}
          style={[styles.genericRow, { borderBottomColor: theme.border }]}
        >
          {showAvatar ? <SkeletonCircle size={44} /> : null}
          <View style={styles.genericRowBody}>
            <SkeletonText width={index % 2 === 0 ? '54%' : '42%'} height={14} />
            <SkeletonText
              width={index % 3 === 0 ? '84%' : '68%'}
              height={11}
              style={styles.mt8}
            />
          </View>
          {showTrailing ? (
            <SkeletonBox width={64} height={28} borderRadius={14} />
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * Search screen skeleton: optional search bar placeholder + result rows.
 */
export function SearchSkeleton({
  showSearchBar = false,
  count = 6,
}: {
  showSearchBar?: boolean;
  count?: number;
}) {
  const theme = useTheme();

  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.listContainer}
    >
      {showSearchBar ? (
        <View style={styles.searchBarWrap}>
          <SkeletonBox height={42} borderRadius={21} />
        </View>
      ) : null}
      {Array.from({ length: count }).map((_, index) => (
        <View
          key={index}
          style={[styles.genericRow, { borderBottomColor: theme.border }]}
        >
          <SkeletonCircle size={42} />
          <View style={styles.genericRowBody}>
            <SkeletonText width={index % 2 === 0 ? '48%' : '60%'} height={14} />
            <SkeletonText width="74%" height={11} style={styles.mt8} />
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

/**
 * Profile skeleton: avatar, name, username, bio, action buttons, and post grid.
 */
export function ProfileSkeleton() {
  const theme = useTheme();

  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.profileContainer}
    >
      <View style={styles.profileHeader}>
        <View style={styles.profileTopRow}>
          <View style={styles.profileIdentity}>
            <SkeletonText width={150} height={18} />
            <SkeletonText width={104} height={13} style={styles.mt8} />
          </View>
          <SkeletonCircle size={64} />
        </View>

        <SkeletonText width="88%" height={12} style={styles.mt14} />
        <SkeletonText width="62%" height={12} style={styles.mt6} />

        <View style={styles.profileButtonsRow}>
          <SkeletonBox width="48%" height={36} borderRadius={10} />
          <SkeletonBox width="48%" height={36} borderRadius={10} />
        </View>
      </View>

      <View style={[styles.profileTabsBar, { borderColor: theme.border }]}>
        <SkeletonText width={64} height={13} />
        <SkeletonText width={64} height={13} />
        <SkeletonText width={64} height={13} />
      </View>

      <View style={styles.profileGrid}>
        {Array.from({ length: 6 }).map((_, index) => (
          <SkeletonBox
            key={index}
            width="31.5%"
            height={112}
            borderRadius={10}
          />
        ))}
      </View>
    </ScrollView>
  );
}

/**
 * Chat detail skeleton: alternating incoming and outgoing message bubbles.
 */
export function ChatDetailSkeleton() {
  const rows: { mine: boolean; width: `${number}%`; height: number }[] = [
    { mine: false, width: '64%', height: 46 },
    { mine: true, width: '54%', height: 42 },
    { mine: false, width: '74%', height: 64 },
    { mine: true, width: '62%', height: 44 },
    { mine: false, width: '48%', height: 40 },
    { mine: true, width: '70%', height: 58 },
  ];

  return (
    <View style={styles.chatDetailContainer}>
      {rows.map((row, index) => (
        <View
          key={index}
          style={[
            styles.bubbleWrap,
            row.mine ? styles.bubbleRight : styles.bubbleLeft,
          ]}
        >
          <SkeletonBox
            width={row.width}
            height={row.height}
            borderRadius={18}
          />
        </View>
      ))}
    </View>
  );
}

/**
 * Detail / utility screen skeleton: hero summary card + stacked section cards.
 */
export function DetailPageSkeleton({ sections = 3 }: { sections?: number }) {
  const theme = useTheme();

  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.detailContainer}
    >
      <View
        style={[
          styles.detailCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <SkeletonText width={110} height={12} />
        <SkeletonText width={180} height={26} style={styles.mt12} />
        <SkeletonText width="76%" height={12} style={styles.mt12} />
      </View>

      {Array.from({ length: sections }).map((_, index) => (
        <View
          key={index}
          style={[
            styles.detailCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <SkeletonText width={136} height={14} />
          <SkeletonText width="92%" height={12} style={styles.mt12} />
          <SkeletonText width="70%" height={12} style={styles.mt8} />
          <SkeletonBox height={42} borderRadius={12} style={styles.mt14} />
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  feedContainer: {
    paddingBottom: 24,
  },
  feedItem: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  feedRow: {
    flexDirection: 'row',
    gap: 12,
  },
  feedBody: {
    flex: 1,
  },
  feedMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  feedActionsRow: {
    flexDirection: 'row',
    gap: 20,
    marginTop: 12,
  },
  listContainer: {
    paddingBottom: 24,
  },
  chatRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  chatBody: {
    flex: 1,
  },
  chatTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  genericRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  genericRowBody: {
    flex: 1,
  },
  searchBarWrap: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  profileContainer: {
    paddingBottom: 24,
  },
  profileHeader: {
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  profileTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  profileIdentity: {
    flex: 1,
    paddingRight: 16,
  },
  profileButtonsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
  },
  profileTabsBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 14,
  },
  profileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  chatDetailContainer: {
    flex: 1,
    gap: 12,
    justifyContent: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 18,
  },
  bubbleWrap: {
    flexDirection: 'row',
  },
  bubbleLeft: {
    justifyContent: 'flex-start',
  },
  bubbleRight: {
    justifyContent: 'flex-end',
  },
  detailContainer: {
    gap: 14,
    padding: 16,
  },
  detailCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  mt6: {
    marginTop: 6,
  },
  mt8: {
    marginTop: 8,
  },
  mt12: {
    marginTop: 12,
  },
  mt14: {
    marginTop: 14,
  },
});
