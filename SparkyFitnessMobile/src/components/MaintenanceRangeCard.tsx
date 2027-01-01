import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  parseDecimalInput,
  suggestedMaintenanceRange,
  type MaintenanceRangeResponse,
  type MaintenanceReviewPeriod,
} from '@workspace/shared';
import FormInput from './FormInput';
import Button from './ui/Button';
import { fetchMaintenanceReview } from '../services/api/maintenanceRangeApi';
import {
  useMaintenanceRange,
  useMaintenanceRangeActions,
} from '../hooks/useMaintenanceRange';
import { maintenanceReviewQueryKey } from '../hooks/queryKeys';
import { usePreferences } from '../hooks/usePreferences';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { formatEnergy } from '../utils/energyUnit';
import { weightFromKg, weightToKg } from '../utils/unitConversions';
import { formatLocalizedNumber } from '../localization/i18n';

type RangeUnit = 'kg' | 'lbs';

const shownWeight = (kg: number, unit: RangeUnit): number =>
  Math.round(weightFromKg(kg, unit) * 10) / 10;

const RangeForm: React.FC<{
  data: MaintenanceRangeResponse;
  unit: RangeUnit;
  onDone: () => void;
}> = ({ data, unit, onDone }) => {
  const { t } = useTranslation();
  const { save } = useMaintenanceRangeActions();
  const suggested =
    data.trendKg === null
      ? null
      : suggestedMaintenanceRange(shownWeight(data.trendKg, unit));
  const initial = (kg: number | undefined, fallback: number | undefined) =>
    kg !== undefined ? String(shownWeight(kg, unit)) : String(fallback ?? '');
  const [low, setLow] = useState(() =>
    initial(data.range?.lowKg, suggested?.low)
  );
  const [high, setHigh] = useState(() =>
    initial(data.range?.highKg, suggested?.high)
  );
  const lowValue = parseDecimalInput(low);
  const highValue = parseDecimalInput(high);
  const valid = lowValue > 0 && highValue > lowValue;
  const lowLabel = t('maintenanceRange.low', {
    unit,
    defaultValue: 'From ({{unit}})',
  });
  const highLabel = t('maintenanceRange.high', {
    unit,
    defaultValue: 'To ({{unit}})',
  });

  return (
    <View className="gap-2">
      <View className="flex-row gap-3">
        <View className="flex-1 gap-1">
          <Text className="text-xs text-text-secondary">{lowLabel}</Text>
          <FormInput
            value={low}
            onChangeText={setLow}
            keyboardType="decimal-pad"
            accessibilityLabel={lowLabel}
          />
        </View>
        <View className="flex-1 gap-1">
          <Text className="text-xs text-text-secondary">{highLabel}</Text>
          <FormInput
            value={high}
            onChangeText={setHigh}
            keyboardType="decimal-pad"
            accessibilityLabel={highLabel}
          />
        </View>
      </View>
      <Button
        variant="primary"
        disabled={!valid || save.isPending}
        onPress={() =>
          save.mutate(
            {
              range: {
                lowKg: weightToKg(lowValue, unit),
                highKg: weightToKg(highValue, unit),
              },
            },
            { onSuccess: onDone }
          )
        }
      >
        {t('maintenanceRange.save', { defaultValue: 'Save range' })}
      </Button>
    </View>
  );
};

