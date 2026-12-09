import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { CallinkMark } from '@/components/brand/callink-logo';
import { Brand } from '@/constants/brand';

const MIN_VISIBLE_MS = 900;
const EXIT_DURATION_MS = 380;

type CallinkSplashProps = {
  ready: boolean;
  onFinish: () => void;
};

export function CallinkSplash({ ready, onFinish }: CallinkSplashProps) {
  const mountedAt = useRef(0);
  const nativeSplashHidden = useRef(false);
  const exitStarted = useRef(false);

  const overlayOpacity = useSharedValue(1);

  const logoOpacity = useSharedValue(0);
  const logoScale = useSharedValue(0.88);

  const wordmarkOpacity = useSharedValue(0);
  const wordmarkTranslate = useSharedValue(12);

  const taglineOpacity = useSharedValue(0);
  const taglineTranslate = useSharedValue(8);

  const loaderOpacity = useSharedValue(0);

  useEffect(() => {
    mountedAt.current = Date.now();

    logoOpacity.value = withDelay(
      100,
      withTiming(1, {
        duration: 550,
        easing: Easing.out(Easing.cubic),
      }),
    );

    logoScale.value = withDelay(
      100,
      withTiming(1, {
        duration: 650,
        easing: Easing.out(Easing.back(1.2)),
      }),
    );

    wordmarkOpacity.value = withDelay(
      250,
      withTiming(1, {
        duration: 500,
        easing: Easing.out(Easing.cubic),
      }),
    );

    wordmarkTranslate.value = withDelay(
      250,
      withTiming(0, {
        duration: 500,
        easing: Easing.out(Easing.cubic),
      }),
    );

    taglineOpacity.value = withDelay(
      380,
      withTiming(1, {
        duration: 500,
        easing: Easing.out(Easing.cubic),
      }),
    );

    taglineTranslate.value = withDelay(
      380,
      withTiming(0, {
        duration: 500,
        easing: Easing.out(Easing.cubic),
      }),
    );

    loaderOpacity.value = withDelay(
      450,
      withTiming(1, {
        duration: 400,
      }),
    );
  }, [
    logoOpacity,
    logoScale,
    wordmarkOpacity,
    wordmarkTranslate,
    taglineOpacity,
    taglineTranslate,
    loaderOpacity,
  ]);

  useEffect(() => {
    if (!ready || exitStarted.current) {
      return;
    }

    const elapsed = Date.now() - mountedAt.current;
    const delay = Math.max(0, MIN_VISIBLE_MS - elapsed);

    const timeout = setTimeout(() => {
      if (exitStarted.current) {
        return;
      }

      exitStarted.current = true;

      overlayOpacity.value = withTiming(
        0,
        {
          duration: EXIT_DURATION_MS,
          easing: Easing.inOut(Easing.cubic),
        },
        (finished) => {
          if (finished) {
            runOnJS(onFinish)();
          }
        },
      );
    }, delay);

    return () => clearTimeout(timeout);
  }, [ready, onFinish, overlayOpacity]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.value,
  }));

  const logoStyle = useAnimatedStyle(() => ({
    opacity: logoOpacity.value,
    transform: [{ scale: logoScale.value }],
  }));

  const wordmarkStyle = useAnimatedStyle(() => ({
    opacity: wordmarkOpacity.value,
    transform: [{ translateY: wordmarkTranslate.value }],
  }));

  const taglineStyle = useAnimatedStyle(() => ({
    opacity: taglineOpacity.value,
    transform: [{ translateY: taglineTranslate.value }],
  }));

  const loaderStyle = useAnimatedStyle(() => ({
    opacity: loaderOpacity.value,
  }));

  return (
    <Animated.View
      style={[styles.overlay, overlayStyle]}
      onLayout={() => {
        if (Platform.OS !== 'web' && !nativeSplashHidden.current) {
          nativeSplashHidden.current = true;
          SplashScreen.hideAsync().catch(() => {});
        }
      }}
    >
      <View style={styles.content}>
        {/* Logo */}
        <Animated.View style={[styles.logoContainer, logoStyle]}>
          <CallinkMark size={78} />
        </Animated.View>

        {/* Wordmark */}
        <Animated.Text style={[styles.wordmark, wordmarkStyle]}>
          Callink
        </Animated.Text>

        {/* Tagline */}
        <Animated.Text style={[styles.tagline, taglineStyle]}>
          {Brand.splashTagline}
        </Animated.Text>

        {/* Loading indicator */}
        <Animated.View style={[styles.loadingContainer, loaderStyle]}>
          <ActivityIndicator
            size="small"
            color={Brand.colors.primary}
          />

          <Text style={styles.loadingText}>
            Getting things ready
          </Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Brand.colors.splashBackground,
    elevation: 1000,
    zIndex: 1000,
  },

  content: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },

  logoContainer: {
    width: 112,
    height: 112,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 32,
    backgroundColor: Brand.colors.brandSoftDark,
    borderWidth: 1,
    borderColor: Brand.colors.primaryRing,
  },

  wordmark: {
    color: Brand.colors.primary,
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1.5,
    marginTop: 25,
  },

  tagline: {
    color: Brand.colors.brandSoftLight,
    fontSize: 13,
    fontWeight: '500',
    letterSpacing: 0.5,
    marginTop: 8,
  },

  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginTop: 42,
  },

  loadingText: {
    color: Brand.colors.brandSoftLight,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.6,
    opacity: 0.7,
  },
});