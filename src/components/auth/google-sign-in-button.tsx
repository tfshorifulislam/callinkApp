import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { GoogleIcon } from '@/components/brand/google-icon';
import { Brand } from '@/constants/brand';
import { withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

type GoogleSignInButtonProps = {
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'default' | 'white';
};

export function GoogleSignInButton({
  onPress,
  loading = false,
  disabled = false,
  variant = 'default',
}: GoogleSignInButtonProps) {
  const theme = useTheme();
  const isDisabled = disabled || loading;
  const isWhite = variant === 'white';

  const backgroundColor = isWhite ? Brand.colors.googleSurface : theme.card;
  const borderColor = isWhite ? Brand.colors.googleBorder : theme.border;
  const labelColor = isWhite ? Brand.colors.googleText : theme.text;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      android_ripple={{
        color: isWhite
          ? withAlpha(theme.shadow, 0.08)
          : theme.backgroundSelected,
      }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        isWhite && styles.buttonWhite,
        {
          backgroundColor,
          borderColor,
          shadowColor: isWhite ? theme.shadow : theme.text,
        },
        isDisabled && styles.disabled,
        pressed && !isDisabled && styles.pressed,
      ]}>
      {loading ? (
        <ActivityIndicator
          color={isWhite ? Brand.colors.googleText : Brand.colors.primary}
          size="small"
        />
      ) : (
        <GoogleIcon size={22} />
      )}
      <Text style={[styles.label, { color: labelColor }]}>
        {loading ? 'Connecting…' : 'Continue with Google'}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    elevation: 2,
    flexDirection: 'row',
    gap: 12,
    height: 54,
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: 20,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
  },
  buttonWhite: {
    borderRadius: 999,
    borderWidth: 0,
    elevation: 4,
    height: 56,
    shadowOpacity: 0.22,
    shadowRadius: 14,
  },
  label: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  disabled: {
    opacity: 0.7,
  },
  pressed: {
    opacity: 0.9,
  },
});
