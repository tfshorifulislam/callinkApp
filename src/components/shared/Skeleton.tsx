import { useEffect, useState } from 'react';
import {
  Animated,
  Easing,
  StyleSheet,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';

/**
 * Shared native-driver opacity pulse for skeleton highlight overlays.
 * Oscillates smoothly between 0 and 1 so the highlight color blends over
 * the base color without JS-thread re-renders.
 */
function useSkeletonPulse() {
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [opacity]);

  return opacity;
}

export interface SkeletonBoxProps {
  width?: DimensionValue;
  height: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Base rectangular skeleton placeholder with subtle theme-aware shimmer.
 */
export function SkeletonBox({
  width = '100%',
  height,
  borderRadius = 8,
  style,
}: SkeletonBoxProps) {
  const theme = useTheme();
  const isDark = useColorScheme() === 'dark';
  const pulse = useSkeletonPulse();

  const baseColor = isDark ? '#1C1C1E' : theme.backgroundElement;
  const highlightColor = isDark ? '#2C2C2E' : theme.backgroundSelected;

  return (
    <View
      style={[
        styles.base,
        {
          width,
          height,
          borderRadius,
          backgroundColor: baseColor,
        },
        style,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: highlightColor,
            opacity: pulse,
          },
        ]}
      />
    </View>
  );
}

export interface SkeletonCircleProps {
  size: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Circular skeleton placeholder for avatars and icon badges.
 */
export function SkeletonCircle({ size, style }: SkeletonCircleProps) {
  return (
    <SkeletonBox
      width={size}
      height={size}
      borderRadius={size / 2}
      style={style}
    />
  );
}

export interface SkeletonTextProps {
  width?: DimensionValue;
  height?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Text-line skeleton placeholder.
 */
export function SkeletonText({
  width = '100%',
  height = 12,
  style,
}: SkeletonTextProps) {
  return (
    <SkeletonBox
      width={width}
      height={height}
      borderRadius={height / 2}
      style={style}
    />
  );
}

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
  },
});
