import React, { useState } from 'react';
import { Text, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  insightQuestion,
  type CompareQuestion,
  type InsightFinding,
} from '@workspace/shared';

import { useInsights } from '../../hooks/useInsights';
import {
  findingCounts,
  findingSentence,
  neededText,
  outcomeValueText,
} from '../../utils/insightCopy';
import CompareQuickLog from './CompareQuickLog';

interface CompareInsightsProps {
  onPick: (question: CompareQuestion) => void;
}

const findingKey = (finding: InsightFinding) =>
  `${finding.thing.kind === 'routine' ? finding.thing.id : finding.thing.key}-${finding.outcome}`;

/** "What affects me". Nothing shows until it loads, so an older server leaves Compare as it was. */
const CompareInsights: React.FC<CompareInsightsProps> = ({ onPick }) => {
  const { t } = useTranslation();
  const { data } = useInsights();
  // The routine finding whose days are open.
  const [open, setOpen] = useState<string | null>(null);

  if (!data) return null;

  const dayRow = (label: string, value: string) => (
    <View className="flex-row justify-between mt-1">
      <Text className="text-sm text-text-secondary">{label}</Text>
      <Text className="text-sm text-text-primary">{value}</Text>
    </View>
  );

  return (
    <View
      testID="compare-insights"
      className="bg-surface rounded-xl p-4 mb-3 shadow-sm"
    >
      <Text className="text-base font-semibold text-text-primary">
        {t('compareReport.insights.title', {
          defaultValue: 'What affects me',
        })}
      </Text>

      {data.findings.map((finding) => {
        const key = findingKey(finding);
        const question = insightQuestion(finding);
        return (
          <TouchableOpacity
            key={key}
            testID={`compare-insight-${key}`}
            className="mt-3"
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityState={
              question ? undefined : { expanded: open === key }
            }
            onPress={() =>
              question
                ? onPick(question)
                : setOpen((current) => (current === key ? null : key))
            }
          >
            <Text className="text-base text-text-primary">
              {findingSentence(finding, t)}
            </Text>
            <Text className="text-sm text-text-secondary">
              {findingCounts(finding, t)}
            </Text>
            {!question && open === key ? (
              <View className="mt-1">
                {dayRow(
                  t('compareReport.insights.daysWith', {
                    defaultValue: 'Days you did it',
                  }),
                  outcomeValueText(finding.outcome, finding.with.mean, t)
                )}
                {dayRow(
                  t('compareReport.insights.daysWithout', {
                    defaultValue: "Days you didn't",
                  }),
                  outcomeValueText(finding.outcome, finding.without.mean, t)
                )}
              </View>
            ) : null}
          </TouchableOpacity>
        );
      })}

      {data.findings.length === 0 ? (
        <View className="mt-2">
          <Text className="text-sm text-text-primary">
            {data.tested > 0
              ? t('compareReport.insights.nothing', {
                  defaultValue: 'Nothing stands out in the last 90 days.',
                })
              : t('compareReport.insights.keepLogging', {
                  defaultValue:
                    'Keep logging your sleep, mood and days. Patterns will show here.',
                })}
          </Text>
          {data.needed.map((needed) => (
            <Text
              key={
                needed.thing.kind === 'routine'
                  ? needed.thing.id
                  : needed.thing.key
              }
              className="text-sm text-text-secondary mt-1"
            >
              {neededText(needed, t)}
            </Text>
          ))}
        </View>
      ) : (
        <Text className="text-xs text-text-muted mt-3">
          {t('compareReport.insights.caveat', {
            defaultValue:
              'These go together. That does not mean one causes the other.',
          })}
        </Text>
      )}

      <CompareQuickLog />
    </View>
  );
};

export default CompareInsights;
