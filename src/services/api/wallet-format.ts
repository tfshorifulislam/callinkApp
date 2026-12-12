export const MIN_WITHDRAWAL_POISHA = 500 * 100;

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Formats an integer poisha amount (100 poisha = ৳1) as BDT. Whole-taka
 * amounts omit decimals; fractional amounts always show two places.
 */
export function formatBdtFromPoisha(
  poisha: number,
  options?: { signed?: boolean }
): string {
  const safePoisha = Number.isFinite(poisha) ? Math.round(poisha) : 0;
  const absolute = Math.abs(safePoisha);
  const taka = Math.floor(absolute / 100);
  const remainder = absolute % 100;
  const formattedTaka = taka.toLocaleString('en-US');
  const amount =
    remainder > 0
      ? `${formattedTaka}.${String(remainder).padStart(2, '0')}`
      : formattedTaka;
  const sign = options?.signed ? (safePoisha < 0 ? '-' : '+') : safePoisha < 0 ? '-' : '';
  return `${sign}৳${amount}`;
}

/**
 * Parses a user-entered BDT amount into integer poisha without float
 * rounding. Returns null for empty/invalid input or more than two
 * decimal places.
 */
export function parseBdtToPoisha(value: string): number | null {
  const normalized = value.trim().replace(/,/g, '').replace(/^৳\s*/, '');
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(normalized)) {
    return null;
  }

  const [wholePart = '', fractionPart = ''] = normalized.split('.');
  const whole = wholePart ? Number(wholePart) : 0;
  const fraction = Number((fractionPart + '00').slice(0, 2));
  const poisha = whole * 100 + fraction;
  return Number.isSafeInteger(poisha) ? poisha : null;
}

export function formatWalletDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const meridiem = hours >= 12 ? 'PM' : 'AM';
  hours %= 12;
  if (hours === 0) hours = 12;

  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}, ${hours}:${minutes} ${meridiem}`;
}
