import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/use-theme';
import {
  getMonetizationEligibility,
  getMyMonetizationRequest,
  submitMonetizationRequest,
  type MonetizationCriterion,
  type MonetizationEligibility,
  type MonetizationRequest,
} from '@/services/api/monetization.api';

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

export default function MonetizationScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [eligibility, setEligibility] =
    useState<MonetizationEligibility | null>(null);
  const [request, setRequest] = useState<MonetizationRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [nextEligibility, nextRequest] = await Promise.all([
        getMonetizationEligibility(),
        getMyMonetizationRequest(),
      ]);
      setEligibility(nextEligibility);
      setRequest(nextRequest);
      setError(null);
    } catch {
      setError("Couldn't load monetization status");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const handleSubmit = useCallback(async () => {
    setSubmitting(true);
    try {
      const created = await submitMonetizationRequest();
      setRequest(created);
      Alert.alert(
        'Request submitted',
        'Your monetization request is pending review.'
      );
    } catch (err) {
      Alert.alert(
        'Could not submit request',
        err instanceof Error
          ? err.message
          : 'Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }, []);

  const requestStatus = request?.status ?? null;
  const canRequest =
    Boolean(eligibility?.eligible) &&
    requestStatus !== 'pending' &&
    requestStatus !== 'approved' &&
    !submitting;

  const buttonLabel = submitting
    ? 'Submitting…'
    : requestStatus === 'pending'
      ? 'Request Pending'
      : requestStatus === 'approved'
        ? 'Monetization Approved'
        : 'Request Monetization';

  const renderCriterion = (criterion: MonetizationCriterion) => {
    const progress =
      criterion.required > 0
        ? Math.min(1, criterion.current / criterion.required)
        : 1;
    return (
      <View
        key={criterion.key}
        style={[
          styles.criterionCard,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}>
        <View style={styles.criterionTop}>
          <SymbolView
            name={
              criterion.met
                ? {
                    ios: 'checkmark.circle.fill',
                    android: 'check_circle',
                    web: 'check_circle',
                  }
                : {
                    ios: 'clock.fill',
                    android: 'schedule',
                    web: 'schedule',
                  }
            }
            size={22}
            tintColor={criterion.met ? theme.primary : theme.textSecondary}
          />
          <Text style={[styles.criterionLabel, { color: theme.text }]}>
            {criterion.label}
          </Text>
          <Text
            style={[styles.criterionCount, { color: theme.textSecondary }]}>
            {criterion.key === 'verified'
              ? criterion.met
                ? 'Verified'
                : 'Not verified'
              : `${formatNumber(criterion.current)} / ${formatNumber(criterion.required)}`}
          </Text>
        </View>
        <View
          style={[
            styles.progressTrack,
            { backgroundColor: theme.border },
          ]}>
          <View
            style={[
              styles.progressFill,
              {
                width: `${Math.round(progress * 100)}%`,
                backgroundColor: theme.primary,
              },
            ]}
          />
        </View>
      </View>
    );
  };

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
          Monetization
        </Text>
      </View>

      {loading && !eligibility ? (
        <View style={styles.centered}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : error && !eligibility ? (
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
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={[styles.sectionHeading, { color: theme.text }]}>
            Eligibility Criteria
          </Text>
          <Text style={[styles.sectionSub, { color: theme.textSecondary }]}>
            All four criteria must be met before you can request
            monetization. Progress is verified by QMeet servers.
          </Text>

          {eligibility?.criteria.map(renderCriterion)}

          {requestStatus ? (
            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                },
              ]}>
              <Text style={[styles.statusLabel, { color: theme.text }]}>
                Request status:{' '}
                {requestStatus === 'pending'
                  ? 'Pending'
                  : requestStatus === 'approved'
                    ? 'Approved'
                    : 'Rejected'}
              </Text>
              <Text
                style={[styles.statusSub, { color: theme.textSecondary }]}>
                {requestStatus === 'pending'
                  ? 'Our team is reviewing your application.'
                  : requestStatus === 'approved'
                    ? 'Congratulations — your account is approved for monetization.'
                    : 'Your previous request was not approved. You can submit a new request once you meet every criterion.'}
              </Text>
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Request Monetization"
            disabled={!canRequest}
            onPress={() => void handleSubmit()}
            style={({ pressed }) => [
              styles.requestButton,
              {
                backgroundColor: theme.primary,
                opacity: canRequest ? (pressed ? 0.75 : 1) : 0.45,
              },
            ]}>
            {submitting ? (
              <ActivityIndicator
                size="small"
                color={theme.primaryForeground}
              />
            ) : (
              <Text
                style={[
                  styles.requestButtonText,
                  { color: theme.primaryForeground },
                ]}>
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
  content: { gap: 12, padding: 16, paddingBottom: 32 },
  sectionHeading: { fontSize: 18, fontWeight: '700' },
  sectionSub: { fontSize: 13, lineHeight: 19, marginTop: -6 },
  criterionCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
  criterionTop: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  criterionLabel: { flex: 1, fontSize: 15, fontWeight: '600' },
  criterionCount: { fontSize: 13, fontWeight: '600' },
  progressTrack: {
    borderRadius: 999,
    height: 6,
    overflow: 'hidden',
  },
  progressFill: { borderRadius: 999, height: 6 },
  statusCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 4,
    padding: 14,
  },
  statusLabel: { fontSize: 15, fontWeight: '700' },
  statusSub: { fontSize: 13, lineHeight: 19 },
  requestButton: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  requestButtonText: { fontSize: 16, fontWeight: '700' },
});
