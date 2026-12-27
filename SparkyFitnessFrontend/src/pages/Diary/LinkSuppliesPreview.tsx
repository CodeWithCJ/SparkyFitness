import type React from 'react';
import { useTranslation } from 'react-i18next';
import {
  linkSideHas,
  sourceDisplayName,
  LINK_SUPPLY_GROUPS,
  type LinkSideDetails,
  type LinkSupplyGroup,
  type SetCalorieLinkRequest,
} from '@workspace/shared';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { formatMinutesToHHMM } from '@/utils/timeFormatters';

type LinkSupplies = NonNullable<SetCalorieLinkRequest['supplies']>;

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
const LinkSuppliesPreview: React.FC<LinkSuppliesPreviewProps> = ({
  mine,
  other,
  otherName,
  supplies,
  overlaps,
  onChange,
}) => {
  const { t } = useTranslation();
  const groupNames: Record<LinkSupplyGroup, string> = {
    exercises: t('exercise.linkedWorkout.groupExercises', 'Exercises and sets'),
    route: t('exercise.linkedWorkout.groupRoute', 'Time, distance and route'),
    heart_rate: t('exercise.linkedWorkout.groupHeartRate', 'Heart rate'),
  };
  const describe = (side: LinkSideDetails, group: LinkSupplyGroup) => {
    if (group === 'exercises') {
      return t('exercise.linkedWorkout.sets', {
        count: side.set_count,
        defaultValue: '{{count}} sets',
      });
    }
    if (group === 'heart_rate') {
      return t('exercise.linkedWorkout.bpm', {
        value: side.avg_heart_rate,
        defaultValue: '{{value}} bpm',
      });
    }
    return [
      side.duration_minutes > 0
        ? formatMinutesToHHMM(side.duration_minutes)
        : null,
      side.has_route ? t('exercise.linkedWorkout.hasRoute', 'route') : null,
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
  const thisLabel = t('exercise.linkedWorkout.thisWorkout', 'This workout');
  const otherLabel = sourceDisplayName(otherName);

  return (
    <div className="space-y-2">
      {!overlaps && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {t(
            'exercise.linkedWorkout.noOverlap',
            'These two do not overlap in time. Check they are the same workout.'
          )}
        </p>
      )}
      {asked.length > 0 && (
        <p className="text-sm font-medium">
          {t('exercise.linkedWorkout.takeFrom', 'Take from')}
        </p>
      )}
      {asked.map((group) => (
        <div key={group} className="rounded-md border p-2">
          <p className="text-xs font-semibold">{groupNames[group]}</p>
          <RadioGroup
            className="mt-1 grid grid-cols-2 gap-2"
            value={supplies[group]}
            onValueChange={(value) =>
              onChange(group, value as 'this' | 'other')
            }
          >
            {(['this', 'other'] as const).map((side) => (
              <div key={side} className="flex items-center gap-2">
                <RadioGroupItem id={`supply-${group}-${side}`} value={side} />
                <Label
                  htmlFor={`supply-${group}-${side}`}
                  className="cursor-pointer text-xs"
                >
                  {side === 'this' ? thisLabel : otherLabel}
                  {': '}
                  {describe(side === 'this' ? mine : other, group)}
                </Label>
              </div>
            ))}
          </RadioGroup>
        </div>
      ))}
      {added.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('exercise.linkedWorkout.added', 'Added automatically')}
          {': '}
          {added
            .map(
              (group) =>
                `${groupNames[group]} (${mineHas[group] ? thisLabel : otherLabel})`
            )
            .join(', ')}
        </p>
      )}
    </div>
  );
};

export default LinkSuppliesPreview;
