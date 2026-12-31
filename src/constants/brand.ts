import { Colors } from '@/constants/theme';

export const Brand = {
  name: 'beeSky',
  tagline: 'Connect with people who matter.',
  splashTagline: 'Private. Fast. Connected.',
  colors: {
    primary: Colors.light.primary,
    primaryRing: Colors.light.primaryRing,
    primaryForeground: Colors.light.primaryForeground,
    primaryForegroundDark: Colors.dark.onPrimaryStrong,
    brandSoftLight: Colors.light.brandSoft,
    brandSoftDark: Colors.dark.brandSoftAlt,
    splashBackground: Colors.dark.splashBackground,
    googleSurface: Colors.light.card,
    googleText: Colors.light.text,
    googleBorder: Colors.light.border,
    googleBlue: Colors.light.googleBlue,
    error: Colors.light.error,
    errorDark: Colors.dark.error,
  },
} as const;
