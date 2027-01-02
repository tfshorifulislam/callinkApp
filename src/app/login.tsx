import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import {
  Image,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { GoogleSignInButton } from '@/components/auth/google-sign-in-button';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';

import { createLoginStyles } from './login.styles';

export default function LoginScreen() {
  const { signInWithGoogle, isSigningIn, error } = useAuth();
  const theme = useTheme();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const styles = useMemo(() => createLoginStyles(theme), [theme]);

  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const usableHeight = Math.max(480, height - insets.top - insets.bottom);
  const compact = usableHeight < 680;
  const largeScreen = usableHeight > 860;
  const contentWidth = Math.min(width - 48, 400);

  return (
    <View style={styles.screen}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <ScrollView
          bounces={false}
          overScrollMode="never"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.scrollContent,
            compact && styles.scrollContentCompact,
          ]}
        >
          <View
            style={[
              styles.container,
              largeScreen && styles.containerLarge,
              { width: contentWidth },
            ]}
          >
            <View
              style={[
                styles.upperSection,
                compact && styles.upperSectionCompact,
              ]}
            >
              <Image
                source={require('@/assets/images/beesky.png')}
                style={[styles.logo, compact && styles.logoCompact]}
                resizeMode="contain"
                accessibilityLabel="beeSky logo"
              />

              <View
                style={[
                  styles.textGroup,
                  compact && styles.textGroupCompact,
                ]}
              >
                <Text style={[styles.title, compact && styles.titleCompact]}>
                  Welcome to beeSky
                </Text>
                <Text
                  style={[styles.subtitle, compact && styles.subtitleCompact]}
                >
                  Connect, share, and stay close to your people.
                </Text>
              </View>
            </View>

            <View style={styles.centerActionSection}>
              <View style={styles.buttonWrap}>
                <GoogleSignInButton
                  variant="white"
                  loading={isSigningIn}
                  onPress={() => {
                    void signInWithGoogle();
                  }}
                />
              </View>

              {error ? (
                <Text
                  accessibilityLiveRegion="polite"
                  numberOfLines={2}
                  style={styles.error}
                >
                  {error}
                </Text>
              ) : null}
            </View>

            <View
              style={[
                styles.bottomSection,
                compact && styles.bottomSectionCompact,
              ]}
            >
              <Text
                style={[
                  styles.legalText,
                  compact && styles.legalTextCompact,
                ]}
              >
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
