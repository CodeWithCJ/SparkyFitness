import {
  COMPARE_METRICS,
  type CompareMetricKey,
  type CompareQuestion,
  type CompareAnySinceResponse,
  sinceAlreadyChanging,
  sinceVerdictCase,
  type SinceVerdictCase,
  EnergyUnit,
} from '@workspace/shared';
import type { Translator } from '../constants/reports';
import { formatLocalizedNumber } from '../localization';
import {
  compareAmountText,
  compareValueText,
  metricName,
  pValueText,
  questionParts,
} from './compareCopy';
import { formatDateWithYear } from './dayLabel';

type SinceKeys = Pick<CompareQuestion, 'a' | 'b'>;

/**
 * The habit and the outcome as the since sentence names them, from the same
 * phrasing as its chips: a yes/no habit as a noun, anything else plainly.
 */
function sinceParts(
  q: SinceKeys,
  t: Translator
): { habit: string; outcome: string } {
  const { a, b } = questionParts({ ...q, choice: 'sinceHabit' }, t);
  return { habit: a ?? '', outcome: b ?? '' };
}

/** The outcome as the since sentence names it. */
function outcomeText(response: CompareAnySinceResponse, t: Translator): string {
  return (
    questionParts({ b: response.outcome.key, choice: 'sinceHabit' }, t).b ?? ''
  );
}

/** The medication a since answer is about; null when it is about a habit. */
function medicationName(response: CompareAnySinceResponse): string | null {
  return 'medication' in response ? response.medication.name : null;
}

function isYesNo(key: CompareMetricKey): boolean {
  return COMPARE_METRICS[key].kind === 'binary';
}

function days(count: number, t: Translator): string {
  return t('compareReport.verdict.days', {
    defaultValue: '{{count}} days',
    count,
  });
}

function percentText(share: number, signed = false): string {
  return formatLocalizedNumber(share, {
    style: 'percent',
    maximumFractionDigits: 0,
    ...(signed ? { signDisplay: 'exceptZero' as const } : {}),
  });
}

/** An average as the person reads it; a yes/no outcome's is the share of days it was yes. */
function averageText(
  key: CompareMetricKey,
  value: number,
  energyUnit: EnergyUnit
): string {
  return isYesNo(key)
    ? percentText(value)
    : compareValueText(key, value, energyUnit);
}

/** A difference, or one end of its range: a share for yes/no, else an amount (bedtime in minutes). */
function differenceText(
  key: CompareMetricKey,
  value: number,
  signed: boolean,
  energyUnit: EnergyUnit
): string {
  return isYesNo(key)
    ? percentText(value, signed)
    : compareAmountText(key, value, signed, energyUnit);
}

/** The change after the averages: bedtime later or earlier, anything else with its sign. */
function changeText(
  key: CompareMetricKey,
  diff: number,
  t: Translator,
  energyUnit: EnergyUnit
): string {
  if (key !== 'bedtime') return differenceText(key, diff, true, energyUnit);
  const minutes = compareAmountText(key, Math.abs(diff));
  return diff >= 0
    ? t('compareReport.since.minutesLater', {
        defaultValue: '{{minutes}} min later',
        minutes,
      })
    : t('compareReport.since.minutesEarlier', {
        defaultValue: '{{minutes}} min earlier',
        minutes,
      });
}

export function sinceSentence(q: SinceKeys, t: Translator): string {
  return t('compareReport.since.question', {
    defaultValue:
      'Since I started {{habit}} regularly, has {{outcome}} changed?',
    ...sinceParts(q, t),
  });
}

/**
 * Why there is no answer yet, from the case `sinceVerdictCase` picks
 * (`shared/src/compare/sinceVerdict.ts`): the days since a recent start, the
 * days before it, or the stretch's days with a value.
 */
function notEnoughCopy(
  verdict: Extract<SinceVerdictCase, { kind: 'notEnough' }>,
  start: string,
  outcome: string,
  t: Translator
): { headline: string; detail: string } {
  const headline =
    verdict.side === 'before'
      ? t('compareReport.since.fewBeforeHeadline', {
          defaultValue: 'Not enough before {{start}} yet',
          start,
        })
      : t('compareReport.since.fewSinceHeadline', {
          defaultValue: 'Not enough since {{start}} yet',
          start,
        });
  const { detail } = verdict;

  if (detail.kind === 'shortSince') {
    return {
      headline,
      detail: t('compareReport.since.shortSinceDetail', {
        defaultValue:
          "It's been {{days}} since then; an answer needs {{needed}}.",
        days: days(detail.days, t),
        needed: days(detail.needed, t),
      }),
    };
  }
  if (detail.kind === 'shortBefore') {
    return {
      headline,
      detail: t('compareReport.since.shortBeforeDetail', {
        defaultValue:
          'Your {{outcome}} records begin {{days}} before then; an answer needs {{needed}}.',
        outcome,
        days: days(detail.days, t),
        needed: days(detail.needed, t),
      }),
    };
  }
  return {
    headline,
    detail: t('compareReport.since.fewValuesDetail', {
      defaultValue:
        'You have {{n}} with {{outcome}}; an answer needs {{needed}}.',
      n: days(detail.valueDays, t),
      outcome,
      needed: detail.needed,
    }),
  };
}

