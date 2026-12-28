/** Colors offered for a card, and for the text of the app's cardio image. */
export const SHARE_COLOR_PRESETS = [
  '#FFFFFF',
  '#111111',
  '#FC4C02',
  '#FF3B30',
  '#FFCC00',
  '#34C759',
  '#0A84FF',
  '#FF2D92',
] as const;

/** Two-color backgrounds offered for a card, from its top left corner. */
export const SHARE_GRADIENT_PRESETS = [
  ['#6A11CB', '#2575FC'],
  ['#FF512F', '#DD2476'],
  ['#F7971E', '#FFD200'],
  ['#11998E', '#38EF7D'],
  ['#0F2027', '#2C5364'],
  ['#E0C3FC', '#8EC5FC'],
] as const;

/** The color halfway between two, to judge which text reads on a gradient. */
export function midColor(from: string, to: string): string {
  const part = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) =>
      Math.round((part(from, at) + part(to, at)) / 2)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
    .toUpperCase()}`;
}

/**
 * Turns "#abc", "abc", or "#AABBCC" into "#AABBCC", or null when the text is
 * not a 3 or 6 digit hex color.
 */
export function normalizeHexColor(input: string): string | null {
  const hex = input.trim().replace(/^#/, '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return null;
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex;
  return `#${full.toUpperCase()}`;
}

/**
 * Whether a color is light, so text on it must be dark. Uses perceived
 * brightness, so yellow counts as light and blue as dark.
 */
export function isLightColor(hex: string): boolean {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return true;
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 140;
}
