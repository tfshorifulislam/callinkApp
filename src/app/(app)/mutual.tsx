import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useState } from "react";
import {
  BackHandler,
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { MutualsList } from "@/components/mutuals/MutualsList";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import {
  BottomNavBar,
  type HomeBottomTab,
} from "@/components/shared/navigation/BottomNavBar";
import { useBottomNavScroll } from "@/hooks/use-bottom-nav-scroll";
import {
  useHorizontalSwipe,
  type HorizontalSwipeInfo,
} from "@/hooks/use-horizontal-swipe";
import { type MutualTabKey, useMutualsData } from "@/hooks/use-mutuals-data";
import { Colors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import type { MutualUser } from "@/store/api/baseApi";

const TABS: { key: MutualTabKey; label: string }[] = [
  { key: "incoming", label: "Mutual Request" },
  { key: "all", label: "All Mutual" },
  { key: "outgoing", label: "Mutual Sends" },
];

export default function MutualScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id ?? "";

  const params = useLocalSearchParams<{
    initialTab?: string | string[];
    from?: string | string[];
  }>();
  const initialTabParam = Array.isArray(params.initialTab)
    ? params.initialTab[0]
    : params.initialTab;
  const fromParam = Array.isArray(params.from) ? params.from[0] : params.from;
  const initialTab: MutualTabKey =
    initialTabParam === "all" || initialTabParam === "outgoing"
      ? initialTabParam
      : "incoming";
  const fromProfile = fromParam === "profile";

  const [activeTab, setActiveTab] = useState<MutualTabKey>(initialTab);
  const { navVisible, handleScroll } = useBottomNavScroll();

  const {
    incomingTotal,
    activeState,
    isOffline,
    actingIds,
    navOnline,
    navUnreadTotal,
    loadActiveTab,
    handleAccept,
    handleReject,
    handleCancel,
    handleUnmutual,
    markIncomingViewed,
    handleLoadMore,
  } = useMutualsData(userId, activeTab);

  const goToStatusHome = useCallback(() => {
    router.navigate({
      pathname: "/",
      params: { homeTab: "status", homeTabAt: String(Date.now()) },
    } as never);
  }, [router]);

  const goBack = useCallback(() => {
    if (fromProfile) {
      router.back();
    } else {
      goToStatusHome();
    }
  }, [fromProfile, goToStatusHome, router]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        goBack();
        return true;
      });
      return () => sub.remove();
    }, [goBack]),
  );

  useFocusEffect(
    useCallback(() => {
      void loadActiveTab(activeTab, 1, "refresh");
    }, [loadActiveTab, activeTab]),
  );

  const handleTabPress = useCallback(
    (tab: MutualTabKey) => {
      setActiveTab(tab);
      void loadActiveTab(tab, 1, "refresh");
    },
    [loadActiveTab],
  );

  const handleSelectTab = useCallback(
    (tab: HomeBottomTab) => {
      router.navigate({
        pathname: "/",
        params: { homeTab: tab, homeTabAt: String(Date.now()) },
      } as never);
    },
    [router],
  );

  const handleNavPost = useCallback(() => {
    const ts = String(Date.now());
    router.navigate({
      pathname: "/",
      params: { homeTab: "status", homeTabAt: ts, openComposerAt: ts },
    } as never);
  }, [router]);

  const openUserProfile = useCallback(
    (user: MutualUser) => {
      if (!user?.id) return;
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

  const handleContentSwipe = useCallback(
    (info: HorizontalSwipeInfo) => {
      if (Math.abs(info.dx) >= Dimensions.get("window").width * 0.45) {
        handleSelectTab(info.direction === "left" ? "profile" : "chat");
        return;
      }
      const order: MutualTabKey[] = ["incoming", "all", "outgoing"];
      const idx = order.indexOf(activeTab);
      const nextIdx = info.direction === "left" ? idx + 1 : idx - 1;
      if (nextIdx < 0 || nextIdx >= order.length) return;
      handleTabPress(order[nextIdx]);
    },
    [activeTab, handleSelectTab, handleTabPress],
  );
  const contentSwipeHandlers = useHorizontalSwipe(handleContentSwipe);

  const handleRefresh = useCallback(() => {
    void loadActiveTab(activeTab, 1, "refresh");
  }, [activeTab, loadActiveTab]);

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={goBack}
          style={[
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <SymbolView
            name={{
              ios: "chevron.left",
              android: "arrow_back",
              web: "arrow_back",
            }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>Mutual</Text>
      </View>

      <View
        style={[
          styles.segmented,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}
      >
        {TABS.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityLabel={tab.label}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => handleTabPress(tab.key)}
              style={[
                styles.segmentButton,
                selected && { backgroundColor: theme.card },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.segmentLabel,
                  {
                    color: selected ? theme.text : theme.textSecondary,
                    fontWeight: selected ? "700" : "600",
                  },
                ]}
              >
                {tab.label}
              </Text>
              {tab.key === "incoming" && incomingTotal > 0 ? (
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: theme.error,
                      borderColor: theme.background,
                    },
                  ]}
                >
                  <Text style={styles.badgeText}>
                    {incomingTotal > 99 ? "99+" : incomingTotal}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <OfflineBanner visible={isOffline} />

      <View style={styles.flex} {...contentSwipeHandlers}>
        <MutualsList
          activeTab={activeTab}
          activeState={activeState}
          actingIds={actingIds}
          onRefresh={handleRefresh}
          onLoadMore={handleLoadMore}
          onOpenProfile={openUserProfile}
          onMarkViewed={markIncomingViewed}
          onAccept={handleAccept}
          onReject={handleReject}
          onCancel={handleCancel}
          onUnmutual={handleUnmutual}
          onScroll={handleScroll}
        />
      </View>

      <BottomNavBar
        activeTab="mutual"
        unreadTotal={navUnreadTotal}
        avatarUrl={session?.user.avatarUrl ?? null}
        name={session?.user.name ?? "QMeet User"}
        online={navOnline}
        visible={navVisible}
        onSelectTab={handleSelectTab}
        onPost={handleNavPost}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
  backButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  title: {
    fontSize: 20,
    fontWeight: "800",
  },
  segmented: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    marginHorizontal: 16,
    padding: 3,
  },
  segmentButton: {
    alignItems: "center",
    borderRadius: 13,
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    paddingHorizontal: 6,
    paddingVertical: 9,
    position: "relative",
  },
  segmentLabel: {
    fontSize: 13,
  },
  badge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    justifyContent: "center",
    minWidth: 18,
    paddingHorizontal: 4,
    paddingVertical: 1,
    position: "absolute",
    right: 5,
    top: -6,
  },
  badgeText: {
    color: Colors.light.onMedia,
    fontSize: 10,
    fontWeight: "800",
  },
});
