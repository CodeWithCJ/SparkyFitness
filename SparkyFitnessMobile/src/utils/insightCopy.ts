import {
  insightAmount,
  type InsightFinding,
  type InsightNeeded,
  type InsightOutcome,
  type InsightThing,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import type { Translator } from '../constants/reports';
import { formatLocalizedNumber } from '../localization';
import { metricName } from './compareCopy';

// The "What affects me" wording, the same English and the same
// `compareReport.insights.*` keys as the website's
// `SparkyFitnessFrontend/src/pages/Reports/Compare/insightCopy.ts`.

function num(value: number, digits: number): string {
  return formatLocalizedNumber(value, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function whenText(thing: InsightThing, t: Translator): string {
  if (thing.kind === 'routine') {
    return t('compareReport.insights.when.routine', {
      defaultValue: 'On days you did {{name}}',
      name: thing.name,
    });
  }
  switch (thing.key) {
    case 'meditated':
      return t('compareReport.insights.when.meditated', {
        defaultValue: 'On days you meditated',
      });
    case 'caffeine':
      return t('compareReport.insights.when.caffeine', {
        defaultValue: 'On days with more caffeine',
      });
    case 'alcohol':
      return t('compareReport.insights.when.alcohol', {
        defaultValue: 'On days with more alcohol',
      });
    case 'trainingLoad':
      return t('compareReport.insights.when.trainingLoad', {
        defaultValue: 'On days with more training load',
      });
    case 'workoutMinutes':
      return t('compareReport.insights.when.workoutMinutes', {
        defaultValue: 'On days with more workout time',
      });
    case 'steps':
      return t('compareReport.insights.when.steps', {
        defaultValue: 'On days with more steps',
      });
    case 'protein':
      return t('compareReport.insights.when.protein', {
        defaultValue: 'On days with more protein',
      });
    case 'bedtime':
      return t('compareReport.insights.when.bedtime', {
        defaultValue: 'After a later bedtime',
      });
  }
}

function changeText(
  outcome: InsightOutcome,
  difference: number,
  t: Translator
): string {
  const { value, digits } = insightAmount(outcome, difference);
  const amount = num(value, digits);
  const up = difference > 0;
  switch (outcome) {
    case 'timeAsleep':
      return up
        ? t('compareReport.insights.change.longer', {
            defaultValue: 'you slept {{amount}} min longer',
            amount,
          })
        : t('compareReport.insights.change.shorter', {
            defaultValue: 'you slept {{amount}} min shorter',
            amount,
          });
    case 'sleepScore':
      return up
        ? t('compareReport.insights.change.sleepScoreHigher', {
            defaultValue: 'your sleep score was {{amount}} points higher',
            amount,
          })
        : t('compareReport.insights.change.sleepScoreLower', {
            defaultValue: 'your sleep score was {{amount}} points lower',
            amount,
          });
    case 'overnightHrv':
      return up
        ? t('compareReport.insights.change.hrvHigher', {
            defaultValue: 'your overnight HRV was {{amount}} ms higher',
            amount,
          })
        : t('compareReport.insights.change.hrvLower', {
            defaultValue: 'your overnight HRV was {{amount}} ms lower',
            amount,
          });
    case 'restingHeartRate':
      return up
        ? t('compareReport.insights.change.heartRateHigher', {
            defaultValue: 'your resting heart rate was {{amount}} bpm higher',
            amount,
          })
        : t('compareReport.insights.change.heartRateLower', {
            defaultValue: 'your resting heart rate was {{amount}} bpm lower',
            amount,
          });
    case 'mood':
      return up
        ? t('compareReport.insights.change.moodHigher', {
            defaultValue: 'your mood was {{amount}} points higher',
            amount,
          })
        : t('compareReport.insights.change.moodLower', {
            defaultValue: 'your mood was {{amount}} points lower',
            amount,
          });
    case 'energy':
      return up
        ? t('compareReport.insights.change.energyHigher', {
            defaultValue: 'your energy was {{amount}} points higher',
            amount,
          })
        : t('compareReport.insights.change.energyLower', {
            defaultValue: 'your energy was {{amount}} points lower',
            amount,
          });
  }
}

export function findingSentence(
  finding: InsightFinding,
  t: Translator
): string {
  const values = {
    when: whenText(finding.thing, t),
    change: changeText(finding.outcome, finding.difference, t),
  };
  // Timing 1 is the night after the day the thing was done.
  return finding.timing === 1
    ? t('compareReport.insights.sentenceNight', {
        defaultValue: '{{when}}, {{change}} that night.',
        ...values,
      })
    : t('compareReport.insights.sentence', {
        defaultValue: '{{when}}, {{change}}.',
        ...values,
      });
}

export function findingCounts(finding: InsightFinding, t: Translator): string {
  const values = {
    withCount: finding.with.count,
    withoutCount: finding.without.count,
  };
  if (finding.split === 'yesNo') {
    return t('compareReport.insights.counts.yesNo', {
      defaultValue: '{{withCount}} days with, {{withoutCount}} without.',
      ...values,
    });
  }
  return finding.thing.kind === 'metric' && finding.thing.key === 'bedtime'
    ? t('compareReport.insights.counts.bedtime', {
        defaultValue: '{{withCount}} later nights, {{withoutCount}} earlier.',
        ...values,
      })
    : t('compareReport.insights.counts.halves', {
        defaultValue: '{{withCount}} higher days, {{withoutCount}} lower.',
        ...values,
      });
}

/** An outcome's average, as the routine yes/no view shows it. */
export function outcomeValueText(
  outcome: InsightOutcome,
  value: number,
  t: Translator
): string {
  switch (outcome) {
    case 'timeAsleep': {
      const minutes = Math.round(value * 60);
      return t('compareReport.insights.value.asleep', {
        defaultValue: '{{hours}} h {{minutes}} min',
        hours: Math.floor(minutes / 60),
        minutes: minutes % 60,
      });
    }
    case 'overnightHrv':
      return t('compareReport.insights.value.ms', {
        defaultValue: '{{value}} ms',
        value: num(value, 0),
      });
    case 'restingHeartRate':
      return t('compareReport.insights.value.bpm', {
        defaultValue: '{{value}} bpm',
        value: num(value, 0),
      });
    case 'mood':
      return num(value / 10, 1);
    case 'sleepScore':
      return num(value, 0);
    case 'energy':
      return num(value, 1);
  }
}

export function neededText(needed: InsightNeeded, t: TFunction): string {
  const { thing, more: count } = needed;
  const name = thing.kind === 'routine' ? thing.name : metricName(thing.key, t);
  switch (needed.reason) {
    case 'with':
      return t('compareReport.insights.needed.with', {
        defaultValue: '{{name}} needs {{count}} more days with it.',
        defaultValue_other: '{{name}} needs {{count}} more days with it.',
        defaultValue_one: '{{name}} needs {{count}} more day with it.',
        name,
        count,
      });
    case 'without':
      return t('compareReport.insights.needed.without', {
        defaultValue: '{{name}} needs {{count}} more days without it.',
        defaultValue_other: '{{name}} needs {{count}} more days without it.',
        defaultValue_one: '{{name}} needs {{count}} more day without it.',
        name,
        count,
      });
    case 'days':
      return t('compareReport.insights.needed.days', {
        defaultValue: '{{name}} needs {{count}} more days of data.',
        defaultValue_other: '{{name}} needs {{count}} more days of data.',
        defaultValue_one: '{{name}} needs {{count}} more day of data.',
        name,
        count,
      });
  }
}
