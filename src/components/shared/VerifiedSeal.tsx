import { SymbolView } from 'expo-symbols';
import { memo } from 'react';

import { useTheme } from '@/hooks/use-theme';

type VerifiedSealProps = {
  size?: number;
};

/**
 * The Verified Profile seal shown next to a user's name. Render only when
 * the backend reports an active paid verification (`isVerified`); the
 * backend computes effective status from `verified_until` on every read,
 * so expired subscriptions never render the seal.
 */
export const VerifiedSeal = memo(function VerifiedSeal({
  size = 16,
}: VerifiedSealProps) {
  const theme = useTheme();
  return (
    <SymbolView
      accessibilityLabel="Verified profile"
      name={{
        ios: 'checkmark.seal.fill',
        android: 'verified',
        web: 'verified',
      }}
      size={size}
      tintColor={theme.primary}
    />
  );
});
