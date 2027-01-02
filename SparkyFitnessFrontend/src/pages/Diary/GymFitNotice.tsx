import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import {
  gymExerciseFit,
  type GymFitExercise,
  type GymResponse,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { gymMissingList } from '@/utils/gyms';

interface GymFitNoticeProps {
  gym: GymResponse;
  exercise: GymFitExercise;
  onSwap?: () => void;
  onKeep: () => void;
}

/**
 * Marks an exercise the gym cannot do. It never removes it: "Keep it" is
 * always there.
 */
const GymFitNotice = ({ gym, exercise, onSwap, onKeep }: GymFitNoticeProps) => {
  const { t } = useTranslation();
  const fit = gymExerciseFit(exercise, gym);
  if (fit.status !== 'missing') return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm"
    >
      <span className="flex items-center gap-2">
        <TriangleAlert className="h-4 w-4 shrink-0 text-amber-600" />
        {t('gyms.notAt', 'Not at {{gym}}: needs {{missing}}', {
          gym: gym.name,
          missing: gymMissingList(t, fit),
        })}
      </span>
      <span className="flex gap-2">
        {onSwap && (
          <Button type="button" size="sm" onClick={onSwap}>
            {t('gyms.swapForToday', 'Swap for today')}
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onKeep}>
          {t('gyms.keepIt', 'Keep it')}
        </Button>
      </span>
    </div>
  );
};

export default GymFitNotice;
