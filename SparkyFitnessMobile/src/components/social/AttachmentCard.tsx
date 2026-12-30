import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  achievementRankForLevel,
  type SocialAttachmentSnapshot,
  type SocialNutrition,
} from '@workspace/shared';
import { useCSSVariable } from 'uniwind';
import { formatLocalizedNumber, getAppLocale } from '../../localization';
import Icon, { type IconName } from '../Icon';
import RouteTileMap from '../exerciseStats/RouteTileMap';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { usePreferences } from '../../hooks/usePreferences';
import { earnedTitle, rankName } from '../../utils/achievementCopy';
import { formatDate } from '../../utils/dateUtils';
import BadgeArt from '../achievements/BadgeArt';
import { formatEnergy } from '../../utils/energyUnit';
import { distanceFromKm, weightFromKg } from '../../utils/unitConversions';

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View className="flex-1">
    <Text className="text-lg font-semibold text-text-primary" numberOfLines={1}>
      {value}
    </Text>
    <Text className="text-xs text-text-muted">{label}</Text>
  </View>
);

const Line: React.FC<{ left: string; right: string }> = ({ left, right }) => (
  <View className="flex-row justify-between border-t border-border-subtle py-1.5">
    <Text className="flex-1 pr-2 text-sm text-text-primary" numberOfLines={1}>
      {left}
    </Text>
    <Text className="text-sm text-text-secondary">{right}</Text>
  </View>
);

const Header: React.FC<{ icon: IconName; title: string }> = ({
  icon,
  title,
}) => {
  const [muted] = useCSSVariable(['--color-text-muted']) as [string];
  return (
    <View className="flex-row items-center gap-2">
      <Icon name={icon} size={16} color={muted} />
      <Text
        className="flex-1 text-base font-medium text-text-primary"
        numberOfLines={1}
      >
        {title}
      </Text>
    </View>
  );
};

const duration = (t: TFunction, minutes: number) =>
  minutes >= 60
    ? t('social.card.hoursMinutes', {
        defaultValue: '{{hours}} h {{minutes}} min',
        hours: Math.floor(minutes / 60),
        minutes: minutes % 60,
      })
    : t('social.card.minutes', { defaultValue: '{{minutes}} min', minutes });

/** Named here from its ids, so the reader sees it in their own language. */
const Award: React.FC<{
  card: Extract<SocialAttachmentSnapshot, { kind: 'award' }>;
}> = ({ card }) => {
  const { t } = useTranslation();
  const level = t('achievements.level', {
    defaultValue: 'Level {{level}}',
    level: card.level,
  });
  const badge = card.badge
    ? { badge: card.badge, tier: card.tier, event: card.event }
    : null;
  return (
    <View className="flex-row items-center gap-3">
      {badge ? (
        <BadgeArt {...badge} size={64} />
      ) : (
        <View className="h-16 w-16 items-center justify-center rounded-full border-4 border-accent-primary">
          <Text className="text-2xl font-bold text-text-primary">
            {card.level}
          </Text>
        </View>
      )}
      <View className="flex-1">
        <Text className="text-base font-semibold text-text-primary">
          {badge ? earnedTitle(t, badge) : level}
        </Text>
        <Text className="text-sm text-text-secondary">
          {[
            badge ? level : rankName(t, achievementRankForLevel(card.level)),
            formatDate(card.date, getAppLocale()),
          ].join(' · ')}
        </Text>
      </View>
    </View>
  );
};

