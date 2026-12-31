import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState, type ComponentProps } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { WalletTransactionRow } from '@/components/home/WalletTransactionRow';
import { DetailPageSkeleton } from '@/components/shared/SkeletonLayouts';
import { withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  getWallet,
  getWalletTransactions,
  type WalletSummary,
  type WalletTransaction,
} from '@/services/api/wallet.api';
import { formatBdtFromPoisha } from '@/services/api/wallet-format';

export default function WalletScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [recentTransactions, setRecentTransactions] = useState<
    WalletTransaction[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [transactionsError, setTransactionsError] = useState<string | null>(
    null
  );

  const load = useCallback(async (showRefresh = false) => {
    if (showRefresh) setRefreshing(true);

    const [walletResult, transactionsResult] = await Promise.allSettled([
      getWallet(),
      getWalletTransactions({ page: 1, limit: 5 }),
    ]);

    if (walletResult.status === 'fulfilled') {
      setWallet(walletResult.value);
      setWalletError(null);
    } else {
      setWalletError("Couldn't load your balance");
    }

    if (transactionsResult.status === 'fulfilled') {
      setRecentTransactions(transactionsResult.value.items);
      setTransactionsError(null);
    } else {
      setTransactionsError("Couldn't load transactions");
    }

    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const handleAddMoney = useCallback(() => {
    router.push('/deposit');
  }, [router]);

  if (loading && !wallet) {
    return (
      <SafeAreaView
        edges={['top', 'bottom']}
        style={[styles.screen, { backgroundColor: theme.background }]}>
        <Header title="Wallet" />
        <DetailPageSkeleton sections={2} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <Header title="Wallet" />

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={theme.primary}
            colors={[theme.primary]}
          />
        }
        showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.balanceCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View
            pointerEvents="none"
            style={[
              styles.cardGlowLarge,
              { backgroundColor: withAlpha(theme.primary, 0.14) },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.cardGlowSmall,
              { backgroundColor: withAlpha(theme.primary, 0.1) },
            ]}
          />

          <View style={styles.balanceCardTop}>
            <View style={styles.cardBrandRow}>
              <View style={[styles.cardIconWrap, { backgroundColor: theme.primary }]}>
                <SymbolView
                  name={{
                    ios: 'wallet.pass.fill',
                    android: 'account_balance_wallet',
                    web: 'account_balance_wallet',
                  }}
                  size={20}
                  tintColor={theme.primaryForeground}
                />
              </View>
              <Text style={[styles.cardBrand, { color: theme.text }]}>
                beeSky Wallet
              </Text>
            </View>
            <Text style={[styles.cardCurrency, { color: theme.primary }]}>
              BDT
            </Text>
          </View>

          <View
            style={[
              styles.chip,
              { borderColor: withAlpha(theme.primary, 0.75) },
            ]}>
            <View
              style={[
                styles.chipLine,
                styles.chipLineTop,
                { backgroundColor: withAlpha(theme.primary, 0.45) },
              ]}
            />
            <View
              style={[
                styles.chipLine,
                styles.chipLineMiddle,
                { backgroundColor: withAlpha(theme.primary, 0.45) },
              ]}
            />
            <View
              style={[
                styles.chipLine,
                styles.chipLineBottom,
                { backgroundColor: withAlpha(theme.primary, 0.45) },
              ]}
            />
          </View>

          <View style={styles.balanceTextWrap}>
            <Text style={[styles.balanceLabel, { color: theme.textSecondary }]}>
              Balance
            </Text>
            <Text
              adjustsFontSizeToFit
              numberOfLines={1}
              style={[styles.balanceAmount, { color: theme.text }]}>
              {walletError && !wallet
                ? '—'
                : formatBdtFromPoisha(wallet?.balancePoisha ?? 0)}
            </Text>
            {walletError ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading balance"
                hitSlop={8}
                onPress={() => void load(true)}
                style={({ pressed }) => [
                  styles.balanceRetry,
                  pressed && styles.pressed,
                ]}>
                <Text style={[styles.balanceRetryText, { color: theme.primary }]}>
                  Balance unavailable · Retry
                </Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.balanceCardBottom}>
            <Text style={[styles.cardDots, { color: theme.textSecondary }]}>
              ••••  ••••  ••••
            </Text>
            <Text style={[styles.cardType, { color: theme.textSecondary }]}>
              WALLET
            </Text>
          </View>
        </View>

        <View style={styles.actionsRow}>
          <WalletAction
            label="Add"
            name={{
              ios: 'plus.circle.fill',
              android: 'add_circle',
              web: 'add_circle',
            }}
            onPress={handleAddMoney}
          />
          <WalletAction
            label="Withdraw"
            name={{
              ios: 'arrow.up.circle.fill',
              android: 'arrow_circle_up',
              web: 'arrow_circle_up',
            }}
            onPress={() => router.push('/withdrawal')}
          />
          <WalletAction
            label="History"
            name={{
              ios: 'clock.arrow.circlepath',
              android: 'history',
              web: 'history',
            }}
            onPress={() => router.push('/wallet-transactions')}
          />
        </View>

        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Transactions
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View all transactions"
            hitSlop={8}
            onPress={() => router.push('/wallet-transactions')}
            style={({ pressed }) => pressed && styles.pressed}>
            <Text style={[styles.viewAllText, { color: theme.primary }]}>
              View All
            </Text>
          </Pressable>
        </View>

        {transactionsError && recentTransactions.length === 0 ? (
          <View
            style={[
              styles.stateCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <Text style={[styles.stateTitle, { color: theme.text }]}>
              {transactionsError}
            </Text>
            <Text
              style={[styles.stateSub, { color: theme.textSecondary }]}>
              Check your connection and try again.
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading transactions"
              onPress={() => void load(true)}
              style={[styles.retryButton, { borderColor: theme.border }]}>
              <Text style={[styles.retryText, { color: theme.text }]}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : recentTransactions.length === 0 ? (
          <View
            style={[
              styles.stateCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <SymbolView
              name={{
                ios: 'receipt',
                android: 'receipt_long',
                web: 'receipt_long',
              }}
              size={28}
              tintColor={theme.textSecondary}
            />
            <Text style={[styles.stateTitle, { color: theme.text }]}>
              No transactions yet
            </Text>
            <Text
              style={[styles.stateSub, { color: theme.textSecondary }]}>
              Your recent wallet activity will appear here.
            </Text>
          </View>
        ) : (
          <View style={styles.transactionsList}>
            {recentTransactions.map((transaction) => (
              <WalletTransactionRow
                key={transaction.id}
                transaction={transaction}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Header({ title }: { title: string }) {
  const router = useRouter();
  const theme = useTheme();

  return (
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
      <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
    </View>
  );
}

type WalletActionProps = {
  label: string;
  name: ComponentProps<typeof SymbolView>['name'];
  onPress: () => void;
};

function WalletAction({ label, name, onPress }: WalletActionProps) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionCard,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
        },
        pressed && styles.pressed,
      ]}>
      <View
        style={[
          styles.actionIconWrap,
          { backgroundColor: theme.brandSoft },
        ]}>
        <SymbolView name={name} size={22} tintColor={theme.primary} />
      </View>
      <Text style={[styles.actionLabel, { color: theme.text }]}>{label}</Text>
    </Pressable>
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
    justifyContent: 'center',
    padding: 24,
  },
  content: { gap: 18, padding: 16, paddingBottom: 32 },
  balanceCard: {
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 188,
    overflow: 'hidden',
    padding: 20,
  },
  cardGlowLarge: {
    borderRadius: 999,
    height: 190,
    position: 'absolute',
    right: -70,
    top: -105,
    width: 190,
  },
  cardGlowSmall: {
    borderRadius: 999,
    height: 118,
    position: 'absolute',
    right: 28,
    top: -62,
    width: 118,
  },
  balanceCardTop: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  cardBrandRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  cardIconWrap: {
    alignItems: 'center',
    borderRadius: 12,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  cardBrand: { fontSize: 15, fontWeight: '700' },
  cardCurrency: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  chip: {
    borderRadius: 8,
    borderWidth: 1.5,
    height: 32,
    marginTop: 22,
    overflow: 'hidden',
    width: 44,
  },
  chipLine: { position: 'absolute' },
  chipLineTop: { height: 1.5, left: 0, right: 0, top: 9 },
  chipLineMiddle: { bottom: 0, left: 14, top: 0, width: 1.5 },
  chipLineBottom: { bottom: 9, height: 1.5, left: 0, right: 0 },
  balanceTextWrap: { gap: 4, marginTop: 16 },
  balanceLabel: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  balanceAmount: { fontSize: 36, fontWeight: '800' },
  balanceRetry: { alignSelf: 'flex-start', marginTop: 2 },
  balanceRetryText: { fontSize: 12, fontWeight: '700' },
  balanceCardBottom: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 18,
  },
  cardDots: { fontSize: 13, letterSpacing: 2 },
  cardType: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.6,
  },
  actionsRow: { flexDirection: 'row', gap: 12 },
  actionCard: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    flex: 1,
    gap: 9,
    minHeight: 88,
    paddingHorizontal: 8,
    paddingVertical: 14,
  },
  actionIconWrap: {
    alignItems: 'center',
    borderRadius: 999,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  actionLabel: { fontSize: 14, fontWeight: '700' },
  sectionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  sectionTitle: { fontSize: 18, fontWeight: '800' },
  viewAllText: { fontSize: 14, fontWeight: '800' },
  transactionsList: { gap: 10 },
  stateCard: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    gap: 7,
    padding: 24,
  },
  stateTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  stateSub: { fontSize: 13, textAlign: 'center' },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
