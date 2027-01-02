import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScoreRing } from '@/components/ui/score-ring';
import { cn } from '@/lib/utils';
import { SCORE_TONES, type ScoreTone } from './dailyScoreCopy';

export default function DailyScoreSummary({
  tone,
  value,
  label,
  context,
  center,
}: {
  tone: ScoreTone;
  value: number | null;
  label: string;
  context?: ReactNode;
  center?: string;
}) {
  const { t } = useTranslation();
  const colors = SCORE_TONES[tone];

  return (
    <div
      className={cn(
        'flex items-center gap-4 rounded-xl border p-3 sm:p-4',
        colors.hero
      )}
    >
      <ScoreRing
        value={value}
        center={center}
        caption={
          value === null || center
            ? undefined
            : t('dailyScores.outOf100', 'Out of 100')
        }
        size={88}
        strokeWidth={7}
        color={colors.ring}
        highlight={colors.highlight}
        ariaLabel={
          value === null
            ? label
            : t('dailyScores.accessibleScore', {
                defaultValue: '{{score}} out of 100. {{status}}',
                score: Math.round(value),
                status: label,
              })
        }
      />
      <div className="min-w-0 space-y-1">
        <p className="text-sm font-semibold sm:text-base">{label}</p>
        {context && (
          <div className="space-y-1 text-sm leading-relaxed text-muted-foreground">
            {context}
          </div>
        )}
      </div>
    </div>
  );
}