const Review: React.FC = () => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { data, isError } = useQuery({
    queryKey: maintenanceReviewQueryKey,
    queryFn: fetchMaintenanceReview,
    // Read again each time it opens: the logs behind it can change.
    staleTime: 0,
  });
  if (isError) {
    return (
      <Text className="text-sm text-text-secondary">
        {t('maintenanceRange.reviewFailed', {
          defaultValue: 'Failed to load your last 4 weeks.',
        })}
      </Text>
    );
  }
  if (!data) return null;

  const energy = (kcal: number | null) =>
    kcal === null ? '-' : formatEnergy(kcal, energyUnit, t);
  const count = (value: number | null) =>
    value === null ? '-' : formatLocalizedNumber(value);
  const rows: [string, (p: MaintenanceReviewPeriod) => string][] = [
    [
      t('maintenanceRange.averageCalories', {
        defaultValue: 'Average calories logged',
      }),
      (p) => energy(p.averageCalories),
    ],
    [
      t('maintenanceRange.loggedDays', {
        defaultValue: 'Days with food logged',
      }),
      (p) => count(p.loggedDays),
    ],
    [
      t('maintenanceRange.averageSteps', { defaultValue: 'Average steps' }),
      (p) => count(p.averageSteps),
    ],
    [
      t('maintenanceRange.workoutDays', {
        defaultValue: 'Days with a workout',
      }),
      (p) => count(p.workoutDays),
    ],
  ];

  return (
    <View className="gap-1" testID="maintenance-review">
      <View className="flex-row">
        <View className="flex-2" />
        <Text className="flex-1 text-xs font-bold text-text-secondary">
          {t('maintenanceRange.lastFourWeeks', {
            defaultValue: 'Last 4 weeks',
          })}
        </Text>
        <Text className="flex-1 text-xs font-bold text-text-secondary">
          {t('maintenanceRange.fourWeeksBefore', {
            defaultValue: '4 weeks before',
          })}
        </Text>
      </View>
      {rows.map(([label, value]) => (
        <View key={label} className="flex-row">
          <Text className="flex-2 text-sm text-text-secondary">{label}</Text>
          <Text className="flex-1 text-sm text-text-primary">
            {value(data.recent)}
          </Text>
          <Text className="flex-1 text-sm text-text-secondary">
            {value(data.previous)}
          </Text>
        </View>
      ))}
      {data.maintenanceCalories !== null ? (
        <Text className="text-sm text-text-secondary mt-1">
          {t('maintenanceRange.estimate', {
            energy: energy(data.maintenanceCalories),
            defaultValue:
              'Your maintenance estimate is about {{energy}} a day.',
          })}
        </Text>
      ) : null}
    </View>
  );
};

/**
 * Keeping weight off (the web twin is MaintenanceRangeCard). On Goals it shows
 * and edits the range; elsewhere it asks for one, gives the heads-up, or says
 * how long it has held. Plain wording only, and it never changes calories.
 */
