import { StatusBar } from 'expo-status-bar';
import { ShieldCheck } from 'lucide-react-native';
import { Image, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { Brand } from '@/constants/brand';
import { useAuth } from '@/providers/auth-provider';

export default function LoginScreen() {
  const { signInWithGoogle, isSigningIn, error } = useAuth();
  const { width, height } = useWindowDimensions();
  const contentWidth = Math.min(Math.max(width - 48, 0), 400);
  const logoSize = height < 680 ? 104 : 124;

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      {/* Subtle lime glowing circular corner decorations */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={styles.topRightGlowOuter}>
          <View style={styles.topRightGlowInner} />
        </View>
        <View style={styles.bottomLeftGlowOuter}>
          <View style={styles.bottomLeftGlowInner} />
        </View>
      </View>

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <View style={[styles.container, { width: contentWidth }]}>
          <View style={styles.hero}>
            <View style={styles.logoHalo}>
              <Image
                source={require('../../assets/images/splash icon.png')}
                style={{ width: logoSize, height: logoSize }}
                resizeMode="contain"
                accessibilityLabel="QMeet logo"
              />
            </View>

            <View style={styles.headlineBlock}>
              <Text style={styles.title}>
                Welcome to <Text style={styles.titleAccent}>{Brand.name}</Text>
              </Text>
              <Text style={styles.subtitle}>{Brand.tagline}</Text>
            </View>
          </View>

          <View style={styles.bottomSection}>
            <View style={styles.actions}>
              <GoogleSignInButton
                variant="white"
                loading={isSigningIn}
                onPress={() => {
                  void signInWithGoogle();
                }}
              />

              {error ? (
                <Text accessibilityLiveRegion="polite" style={styles.error}>
                  {error}
                </Text>
              ) : null}

              <View style={styles.securityRow}>
                <ShieldCheck
                  size={15}
                  color={Brand.colors.primary}
                  strokeWidth={2.1}
                />
                <Text style={styles.securityText}>
                  Private, encrypted &amp; secure sign-in
                </Text>
              </View>
            </View>

            <Text style={styles.legalText}>
              By continuing, you agree to our{' '}
              <Text style={styles.legalLink}>Terms of Service</Text> and{' '}
              <Text style={styles.legalLink}>Privacy Policy</Text>.
            </Text>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    backgroundColor: '#101010',
    flex: 1,
    overflow: 'hidden',
  },
  topRightGlowOuter: {
    alignItems: 'center',
    backgroundColor: 'rgba(191, 213, 53, 0.05)',
    borderRadius: 180,
    height: 360,
    justifyContent: 'center',
    position: 'absolute',
    right: -130,
    top: -120,
    width: 360,
  },
  topRightGlowInner: {
    backgroundColor: 'rgba(191, 213, 53, 0.07)',
    borderRadius: 110,
    height: 220,
    width: 220,
  },
  bottomLeftGlowOuter: {
    alignItems: 'center',
    backgroundColor: 'rgba(191, 213, 53, 0.04)',
    borderRadius: 160,
    bottom: -140,
    height: 320,
    justifyContent: 'center',
    left: -130,
    position: 'absolute',
    width: 320,
  },
  bottomLeftGlowInner: {
    backgroundColor: 'rgba(191, 213, 53, 0.06)',
    borderRadius: 95,
    height: 190,
    width: 190,
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: 24,
  },
  container: {
    alignSelf: 'center',
    flex: 1,
    justifyContent: 'space-between',
    paddingBottom: 16,
    paddingTop: 24,
  },
  hero: {
    alignItems: 'center',
    flex: 1,
    gap: 24,
    justifyContent: 'center',
    paddingBottom: 24,
  },
  logoHalo: {
    alignItems: 'center',
    backgroundColor: 'rgba(191, 213, 53, 0.06)',
    borderRadius: 999,
    justifyContent: 'center',
    padding: 20,
  },
  headlineBlock: {
    alignItems: 'center',
    gap: 10,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.6,
    lineHeight: 38,
    textAlign: 'center',
  },
  titleAccent: {
    color: Brand.colors.primary,
  },
  subtitle: {
    color: '#A1A1AA',
    fontSize: 16,
    fontWeight: '400',
    lineHeight: 24,
    maxWidth: 300,
    textAlign: 'center',
  },
  bottomSection: {
    gap: 24,
  },
  actions: {
    gap: 14,
  },
  error: {
    color: Brand.colors.errorDark,
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 8,
    textAlign: 'center',
  },
  securityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7,
    justifyContent: 'center',
    paddingTop: 2,
  },
  securityText: {
    color: '#A1A1AA',
    fontSize: 12.5,
    fontWeight: '500',
  },
  legalText: {
    color: '#71717A',
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 12,
    textAlign: 'center',
  },
  legalLink: {
    color: '#D4D4D8',
    fontWeight: '500',
  },
});
