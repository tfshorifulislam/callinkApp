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
import { getDashboardInsights } from '@/services/api/dashboard.api';

/**
 * Verified Profile status page. Inspection found no existing profile
 * verification flow in the app or backend (no verification screens,
 * endpoints, or `is_verified` flag until migration 023 added the flag),
 * so this page honestly reports the current status instead of faking
 * an application flow. The flag is set manually by the QMeet team.
 */
export default function VerifiedProfileScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [verified, setVerified] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      const insights = await getDashboardInsights();
      setVerified(insights.verified);
      setError(false);
    } catch {
      setError(true);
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
        <Text style={[styles.title, { color: theme.text }]}>
          Verified Profile
        </Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {loading && verified === null ? (
          <View style={styles.centered}>
            <ActivityIndicator color={theme.primary} />
          </View>
        ) : error ? (
          <View style={styles.centered}>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              Couldn’t load verification status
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
          <View style={styles.cardWrap}>
            <SymbolView
              name={{
                ios: 'checkmark.seal.fill',
                android: 'verified',
                web: 'verified',
              }}
              size={56}
              tintColor={verified ? theme.primary : theme.textSecondary}
            />
            <Text style={[styles.statusTitle, { color: theme.text }]}>
              {verified ? 'Your profile is verified' : 'Not verified yet'}
            </Text>
            <Text style={[styles.body, { color: theme.textSecondary }]}>
              {verified
                ? 'Your QMeet profile carries the verified badge. Keep your posts within community guidelines to maintain it.'
                : 'Profile verification is reviewed manually by the QMeet team. There is no in-app application flow yet — make sure your profile photo, name and username look authentic, and watch this space for verification requests.'}
            </Text>
          </View>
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
  content: { padding: 16, paddingBottom: 32 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 10,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
  cardWrap: { alignItems: 'center', gap: 14, paddingTop: 32 },
  statusTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center' },
  body: {
    fontSize: 14,
    lineHeight: 21,
    maxWidth: 420,
    textAlign: 'center',
  },
});
