import type {
  PaceCueId,
  FormCheckId,
  FormExercise,
  FormPhase,
  FormSetResult,
  FormView,
  ReferenceSource,
} from '@workspace/shared';
import type { TFunction } from 'i18next';

export const FORM_SAFETY_NOTICE_VERSION = 1;

export function getFormSafetyNoticeCopy(t: TFunction) {
  return {
    title: t('repCounting.form.safetyNotice.title', {
      defaultValue: 'Use this as a reference only.',
    }),
    body: t('repCounting.form.safetyNotice.body', {
      defaultValue:
        'These cues are estimates from your camera. They can be wrong or miss a problem, and following them blindly could lead to injury. The app cannot see a rounded back or tell whether a lift is safe for you. Learn the movement from a qualified trainer. Ask a doctor or physiotherapist first if you have an injury or health condition. Stop if you feel pain.',
    }),
    shortLine: t('repCounting.form.safetyNotice.shortLine', {
      defaultValue: 'Estimates only. Stop if it hurts.',
    }),
    confirm: t('repCounting.form.safetyNotice.confirm', {
      defaultValue: 'Got it',
    }),
    decline: t('repCounting.form.safetyNotice.decline', {
      defaultValue: 'Not now',
    }),
  };
}

export function getFormPhaseLabels(
  exercise: FormExercise,
  t: TFunction
): { key: FormPhase; label: string }[] {
  if (exercise === 'deadlift') {
    return [
      {
        key: 'bottom',
        label: t('repCounting.form.phase.floor', { defaultValue: 'Floor' }),
      },
      {
        key: 'lift',
        label: t('repCounting.form.phase.lift', { defaultValue: 'Lift' }),
      },
      {
        key: 'top',
        label: t('repCounting.form.phase.top', { defaultValue: 'Top' }),
      },
      {
        key: 'lower',
        label: t('repCounting.form.phase.lower', { defaultValue: 'Lower' }),
      },
    ];
  }
  return [
    {
      key: 'top',
      label: t('repCounting.form.phase.start', { defaultValue: 'Start' }),
    },
    {
      key: 'lower',
      label: t('repCounting.form.phase.down', { defaultValue: 'Down' }),
    },
    {
      key: 'bottom',
      label: t('repCounting.form.phase.bottom', { defaultValue: 'Bottom' }),
    },
    {
      key: 'lift',
      label: t('repCounting.form.phase.up', { defaultValue: 'Up' }),
    },
  ];
}

export function getFormCheckLabel(checkId: FormCheckId, t: TFunction): string {
  switch (checkId) {
    case 'hands':
      return t('repCounting.form.check.hands', { defaultValue: 'Hands' });
    case 'shoulders':
      return t('repCounting.form.check.shoulders', {
        defaultValue: 'Shoulders',
      });
    case 'hips':
      return t('repCounting.form.check.hips', { defaultValue: 'Hips' });
    case 'knees':
      return t('repCounting.form.check.knees', { defaultValue: 'Knees' });
    case 'depth':
      return t('repCounting.form.check.depth', { defaultValue: 'Depth' });
    case 'lean':
      return t('repCounting.form.check.lean', { defaultValue: 'Lean' });
    case 'heels':
      return t('repCounting.form.check.heels', { defaultValue: 'Heels' });
    case 'straight':
      return t('repCounting.form.check.straight', {
        defaultValue: 'Lockout',
      });
    case 'slowing':
      return t('repCounting.form.check.slowing', { defaultValue: 'Speed' });
  }
}

