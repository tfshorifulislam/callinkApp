import { useFocusEffect, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { DetailPageSkeleton } from "@/components/shared/SkeletonLayouts";
import { useTheme } from "@/hooks/use-theme";
import {
  getSubscriptionPlan,
  getSubscriptionStatus,
  purchaseSubscription,
  type SubscriptionStatusResult,
} from "@/services/api/subscription.api";
import { formatBdtFromPoisha } from "@/services/api/wallet-format";
import { getWallet, type WalletSummary } from "@/services/api/wallet.api";

function formatExpiryDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default function SubscriptionScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [plan, setPlan] = useState<{
    plan: string;
    amount: number;
    days: number;
  } | null>(null);
  const [subscription, setSubscription] =
    useState<SubscriptionStatusResult | null>(null);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [purchasing, setPurchasing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [nextPlan, nextSubscription, nextWallet] = await Promise.all([
        getSubscriptionPlan(),
        getSubscriptionStatus(),
        getWallet(),
      ]);
      setPlan({
        plan: nextPlan.plan,
        amount: nextPlan.amount,
        days: nextPlan.days,
      });
      setSubscription(nextSubscription);
      setWallet(nextWallet);
      setError(null);
    } catch {
      setError("Couldn't load subscription details");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const handleUpgrade = useCallback(async () => {
    if (purchasing) return;
    setPurchasing(true);
    setError(null);
    try {
      const result = await purchaseSubscription();
      setSubscription({
        plan: result.status === "active" ? "verified_creator" : null,
        status: result.status,
        expiresAt: result.expiresAt,
        verifiedUntil: result.verifiedUntil,
        isActive: result.status === "active",
        daysRemaining: result.status === "active" ? 30 : 0,
      });
      if (wallet) {
        setWallet({
          ...wallet,
          balance: result.balance,
          balancePoisha: result.balancePoisha,
        });
      }
      Alert.alert(
        "Subscription active",
        "You are now a Verified Creator. Your badge will appear on your profile.",
        [{ text: "OK" }],
      );
    } catch (err) {
      if (
        err instanceof Error &&
        (err as any).code === "INSUFFICIENT_BALANCE"
      ) {
        Alert.alert(
          "Insufficient balance",
          "Your wallet doesn't have enough BDT for this subscription. Add money to your wallet first.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Go to Wallet",
              onPress: () => void router.push("/wallet"),
            },
          ],
        );
      } else {
        Alert.alert(
          "Could not purchase subscription",
          err instanceof Error ? err.message : "Please try again.",
        );
      }
    } finally {
      setPurchasing(false);
    }
  }, [purchasing, wallet, router]);

  if (loading && !plan) {
    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[styles.screen, { backgroundColor: theme.background }]}
      >
        <DetailPageSkeleton sections={2} />
      </SafeAreaView>
    );
  }

  const isActive = subscription?.isActive ?? false;
  const statusLabel = isActive
    ? "Active"
    : subscription?.status === "expired"
      ? "Expired"
      : "Not Subscribed";
  const canUpgrade = !purchasing;
  const buttonLabel = purchasing
    ? "Processing…"
    : isActive
      ? "Renew Subscription"
      : "Become a Verified Creator";

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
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
        <Text style={[styles.title, { color: theme.text }]}>
          Verified Creator
        </Text>
      </View>

      {error ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {error}
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Check your connection and try again.
          </Text>
          <Pressable
            onPress={() => {
              setLoading(true);
              void load();
            }}
            style={[styles.retryButton, { borderColor: theme.border }]}
          >
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View
            style={[
              styles.planCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}
          >
            <View style={styles.planHeader}>
              <Text style={[styles.planTitle, { color: theme.text }]}>
                Verified Creator
              </Text>
            </View>
            <Text style={[styles.planPrice, { color: theme.text }]}>
              ৳{plan?.amount}
            </Text>
            <Text style={[styles.planSub, { color: theme.textSecondary }]}>
              {plan?.days} days · Wallet-only
            </Text>
            <View style={styles.benefits}>
              <Text style={[styles.benefit, { color: theme.text }]}>
                Verified badge on your profile
              </Text>
              <Text style={[styles.benefit, { color: theme.text }]}>
                Increased reach and more impressions
              </Text>
              <Text style={[styles.benefit, { color: theme.text }]}>
                Eligible for creator monetization
              </Text>
              <Text style={[styles.benefit, { color: theme.text }]}>
                Advanced priority in search results
              </Text>
              <Text style={[styles.benefit, { color: theme.text }]}>
                Greater visibility and creator credibility
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.balanceCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={[styles.balanceLabel, { color: theme.textSecondary }]}>
              Wallet Balance
            </Text>
            <Text style={[styles.balanceAmount, { color: theme.text }]}>
              {wallet ? formatBdtFromPoisha(wallet.balancePoisha) : "—"}
            </Text>
          </View>

          <View
            style={[
              styles.statusCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}
          >
            <View style={styles.statusRow}>
              <Text
                style={[styles.statusLabel, { color: theme.textSecondary }]}
              >
                Status
              </Text>
              <Text
                style={[
                  styles.statusValue,
                  {
                    color: isActive ? theme.primary : theme.textSecondary,
                    fontWeight: "700",
                  },
                ]}
              >
                {statusLabel}
              </Text>
            </View>
            {subscription?.expiresAt ? (
              <View style={styles.statusRow}>
                <Text
                  style={[styles.statusLabel, { color: theme.textSecondary }]}
                >
                  {isActive ? "Active until" : "Expired on"}
                </Text>
                <Text style={[styles.statusValue, { color: theme.text }]}>
                  {formatExpiryDate(subscription.expiresAt)}
                  {isActive && subscription.daysRemaining > 0
                    ? ` · ${subscription.daysRemaining} day${subscription.daysRemaining !== 1 ? "s" : ""} left`
                    : ""}
                </Text>
              </View>
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={buttonLabel}
            disabled={!canUpgrade}
            onPress={() => void handleUpgrade()}
            style={({ pressed }) => [
              styles.upgradeButton,
              {
                backgroundColor: theme.primary,
                opacity: !canUpgrade ? 0.45 : pressed ? 0.85 : 1,
              },
            ]}
          >
            {purchasing ? (
              <ActivityIndicator size="small" color={theme.primaryForeground} />
            ) : (
              <Text
                style={[
                  styles.upgradeButtonText,
                  { color: theme.primaryForeground },
                ]}
              >
                {buttonLabel}
              </Text>
            )}
          </Pressable>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  title: { fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
  centered: {
    alignItems: "center",
    flex: 1,
    gap: 8,
    justifyContent: "center",
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  emptySub: { fontSize: 13, textAlign: "center" },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: "600" },
  content: { gap: 16, padding: 16, paddingBottom: 32 },
  planCard: {
    alignItems: "center",
    borderRadius: 20,
    borderWidth: 1,
    gap: 10,
    padding: 20,
  },
  planHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  planTitle: { fontSize: 18, fontWeight: "800" },
  planPrice: { fontSize: 32, fontWeight: "800" },
  planSub: { fontSize: 13, marginTop: -4 },
  benefits: { gap: 6, marginTop: 10 },
  benefit: {
    flexDirection: "row",
    gap: 8,
    fontSize: 13,
  },
  balanceCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
    padding: 16,
  },
  balanceLabel: { fontSize: 13 },
  balanceAmount: { fontSize: 24, fontWeight: "800" },
  statusCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 16,
  },
  statusRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  statusLabel: { fontSize: 13 },
  statusValue: { fontSize: 14, fontWeight: "700" },
  upgradeButton: {
    alignItems: "center",
    borderRadius: 999,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  upgradeButtonText: { fontSize: 16, fontWeight: "700" },
});
