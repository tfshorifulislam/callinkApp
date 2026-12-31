import { StatusBar } from 'expo-status-bar';
import { Lock, ShieldCheck, Sparkles, Users } from 'lucide-react-native';
import {
  Image,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { Brand } from '@/constants/brand';
import { Colors, withAlpha } from '@/constants/theme';
import { useAuth } from '@/providers/auth-provider';

const BENEFITS = [
  {
    id: 'private-messaging',
    icon: Lock,
    title: 'Private Messaging',
    description: 'End-to-end encrypted chats that stay between you and your people.',
  },
  {
    id: 'connect-everyone',
    icon: Users,
    title: 'Connect with Everyone',
    description: 'Build meaningful connections and grow your community.',
  },
  {
    id: 'everyone-can-earn',
    icon: Sparkles,
    title: 'Everyone Can Earn',
    description:
      'Turn your contributions and creativity into earning opportunities.',
  },
] as const;

export default function LoginScreen() {
  const { signInWithGoogle, isSigningIn, error } = useAuth();
  const { width, height } = useWindowDimensions();

  const isCompactHeight = height < 700;
  const isVeryCompactHeight = height < 630;
  const contentWidth = Math.min(Math.max(width - 40, 0), 420);

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      {/* Subtle ambient brand glow */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={styles.topGlowOuter}>
          <View style={styles.topGlowInner} />
        </View>
        <View style={styles.bottomGlowOuter} />
      </View>

      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.scrollContent,
            isCompactHeight && styles.scrollContentCompact,
          ]}>
          <View style={[styles.container, { width: contentWidth }]}>
            {/* Original QMeet logo: Q icon + "meet" wordmark */}
            <View
              style={[
                styles.brandHeader,
                isCompactHeight && styles.brandHeaderCompact,
              ]}>
              <View
                style={styles.brandLogoRow}
                accessible
                accessibilityRole="header"
                accessibilityLabel={Brand.name}>
                <Image
                  source={require('@/assets/images/header-logo.png')}
                  style={styles.brandLogoIcon}
                  resizeMode="contain"
                />
                <Text style={styles.brandWordmark}>beeSky</Text>
              </View>
            </View>

            {/* Hero & feature highlights */}
            <View
              style={[
                styles.mainSection,
                isCompactHeight && styles.mainSectionCompact,
              ]}>
              <View style={styles.headlineBlock}>
                <View style={styles.eyebrowPill}>
                  <ShieldCheck
                    size={13}
                    color={palette.primary}
                    strokeWidth={2.2}
                  />
                  <Text style={styles.eyebrowText}>Private by design</Text>
                </View>

                <Text
                  style={[
                    styles.headline,
                    isCompactHeight && styles.headlineCompact,
                  ]}>
                  Connect Privately.{'\n'}
                  <Text style={styles.headlineAccent}>Grow Together.</Text>
                </Text>

                <Text
                  style={[
                    styles.description,
                    isCompactHeight && styles.descriptionCompact,
                  ]}>
                  Encrypted conversations, crystal-clear calls, and new ways to
                  earn—all in one place.
                </Text>
              </View>

              <View
                style={[
                  styles.benefitsList,
                  isCompactHeight && styles.benefitsListCompact,
                ]}>
                {BENEFITS.map((benefit) => {
                  const Icon = benefit.icon;
                  return (
                    <View
                      key={benefit.id}
                      style={[
                        styles.benefitCard,
                        isVeryCompactHeight && styles.benefitCardCompact,
                      ]}>
                      <View
                        style={[
                          styles.benefitIconWrap,
                          isVeryCompactHeight && styles.benefitIconWrapCompact,
                        ]}>
                        <Icon
                          size={isVeryCompactHeight ? 17 : 19}
                          color={palette.primary}
                          strokeWidth={2}
                        />
                      </View>
                      <View style={styles.benefitTextWrap}>
                        <Text style={styles.benefitTitle}>{benefit.title}</Text>
                        <Text style={styles.benefitDescription}>
                          {benefit.description}
                        </Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>

            {/* Google Sign-In CTA & legal footer */}
            <View
              style={[
                styles.bottomSection,
                isCompactHeight && styles.bottomSectionCompact,
              ]}>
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
                  <Lock
                    size={12.5}
                    color={palette.textSecondary}
                    strokeWidth={2}
                  />
                  <Text style={styles.securityText}>
                    Secured with Google authentication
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
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const palette = Colors.dark;

const styles = StyleSheet.create({
  screen: {
    backgroundColor: palette.background,
    flex: 1,
    overflow: 'hidden',
  },
  topGlowOuter: {
    alignItems: 'center',
    backgroundColor: withAlpha(palette.primary, 0.06),
    borderRadius: 210,
    height: 420,
    justifyContent: 'center',
    position: 'absolute',
    right: -110,
    top: -170,
    width: 420,
  },
  topGlowInner: {
    backgroundColor: withAlpha(palette.primary, 0.08),
    borderRadius: 120,
    height: 240,
    width: 240,
  },
  bottomGlowOuter: {
    backgroundColor: withAlpha(palette.primary, 0.04),
    borderRadius: 160,
    bottom: -160,
    height: 320,
    left: -130,
    position: 'absolute',
    width: 320,
  },
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 20,
    paddingHorizontal: 20,
    paddingTop: 18,
  },
  scrollContentCompact: {
    paddingBottom: 14,
    paddingTop: 10,
  },
  container: {
    alignSelf: 'center',
    flex: 1,
    justifyContent: 'space-between',
  },
  brandHeader: {
    alignItems: 'center',
    paddingTop: 6,
  },
  brandHeaderCompact: {
    paddingTop: 2,
  },
  brandLogoRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 3,
  },
  brandLogoIcon: {
    borderRadius: 8,
    height: 32,
    width: 32,
  },
  brandWordmark: {
    color: palette.primary,
    fontSize: 25,
    fontWeight: '600',
    includeFontPadding: false,
    letterSpacing: -0.5,
    lineHeight: 30,
  },
  mainSection: {
    gap: 26,
    justifyContent: 'center',
    paddingVertical: 16,
  },
  mainSectionCompact: {
    gap: 16,
    paddingVertical: 10,
  },
  headlineBlock: {
    alignItems: 'center',
    gap: 12,
  },
  eyebrowPill: {
    alignItems: 'center',
    backgroundColor: withAlpha(palette.primary, 0.1),
    borderColor: withAlpha(palette.primary, 0.25),
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  eyebrowText: {
    color: palette.primary,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
  headline: {
    color: palette.text,
    fontSize: 32,
    fontWeight: '700',
    letterSpacing: -0.8,
    lineHeight: 38,
    textAlign: 'center',
  },
  headlineCompact: {
    fontSize: 27,
    lineHeight: 33,
  },
  headlineAccent: {
    color: palette.primary,
  },
  description: {
    color: palette.textSecondary,
    fontSize: 15,
    fontWeight: '400',
    lineHeight: 22,
    maxWidth: 330,
    textAlign: 'center',
  },
  descriptionCompact: {
    fontSize: 14,
    lineHeight: 20,
  },
  benefitsList: {
    gap: 10,
  },
  benefitsListCompact: {
    gap: 8,
  },
  benefitCard: {
    alignItems: 'center',
    backgroundColor: palette.card,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 14,
    paddingHorizontal: 15,
    paddingVertical: 14,
  },
  benefitCardCompact: {
    borderRadius: 14,
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  benefitIconWrap: {
    alignItems: 'center',
    backgroundColor: palette.brandSoft,
    borderColor: withAlpha(palette.primary, 0.22),
    borderRadius: 12,
    borderWidth: 1,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  benefitIconWrapCompact: {
    borderRadius: 10,
    height: 34,
    width: 34,
  },
  benefitTextWrap: {
    flex: 1,
    gap: 2,
  },
  benefitTitle: {
    color: palette.text,
    fontSize: 14.5,
    fontWeight: '600',
    letterSpacing: -0.15,
    lineHeight: 19,
  },
  benefitDescription: {
    color: palette.textSecondary,
    fontSize: 12.8,
    fontWeight: '400',
    lineHeight: 18,
  },
  bottomSection: {
    gap: 14,
    paddingTop: 6,
  },
  bottomSectionCompact: {
    gap: 10,
    paddingTop: 2,
  },
  actions: {
    gap: 10,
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
    gap: 6,
    justifyContent: 'center',
    paddingTop: 2,
  },
  securityText: {
    color: palette.textSecondary,
    fontSize: 12.5,
    fontWeight: '500',
  },
  legalText: {
    color: palette.textSecondary,
    fontSize: 11.5,
    lineHeight: 17,
    paddingHorizontal: 12,
    textAlign: 'center',
  },
  legalLink: {
    color: palette.onMediaMuted,
    fontWeight: '500',
  },
});
