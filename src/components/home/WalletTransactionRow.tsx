import { SymbolView } from 'expo-symbols';
import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import type {
  WalletTransaction,
  WithdrawalMethod,
} from '@/services/api/wallet.api';
import {
  formatBdtFromPoisha,
  formatWalletDateTime,
} from '@/services/api/wallet-format';

const METHOD_LABELS: Record<WithdrawalMethod, string> = {
  bkash: 'bKash',
  nagad: 'Nagad',
  bank: 'Bank',
};

function titleCase(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function getTransactionMeta(transaction: WalletTransaction) {
  if (transaction.category === 'refund') return 'Refund';
  if (transaction.category === 'admin_credit') return 'Credit';
  if (transaction.category === 'deposit') return 'Deposit';
  return titleCase(transaction.kind);
}

type WalletTransactionRowProps = {
  transaction: WalletTransaction;
};

export const WalletTransactionRow = memo(function WalletTransactionRow({
  transaction,
}: WalletTransactionRowProps) {
  const theme = useTheme();
  const isCredit = transaction.kind === 'credit';
  const typeLabel = getTransactionMeta(transaction);
  const methodLabel = transaction.method
    ? METHOD_LABELS[transaction.method]
    : null;
  const detailParts = [
    formatWalletDateTime(transaction.createdAt),
    titleCase(transaction.status),
    methodLabel,
    transaction.accountMasked,
  ].filter(Boolean);

  return (
    <View
      accessibilityLabel={`${transaction.title}, ${typeLabel}, ${formatBdtFromPoisha(
        transaction.amountPoisha,
        { signed: true }
      )}, ${titleCase(transaction.status)}`}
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
          {
            backgroundColor: isCredit
              ? theme.brandSoft
              : theme.backgroundSelected,
          },
        ]}>
        <SymbolView
          name={
            isCredit
              ? {
                  ios: 'arrow.down.circle.fill',
                  android: 'arrow_circle_down',
                  web: 'arrow_circle_down',
                }
              : {
                  ios: 'arrow.up.circle.fill',
                  android: 'arrow_circle_up',
                  web: 'arrow_circle_up',
                }
          }
          size={22}
          tintColor={isCredit ? theme.primary : theme.error}
        />
      </View>

      <View style={styles.textWrap}>
        <Text
          numberOfLines={1}
          style={[styles.title, { color: theme.text }]}>
          {transaction.title}
        </Text>
        <Text
          numberOfLines={2}
          style={[styles.detail, { color: theme.textSecondary }]}>
          {detailParts.join(' · ')}
        </Text>
      </View>

      <View style={styles.amountWrap}>
        <Text
          numberOfLines={1}
          style={[styles.amount, { color: theme.text }]}>
          {`${isCredit ? '+' : '-'}${formatBdtFromPoisha(transaction.amountPoisha)}`}
        </Text>
        <Text
          style={[
            styles.typeLabel,
            { color: theme.textSecondary },
          ]}>
          {typeLabel}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    minHeight: 70,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  iconWrap: {
    alignItems: 'center',
    borderRadius: 999,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  textWrap: { flex: 1, gap: 3, minWidth: 0 },
  title: { fontSize: 15, fontWeight: '700' },
  detail: { fontSize: 12, lineHeight: 17 },
  amountWrap: { alignItems: 'flex-end', gap: 3 },
  amount: { fontSize: 15, fontWeight: '800' },
  typeLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
});
