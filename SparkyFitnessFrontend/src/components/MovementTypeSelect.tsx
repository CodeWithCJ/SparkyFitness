import { useTranslation } from 'react-i18next';
import {
  MOVEMENT_TYPES,
  isMovementType,
  type MovementType,
} from '@workspace/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const AUTOMATIC = 'automatic';

const DEFAULT_LABELS: Record<MovementType, string> = {
  curl: 'Curl',
  shoulderPress: 'Shoulder press',
  pushUp: 'Push-up and dip',
  chestPress: 'Bench and chest press',
  row: 'Row',
  pullUp: 'Pull-up and pulldown',
  tricepsExtension: 'Triceps extension',
  raise: 'Shoulder raise',
  fly: 'Fly',
  pullover: 'Pullover',
  squat: 'Squat',
  lunge: 'Lunge',
  legPress: 'Leg press',
  legExtension: 'Leg extension',
  legCurl: 'Leg curl',
  jump: 'Jump',
  deadlift: 'Deadlift from the floor',
  hinge: 'Hip hinge (such as Romanian deadlift)',
  hipThrust: 'Bridge and hip thrust',
  legRaise: 'Leg raise',
  crunch: 'Crunch and sit-up',
  hipAbduction: 'Leg to the side',
  kickback: 'Kickback',
};

interface Props {
  id: string;
  /** A movement type, or anything else for Automatic. */
  value: string | null | undefined;
  /** '' for Automatic, which clears the stored type. */
  onChange: (value: string) => void;
}

/** Which movement camera rep counting should follow, whatever the name says. */
export function MovementTypeSelect({ id, value, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <Select
        value={isMovementType(value) ? value : AUTOMATIC}
        onValueChange={(next) => onChange(next === AUTOMATIC ? '' : next)}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={AUTOMATIC}>
            {t(
              'repCounting.movementTypes.automatic',
              'Automatic (from the name)'
            )}
          </SelectItem>
          {MOVEMENT_TYPES.map((type) => (
            <SelectItem key={type} value={type}>
              {t(`repCounting.movementTypes.${type}`, DEFAULT_LABELS[type])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        {t(
          'repCounting.movementTypes.hint',
          'Used by camera rep counting and form checks.'
        )}
      </p>
    </div>
  );
}
