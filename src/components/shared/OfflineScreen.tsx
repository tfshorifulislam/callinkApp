import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

/**
 * Full-screen offline state for all non-Home pages when the device has no
 * internet connection. Automatically unmounts when connectivity returns.
 */
export function OfflineScreen() {
  const theme = useTheme();

  return (
    <View
      accessibilityRole="alert"
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <View
        style={[
          styles.iconWrap,
          {
            backgroundColor: theme.backgroundSelected,
            borderColor: theme.border,
          },
        ]}
      >
        <SymbolView
          name={{
            ios: 'wifi.slash',
            android: 'cloud_off',
            web: 'cloud_off',
          }}
          size={30}
          tintColor={theme.text}
        />
      </View>
      <Text style={[styles.title, { color: theme.text }]}>
        You are currently offline
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    gap: 14,
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  iconWrap: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 64,
    justifyContent: 'center',
    width: 64,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
});
