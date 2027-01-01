/** The durations the power-curve cards list under the chart, as the request named them. */
export const POWER_CURVE_KEY_DURATIONS = [5, 60, 300, 1200] as const;

type Translator = (
  key: string,
  options: { defaultValue: string; value: number }
) => string;

/** "5 s", "1 min", "20 min": a power-curve duration for labels and rows. */
export function powerDurationLabel(t: Translator, seconds: number): string {
  return seconds < 60
    ? t('powerCurve.seconds', { defaultValue: '{{value}} s', value: seconds })
    : t('powerCurve.minutes', {
        defaultValue: '{{value}} min',
        value: Math.round(seconds / 60),
      });
}

/** Room one duration label such as "10 min" needs without touching the next. */
const LABEL_WIDTH = 52;

/**
 * Which of `count` evenly spaced durations get an axis label in a chart this
 * wide: every one that fits, else every second or third, so labels never run
 * into each other on a phone.
 */
export function powerCurveTicks(count: number, width: number): number[] {
  const fits = Math.max(1, Math.floor(width / LABEL_WIDTH));
  const step = width > 0 ? Math.max(1, Math.ceil(count / fits)) : 2;
  return Array.from({ length: count }, (_, i) => i).filter(
    (i) => i % step === 0
  );
}
