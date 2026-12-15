import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';

export default function LoginScreen() {
  const { signInWithGoogle, isSigningIn, error } = useAuth();
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(Math.max(width - 48, 0), 400);

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.glowWrap} pointerEvents="none">
        <View style={[styles.glow, { backgroundColor: Brand.colors.primary }]} />
      </View>

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={[styles.content, { width: contentWidth }]}>
          <View style={styles.hero}>
            <Image
              source={require('../../assets/images/splash icon.png')}
              style={styles.logo}
            />
            <Text style={[styles.title, { color: theme.text }]}>Welcome to QMeet</Text>
            <Text style={[styles.subtitle, { color: theme.textSecondary }]}>{Brand.tagline}</Text>
          </View>

          <View style={styles.actions}>
            <GoogleSignInButton
              loading={isSigningIn}
              onPress={() => {
                void signInWithGoogle();
              }}
            />
            {error ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[styles.error, { color: theme.error }]}>
                {error}
              </Text>
            ) : null}
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    overflow: 'hidden',
  },
  glowWrap: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: -180,
  },
  glow: {
    borderRadius: 220,
    height: 440,
    opacity: 0.08,
    width: 440,
  },
  safeArea: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  content: {
    alignSelf: 'center',
    gap: 56,
  },
  hero: {
    alignItems: 'center',
    gap: 16,
  },
  logo: {
    width: 84,
    height: 84,
    resizeMode: 'contain',
  },
  title: {
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.6,
    lineHeight: 38,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
    maxWidth: 300,
    textAlign: 'center',
  },
  actions: {
    gap: 14,
  },
  error: {
    color: Brand.colors.error,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 8,
    textAlign: 'center',
  },
});
