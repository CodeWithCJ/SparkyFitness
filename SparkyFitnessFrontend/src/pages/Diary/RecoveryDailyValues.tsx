import { useTranslation } from 'react-i18next';
import { usePreferences } from '@/contexts/PreferencesContext';

type Props = {
  title: string;
  points: readonly {
    day: string;
    recovery: number | null;
    strain?: number | null;
    stateLabel?: string;
  }[];
  showRecovery?: boolean;
  showStrain?: boolean;
};

export default function RecoveryDailyValues({
  title,
  points,
  showRecovery = true,
  showStrain = false,
}: Props) {
  const { t, i18n } = useTranslation();
  const { formatDate } = usePreferences();
  const number = new Intl.NumberFormat(i18n?.language, {
    maximumFractionDigits: 1,
  });
  const columns = [
    ...(showRecovery
      ? [
          {
            key: 'recovery' as const,
            label: t('dailyScores.morningRecovery.title', 'Morning recovery'),
          },
        ]
      : []),
    ...(showStrain
      ? [
          {
            key: 'strain' as const,
            label: t(
              'dailyScores.strainComparison.dailyStrain',
              'Daily Strain'
            ),
          },
        ]
      : []),
  ];

  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer rounded-sm py-2 focus-visible:outline-2 focus-visible:outline-ring">
        {t('dailyScores.trend.showDailyValues', 'Show daily values')}
      </summary>
      <table aria-label={title} className="w-full text-start tabular-nums">
        <thead>
          <tr className="border-b">
            <th scope="col" className="py-2 text-start">
              {t('dailyScores.strainComparison.day', 'Day')}
            </th>
            {columns.map(({ key, label }) => (
              <th scope="col" key={key} className="py-2 text-end">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((point) => (
            <tr key={point.day} className="border-b last:border-b-0">
              <th scope="row" className="py-2 text-start font-normal">
                {formatDate(point.day)}
              </th>
              {columns.map(({ key }) => {
                const value = point[key];
                return (
                  <td key={key} className="py-2 text-end">
                    {value == null
                      ? t('dailyScores.noData', 'No data')
                      : number.format(value)}
                    {key === 'recovery' &&
                      value != null &&
                      point.stateLabel && (
                        <span className="block">{point.stateLabel}</span>
                      )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
