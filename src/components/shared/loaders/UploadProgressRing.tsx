import { View } from 'react-native';

import { Colors, withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Small segmented circular ring showing real upload progress
 * (0–100% of bytes). Pointer-transparent so the preview underneath
 * stays tappable/visible. */
export function UploadProgressRing({ percent }: { percent: number }) {
  const theme = useTheme();
  const size = 28;
  const dotSize = 3;
  const radius = 10;
  const segments = 28;
  const clamped = Math.min(100, Math.max(0, percent));
  const filledCount = Math.round((clamped / 100) * segments);
  return (
    <View
      pointerEvents="none"
      accessibilityLabel={`Uploading ${Math.round(clamped)}%`}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: withAlpha(Colors.light.mediaBackground, 0.35),
      }}>
      {Array.from({ length: segments }, (_, i) => {
        const angle = (i / segments) * Math.PI * 2 - Math.PI / 2;
        return (
          <View
            key={i}
            style={{
              position: 'absolute',
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              left: size / 2 + radius * Math.cos(angle) - dotSize / 2,
              top: size / 2 + radius * Math.sin(angle) - dotSize / 2,
              backgroundColor:
                i < filledCount
                  ? theme.primary
                  : withAlpha(Colors.light.onMedia, 0.45),
            }}
          />
        );
      })}
    </View>
  );
}
