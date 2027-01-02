import { StatusBar } from "expo-status-bar";
import {
  ArrowUpRight,
  Lock,
  MessageCircle,
  ShieldCheck,
  Users,
} from "lucide-react-native";
import {
  Image,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";

import { useAuth } from "@/providers/auth-provider";
import { palette, styles } from "./login.styles";

export default function LoginScreen() {
  const { signInWithGoogle, isSigningIn, error } = useAuth();
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const usableHeight = Math.max(480, height - insets.top - insets.bottom);
  const compact = usableHeight < 710;
  const veryCompact = usableHeight < 620;
  const contentWidth = Math.min(width - 32, 420);
  const featureIconSize = veryCompact ? 18 : compact ? 19 : 21;

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />

      <View pointerEvents="none" style={styles.backgroundGlow}>
        <View style={styles.glowTop} />
        <View style={styles.glowBottom} />
      </View>

      <SafeAreaView edges={["top", "bottom"]} style={styles.safeArea}>
        <View
          style={[
            styles.viewport,
            compact && styles.viewportCompact,
          ]}
        >
          <View
            style={[
              styles.container,
              compact && styles.containerCompact,
              veryCompact && styles.containerVeryCompact,
              { width: contentWidth },
            ]}
          >
            {/* Brand */}
            <View
              style={[
                styles.brandHeader,
                compact && styles.brandHeaderCompact,
              ]}
            >
              <Image
                source={require("@/assets/images/beesky.png")}
                style={[
                  styles.logo,
                  compact && styles.logoCompact,
                  veryCompact && styles.logoVeryCompact,
                ]}
                resizeMode="contain"
                accessibilityLabel="beeSky logo"
              />
              <Text
                style={[
                  styles.brandSubtitle,
                  compact && styles.brandSubtitleCompact,
                ]}
              >
                YOUR SOCIAL SPACE
              </Text>
            </View>

            {/* Hero */}
            <View
              style={[
                styles.hero,
                compact && styles.heroCompact,
                veryCompact && styles.heroVeryCompact,
              ]}
            >
              <View
                style={[
                  styles.eyebrow,
                  compact && styles.eyebrowCompact,
                ]}
              >
                <View style={styles.onlineDot} />
                <Text
                  style={[
                    styles.eyebrowText,
                    compact && styles.eyebrowTextCompact,
                  ]}
                >
                  A NEW WAY TO CONNECT
                </Text>
              </View>

              <Text
                style={[
                  styles.headline,
                  compact && styles.headlineCompact,
                  veryCompact && styles.headlineVeryCompact,
                ]}
              >
                Your people.{"\n"}
                <Text style={styles.headlineAccent}>Your space.</Text>
              </Text>

              <Text
                style={[
                  styles.description,
                  compact && styles.descriptionCompact,
                  veryCompact && styles.descriptionVeryCompact,
                ]}
              >
                Share your moments, connect with people, and build a community
                that feels like yours.
              </Text>
            </View>

            {/* Social features */}
            <View
              style={[
                styles.featureSection,
                compact && styles.featureSectionCompact,
              ]}
            >
              <View
                style={[
                  styles.featureCard,
                  compact && styles.featureCardCompact,
                  veryCompact && styles.featureCardVeryCompact,
                ]}
              >
                <View
                  style={[
                    styles.featureIcon,
                    compact && styles.featureIconCompact,
                  ]}
                >
                  <Users size={featureIconSize} color={palette.primary} />
                </View>
                <View style={styles.featureContent}>
                  <Text
                    style={[
                      styles.featureTitle,
                      compact && styles.featureTitleCompact,
                    ]}
                  >
                    Find your community
                  </Text>
                  <Text
                    style={[
                      styles.featureDescription,
                      compact && styles.featureDescriptionCompact,
                    ]}
                  >
                    Connect with people who matter.
                  </Text>
                </View>
                <ArrowUpRight size={18} color={palette.textSecondary} />
              </View>

              <View
                style={[
                  styles.featureCard,
                  compact && styles.featureCardCompact,
                  veryCompact && styles.featureCardVeryCompact,
                ]}
              >
                <View
                  style={[
                    styles.featureIcon,
                    compact && styles.featureIconCompact,
                  ]}
                >
                  <MessageCircle size={featureIconSize} color={palette.primary} />
                </View>
                <View style={styles.featureContent}>
                  <Text
                    style={[
                      styles.featureTitle,
                      compact && styles.featureTitleCompact,
                    ]}
                  >
                    Share your moments
                  </Text>
                  <Text
                    style={[
                      styles.featureDescription,
                      compact && styles.featureDescriptionCompact,
                    ]}
                  >
                    Express yourself and stay connected.
                  </Text>
                </View>
                <ArrowUpRight size={18} color={palette.textSecondary} />
              </View>
            </View>

            {/* Authentication */}
            <View
              style={[
                styles.loginSection,
                compact && styles.loginSectionCompact,
                veryCompact && styles.loginSectionVeryCompact,
              ]}
            >
              <View style={styles.loginHeading}>
                <Text
                  style={[
                    styles.loginTitle,
                    compact && styles.loginTitleCompact,
                  ]}
                >
                  Get started with beeSky
                </Text>
                <Text
                  style={[
                    styles.loginDescription,
                    compact && styles.loginDescriptionCompact,
                  ]}
                >
                  Sign in securely with your Google account.
                </Text>
              </View>

              <GoogleSignInButton
                variant="white"
                loading={isSigningIn}
                onPress={() => {
                  void signInWithGoogle();
                }}
              />

              {error ? (
                <Text
                  accessibilityLiveRegion="polite"
                  numberOfLines={2}
                  style={styles.error}
                >
                  {error}
                </Text>
              ) : null}

              <View style={styles.securityRow}>
                <ShieldCheck size={15} color={palette.primary} />
                <Text style={styles.securityText}>
                  Secure authentication · Your account, protected
                </Text>
              </View>
            </View>

            {/* Footer */}
            <View
              style={[
                styles.footer,
                compact && styles.footerCompact,
                veryCompact && styles.footerVeryCompact,
              ]}
            >
              <View style={styles.footerDivider} />
              <View style={styles.legalRow}>
                <Lock size={12} color={palette.textSecondary} />
                <Text
                  style={[
                    styles.legalText,
                    compact && styles.legalTextCompact,
                  ]}
                >
                  By continuing, you agree to our{" "}
                  <Text style={styles.legalLink}>Terms of Service</Text> and{" "}
                  <Text style={styles.legalLink}>Privacy Policy</Text>.
                </Text>
              </View>
              <Text style={styles.footerBrand}>MADE FOR CONNECTIONS.</Text>
            </View>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}
