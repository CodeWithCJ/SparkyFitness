import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  insightQuestion,
  type CompareQuestion,
  type InsightFinding,
} from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useInsights } from '@/hooks/Reports/useInsights';
import {
  findingCounts,
  findingSentence,
  neededText,
  outcomeValueText,
} from './insightCopy';
import { CompareQuickLog } from './CompareQuickLog';

interface CompareInsightsProps {
  onPick: (question: CompareQuestion) => void;
}

const findingKey = (finding: InsightFinding) =>
  `${finding.thing.kind === 'routine' ? finding.thing.id : finding.thing.key}-${finding.outcome}`;

/** "What affects me". Nothing shows until it loads, so an older server leaves Compare as it was. */
export function CompareInsights({ onPick }: CompareInsightsProps) {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { data } = useInsights(!isActingOnBehalf);
  // The routine finding whose days are open.
  const [open, setOpen] = useState<string | null>(null);

  if (!data) return null;

  return (
    <Card data-testid="compare-insights">
      <CardHeader>
        <CardTitle>
          {t('compareReport.insights.title', 'What affects me')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {data.findings.map((finding) => {
          const key = findingKey(finding);
          const question = insightQuestion(finding);
          return (
            <div key={key} className="rounded-md border">
              <button
                type="button"
                className="w-full p-3 text-left hover:bg-accent"
                aria-expanded={question ? undefined : open === key}
                onClick={() =>
                  question
                    ? onPick(question)
                    : setOpen((current) => (current === key ? null : key))
                }
              >
                <span className="block">{findingSentence(finding, t)}</span>
                <span className="block text-sm text-muted-foreground">
                  {findingCounts(finding, t)}
                </span>
              </button>
              {!question && open === key && (
                <dl className="grid grid-cols-2 gap-1 border-t p-3 text-sm">
                  <dt>
                    {t('compareReport.insights.daysWith', 'Days you did it')}
                  </dt>
                  <dd className="text-right">
                    {outcomeValueText(finding.outcome, finding.with.mean, t)}
                  </dd>
                  <dt>
                    {t('compareReport.insights.daysWithout', "Days you didn't")}
                  </dt>
                  <dd className="text-right">
                    {outcomeValueText(finding.outcome, finding.without.mean, t)}
                  </dd>
                </dl>
              )}
            </div>
          );
        })}

        {data.findings.length === 0 && (
          <div className="space-y-1 text-sm">
            <p>
              {data.tested > 0
                ? t(
                    'compareReport.insights.nothing',
                    'Nothing stands out in the last 90 days.'
                  )
                : t(
                    'compareReport.insights.keepLogging',
                    'Keep logging your sleep, mood and days. Patterns will show here.'
                  )}
            </p>
            {data.needed.map((needed) => (
              <p
                key={
                  needed.thing.kind === 'routine'
                    ? needed.thing.id
                    : needed.thing.key
                }
                className="text-muted-foreground"
              >
                {neededText(needed, t)}
              </p>
            ))}
          </div>
        )}

        {data.findings.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t(
              'compareReport.insights.caveat',
              'These go together. That does not mean one causes the other.'
            )}
          </p>
        )}

        <CompareQuickLog />
      </CardContent>
    </Card>
  );
}
