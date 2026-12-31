import { Image } from 'expo-image';
import { memo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type AvatarBadgeProps = {
  uri?: string | null;
  name: string;
  size?: number;
  online?: boolean;
  isGroup?: boolean;
};

export const AvatarBadge = memo(function AvatarBadge({
  uri,
  name,
  size = 44,
  online = false,
  isGroup = false,
}: AvatarBadgeProps) {
  const theme = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = Boolean(uri && failedUri !== uri);
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? '')
      .join('') || 'C';

  const dotSize = Math.max(10, Math.round(size * 0.27));

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      {showImage ? (
        <Image
          source={{ uri: uri! }}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: theme.backgroundElement,
          }}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={0}
          recyclingKey={uri ?? undefined}
          onError={() => setFailedUri(uri ?? null)}
        />
      ) : (
        <View
          style={[
            styles.fallback,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: isGroup ? theme.brandSoft : theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}>
          <Text
            style={[
              styles.initials,
              {
                color: theme.text,
                fontSize: Math.round(size * 0.36),
              },
            ]}>
            {initials}
          </Text>
        </View>
      )}
      {online ? (
        <View
          style={[
            styles.onlineDot,
            {
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              borderColor: theme.card,
            },
          ]}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  fallback: {
    alignItems: 'center',
    borderWidth: 1,
    justifyContent: 'center',
  },
  initials: {
    fontWeight: '700',
  },
  onlineDot: {
    backgroundColor: Colors.light.success,
    borderWidth: 2,
    bottom: 0,
    position: 'absolute',
    right: 0,
  },
});
