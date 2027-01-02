import { StyleSheet } from 'react-native';

import type { useTheme } from '@/hooks/use-theme';

export type LoginTheme = ReturnType<typeof useTheme>;

export function createLoginStyles(theme: LoginTheme) {
  return StyleSheet.create({
    screen: {
      flex: 1,
      backgroundColor: theme.background,
    },

    safeArea: {
      flex: 1,
    },

    scrollContent: {
      flexGrow: 1,
      alignItems: 'center',
      paddingHorizontal: 24,
      paddingTop: 16,
      paddingBottom: 20,
    },

    scrollContentCompact: {
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 14,
    },

    container: {
      flexGrow: 1,
      alignSelf: 'center',
      alignItems: 'center',
      justifyContent: 'space-between',
    },

    containerLarge: {
      flexGrow: 1,
      maxHeight: 760,
      marginVertical: 'auto',
    },

    upperSection: {
      flex: 1,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'flex-end',
      paddingBottom: 32,
    },

    upperSectionCompact: {
      paddingBottom: 22,
    },

    logo: {
      width: 156,
      height: 156,
      marginBottom: -14,
    },

    logoCompact: {
      width: 140,
      height: 140,
      marginBottom: -12,
    },

    textGroup: {
      alignItems: 'center',
      gap: 10,
    },

    textGroupCompact: {
      gap: 7,
    },

    title: {
      color: theme.text,
      fontSize: 30,
      lineHeight: 36,
      fontWeight: '700',
      letterSpacing: -0.7,
      textAlign: 'center',
    },

    titleCompact: {
      fontSize: 26,
      lineHeight: 32,
      letterSpacing: -0.5,
    },

    subtitle: {
      maxWidth: 288,
      color: theme.textSecondary,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '400',
      textAlign: 'center',
    },

    subtitleCompact: {
      maxWidth: 268,
      fontSize: 14,
      lineHeight: 20,
    },

    centerActionSection: {
      width: '100%',
      alignItems: 'center',
      gap: 12,
    },

    buttonWrap: {
      width: '100%',
      maxWidth: 360,
    },

    error: {
      color: theme.error,
      fontSize: 13,
      lineHeight: 18,
      textAlign: 'center',
      paddingHorizontal: 8,
    },

    bottomSection: {
      flex: 1,
      width: '100%',
      alignItems: 'center',
      justifyContent: 'flex-end',
      paddingTop: 28,
      paddingBottom: 4,
    },

    bottomSectionCompact: {
      paddingTop: 20,
    },

    legalText: {
      color: theme.textSecondary,
      fontSize: 12,
      lineHeight: 17,
      textAlign: 'center',
      paddingHorizontal: 12,
    },

    legalTextCompact: {
      fontSize: 11,
      lineHeight: 16,
    },

    legalLink: {
      color: theme.text,
      fontWeight: '600',
    },
  });
}