export function getFormCueText(cueId: FormCheckId, t: TFunction): string {
  switch (cueId) {
    case 'depth':
      return t('repCounting.form.cue.depth', {
        defaultValue: 'Go a bit deeper',
      });
    case 'knees':
      return t('repCounting.form.cue.knees', {
        defaultValue: 'Keep knees tracking over toes',
      });
    case 'shoulders':
      return t('repCounting.form.cue.shoulders', {
        defaultValue: 'Keep shoulders level',
      });
    case 'hips':
      return t('repCounting.form.cue.hips', {
        defaultValue: 'Keep hips level',
      });
    case 'straight':
      return t('repCounting.form.cue.straight', {
        defaultValue: 'Finish tall at the top',
      });
    case 'hands':
      return t('repCounting.form.cue.hands', {
        defaultValue: 'Keep hands steady',
      });
    case 'lean':
      return t('repCounting.form.cue.lean', {
        defaultValue: 'Stay balanced over midfoot',
      });
    case 'heels':
      return t('repCounting.form.cue.heels', {
        defaultValue: 'Keep heels down',
      });
    case 'slowing':
      return t('repCounting.form.cue.slowing', {
        defaultValue: 'Pace slowed down',
      });
  }
}

export function getFormViewLabel(view: FormView, t: TFunction): string {
  if (view === 'front') {
    return t('repCounting.view.front', { defaultValue: 'Front' });
  }
  if (view === 'side') {
    return t('repCounting.view.side', { defaultValue: 'Side' });
  }
  return t('repCounting.view.diagonal', { defaultValue: 'Diagonal' });
}

export function getFormReferenceLabel(
  source: ReferenceSource,
  view: FormView,
  t: TFunction
): string | null {
  if (source === 'guide') {
    return view === 'front'
      ? t('repCounting.form.ref.frontGuide', {
          defaultValue: 'Using your front guide',
        })
      : t('repCounting.form.ref.sideGuide', {
          defaultValue: 'Using your side guide',
        });
  }
  if (source === 'first_reps') {
    return t('repCounting.form.ref.firstReps', {
      defaultValue: 'Using your first reps',
    });
  }
  if (source === 'library') {
    return t('repCounting.form.ref.library', {
      defaultValue: 'Using exercise reference',
    });
  }
  return null;
}

export function formatFormSummaryLines(
  result: FormSetResult,
  t: TFunction
): string[] {
  const { summary, reps, cameraMoved } = result;
  if (reps.length === 0) {
    return [
      t('repCounting.form.summary.noReps', {
        defaultValue: 'No full reps detected in this set.',
      }),
    ];
  }

  const lines: string[] = [];
  if (cameraMoved) {
    lines.push(
      t('repCounting.form.summary.cameraMoved', {
        defaultValue:
          'The camera angle shifted mid-set, so live form cues were paused.',
      })
    );
  }

  if (summary.offReps.length === 0) {
    lines.push(
      t('repCounting.form.summary.noOffChecks', {
        defaultValue: 'All tracked checks stayed within your reference range.',
      })
    );
  } else {
    const byCheck = new Map<FormCheckId, number[]>();
    for (const item of summary.offReps) {
      const list = byCheck.get(item.check) ?? [];
      list.push(item.rep);
      byCheck.set(item.check, list);
    }
    for (const [checkId, repNums] of Array.from(byCheck.entries()).slice(
      0,
      3
    )) {
      lines.push(
        t('repCounting.form.summary.offCheck', {
          defaultValue: '{{check}} drifted on rep {{reps}}.',
          check: getFormCheckLabel(checkId, t),
          reps: repNums.join(', '),
        })
      );
    }
  }

  if (
    summary.lastRepSpeedChange !== null &&
    summary.lastRepSpeedChange <= -15
  ) {
    lines.push(
      t('repCounting.form.summary.speedDrop', {
        defaultValue:
          'The last rep slowed down by {{percent}}% compared with rep 1.',
        percent: Math.abs(Math.round(summary.lastRepSpeedChange)),
      })
    );
  }

  return lines;
}

/** What to say when a rep differs from the saved guide. */
export function getPaceCueText(id: PaceCueId, t: TFunction): string {
  const text: Record<PaceCueId, string> = {
    further: t('repCounting.paceCues.further', { defaultValue: 'Go further' }),
    slower: t('repCounting.paceCues.slower', { defaultValue: 'Slow down' }),
    faster: t('repCounting.paceCues.faster', {
      defaultValue: 'A bit faster',
    }),
  };
  return text[id];
}