const MaintenanceRangeCard: React.FC<{
  place: 'goals' | 'reports';
  enabled?: boolean;
}> = ({ place, enabled = true }) => {
  const { t } = useTranslation();
  const data = useMaintenanceRange({ enabled });
  const { preferences } = usePreferences({ enabled });
  const unit: RangeUnit =
    (preferences?.default_weight_unit ?? 'kg') === 'kg' ? 'kg' : 'lbs';
  const { save, dismiss } = useMaintenanceRangeActions();
  const [editing, setEditing] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  // Until preferences load the unit is unknown, so nothing is drawn.
  if (!preferences || !data?.maintaining || !data.available) return null;
  const { card, range, trendKg, monthsInRange } = data;
  const headsUp = place === 'reports' && (card === 'above' || card === 'below');
  const asking = card === 'ask';
  const showRange = place === 'goals' && (range !== null || trendKg !== null);
  const months = place === 'reports' && monthsInRange !== null;
  if (!headsUp && !asking && !showRange && !months && !editing) return null;

  if (months && !headsUp && !editing) {
    return (
      <Text className="text-sm text-text-secondary mb-3">
        {t('maintenanceRange.months', {
          count: monthsInRange ?? 0,
          defaultValue: 'In your range for {{count}} months.',
          defaultValue_one: 'In your range for {{count}} month.',
          defaultValue_other: 'In your range for {{count}} months.',
        })}
      </Text>
    );
  }

  const weight =
    trendKg === null
      ? ''
      : `${formatLocalizedNumber(shownWeight(trendKg, unit))} ${unit}`;
  const title = headsUp
    ? card === 'above'
      ? t('maintenanceRange.aboveTitle', {
          weight,
          defaultValue: 'Your trend is {{weight}}, a little above your range.',
        })
      : t('maintenanceRange.belowTitle', {
          weight,
          defaultValue: 'Your trend is {{weight}}, a little below your range.',
        })
    : asking
      ? t('maintenanceRange.askTitle', {
          defaultValue: 'Pick a range to stay in',
        })
      : t('maintenanceRange.title', {
          defaultValue: 'Your maintenance range',
        });

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm gap-3"
      testID="maintenance-range-card"
    >
      <Text className="text-md font-bold text-text-secondary">{title}</Text>
      {headsUp && card === 'above' ? (
        <Text className="text-sm text-text-primary">
          {t('maintenanceRange.aboveBody', {
            defaultValue:
              'Small changes are easiest now. Things people check: portions, snacks and drinks, weekends, steps.',
          })}
        </Text>
      ) : null}
      {headsUp && data.stoppedMedicine ? (
        <Text className="text-sm text-text-primary">
          {t('maintenanceRange.stoppedMedicine', {
            defaultValue:
              'Some gain is common after stopping. Your doctor can help.',
          })}
        </Text>
      ) : null}
      {headsUp && card === 'below' ? (
        <Text className="text-sm text-text-primary">
          {t('maintenanceRange.belowBody', {
            defaultValue:
              "If you weren't trying to lose, mention it to your doctor.",
          })}
        </Text>
      ) : null}
      {asking && !range ? (
        <Text className="text-sm text-text-secondary">
          {t('maintenanceRange.askBody', {
            defaultValue:
              'Normal ups and downs stay inside it. You hear from us only if your weight trend leaves it for a week.',
          })}
        </Text>
      ) : null}
      {!headsUp && !asking && range ? (
        <Text className="text-sm text-text-primary">
          {t('maintenanceRange.current', {
            low: formatLocalizedNumber(shownWeight(range.lowKg, unit)),
            high: formatLocalizedNumber(shownWeight(range.highKg, unit)),
            unit,
            defaultValue: '{{low}} to {{high}} {{unit}}',
          })}
        </Text>
      ) : null}

      {asking || editing ? (
        <RangeForm
          key={unit}
          data={data}
          unit={unit}
          onDone={() => setEditing(false)}
        />
      ) : null}

      <View className="flex-row flex-wrap items-center gap-3">
        {headsUp && card === 'above' ? (
          <Button variant="ghost" onPress={() => setReviewing((o) => !o)}>
            {t('maintenanceRange.seeReview', {
              defaultValue: 'See my last 4 weeks',
            })}
          </Button>
        ) : null}
        {!asking ? (
          <Button variant="ghost" onPress={() => setEditing((o) => !o)}>
            {editing
              ? t('maintenanceRange.cancel', { defaultValue: 'Cancel' })
              : range
                ? t('maintenanceRange.change', {
                    defaultValue: 'Change my range',
                  })
                : t('maintenanceRange.pick', { defaultValue: 'Pick a range' })}
          </Button>
        ) : null}
        {headsUp ? (
          <Button
            variant="ghost"
            disabled={dismiss.isPending}
            onPress={() => dismiss.mutate()}
          >
            {t('maintenanceRange.notNow', { defaultValue: 'Not now' })}
          </Button>
        ) : null}
        {asking ? (
          <Button
            variant="ghost"
            disabled={save.isPending}
            onPress={() => save.mutate({ range: null })}
          >
            {t('maintenanceRange.noThanks', { defaultValue: 'No thanks' })}
          </Button>
        ) : null}
      </View>
      {headsUp && reviewing ? <Review /> : null}
    </View>
  );
};

export default MaintenanceRangeCard;
