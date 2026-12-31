import { addDays, defaultBodyFigure } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import MuscleFigure, {
  muscleKeysForSide,
} from '../../../exerciseStats/MuscleFigure';
import { useExerciseDashboardWindow } from '../../../../hooks/useExerciseDashboard';
import { useRefetchOnFocus } from '../../../../hooks/useRefetchOnFocus';
import { useProfile } from '../../../../hooks/useProfile';
import { localizeExerciseTaxonomyValue } from '../../../../localization/exerciseTaxonomy';
import { muscleSetRows } from '../../../../utils/exerciseStats';
import {
  AdditionCard,
  type ViewStatus,
  Caption,
  CardStatus,
  number,
  useCardLayout,
} from '../AdditionCard';
import type {
  DashboardCardProps,
  DashboardSampleProps,
} from '../defineDashboardCard';
import { title, type Settings } from './index';

export default function MuscleMapCard({
  date,
  settings,
  size,
  onPress,
  isConnected,
}: DashboardCardProps<Settings>) {
  const { profile } = useProfile(isConnected);
  const figure = defaultBodyFigure(profile?.gender);
  const { data, isLoading, isError, refetch } = useExerciseDashboardWindow(
    addDays(date, 1 - Number(settings.days)),
    date,
    isConnected
  );
  useRefetchOnFocus(refetch, isConnected);
  return (
    <MuscleMapView
      {...{ settings, size, onPress, isConnected, figure }}
      counts={data?.muscleGroupSets ?? {}}
      loading={isLoading}
      error={isError}
    />
  );
}

export function Sample({ settings, size }: DashboardSampleProps<Settings>) {
  const multiplier =
    settings.days === '90' ? 8 : settings.days === '30' ? 3 : 1;
  const counts = {
    chest: 8 * multiplier,
    quadriceps: 12 * multiplier,
    hamstrings: 7 * multiplier,
    lats: 10 * multiplier,
    biceps: 5 * multiplier,
    triceps: 6 * multiplier,
    glutes: 9 * multiplier,
  };
  return (
    <MuscleMapView
      {...{ settings, size, counts }}
      isConnected
      figure={defaultBodyFigure(undefined)}
    />
  );
}

function MuscleMapView({
  settings,
  size,
  onPress,
  isConnected,
  figure,
  counts,
  loading,
  error,
}: Omit<DashboardSampleProps<Settings>, 'date'> &
  ViewStatus & {
    figure: ReturnType<typeof defaultBodyFigure>;
    counts: Record<string, number>;
  }) {
  const { t } = useTranslation();
  const { wide, tall } = useCardLayout(size);
  const visibleKeys = muscleKeysForSide(figure, settings.figure);
  const rows = muscleSetRows(counts).filter(
    (row) => row.onFigure && visibleKeys.has(row.key)
  );
  const list = settings.listMuscles && rows.length > 0;
  const position = list ? settings.listPosition : 'bottom';
  const silhouette = (
    <View className={position === 'bottom' ? undefined : 'flex-1'}>
      <MuscleFigure
        figure={figure}
        side={settings.figure}
        height={
          tall
            ? position === 'bottom' && list
              ? 116
              : 155
            : position === 'bottom' && list
              ? 76
              : 110
        }
        setsByMuscle={counts}
        selectedKey={null}
        accessibilityLabel={t('dashboardAdditions.muscleFigure', {
          defaultValue: '{{side}} muscle figure',
          side:
            settings.figure === 'both'
              ? t('dashboardAdditions.both', { defaultValue: 'Both' })
              : settings.figure === 'front'
                ? t('dashboardAdditions.front', { defaultValue: 'Front' })
                : t('dashboardAdditions.back', { defaultValue: 'Back' }),
        })}
      />
    </View>
  );
  const controls = list ? (
    <View
      className={
        position === 'bottom'
          ? 'flex-row flex-wrap gap-1 justify-center'
          : 'flex-1 gap-1'
      }
    >
      {rows.slice(0, tall ? 6 : wide ? 4 : 3).map((row) => (
        <View key={row.key} className="rounded-lg bg-surface/65 px-2 py-1">
          <Text className="text-xs text-text-primary">
            {localizeExerciseTaxonomyValue(t, 'muscle', row.name)} ·{' '}
            {number(row.sets)}
          </Text>
        </View>
      ))}
    </View>
  ) : null;
  return (
    <AdditionCard
      title={title(t)}
      showTitle={settings.showTitle}
      size={size}
      tone="icon-success"
      onPress={onPress}
    >
      <View
        className={
          position === 'bottom' ? 'gap-1' : 'flex-row items-start gap-1'
        }
      >
        {position === 'left' && controls}
        {silhouette}
        {position !== 'left' && controls}
      </View>
      {!rows.length && (
        <CardStatus
          label={t('dashboardAdditions.noMappedSets', {
            defaultValue: 'No mapped working sets',
          })}
          loading={loading}
          error={error || !isConnected}
          connected={isConnected}
        />
      )}
      {tall && rows.length > 0 && list && (
        <Caption>
          {t('dashboardAdditions.workingSetsPeriod', {
            defaultValue: 'Working sets · last {{days}} days',
            days: number(Number(settings.days)),
          })}
        </Caption>
      )}
    </AdditionCard>
  );
}
