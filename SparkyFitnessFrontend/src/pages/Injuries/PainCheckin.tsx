import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CHECKIN_MOMENTS,
  PAIN_LEVELS,
  type CheckinMoment,
  type Injury,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { useAddInjuryCheckin } from '@/hooks/Injuries/useInjuries';
import { injuryName, momentLabel } from './labels';

/** Pick when, then tap a number: the tap saves. */
const PainCheckin = ({ injury, date }: { injury: Injury; date: string }) => {
  const { t } = useTranslation();
  const addCheckin = useAddInjuryCheckin();
  const [moment, setMoment] = useState<CheckinMoment>('after');
  const [savedRating, setSavedRating] = useState<{
    injuryId: string;
    date: string;
    moment: CheckinMoment;
    pain: number;
  } | null>(null);
  // A rating counts as saved only for the injury, day and time it was saved for.
  const saved =
    savedRating &&
    savedRating.injuryId === injury.id &&
    savedRating.date === date &&
    savedRating.moment === moment
      ? savedRating.pain
      : null;

  const rate = (pain: number) => {
    setSavedRating(null);
    addCheckin.mutate(
      { injuryId: injury.id, body: { moment, pain, entry_date: date } },
      {
        onSuccess: () =>
          setSavedRating({ injuryId: injury.id, date, moment, pain }),
      }
    );
  };

  return (
    <div className="space-y-2">
      <p className="font-medium">
        {t('injuries.howWas', 'How was your {{injury}}?', {
          injury: injuryName(t, injury),
        })}
      </p>
      <div className="flex flex-wrap gap-1">
        {CHECKIN_MOMENTS.map((option) => (
          <Button
            key={option}
            size="sm"
            variant={option === moment ? 'secondary' : 'ghost'}
            aria-pressed={option === moment}
            onClick={() => setMoment(option)}
          >
            {momentLabel(t, option)}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {PAIN_LEVELS.map((level) => (
          <Button
            key={level}
            size="sm"
            variant="outline"
            className="w-9"
            disabled={addCheckin.isPending}
            aria-label={t('injuries.rate', 'Pain {{pain}} of 10', {
              pain: level,
            })}
            onClick={() => rate(level)}
          >
            {level}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {saved === null
          ? t('injuries.scaleHint', '0 is no pain, 10 is the worst.')
          : t('injuries.saved', 'Saved: {{pain}} of 10', { pain: saved })}
      </p>
    </div>
  );
};

export default PainCheckin;
