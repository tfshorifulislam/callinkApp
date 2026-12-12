import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/use-theme';
import {
  getDashboardInsights,
  type DashboardInsights,
} from '@/services/api/dashboard.api';

function formatPeriodDay(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  return new Date(time).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export default function DashboardScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [insights, setInsights] = useState<DashboardInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await getDashboardInsights();
      setInsights(data);
      setError(null);
    } catch {
      setError("Couldn't load insights");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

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
        <Text style={[styles.title, { color: theme.text }]}>Dashboard</Text>
      </View>

      {loading && !insights ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : error && !insights ? (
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
            style={[styles.retryButton, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}>
          <Text style={[styles.sectionHeading, { color: theme.text }]}>
            Monthly Insights
          </Text>
          {insights ? (
            <Text style={[styles.period, { color: theme.textSecondary }]}>
              {formatPeriodDay(insights.periodStart)} –{' '}
              {formatPeriodDay(insights.periodEnd)}
            </Text>
          ) : null}

          <View style={styles.insightRow}>
            <View
              style={[
                styles.insightCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <SymbolView
                name={{
                  ios: 'eye.fill',
                  android: 'visibility',
                  web: 'visibility',
                }}
                size={20}
                tintColor={theme.primary}
              />
              <Text style={[styles.insightValue, { color: theme.text }]}>
                {insights ? insights.views.toLocaleString('en-US') : '—'}
              </Text>
              <Text
                style={[styles.insightLabel, { color: theme.textSecondary }]}>
                Views
              </Text>
            </View>
            <View
              style={[
                styles.insightCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <SymbolView
                name={{
                  ios: 'person.2.fill',
                  android: 'group',
                  web: 'group',
                }}
                size={20}
                tintColor={theme.primary}
              />
              <Text style={[styles.insightValue, { color: theme.text }]}>
                {insights ? insights.newMutuals.toLocaleString('en-US') : '—'}
              </Text>
              <Text
                style={[styles.insightLabel, { color: theme.textSecondary }]}>
                New Mutuals
              </Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Verified Profile"
            onPress={() => router.push('/verified-profile')}
            style={({ pressed }) => [
              styles.verifiedCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.primary,
              },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{
                ios: 'checkmark.seal.fill',
                android: 'verified',
                web: 'verified',
              }}
              size={34}
              tintColor={theme.primary}
            />
            <View style={styles.verifiedTextWrap}>
              <Text style={[styles.verifiedTitle, { color: theme.text }]}>
                Verified Profile
              </Text>
              <Text
                style={[
                  styles.verifiedSub,
                  { color: theme.textSecondary },
                ]}>
                {insights?.verified
                  ? 'Your profile is verified'
                  : 'Not verified yet — see how verification works'}
              </Text>
            </View>
            <SymbolView
              name={{
                ios: 'chevron.right',
                android: 'chevron_right',
                web: 'chevron_right',
              }}
              size={18}
              tintColor={theme.textSecondary}
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Run Ad"
            onPress={() => router.push('/run-ad')}
            style={({ pressed }) => [
              styles.optionRow,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{
                ios: 'megaphone.fill',
                android: 'campaign',
                web: 'campaign',
              }}
              size={22}
              tintColor={theme.primary}
            />
            <Text style={[styles.optionLabel, { color: theme.text }]}>
              Run Ad
            </Text>
            <SymbolView
              name={{
                ios: 'chevron.right',
                android: 'chevron_right',
                web: 'chevron_right',
              }}
              size={18}
              tintColor={theme.textSecondary}
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Monetization"
            onPress={() => router.push('/monetization')}
            style={({ pressed }) => [
              styles.optionRow,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{
                ios: 'dollarsign.circle.fill',
                android: 'payments',
                web: 'payments',
              }}
              size={22}
              tintColor={theme.primary}
            />
            <Text style={[styles.optionLabel, { color: theme.text }]}>
              Monetization
            </Text>
            <SymbolView
              name={{
                ios: 'chevron.right',
                android: 'chevron_right',
                web: 'chevron_right',
              }}
              size={18}
              tintColor={theme.textSecondary}
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Wallet"
            onPress={() => router.push('/wallet')}
            style={({ pressed }) => [
              styles.optionRow,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              pressed && styles.pressed,
            ]}>
            <SymbolView
              name={{
                ios: 'wallet.pass.fill',
                android: 'account_balance_wallet',
                web: 'account_balance_wallet',
              }}
              size={22}
              tintColor={theme.primary}
            />
            <Text style={[styles.optionLabel, { color: theme.text }]}>
              Wallet
            </Text>
            <SymbolView
              name={{
                ios: 'chevron.right',
                android: 'chevron_right',
                web: 'chevron_right',
              }}
              size={18}
              tintColor={theme.textSecondary}
            />
          </Pressable>
        </ScrollView>
      )}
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
  centered: {
    alignItems: 'center',
    flex: 1,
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
  content: { gap: 14, padding: 16, paddingBottom: 32 },
  sectionHeading: { fontSize: 18, fontWeight: '700' },
  period: { fontSize: 13, marginTop: -8 },
  insightRow: { flexDirection: 'row', gap: 12 },
  insightCard: {
    alignItems: 'flex-start',
    borderRadius: 16,
    borderWidth: 1,
    flex: 1,
    gap: 6,
    padding: 16,
  },
  insightValue: { fontSize: 26, fontWeight: '800' },
  insightLabel: { fontSize: 13, fontWeight: '600' },
  verifiedCard: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: 14,
    minHeight: 92,
    padding: 18,
  },
  verifiedTextWrap: { flex: 1, gap: 3 },
  verifiedTitle: { fontSize: 18, fontWeight: '800' },
  verifiedSub: { fontSize: 13 },
  optionRow: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    minHeight: 58,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  optionLabel: { flex: 1, fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