export function sinceVerdictCopy(
  response: CompareAnySinceResponse,
  t: Translator,
  energyUnit: EnergyUnit = 'kcal'
): { headline: string; detail: string } {
  const key = response.outcome.key;
  const outcome = outcomeText(response, t);
  const isMedication = medicationName(response) !== null;
  const verdict = sinceVerdictCase(response.result);

  if (verdict.kind === 'noStart') {
    return {
      headline: isMedication
        ? t('compareReport.since.pickDate', { defaultValue: 'Pick a date' })
        : t('compareReport.since.noStartHeadline', {
            defaultValue: 'Pick the day you started',
          }),
      detail: t('compareReport.since.noStartDetail', {
        defaultValue:
          'Then this compares your {{outcome}} before and since that day.',
        outcome,
      }),
    };
  }

  const start = formatDateWithYear(verdict.start);
  if (verdict.kind === 'notEnough') {
    return notEnoughCopy(verdict, start, outcome, t);
  }

  if (verdict.kind === 'changed') {
    const change = {
      start,
      outcome,
      since: averageText(key, verdict.since, energyUnit),
      before: averageText(key, verdict.before, energyUnit),
      diff: changeText(key, verdict.diff, t, energyUnit),
    };
    return {
      headline: t('compareReport.since.changedHeadline', {
        defaultValue: 'Yes, it changed',
      }),
      detail: verdict.lastYear
        ? isMedication
          ? t('compareReport.since.changedDetailLastYearDate', {
              defaultValue:
                'Over the last year, your {{outcome}} averaged {{since}} vs {{before}} in the year before {{start}} ({{diff}}).',
              ...change,
            })
          : t('compareReport.since.changedDetailLastYear', {
              defaultValue:
                'Over the last year, your {{outcome}} averaged {{since}} vs {{before}} in the year before you started ({{diff}}).',
              ...change,
            })
        : t('compareReport.since.changedDetail', {
            defaultValue:
              'Since {{start}}, your {{outcome}} averaged {{since}} vs {{before}} before ({{diff}}).',
            ...change,
          }),
    };
  }
  let detail = '';
  if (verdict.averages) {
    const averages = {
      start,
      outcome,
      since: averageText(key, verdict.averages.since, energyUnit),
      before: averageText(key, verdict.averages.before, energyUnit),
    };
    detail = verdict.lastYear
      ? isMedication
        ? t('compareReport.since.noChangeDetailLastYearDate', {
            defaultValue:
              'Over the last year, your {{outcome}} averaged {{since}} vs {{before}} in the year before {{start}}, not different enough to rule out chance.',
            ...averages,
          })
        : t('compareReport.since.noChangeDetailLastYear', {
            defaultValue:
              'Over the last year, your {{outcome}} averaged {{since}} vs {{before}} in the year before you started, not different enough to rule out chance.',
            ...averages,
          })
      : t('compareReport.since.noChangeDetail', {
          defaultValue:
            'Since {{start}}, your {{outcome}} averaged {{since}} vs {{before}} before, not different enough to rule out chance.',
          ...averages,
        });
  }
  return {
    headline: t('compareReport.since.noChangeHeadline', {
      defaultValue: 'No clear change',
    }),
    detail,
  };
}

/** The lines under a since answer; each is null when there is nothing to say. */
export interface SinceDetails {
  /** "Usually between 5.2 and 8.0 (before: 4.0–7.2)." */
  typicalRange: string | null;
  /** "At or above 7.0 on 64% of days (before: 38%)." */
  aboveLine: string | null;
  /** "You kept it up in 24 of 28 weeks since." Event and yes/no habits only. */
  regularity: string | null;
  /** "⚠ Mood was already rising before you started." */
  alreadyChanging: string | null;
  /** The numbers behind the verdict: difference, 95% range, p and days. */
  stats: string | null;
}

function alreadyChangingText(
  key: CompareMetricKey,
  up: boolean,
  fromDate: boolean,
  t: Translator
): string {
  const metric = metricName(key, t);
  if (fromDate) {
    return t('compareReport.since.alreadyChangingDate', {
      defaultValue:
        '⚠ {{metric}} was already moving this way before that date.',
      metric,
    });
  }
  if (key === 'bedtime') {
    return up
      ? t('compareReport.since.alreadyLater', {
          defaultValue:
            '⚠ {{metric}} was already getting later before you started.',
          metric,
        })
      : t('compareReport.since.alreadyEarlier', {
          defaultValue:
            '⚠ {{metric}} was already getting earlier before you started.',
          metric,
        });
  }
  return up
    ? t('compareReport.since.alreadyRising', {
        defaultValue: '⚠ {{metric}} was already rising before you started.',
        metric,
      })
    : t('compareReport.since.alreadyFalling', {
        defaultValue: '⚠ {{metric}} was already falling before you started.',
        metric,
      });
}