const AttachmentCard: React.FC<{
  snapshot: SocialAttachmentSnapshot;
  hideNutrition?: boolean;
}> = ({ snapshot: card, hideNutrition = false }) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { preferences } = usePreferences();
  const weightUnit = preferences?.default_weight_unit === 'kg' ? 'kg' : 'lbs';
  const distanceUnit = preferences?.default_distance_unit ?? 'km';
  const distanceLabel = distanceUnit === 'miles' ? 'mi' : 'km';
  const weight = (kg: number) =>
    `${formatLocalizedNumber(Math.round(weightFromKg(kg, weightUnit) * 10) / 10)} ${weightUnit}`;
  const energy = (kcal: number) => formatEnergy(kcal, energyUnit, t);

  const macros = (nutrition: SocialNutrition | Partial<SocialNutrition>) => {
    if (hideNutrition) return null;
    const rows = [
      [
        t('social.card.protein', { defaultValue: 'Protein' }),
        nutrition.protein,
      ],
      [t('social.card.carbs', { defaultValue: 'Carbs' }), nutrition.carbs],
      [t('social.card.fat', { defaultValue: 'Fat' }), nutrition.fat],
    ] as const;
    return (
      <View className="mt-2">
        {nutrition.calories !== undefined ? (
          <Text className="text-2xl font-semibold text-text-primary">
            {energy(nutrition.calories)}
          </Text>
        ) : null}
        {nutrition.protein !== undefined ? (
          <View className="mt-1 flex-row gap-4">
            {rows.map(([label, grams]) => (
              <Text key={label} className="text-sm text-text-secondary">
                {label} {formatLocalizedNumber(Math.round(grams ?? 0))} g
              </Text>
            ))}
          </View>
        ) : null}
      </View>
    );
  };

  let body: React.ReactNode;
  if (card.kind === 'workout') {
    const km = card.distance_km;
    const units = km ? distanceFromKm(km, distanceUnit) : 0;
    const perUnit = units > 0 ? card.duration_minutes / units : 0;
    const paceSeconds = Math.round(perUnit * 60);
    body = (
      <>
        <Header icon="exercise" title={card.name} />
        <View className="mt-2 flex-row">
          {km ? (
            <Stat
              label={t('social.card.distance', { defaultValue: 'Distance' })}
              value={`${formatLocalizedNumber(units, {
                maximumFractionDigits: 2,
              })} ${distanceLabel}`}
            />
          ) : null}
          <Stat
            label={t('social.card.time', { defaultValue: 'Time' })}
            value={duration(t, card.duration_minutes)}
          />
          {km && paceSeconds > 0 ? (
            <Stat
              label={t('social.card.pace', { defaultValue: 'Pace' })}
              value={`${Math.floor(paceSeconds / 60)}:${String(paceSeconds % 60).padStart(2, '0')} /${distanceLabel}`}
            />
          ) : card.volume_kg ? (
            <Stat
              label={t('social.card.volume', { defaultValue: 'Volume' })}
              value={weight(card.volume_kg)}
            />
          ) : null}
        </View>
        {card.route?.length ? (
          <View className="mt-3">
            <RouteTileMap
              points={card.route}
              accessibilityLabel={t('social.card.route', {
                defaultValue: 'Route',
              })}
            />
          </View>
        ) : null}
        {card.exercises?.some((e) => e.set_count > 0) ? (
          <View className="mt-2">
            {card.exercises.map((exercise, index) => (
              <Line
                key={`${exercise.name}-${index}`}
                left={
                  exercise.is_record ? `${exercise.name} 🏆` : exercise.name
                }
                right={[
                  `${exercise.set_count} ×`,
                  exercise.top_reps ? String(exercise.top_reps) : '',
                  exercise.top_weight_kg
                    ? `@ ${weight(exercise.top_weight_kg)}`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ))}
          </View>
        ) : null}
        {card.calories !== undefined && !hideNutrition ? (
          <Text className="mt-2 text-sm text-text-secondary">
            {energy(card.calories)}
          </Text>
        ) : null}
        {card.avg_heart_rate ? (
          <Text className="mt-1 text-sm text-text-secondary">
            {t('social.card.heartRate', {
              defaultValue: 'Avg heart rate {{bpm}} bpm',
              bpm: card.avg_heart_rate,
            })}
          </Text>
        ) : null}
        {card.notes ? (
          <Text className="mt-2 text-sm text-text-secondary">{card.notes}</Text>
        ) : null}
      </>
    );
  } else if (card.kind === 'award') {
    body = <Award card={card} />;
  } else if (card.kind === 'day') {
    body = (
      <>
        <Header icon="calendar" title={card.date} />
        {card.nutrition ? macros(card.nutrition) : null}
        {card.exercise_minutes !== undefined ? (
          <Line
            left={t('social.card.exercise', { defaultValue: 'Exercise' })}
            right={duration(t, card.exercise_minutes)}
          />
        ) : null}
        {card.body_weight_kg ? (
          <Line
            left={t('social.card.bodyWeight', { defaultValue: 'Body weight' })}
            right={weight(card.body_weight_kg)}
          />
        ) : null}
      </>
    );
  } else {
    body = (
      <>
        <Header icon="food" title={card.name} />
        {card.nutrition ? macros(card.nutrition) : null}
        {card.kind === 'meal' && card.items ? (
          <View className="mt-2">
            {card.items.map((item, index) => (
              <Line
                key={`${item.name}-${index}`}
                left={item.name}
                right={`${formatLocalizedNumber(item.quantity ?? 0)} ${item.unit ?? ''}`.trim()}
              />
            ))}
          </View>
        ) : null}
      </>
    );
  }
  return (
    <View className="mt-3 rounded-xl border border-border-subtle p-3">
      {body}
    </View>
  );
};

export default AttachmentCard;
