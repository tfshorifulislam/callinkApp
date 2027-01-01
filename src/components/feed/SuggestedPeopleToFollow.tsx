import { useRouter } from "expo-router";
import { memo, useCallback, useMemo } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { withAlpha } from "@/constants/theme";
import { useSuggestedFollows } from "@/hooks/use-suggested-follows";
import { useTheme } from "@/hooks/use-theme";
import type { FollowUserItem } from "@/services/api/follows.api";

type SuggestedPersonCardProps = {
  item: FollowUserItem;
  acting: boolean;
  cardWidth: number;
  onFollow: (userId: string) => void;
  onOpenProfile: (item: FollowUserItem) => void;
};

const SuggestedPersonCard = memo(function SuggestedPersonCard({
  item,
  acting,
  cardWidth,
  onFollow,
  onOpenProfile,
}: SuggestedPersonCardProps) {
  const theme = useTheme();
  const user = item.user;

  const isFollowing =
    item.isFollowing ||
    item.followStatus === "following" ||
    item.followStatus === "self";

  const disabled = acting || isFollowing;

  return (
    <View
      style={[
        styles.card,
        {
          width: cardWidth,
          backgroundColor: theme.card,
          borderColor: withAlpha(theme.border, 0.85),
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View ${user.name}'s profile`}
        onPress={() => onOpenProfile(item)}
        style={({ pressed }) => [
          styles.profileArea,
          { opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <AvatarBadge uri={user.avatarUrl} name={user.name} size={48} />

        <View style={styles.nameRow}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
            {user.name}
          </Text>

          {user.isVerified ? (
            <VerifiedSeal size={13} style={styles.verified} />
          ) : null}
        </View>

        <Text
          numberOfLines={1}
          style={[styles.username, { color: theme.textSecondary }]}
        >
          @{user.username}
        </Text>
      </Pressable>

      <Pressable
        accessibilityLabel={
          isFollowing ? `${user.name} followed` : `Follow ${user.name}`
        }
        accessibilityRole="button"
        accessibilityState={{ busy: acting, disabled }}
        disabled={disabled}
        onPress={() => onFollow(user.id)}
        style={({ pressed }) => [
          styles.followButton,
          {
            backgroundColor: isFollowing
              ? theme.backgroundElement
              : theme.primary,
            borderColor: isFollowing ? theme.border : theme.primary,
            opacity: acting ? 0.65 : pressed ? 0.82 : 1,
          },
        ]}
      >
        {acting ? (
          <ActivityIndicator color={theme.primaryForeground} size="small" />
        ) : (
          <Text
            style={[
              styles.followButtonText,
              {
                color: isFollowing
                  ? theme.textSecondary
                  : theme.primaryForeground,
              },
            ]}
          >
            {isFollowing ? "Following" : "Follow"}
          </Text>
        )}
      </Pressable>
    </View>
  );
});

export const SuggestedPeopleToFollow = memo(function SuggestedPeopleToFollow({
  currentUserId,
  feedSessionKey,
}: {
  currentUserId: string;
  feedSessionKey: string;
}) {
  const theme = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();

  const { items, actingIds, handleFollow } = useSuggestedFollows({
    currentUserId,
    feedSessionKey,
  });

  const pageWidth = Math.max(0, width - 32);
  const pageInterval = pageWidth + 12;
  const cardWidth = Math.max(0, (pageWidth - 12) / 2);

  const pages = useMemo(() => {
    const result: FollowUserItem[][] = [];

    for (let i = 0; i < items.length; i += 2) {
      result.push(items.slice(i, i + 2));
    }

    return result;
  }, [items]);

  const handleOpenProfile = useCallback(
    (item: FollowUserItem) => {
      const user = item.user;

      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: user.id,
          viewUsername: user.username ?? "",
          viewName: user.name ?? "",
          viewAvatarUrl: user.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router],
  );

  if (items.length === 0) return null;

  return (
    <View
      style={[
        styles.section,
        { borderBottomColor: withAlpha(theme.border, 0.7) },
      ]}
    >
      <Text style={[styles.title, { color: theme.text }]}>
        Suggested People to Follow
      </Text>

      <FlatList
        horizontal
        data={pages}
        keyExtractor={(page) => page[0].user.id}
        renderItem={({ item: page }) => (
          <View
            style={[
              styles.page,
              {
                width: pageInterval,
              },
            ]}
          >
            <View style={styles.pageCards}>
              {page.map((person) => (
                <SuggestedPersonCard
                  key={person.user.id}
                  item={person}
                  acting={actingIds.has(person.user.id)}
                  cardWidth={cardWidth}
                  onFollow={handleFollow}
                  onOpenProfile={handleOpenProfile}
                />
              ))}
            </View>
          </View>
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.carouselContent}
        snapToInterval={pageInterval}
        snapToAlignment="start"
        decelerationRate="fast"
        disableIntervalMomentum={false}
        directionalLockEnabled
        bounces={false}
        removeClippedSubviews
        initialNumToRender={3}
        maxToRenderPerBatch={4}
        windowSize={3}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  section: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 12,
    paddingTop: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: -0.2,
    lineHeight: 20,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  carouselContent: {
    paddingHorizontal: 16,
  },
  page: {
    paddingRight: 12,
  },
  pageCards: {
    flexDirection: "row",
    gap: 12,
  },
  card: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "space-between",
    minHeight: 158,
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  profileArea: {
    alignItems: "center",
    alignSelf: "stretch",
    gap: 5,
    minWidth: 0,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "center",
    gap: 4,
    maxWidth: "100%",
  },
  name: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 18,
  },
  verified: {
    marginLeft: 0,
  },
  username: {
    fontSize: 11,
    lineHeight: 15,
    textAlign: "center",
  },
  followButton: {
    alignItems: "center",
    alignSelf: "stretch",
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: "center",
    marginTop: 10,
  },
  followButtonText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
