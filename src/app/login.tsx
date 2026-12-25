import { StatusBar } from 'expo-status-bar';
import { Lock, ShieldCheck, Sparkles, Users } from 'lucide-react-native';
import {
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
    description: 'Your conversations stay private and secure.',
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
  const contentWidth = Math.min(Math.max(width - 44, 0), 420);

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      {/* Subtle ambient brand glows */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={styles.topRightGlowOuter}>
          <View style={styles.topRightGlowInner} />
        </View>
        <View style={styles.bottomLeftGlowOuter}>
          <View style={styles.bottomLeftGlowInner} />
        </View>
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
            {/* Top-center brand wordmark */}
            <View
              style={[
                styles.brandHeader,
                isCompactHeight && styles.brandHeaderCompact,
              ]}>
              <Text
                accessibilityRole="header"
                accessibilityLabel={Brand.name}
                style={styles.brandWordmark}>
                <Text style={styles.brandWordmarkAccent}>Q</Text>Meet
              </Text>
            </View>

            {/* Main value proposition + benefit highlights */}
            <View
              style={[
                styles.mainSection,
                isCompactHeight && styles.mainSectionCompact,
              ]}>
              <View style={styles.headlineBlock}>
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
                  Your private conversations, meaningful connections, and
                  opportunities to earn—all in one place.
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
                          color={Brand.colors.primary}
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

            {/* Primary authentication action & footer */}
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
                  <ShieldCheck
                    size={14}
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
  topRightGlowOuter: {
    alignItems: 'center',
    backgroundColor: withAlpha(Colors.dark.primary, 0.05),
    borderRadius: 180,
    height: 360,
    justifyContent: 'center',
    position: 'absolute',
    right: -130,
    top: -120,
    width: 360,
  },
  topRightGlowInner: {
    backgroundColor: withAlpha(Colors.dark.primary, 0.07),
    borderRadius: 110,
    height: 220,
    width: 220,
  },
  bottomLeftGlowOuter: {
    alignItems: 'center',
    backgroundColor: withAlpha(Colors.dark.primary, 0.04),
    borderRadius: 160,
    bottom: -140,
    height: 320,
    justifyContent: 'center',
    left: -130,
    position: 'absolute',
    width: 320,
  },
  bottomLeftGlowInner: {
    backgroundColor: withAlpha(Colors.dark.primary, 0.06),
    borderRadius: 95,
    height: 190,
    width: 190,
  },
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 16,
    paddingHorizontal: 22,
    paddingTop: 14,
  },
  scrollContentCompact: {
    paddingBottom: 12,
    paddingTop: 8,
  },
  container: {
    alignSelf: 'center',
    flex: 1,
    justifyContent: 'space-between',
  },
  brandHeader: {
    alignItems: 'center',
    paddingTop: 4,
  },
  brandHeaderCompact: {
    paddingTop: 0,
  },
  brandWordmark: {
    color: palette.text,
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  brandWordmarkAccent: {
    color: Brand.colors.primary,
  },
  mainSection: {
    gap: 24,
    justifyContent: 'center',
    paddingVertical: 16,
  },
  mainSectionCompact: {
    gap: 16,
    paddingVertical: 10,
  },
  headlineBlock: {
    alignItems: 'center',
    gap: 10,
  },
  headline: {
    color: palette.text,
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.7,
    lineHeight: 37,
    textAlign: 'center',
  },
  headlineCompact: {
    fontSize: 26,
    lineHeight: 32,
  },
  headlineAccent: {
    color: Brand.colors.primary,
  },
  description: {
    color: palette.textSecondary,
    fontSize: 15,
    fontWeight: '400',
    lineHeight: 22,
    maxWidth: 340,
    textAlign: 'center',
  },
  descriptionCompact: {
    fontSize: 14,
    lineHeight: 20,
  },
  benefitsList: {
    gap: 11,
  },
  benefitsListCompact: {
    gap: 9,
  },
  benefitCard: {
    alignItems: 'center',
    backgroundColor: withAlpha(palette.card, 0.88),
    borderColor: palette.border,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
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
    borderColor: withAlpha(palette.primary, 0.24),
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
    letterSpacing: -0.1,
    lineHeight: 19,
  },
  benefitDescription: {
    color: palette.textSecondary,
    fontSize: 12.8,
    fontWeight: '400',
    lineHeight: 18,
  },
  bottomSection: {
    gap: 16,
    paddingTop: 4,
  },
  bottomSectionCompact: {
    gap: 12,
    paddingTop: 2,
  },
  actions: {
    gap: 12,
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
    paddingHorizontal: 10,
    textAlign: 'center',
  },
  legalLink: {
    color: palette.onMediaMuted,
    fontWeight: '500',
  },
});
