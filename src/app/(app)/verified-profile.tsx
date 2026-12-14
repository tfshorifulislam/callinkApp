import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { VerifiedSeal } from '@/components/shared/VerifiedSeal';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import {
  getSubscriptionPlan,
  getSubscriptionStatus,
  type SubscriptionPlanInfo,
  type SubscriptionStatusResult,
} from '@/services/api/subscription.api';
import { formatWalletDateTime } from '@/services/api/wallet-format';
import {
  getMemoryCachedProfile,
  loadCachedProfile,
} from '@/services/cache/offline-cache';
import type { UserProfile } from '@/types/chat';

const BENEFITS: string[] = [
  'Verified badge on your profile',
  'Increased reach and more impressions',
  'Eligible for creator monetization',
  'Advanced priority in search results',
  'Greater visibility and creator credibility',
];

/**
 * Verified Profile page: monthly paid verification (৳150 / 30 days).
 * Status is always read from the backend (`GET /subscription/me`), which
 * computes effective verification from `verified_until`; the seal shows
 * only while the subscription is active, and an expired subscription
 * reads as expired with the option to purchase again. Get Started /
 * Renew initiates the bKash/Nagad payment flow; verification activates
 * only after the backend confirms the payment.
 */
export default function VerifiedProfileScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  // Current-user header data: RAM-cache seed first, then the disk cache,
  // with the auth session as fallback. No network request is needed here.
  const [cachedProfile, setCachedProfile] = useState<UserProfile | null>(() =>
    getMemoryCachedProfile(userId)
  );

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadCachedProfile(userId).then((cached) => {
      if (!cancelled && cached) setCachedProfile(cached);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const [plan, setPlan] = useState<SubscriptionPlanInfo | null>(null);
  const [status, setStatus] = useState<SubscriptionStatusResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [nextPlan, nextStatus] = await Promise.all([
        getSubscriptionPlan(),
        getSubscriptionStatus(),
      ]);
      setPlan(nextPlan);
      setStatus(nextStatus);
      setLoadError(null);
    } catch {
      setLoadError("Couldn't load your verification status");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const displayName =
    cachedProfile?.name?.trim() || session?.user.name?.trim() || 'Your profile';
  const avatarUri =
    cachedProfile?.avatarUrl ?? session?.user.avatarUrl ?? null;
  const username = cachedProfile?.username?.trim();

  const isActive = status?.isActive ?? false;
  const expiryIso = status?.verifiedUntil ?? status?.expiresAt ?? null;
  const hasExpired =
    !isActive && status !== null && status.expiresAt !== null;
  const amount = plan?.amount ?? 150;
  const days = plan?.days ?? 30;

  const handleGetStarted = useCallback(() => {
    router.push('/verification-payment');
  }, [router]);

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
          Verified Profile
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.profileCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.primary,
            },
          ]}>
          <AvatarBadge uri={avatarUri} name={displayName} size={64} />
          <View style={styles.profileTextWrap}>
            <View style={styles.nameRow}>
              <Text
                numberOfLines={2}
                style={[styles.userName, { color: theme.text }]}>
                {displayName}
              </Text>
              {isActive ? <VerifiedSeal size={20} /> : null}
            </View>
            {username ? (
              <Text
                numberOfLines={1}
                style={[styles.username, { color: theme.textSecondary }]}>
                @{username}
              </Text>
            ) : null}
          </View>
        </View>

        {loading && status === null ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.primary} />
          </View>
        ) : loadError && status === null ? (
          <View style={styles.centered}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              {loadError}
            </Text>
            <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
              Check your connection and try again.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading verification status"
              onPress={() => {
                setLoading(true);
                void load();
              }}
              style={[styles.retryButton, { borderColor: theme.border }]}>
              <Text style={[styles.retryText, { color: theme.text }]}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : isActive ? (
          <View
            style={[
              styles.statusCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.primary,
              },
            ]}>
            <View style={styles.statusBadgeRow}>
              <VerifiedSeal size={22} />
              <Text style={[styles.statusTitle, { color: theme.text }]}>
                Active Verified
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text
                style={[styles.detailLabel, { color: theme.textSecondary }]}>
                Expires on
              </Text>
              <Text style={[styles.detailValue, { color: theme.text }]}>
                {expiryIso ? formatWalletDateTime(expiryIso) : '—'}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text
                style={[styles.detailLabel, { color: theme.textSecondary }]}>
                Remaining days
              </Text>
              <Text style={[styles.detailValue, { color: theme.text }]}>
                {status?.daysRemaining ?? 0}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Renew verification"
              onPress={handleGetStarted}
              style={({ pressed }) => [
                styles.primaryButton,
                {
                  backgroundColor: theme.primary,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}>
              <Text
                style={[
                  styles.primaryButtonText,
                  { color: theme.primaryForeground },
                ]}>
                Renew Verification
              </Text>
            </Pressable>
            <Text
              style={[styles.statusHint, { color: theme.textSecondary }]}>
              Renewing early extends your current expiry by {days} days — you
              never lose remaining validity.
            </Text>
          </View>
        ) : (
          <>
            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <Text style={[styles.statusTitle, { color: theme.text }]}>
                {hasExpired ? 'Verification expired' : 'Get verified'}
              </Text>
              {hasExpired && expiryIso ? (
                <Text
                  style={[styles.statusHint, { color: theme.textSecondary }]}>
                  Your previous verification expired on{' '}
                  {formatWalletDateTime(expiryIso)}. Purchase again to restore
                  your badge.
                </Text>
              ) : null}
              <Text style={[styles.priceAmount, { color: theme.text }]}>
                ৳{amount}
                <Text
                  style={[styles.pricePeriod, { color: theme.textSecondary }]}>
                  {' '}
                  / {days} Days
                </Text>
              </Text>
              <Text
                style={[styles.statusHint, { color: theme.textSecondary }]}>
                One-time payment per 30-day period via bKash or Nagad. Your
                badge activates after the payment is confirmed — no automatic
                recurring charges.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Get started with verification"
                onPress={handleGetStarted}
                style={({ pressed }) => [
                  styles.primaryButton,
                  {
                    backgroundColor: theme.primary,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}>
                <Text
                  style={[
                    styles.primaryButtonText,
                    { color: theme.primaryForeground },
                  ]}>
                  Get Started
                </Text>
              </Pressable>
            </View>

            <View style={styles.benefitsWrap}>
              <Text style={[styles.heading, { color: theme.text }]}>
                Verification benefits
              </Text>
              {BENEFITS.map((benefit) => (
                <View key={benefit} style={styles.benefitRow}>
                  <SymbolView
                    name={{
                      ios: 'checkmark.circle.fill',
                      android: 'check_circle',
                      web: 'check_circle',
                    }}
                    size={18}
                    tintColor={theme.primary}
                  />
                  <Text style={[styles.benefitText, { color: theme.text }]}>
                    {benefit}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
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
  content: { gap: 20, padding: 16, paddingBottom: 32 },
  profileCard: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: 14,
    padding: 18,
  },
  profileTextWrap: { flex: 1, gap: 3, minWidth: 0 },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  userName: {
    flexShrink: 1,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  username: { fontSize: 13, fontWeight: '600' },
  centered: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 40,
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
  statusCard: {
    borderRadius: 20,
    borderWidth: 1.5,
    gap: 12,
    padding: 18,
  },
  statusBadgeRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  statusTitle: { fontSize: 18, fontWeight: '800' },
  priceAmount: { fontSize: 34, fontWeight: '800' },
  pricePeriod: { fontSize: 15, fontWeight: '600' },
  statusHint: { fontSize: 13, lineHeight: 19 },
  detailRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  detailLabel: { fontSize: 13 },
  detailValue: { fontSize: 14, fontWeight: '700' },
  primaryButton: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  primaryButtonText: { fontSize: 16, fontWeight: '700' },
  benefitsWrap: { gap: 10 },
  heading: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  benefitRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  benefitText: { flex: 1, fontSize: 15, fontWeight: '600' },
});
