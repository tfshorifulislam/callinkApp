export function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const SHARED_COLORS = {
  primary: '#1D9BF0',
  primaryRing: '#0E8DD9',
  onPrimaryStrong: '#101820',
  splashBackground: '#101820',
  googleBlue: '#4285F4',
  success: '#22C55E',
  likeActive: '#F91880',
  repostActive: '#00BA7C',
  dangerSolid: '#EF4444',
  onMedia: '#FFFFFF',
  onMediaMuted: '#CBD5E1',
  mediaBackground: '#000000',
  mediaControlBg: 'rgba(15, 23, 42, 0.72)',
  mediaOverlayBg: 'rgba(0, 0, 0, 0.5)',
  mediaTrackBg: 'rgba(255, 255, 255, 0.35)',
  backdrop: 'rgba(0, 0, 0, 0.55)',
  backdropLight: 'rgba(0, 0, 0, 0.45)',
  backdropHeavy: 'rgba(0, 0, 0, 0.96)',
  shadow: '#000000',
  subtleBorder: 'rgba(148, 163, 184, 0.2)',
  callBg: '#0F172A',
  callSurface: '#202C33',
  callControlBg: 'rgba(255, 255, 255, 0.14)',
  callBorder: 'rgba(255, 255, 255, 0.16)',
  callSubtext: '#94A3B8',
  callDangerText: '#FCA5A5',
  callDangerBg: 'rgba(127, 29, 29, 0.85)',
} as const;

export const Colors = {
  light: {
    ...SHARED_COLORS,
    text: '#273A48',
    background: '#F8FAFC',
    card: '#FFFFFF',
    backgroundElement: '#F1F5F9',
    backgroundSelected: '#E5E7EB',
    textSecondary: '#64748B',
    border: '#E5E7EB',
    primaryForeground: '#FFFFFF',
    brandSoft: '#E0F6FF',
    brandSoftAlt: '#E0F6FF',
    error: '#DC2626',
    dangerSoft: 'rgba(220, 38, 38, 0.1)',
    dangerBorder: 'rgba(220, 38, 38, 0.28)',
    dangerPressed: 'rgba(220, 38, 38, 0.14)',
    bubbleIn: '#FFFFFF',
    bubbleOut: '#D9F3FF',
    mutedTrack: 'rgba(39, 58, 72, 0.18)',
    controlPillBg: 'rgba(39, 58, 72, 0.07)',
    sheetBg: '#FFFFFF',
    sheetOptionBg: '#F1F5F9',
    sheetSeparator: 'rgba(15, 23, 42, 0.08)',
    sheetOptionBorder: 'rgba(15, 23, 42, 0.06)',
    sheetHandle: 'rgba(15, 23, 42, 0.2)',
  },
  dark: {
    ...SHARED_COLORS,
    primary: '#1D9BF0',
    primaryRing: '#0E8DD9',
    onPrimaryStrong: '#000000',
    splashBackground: '#000000',
    text: '#FFFFFF',
    background: '#101010',
    card: '#121214',
    backgroundElement: '#1A1A1E',
    backgroundSelected: '#242429',
    textSecondary: '#8899A6',
    border: '#38444D',
    primaryForeground: '#000000',
    brandSoft: '#0E2433',
    brandSoftAlt: '#132F42',
    error: '#F87171',
    dangerSoft: 'rgba(239, 68, 68, 0.12)',
    dangerBorder: 'rgba(239, 68, 68, 0.28)',
    dangerPressed: 'rgba(239, 68, 68, 0.2)',
    bubbleIn: '#161618',
    bubbleOut: '#0D2B40',
    mutedTrack: 'rgba(255, 255, 255, 0.22)',
    controlPillBg: 'rgba(255, 255, 255, 0.08)',
    sheetBg: '#121214',
    sheetOptionBg: '#1A1A1E',
    sheetSeparator: 'rgba(255, 255, 255, 0.08)',
    sheetOptionBorder: 'rgba(255, 255, 255, 0.06)',
    sheetHandle: 'rgba(255, 255, 255, 0.24)',
  },
} as const;
