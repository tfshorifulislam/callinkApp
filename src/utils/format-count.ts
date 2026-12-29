const COMPACT_COUNT_UNITS = [
  { threshold: 1_000_000_000, suffix: 'B' },
  { threshold: 1_000_000, suffix: 'M' },
  { threshold: 1_000, suffix: 'K' },
] as const;

/**
 * Formats integer counts compactly (e.g. 999 -> "999", 1000 -> "1K",
 * 1200 -> "1.2K", 1999 -> "2K", 1000000 -> "1M") without trailing ".0" or unit overflow.
 */
export function formatCompactCount(rawCount: number | null | undefined): string {
  if (
    typeof rawCount !== 'number' ||
    !Number.isFinite(rawCount) ||
    rawCount <= 0
  ) {
    return '0';
  }
  const count = Math.floor(rawCount);
  if (count < 1_000) return String(count);

  for (let i = 0; i < COMPACT_COUNT_UNITS.length; i += 1) {
    const unit = COMPACT_COUNT_UNITS[i];
    if (count >= unit.threshold) {
      const scaled = Math.round((count / unit.threshold) * 10) / 10;
      if (scaled >= 1_000 && i > 0) {
        return `1${COMPACT_COUNT_UNITS[i - 1].suffix}`;
      }
      return `${scaled % 1 === 0 ? scaled.toFixed(0) : scaled.toFixed(1)}${unit.suffix}`;
    }
  }
  return String(count);
}
