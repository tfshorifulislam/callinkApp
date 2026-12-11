import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { Brand } from '@/constants/brand';

type CallinkMarkProps = {
  size?: number;
  style?: StyleProp<ViewStyle>;
};

export function CallinkMark({ size = 96, style }: CallinkMarkProps) {
  const bubbleWidth = size * 0.56;
  const bubbleHeight = size * 0.44;
  const bubbleRadius = size * 0.12;
  const dotSize = Math.max(3, size * 0.095);
  const dotGap = size * 0.055;
  const tailSize = size * 0.14;

  return (
    <View
      accessibilityLabel="QMeet logo"
      accessibilityRole="image"
      style={[
        styles.mark,
        {
          width: size,
          height: size,
          borderRadius: size * 0.3,
        },
        style,
      ]}>
      <View
        style={[
          styles.bubble,
          {
            width: bubbleWidth,
            height: bubbleHeight,
            borderRadius: bubbleRadius,
            gap: dotGap,
          },
        ]}>
        <View style={[styles.dot, { width: dotSize, height: dotSize, borderRadius: dotSize / 2 }]} />
        <View style={[styles.dot, { width: dotSize, height: dotSize, borderRadius: dotSize / 2 }]} />
        <View style={[styles.dot, { width: dotSize, height: dotSize, borderRadius: dotSize / 2 }]} />
        <View
          style={[
            styles.tail,
            {
              width: tailSize,
              height: tailSize,
              bottom: -tailSize * 0.36,
              left: bubbleWidth * 0.16,
              borderRadius: tailSize * 0.18,
            },
          ]}
        />
      </View>
    </View>
  );
}

type CallinkLogoProps = CallinkMarkProps & {
  showWordmark?: boolean;
  wordmarkColor?: string;
  wordmarkSize?: number;
  layout?: 'row' | 'column';
};

export function CallinkLogo({
  size = 96,
  showWordmark = false,
  wordmarkColor = '#F8FAFC',
  wordmarkSize,
  layout = 'row',
  style,
}: CallinkLogoProps) {
  return (
    <View style={[styles.container, layout === 'column' ? styles.column : styles.row, style]}>
      <CallinkMark size={size} />
      {showWordmark ? (
        <Text
          style={[
            styles.wordmark,
            {
              color: wordmarkColor,
              fontSize: wordmarkSize ?? size * 0.38,
            },
          ]}>
          QMeet
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: {
    alignItems: 'center',
    backgroundColor: Brand.colors.primary,
    elevation: 4,
    justifyContent: 'center',
    shadowColor: Brand.colors.primaryForeground,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
  },
  bubble: {
    alignItems: 'center',
    backgroundColor: Brand.colors.primaryForeground,
    flexDirection: 'row',
    justifyContent: 'center',
    position: 'relative',
  },
  dot: {
    backgroundColor: Brand.colors.primary,
  },
  tail: {
    backgroundColor: Brand.colors.primaryForeground,
    position: 'absolute',
    transform: [{ rotate: '45deg' }],
  },
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  column: {
    gap: 20,
  },
  wordmark: {
    fontWeight: '700',
    letterSpacing: -0.8,
  },
});
