import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState, type ComponentProps } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SkeletonBox } from '@/components/shared/Skeleton';
import { useTheme } from '@/hooks/use-theme';
import { ApiError } from '@/services/api/client';
import {
  getWallet,
  submitWithdrawal,
  type WalletSummary,
  type WithdrawalMethod,
} from '@/services/api/wallet.api';
import {
  MIN_WITHDRAWAL_POISHA,
  formatBdtFromPoisha,
  parseBdtToPoisha,
} from '@/services/api/wallet-format';

type FieldErrors = {
  method?: string;
  amount?: string;
  account?: string;
};

type MethodOption = {
  value: WithdrawalMethod;
  label: string;
  detail: string;
  name: ComponentProps<typeof SymbolView>['name'];
};

const METHOD_OPTIONS: MethodOption[] = [
  {
    value: 'bkash',
    label: 'bKash',
    detail: 'Mobile account',
    name: {
      ios: 'iphone',
      android: 'smartphone',
      web: 'smartphone',
    },
  },
  {
    value: 'nagad',
    label: 'Nagad',
    detail: 'Mobile account',
    name: {
      ios: 'iphone',
      android: 'smartphone',
      web: 'smartphone',
    },
  },
  {
    value: 'bank',
    label: 'Bank',
    detail: 'Bank account',
    name: {
      ios: 'building.columns.fill',
      android: 'account_balance',
      web: 'account_balance',
    },
  },
];

function cleanAccountNumber(value: string): string {
  return value.replace(/[\s-]/g, '');
}

function getAccountError(
  method: WithdrawalMethod | null,
  accountNumber: string
): string | undefined {
  const cleaned = cleanAccountNumber(accountNumber);
  if (!cleaned) return 'Account number is required';
  if (!method) return 'Select a withdrawal method';
  if (method === 'bank') {
    return /^[A-Za-z0-9]{8,30}$/.test(cleaned)
      ? undefined
      : 'Enter a valid bank account number';
  }
  return /^01\d{9}$/.test(cleaned)
    ? undefined
    : 'Enter a valid 11-digit mobile account number';
}

function getFriendlySubmitError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0 || err.status === 408) {
      return 'Could not submit your withdrawal. Check your connection and try again.';
    }
    return err.message || 'Could not submit your withdrawal. Please try again.';
  }
  return 'Could not submit your withdrawal. Please try again.';
}

