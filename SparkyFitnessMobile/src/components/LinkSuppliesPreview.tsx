import { useTranslation } from 'react-i18next';
import { Text, TouchableOpacity, View } from 'react-native';
import {
  linkSideHas,
  sourceDisplayName,
  LINK_SUPPLY_GROUPS,
  type LinkSideDetails,
  type LinkSupplyGroup,
  type SetCalorieLinkRequest,
} from '@workspace/shared';
import { formatDuration } from '../utils/workoutSession';

export type LinkSupplies = NonNullable<SetCalorieLinkRequest['supplies']>;

interface LinkSuppliesPreviewProps {
  mine: LinkSideDetails;
  other: LinkSideDetails;
  /** Source tag of the other workout. */
  otherName: string;
  supplies: LinkSupplies;
  /** False when the two do not look like the same session. */
  overlaps: boolean;
  onChange: (group: LinkSupplyGroup, side: 'this' | 'other') => void;
}

/**
 * The two workouts side by side. Only what both have is asked about; what one
 * of them has is added without a question.
 */
const LinkSuppliesPreview = ({
  mine,
  other,
  otherName,
  supplies,
  overlaps,
  onChange,
}: LinkSuppliesPreviewProps) => {
  const { t } = useTranslation();
  const groupNames: Record<LinkSupplyGroup, string> = {
    exercises: t('calorieLink.groupExercises', {
      defaultValue: 'Exercises and sets',
    }),
    route: t('calorieLink.groupRoute', {
      defaultValue: 'Time, distance and route',
    }),
    heart_rate: t('calorieLink.groupHeartRate', {
      defaultValue: 'Heart rate',
    }),
  };
  const describe = (side: LinkSideDetails, group: LinkSupplyGroup) => {
    if (group === 'exercises') {
      return t('calorieLink.sets', {
        count: side.set_count,
        defaultValue: '{{count}} sets',
      });
    }
    if (group === 'heart_rate') {
      return t('calorieLink.bpm', {
        value: side.avg_heart_rate,
        defaultValue: '{{value}} bpm',
      });
    }
    return [
      side.duration_minutes > 0 ? formatDuration(side.duration_minutes) : null,
      side.has_route
        ? t('calorieLink.hasRoute', { defaultValue: 'route' })
        : null,
    ]
      .filter(Boolean)
      .join(', ');
  };

  // A recorded time alone is still worth choosing between.
  const has = (side: LinkSideDetails) => ({
    ...linkSideHas(side),
    route: linkSideHas(side).route || side.duration_minutes > 0,
  });
  const mineHas = has(mine);
  const otherHas = has(other);
  // A saved choice can point at the copy without the group: keep it visible.
  const onlyHolderChosen = (group: LinkSupplyGroup) =>
    mineHas[group] !== otherHas[group] &&
    supplies[group] === (mineHas[group] ? 'this' : 'other');
  const asked = LINK_SUPPLY_GROUPS.filter(
    (group) => (mineHas[group] || otherHas[group]) && !onlyHolderChosen(group)
  );
  const added = LINK_SUPPLY_GROUPS.filter(onlyHolderChosen);
  const thisLabel = t('calorieLink.thisSide', {
    defaultValue: 'This workout',
  });
  const otherLabel = sourceDisplayName(otherName);

  return (
    <View className="mb-4">
      {!overlaps && (
        <Text className="text-sm text-icon-danger mb-2">
          {t('calorieLink.noOverlap', {
            defaultValue:
              'These two do not overlap in time. Check they are the same workout.',
          })}
        </Text>
      )}
      {asked.length > 0 && (
        <Text className="text-sm font-semibold text-text-secondary mb-1">
          {t('calorieLink.takeFrom', { defaultValue: 'Take from' })}
        </Text>
      )}
      {asked.map((group) => (
        <View key={group} className="py-2 border-b border-border-subtle">
          <Text className="text-sm text-text-primary mb-1">
            {groupNames[group]}
          </Text>
          <View className="flex-row" style={{ gap: 8 }}>
            {(['this', 'other'] as const).map((side) => {
              const isSelected = supplies[group] === side;
              const label = `${side === 'this' ? thisLabel : otherLabel}: ${describe(side === 'this' ? mine : other, group)}`;
              return (
                <TouchableOpacity
                  key={side}
                  className={`flex-1 rounded-lg border px-3 py-2 ${isSelected ? 'border-accent-primary' : 'border-border-subtle'}`}
                  onPress={() => onChange(group, side)}
                  activeOpacity={0.7}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${groupNames[group]}, ${label}`}
                  testID={`link-supply-${group}-${side}`}
                >
                  <Text
                    className={`text-sm ${isSelected ? 'font-semibold text-accent-primary' : 'text-text-primary'}`}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ))}
      {added.length > 0 && (
        <Text className="text-xs text-text-muted mt-2">
          {`${t('calorieLink.added', { defaultValue: 'Added automatically' })}: ${added
            .map(
              (group) =>
                `${groupNames[group]} (${mineHas[group] ? thisLabel : otherLabel})`
            )
            .join(', ')}`}
        </Text>
      )}
    </View>
  );
};

export default LinkSuppliesPreview;
