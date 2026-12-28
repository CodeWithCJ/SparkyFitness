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
