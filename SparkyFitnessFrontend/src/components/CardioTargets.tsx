import { useTranslation } from 'react-i18next';
import {
  comparePlannedTargets,
  formatCardioTarget,
  formatCardioTargetDifference,
  type CardioTargetFormat,
  type CardioTargetMetric,
  type PlannedSetTargets,
} from '@workspace/shared';

const useMetricLabel = () => {
  const { t } = useTranslation();
  return (metric: CardioTargetMetric): string => {
    switch (metric) {
      case 'distance':
        return t('cardioTargets.distance', 'Distance');
      case 'duration':
        return t('cardioTargets.duration', 'Time');
      case 'pace':
        return t('cardioTargets.pace', 'Pace');
      case 'rpe':
        return t('cardioTargets.rpe', 'RPE');
    }
  };
};

/** One line with what the template asks of a cardio set (#4344). */
export const CardioTargetLine = ({
  planned,
  exerciseUnit,
  accountUnit,
}: {
  planned: PlannedSetTargets;
} & Pick<CardioTargetFormat, 'exerciseUnit' | 'accountUnit'>) => {
  const { t } = useTranslation();
  const label = useMetricLabel();
  const targets = comparePlannedTargets(planned, {}).map((row) => {
    const value = formatCardioTarget(row.metric, row.planned, {
      exerciseUnit,
      accountUnit,
    });
    return row.metric === 'rpe' ? `${label('rpe')} ${value}` : value;
  });
  if (targets.length === 0) return null;
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {t('cardioTargets.target', 'Target: {{targets}}', {
        targets: targets.join(' · '),
      })}
    </span>
  );
};

/** What was planned next to what was done, for each logged cardio set (#4344). */
export const PlannedVersusActual = ({
  sets,
  exerciseUnit,
  accountUnit,
}: {
  sets: readonly {
    planned?: PlannedSetTargets | null;
    duration?: number | null;
    distance?: number | null;
    rpe?: number | null;
  }[];
} & Pick<CardioTargetFormat, 'exerciseUnit' | 'accountUnit'>) => {
  const { t } = useTranslation();
  const label = useMetricLabel();
  const format = { exerciseUnit, accountUnit };
  const compared = sets
    .map((set, index) => ({
      setNumber: index + 1,
      rows: comparePlannedTargets(set.planned, set),
    }))
    .filter(({ rows }) => rows.length > 0);
  if (compared.length === 0) return null;

  return (
    <div className="mb-1.5 text-[10px] text-gray-500 dark:text-gray-400">
      <span className="font-medium">
        {t('cardioTargets.plannedActual', 'Planned → actual')}
      </span>
      {compared.map(({ setNumber, rows }) => (
        <ul
          key={setNumber}
          className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums"
        >
          {sets.length > 1 && <li>{setNumber}:</li>}
          {rows.map((row) => {
            const difference = formatCardioTargetDifference(row, format);
            return (
              <li key={row.metric}>
                {label(row.metric)}{' '}
                {formatCardioTarget(row.metric, row.planned, format)} →{' '}
                {row.actual === null
                  ? t('cardioTargets.notLogged', 'not logged')
                  : formatCardioTarget(row.metric, row.actual, format)}
                {difference !== null && ` (${difference})`}
              </li>
            );
          })}
        </ul>
      ))}
    </div>
  );
};