function statsText(
  response: CompareAnySinceResponse,
  t: Translator,
  energyUnit: EnergyUnit
): string | null {
  const { result } = response;
  const key = response.outcome.key;
  const { diff, low, high, p } = result;
  if (
    diff === undefined ||
    low === undefined ||
    high === undefined ||
    p === undefined
  ) {
    return null;
  }
  const n = days(
    (result.before?.valueDays ?? 0) + (result.since?.valueDays ?? 0),
    t
  );
  if (key === 'bedtime') {
    return t('compareReport.stats.differenceMinutes', {
      defaultValue:
        'difference {{diff}} min · 95% range {{low}} to {{high}} min · {{p}} · {{n}}',
      diff: compareAmountText(key, diff, true, energyUnit),
      low: compareAmountText(key, low, false, energyUnit),
      high: compareAmountText(key, high, false, energyUnit),
      p: pValueText(p, t),
      n,
    });
  }
  return t('compareReport.stats.difference', {
    defaultValue:
      'difference {{diff}} · 95% range {{low}} to {{high}} · {{p}} · {{n}}',
    diff: differenceText(key, diff, true, energyUnit),
    low: differenceText(key, low, false, energyUnit),
    high: differenceText(key, high, false, energyUnit),
    p: pValueText(p, t),
    n,
  });
}

/**
 * How steady the outcome is, how often it reached the line, how regularly the
 * habit was kept, whether it was already changing, and the numbers. A yes/no
 * outcome has no typical range or line to speak of. Nothing until an answer.
 */
export function sinceDetails(
  response: CompareAnySinceResponse,
  t: Translator,
  energyUnit: EnergyUnit = 'kcal'
): SinceDetails {
  const { result } = response;
  if (result.status !== 'ok') {
    return {
      typicalRange: null,
      aboveLine: null,
      regularity: null,
      alreadyChanging: null,
      stats: null,
    };
  }
  const key = response.outcome.key;
  const { before, since, regularity } = result;
  const scaled = !isYesNo(key);
  const changing = sinceAlreadyChanging(result);

  const typicalRange =
    scaled &&
    before?.p10 !== undefined &&
    before.p90 !== undefined &&
    since?.p10 !== undefined &&
    since.p90 !== undefined
      ? t('compareReport.since.typicalRange', {
          defaultValue:
            'Usually between {{low}} and {{high}} (before: {{beforeLow}}–{{beforeHigh}}).',
          low: compareValueText(key, since.p10, energyUnit),
          high: compareValueText(key, since.p90, energyUnit),
          beforeLow: compareValueText(key, before.p10, energyUnit),
          beforeHigh: compareValueText(key, before.p90, energyUnit),
        })
      : null;

  const aboveLine =
    scaled &&
    before?.shareAtOrAbove !== undefined &&
    since?.shareAtOrAbove !== undefined
      ? t('compareReport.since.aboveLine', {
          defaultValue:
            'At or above {{line}} on {{since}} of days (before: {{before}}).',
          line: compareValueText(key, result.line, energyUnit),
          since: percentText(since.shareAtOrAbove),
          before: percentText(before.shareAtOrAbove),
        })
      : null;

  return {
    typicalRange,
    aboveLine,
    regularity:
      regularity && regularity.weeks > 0
        ? t('compareReport.since.regularity', {
            defaultValue:
              'You kept it up in {{weeksKept}} of {{count}} weeks since.',
            weeksKept: regularity.weeksKept,
            count: regularity.weeks,
          })
        : null,
    alreadyChanging:
      changing === null
        ? null
        : alreadyChangingText(
            key,
            changing === 'up',
            medicationName(response) !== null,
            t
          ),
    stats: statsText(response, t, energyUnit),
  };
}

/** Always shown under a since answer: a change since, not proof of what caused it. */
export function sinceCaveat(
  response: CompareAnySinceResponse,
  t: Translator
): string {
  if ('medication' in response) {
    return t('compareReport.since.medicationCaveat', {
      defaultValue:
        "This shows a change since that date, not that {{medication}} caused it. Don't change a medication because of it; ask your doctor.",
      medication: response.medication.name,
    });
  }
  const { habit } = sinceParts(
    { a: response.habit.key, b: response.outcome.key },
    t
  );
  return t('compareReport.since.caveat', {
    defaultValue:
      'A lot can change over months; this shows a change since you started, not that {{habit}} caused it.',
    habit,
  });
}
