import { useTranslation } from 'react-i18next';
import { todayInZone } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useRecoveryV4 } from '@/hooks/Reports/useRecoveryV4';

export default function AppleHealthNightCard({
  start,
  end,
  userId,
}: {
  start: string;
  end: string;
  userId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const { formatDate, timezone } = usePreferences();
  const eligible = Boolean(userId) && end <= todayInZone(timezone);
  const { data } = useRecoveryV4(end, 7, userId, eligible);
  const recent = [...(data?.rows ?? [])]
    .reverse()
    .find((row) => row.date >= start && row.appleHealthNight);

  if (!eligible || !recent?.appleHealthNight) return null;
  const { sleepMinutes, hrv, rhr, wrist } = recent.appleHealthNight;
  const format = (value: number | null, unit: string) =>
    value === null
      ? '—'
      : `${new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(value)} ${unit}`;
  const metrics = [
    [t('dailyScores.sleep', 'Sleep'), format(sleepMinutes, 'min')],
    [t('dailyScores.hrv', 'Heart rate variability'), format(hrv, 'ms')],
    [
      t('dailyScores.restingHeartRate', 'Resting heart rate'),
      format(rhr, 'bpm'),
    ],
    [
      t('dailyScores.recoveryV4.fields.wrist', 'Wrist temperature'),
      format(wrist, '°C'),
    ],
  ];

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div>
        <h3 className="font-semibold">
          {t('reports.appleHealthNight.title', 'Apple Health · Overnight')}
        </h3>
        <p className="text-sm text-muted-foreground">
          {formatDate(recent.date)}
        </p>
      </div>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
