import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  defaultBodyFigure,
  heatLevel,
  maxDrawnMuscleSets,
  setsForMuscleKey,
  unmappedMuscleSets,
  type BodyFigure,
} from '@workspace/shared';
import { MuscleBodyFigure } from './MuscleBodyFigure';

interface MuscleHeatmapProps {
  setsByMuscle: Record<string, number>;
}

interface PickedMuscle {
  key: string;
  sets: number;
}

export const MuscleHeatmap = ({ setsByMuscle }: MuscleHeatmapProps) => {
  const { t } = useTranslation();
  // The report can be a family member's, so the figure starts from the
  // viewed user's profile, not the signed-in one.
  const { activeUserId } = useActiveUser();
  const { data: profile } = useProfileQuery(activeUserId ?? undefined);
  // Starts from the gender stored for BMR. Switching here is a view choice
  // and is never written back to the profile.
  const [chosenFigure, setChosenFigure] = useState<BodyFigure | null>(null);
  const figure = chosenFigure ?? defaultBodyFigure(profile?.gender);
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const maxSets = maxDrawnMuscleSets(setsByMuscle);
  const extra = unmappedMuscleSets(setsByMuscle);
  const setsLabel = t('muscleHeatmap.sets', 'sets');
  const picked: PickedMuscle | null = pickedKey
    ? { key: pickedKey, sets: setsForMuscleKey(pickedKey, setsByMuscle) }
    : null;

  const describeMuscle = useCallback(
    (key: string) => {
      const sets = setsForMuscleKey(key, setsByMuscle);
      return {
        className: `heat-${heatLevel(sets, maxSets)}`,
        label: `${key} · ${sets} ${setsLabel}`,
      };
    },
    [setsByMuscle, maxSets, setsLabel]
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('muscleHeatmap.title', 'Muscle Heat Map')}</CardTitle>
        <p className="text-xs text-muted-foreground">
          {t(
            'muscleHeatmap.subtitle',
            'Working sets on primary muscles in this date range'
          )}
        </p>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col items-center">
          <div
            role="group"
            aria-label={t('muscleHeatmap.figure', 'Body figure')}
            className="mb-3 inline-flex rounded-md border bg-muted p-0.5 text-xs"
          >
            {(['male', 'female'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={figure === option}
                onClick={() => {
                  setChosenFigure(option);
                  setPickedKey(null);
                }}
                className={`rounded px-3 py-1 font-medium ${
                  figure === option
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground'
                }`}
              >
                {option === 'male'
                  ? t('muscleHeatmap.male', 'Male')
                  : t('muscleHeatmap.female', 'Female')}
              </button>
            ))}
          </div>
          <MuscleBodyFigure
            figure={figure}
            describeMuscle={describeMuscle}
            pickedKey={pickedKey}
            onPick={setPickedKey}
          />
          {picked ? (
            <div
              role="status"
              className="mt-3 rounded-full border bg-popover px-3 py-1.5 text-sm shadow-md"
            >
              <span className="font-medium capitalize">{picked.key}</span>
              <span className="text-muted-foreground">
                {' '}
                · {picked.sets} {setsLabel}
              </span>
            </div>
          ) : (
            <p className="mt-3 text-[10px] text-muted-foreground">
              {t('muscleHeatmap.tap', 'Tap a muscle')}
            </p>
          )}
          <div className="flex items-center gap-1.5 mt-3 text-[10px] text-muted-foreground">
            <span>{t('muscleHeatmap.fewer', 'Fewer')}</span>
            {['#374151', '#86efac', '#22c55e', '#eab308', '#e11d48'].map(
              (color) => (
                <span
                  key={color}
                  className="inline-block w-3 h-3 rounded-[2px]"
                  style={{ backgroundColor: color }}
                />
              )
            )}
            <span>{t('muscleHeatmap.more', 'More')}</span>
          </div>
          {extra.length > 0 && (
            <div className="mt-3 w-full">
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                {t('muscleHeatmap.notOnFigure', 'Not on the figure')}
              </p>
              <ul className="text-xs text-muted-foreground space-y-1">
                {extra.map((row) => (
                  <li
                    key={row.muscle}
                    className="flex items-center justify-between"
                  >
                    <span className="capitalize">{row.muscle}</span>
                    <span>
                      {row.sets} {setsLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
