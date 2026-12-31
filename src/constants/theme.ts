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
  primary: '#0085FF',
  primaryRing: '#006CD1',
  onPrimaryStrong: '#FFFFFF',
  splashBackground: '#161E27',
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
    warningSoft: '#FFF3CD',
    warningBorder: '#FFE082',
    warningText: '#664D03',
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
    primary: '#0085FF',
    primaryRing: '#006CD1',
    onPrimaryStrong: '#FFFFFF',
    splashBackground: '#161E27',
    text: '#FFFFFF',
    background: '#161E27',
    card: '#1B242F',
    backgroundElement: '#1E2936',
    backgroundSelected: '#263342',
    textSecondary: '#8C9BA8',
    border: '#2D3A48',
    primaryForeground: '#FFFFFF',
    brandSoft: '#0E2942',
    brandSoftAlt: '#133554',
    error: '#F87171',
    warningSoft: 'rgba(245, 158, 11, 0.14)',
    warningBorder: 'rgba(245, 158, 11, 0.3)',
    warningText: '#FCD34D',
    dangerSoft: 'rgba(239, 68, 68, 0.12)',
    dangerBorder: 'rgba(239, 68, 68, 0.28)',
    dangerPressed: 'rgba(239, 68, 68, 0.2)',
    bubbleIn: '#1E2936',
    bubbleOut: '#0B365C',
    mutedTrack: 'rgba(255, 255, 255, 0.22)',
    controlPillBg: 'rgba(255, 255, 255, 0.08)',
    sheetBg: '#1B242F',
    sheetOptionBg: '#232F3E',
    sheetSeparator: 'rgba(255, 255, 255, 0.08)',
    sheetOptionBorder: 'rgba(255, 255, 255, 0.06)',
    sheetHandle: 'rgba(255, 255, 255, 0.24)',
  },
} as const;