export default function WithdrawalScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [loadingWallet, setLoadingWallet] = useState(true);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [method, setMethod] = useState<WithdrawalMethod | null>(null);
  const [amount, setAmount] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const loadWallet = useCallback(async () => {
    try {
      const nextWallet = await getWallet();
      setWallet(nextWallet);
      setWalletError(null);
    } catch {
      setWalletError("Couldn't load available balance");
    } finally {
      setLoadingWallet(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadWallet();
    }, [loadWallet])
  );

  const handleSubmit = useCallback(async () => {
    if (submitting) return;

    const amountPoisha = parseBdtToPoisha(amount);
    const errors: FieldErrors = {};

    if (!method) {
      errors.method = 'Select a withdrawal method';
    }

    if (!amount.trim()) {
      errors.amount = 'Enter an amount';
    } else if (amountPoisha === null) {
      errors.amount = 'Enter a valid amount with up to 2 decimal places';
    } else if (amountPoisha < MIN_WITHDRAWAL_POISHA) {
      errors.amount = 'Minimum withdrawal is ৳500';
    } else if (!wallet) {
      errors.amount = walletError
        ? 'Could not load your available balance. Please retry.'
        : 'Your balance is still loading. Please try again.';
    } else if (amountPoisha > wallet.balancePoisha) {
      errors.amount = 'Amount cannot exceed your available balance';
    }

    const accountError = getAccountError(method, accountNumber);
    if (accountError) {
      errors.account = accountError;
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !method || amountPoisha === null) {
      return;
    }

    setSubmitting(true);
    try {
      const result = await submitWithdrawal({
        method,
        amount: amountPoisha / 100,
        accountNumber: cleanAccountNumber(accountNumber),
      });

      setWallet((current) =>
        current
          ? {
              ...current,
              balance: result.balance,
              balancePoisha: result.balancePoisha,
            }
          : current
      );
      setAmount('');
      setAccountNumber('');
      setFieldErrors({});

      Alert.alert(
        'Withdrawal requested',
        'Your withdrawal is pending review. The amount has been deducted from your wallet.',
        [{ text: 'OK', onPress: () => router.back() }]
      );
    } catch (err) {
      Alert.alert('Withdrawal failed', getFriendlySubmitError(err));
    } finally {
      setSubmitting(false);
    }
  }, [accountNumber, amount, method, router, submitting, wallet, walletError]);

  const accountLabel = method
    ? `${METHOD_OPTIONS.find((option) => option.value === method)?.label ?? ''} Account Number`
    : 'Account Number';
  const accountHelper = !method
    ? 'Select a withdrawal method to continue.'
    : method === 'bank'
      ? 'Enter your bank account number.'
      : 'Enter your 11-digit mobile account number.';
  const submitDisabled = submitting || loadingWallet;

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
        <Text style={[styles.title, { color: theme.text }]}>Withdrawal</Text>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        <View
          style={[
            styles.availableCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.primary,
            },
          ]}>
          <Text
            style={[styles.availableLabel, { color: theme.textSecondary }]}>
            Available for Withdrawal
          </Text>
          <View style={styles.availableAmountRow}>
            <Text style={[styles.availableAmount, { color: theme.text }]}>
              {walletError && !wallet
                ? '—'
                : formatBdtFromPoisha(wallet?.balancePoisha ?? 0)}
            </Text>
            {loadingWallet && !wallet ? (
              <SkeletonBox width={72} height={18} borderRadius={6} />
            ) : null}
          </View>
          <View
            style={[styles.availableDivider, { backgroundColor: theme.border }]}
          />
          <View style={styles.minimumRow}>
            <SymbolView
              name={{
                ios: 'info.circle.fill',
                android: 'info',
                web: 'info',
              }}
              size={16}
              tintColor={theme.primary}
            />
            <Text style={[styles.minimumText, { color: theme.textSecondary }]}>
              Minimum withdrawal: ৳500
            </Text>
          </View>
          {walletError ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading available balance"
              hitSlop={8}
              onPress={() => {
                setLoadingWallet(true);
                void loadWallet();
              }}
              style={({ pressed }) => [
                styles.walletRetry,
                pressed && styles.pressed,
              ]}>
              <Text style={[styles.walletRetryText, { color: theme.primary }]}>
                {walletError} · Retry
              </Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.text }]}>
            Withdrawal Method
          </Text>
          <View style={styles.methodList}>
            {METHOD_OPTIONS.map((option) => {
              const selected = method === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityLabel={`${option.label}, ${option.detail}`}
                  accessibilityState={{ selected, disabled: submitting }}
                  disabled={submitting}
                  onPress={() => {
                    setMethod(option.value);
                    setFieldErrors((current) => ({ ...current, method: undefined }));
                  }}
                  style={({ pressed }) => [
                    styles.methodCard,
                    {
                      backgroundColor: selected
                        ? theme.brandSoft
                        : theme.backgroundElement,
                      borderColor: selected ? theme.primary : theme.border,
                    },
                    pressed && styles.pressed,
                  ]}>
                  <View
                    style={[
                      styles.methodIconWrap,
                      {
                        backgroundColor: selected
                          ? theme.primary
                          : theme.backgroundSelected,
                      },
                    ]}>
                    <SymbolView
                      name={option.name}
                      size={20}
                      tintColor={
                        selected ? theme.primaryForeground : theme.textSecondary
                      }
                    />
                  </View>
                  <View style={styles.methodTextWrap}>
                    <Text style={[styles.methodLabel, { color: theme.text }]}>
                      {option.label}
                    </Text>
                    <Text
                      style={[
                        styles.methodDetail,
                        { color: theme.textSecondary },
                      ]}>
                      {option.detail}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.radioOuter,
                      {
                        borderColor: selected ? theme.primary : theme.border,
                        backgroundColor: selected
                          ? theme.primary
                          : 'transparent',
                      },
                    ]}>
                    {selected ? (
                      <SymbolView
                        name={{
                          ios: 'checkmark',
                          android: 'check',
                          web: 'check',
                        }}
                        size={13}
                        tintColor={theme.primaryForeground}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {fieldErrors.method ? (
            <Text style={[styles.errorText, { color: theme.error }]}>
              {fieldErrors.method}
            </Text>
          ) : null}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.text }]}>
            Amount (BDT)
          </Text>
          <View style={styles.inputWrap}>
            <Text
              pointerEvents="none"
              style={[styles.amountPrefix, { color: theme.textSecondary }]}>
              ৳
            </Text>
            <TextInput
              accessibilityLabel="Withdrawal amount in BDT"
              autoCorrect={false}
              editable={!submitting}
              keyboardType="decimal-pad"
              onChangeText={(value) => {
                setAmount(value.replace(/[^0-9.,]/g, ''));
                setFieldErrors((current) => ({ ...current, amount: undefined }));
              }}
              placeholder="500"
              placeholderTextColor={theme.textSecondary}
              returnKeyType="done"
              style={[
                styles.input,
                styles.amountInput,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: fieldErrors.amount ? theme.error : theme.border,
                  color: theme.text,
                },
              ]}
              value={amount}
            />
          </View>
          {fieldErrors.amount ? (
            <Text style={[styles.errorText, { color: theme.error }]}>
              {fieldErrors.amount}
            </Text>
          ) : null}
        </View>

        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.text }]}>
            {accountLabel}
          </Text>
          <TextInput
            accessibilityLabel={accountLabel}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!submitting}
            keyboardType={method === 'bank' ? 'default' : 'phone-pad'}
            onChangeText={(value) => {
              setAccountNumber(value);
              setFieldErrors((current) => ({ ...current, account: undefined }));
            }}
            placeholder={method === 'bank' ? 'Bank account number' : '01XXXXXXXXX'}
            placeholderTextColor={theme.textSecondary}
            returnKeyType="done"
            style={[
              styles.input,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: fieldErrors.account ? theme.error : theme.border,
                color: theme.text,
              },
            ]}
            value={accountNumber}
          />
          {fieldErrors.account ? (
            <Text style={[styles.errorText, { color: theme.error }]}>
              {fieldErrors.account}
            </Text>
          ) : (
            <Text style={[styles.helperText, { color: theme.textSecondary }]}>
              {accountHelper}
            </Text>
          )}
        </View>

        <View
          style={[
            styles.warningCard,
            {
              backgroundColor: theme.brandSoft,
              borderColor: theme.primary,
            },
          ]}>
          <SymbolView
            name={{
              ios: 'exclamationmark.circle.fill',
              android: 'info',
              web: 'info',
            }}
            size={20}
            tintColor={theme.primary}
          />
          <Text style={[styles.warningText, { color: theme.text }]}>
            Withdrawal requests are processed within 1–5 business days. The
            amount will be deducted immediately.
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Submit Withdrawal Request"
          accessibilityState={{ disabled: submitDisabled }}
          disabled={submitDisabled}
          onPress={() => void handleSubmit()}
          style={({ pressed }) => [
            styles.submitButton,
            { backgroundColor: theme.primary },
            submitDisabled && styles.submitButtonDisabled,
            pressed && !submitDisabled && styles.pressed,
          ]}>
          {submitting ? (
            <ActivityIndicator color={theme.primaryForeground} />
          ) : null}
          <Text
            style={[styles.submitText, { color: theme.primaryForeground }]}>
            Submit Withdrawal Request
          </Text>
        </Pressable>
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
  availableCard: {
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 18,
  },
  availableLabel: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  availableAmountRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  availableAmount: { fontSize: 32, fontWeight: '800', marginTop: 6 },
  availableDivider: { height: 1, marginVertical: 14 },
  minimumRow: { alignItems: 'center', flexDirection: 'row', gap: 7 },
  minimumText: { fontSize: 13, fontWeight: '600' },
  walletRetry: { alignSelf: 'flex-start', marginTop: 10 },
  walletRetryText: { fontSize: 12, fontWeight: '700' },
  fieldGroup: { gap: 9 },
  fieldLabel: { fontSize: 15, fontWeight: '700' },
  methodList: { gap: 10 },
  methodCard: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: 12,
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  methodIconWrap: {
    alignItems: 'center',
    borderRadius: 999,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  methodTextWrap: { flex: 1, gap: 2 },
  methodLabel: { fontSize: 16, fontWeight: '700' },
  methodDetail: { fontSize: 13 },
  radioOuter: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
  inputWrap: { position: 'relative' },
  input: {
    borderRadius: 16,
    borderWidth: 1,
    fontSize: 16,
    fontWeight: '600',
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  amountInput: { paddingLeft: 44 },
  amountPrefix: {
    fontSize: 18,
    fontWeight: '800',
    left: 17,
    position: 'absolute',
    top: 17,
    zIndex: 1,
  },
  helperText: { fontSize: 12 },
  errorText: { fontSize: 12, fontWeight: '600' },
  warningCard: {
    alignItems: 'flex-start',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    padding: 14,
  },
  warningText: { flex: 1, fontSize: 13, lineHeight: 19 },
  submitButton: {
    alignItems: 'center',
    borderRadius: 16,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
    minHeight: 56,
    paddingHorizontal: 18,
    paddingVertical: 15,
  },
  submitButtonDisabled: { opacity: 0.55 },
  submitText: { fontSize: 16, fontWeight: '800' },
  pressed: { opacity: 0.7 },
});
