import { tool } from 'ai';
import {
  kgInUnit,
  type RunReview,
  type SessionAdjustmentResponse,
  type StrengthVolume,
  type TrainingLoad,
  type TrainingReview,
} from '@workspace/shared';
import type {
  ExerciseStatsSummaryResponse,
  ExerciseActivityQueryResponse,
  ExercisePRMatrixResponse,
  MatchedCoursesResponse,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import exerciseStatsService from '../../services/exerciseStatsService.js';
import preferenceService from '../../services/preferenceService.js';
import reportService from '../../services/reportService.js';
import {
  PlannedWorkoutNotFoundError,
  getSessionAdjustment,
  getTodaysSessionAdjustment,
} from '../../services/sessionAdjustmentService.js';
import runReviewService from '../../services/runReviewService.js';
import trainingReviewService from '../../services/trainingReviewService.js';
import vo2MaxReviewService, {
  type Vo2MaxReview,
} from '../../services/vo2MaxReviewService.js';
import { ERRORS } from './errors.js';
import {
  changedKeys,
  dropTodayDates,
  formatActionZodError,
  rangeToWindow,
  windowToRange,
} from './crossActionKeys.js';
import { formatList } from './formatting.js';
import {
  EXERCISE_STATS_ACTIONS,
  REVIEW_WINDOW_DAYS,
  exerciseStatsSchema,
  exerciseStatsInput,
  type ExerciseStatsInput,
} from './schemas/exerciseStats.js';
import { normalizeActionArgs } from './dates.js';
import { actorUserIdFor } from '../../db/poolManager.js';

const VALID_ACTIONS = [...EXERCISE_STATS_ACTIONS];

function inferAction(args: Record<string, unknown>): string {
  if (args.workout_preset_id !== undefined || args.minutes !== undefined)
    return 'session_adjustment';
  if (args.search_keyword !== undefined || args.distance_standard !== undefined)
    return 'query_activities';
  return 'stats_summary';
}

function formatSummary(summary: ExerciseStatsSummaryResponse): string {
  const { totals, comparisonWithPreviousPeriod: cmp, unitSystem } = summary;
  const distUnit = unitSystem === 'imperial' ? 'mi' : 'km';
  const sign = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);
  const lines = [
    `# Exercise Stats (bucketed by ${summary.interval}, ${summary.startDate} → ${summary.endDate})`,
    '',
    `- Workouts: ${totals.workoutCount} (${sign(cmp.workoutCountChangePercent)}% vs previous)`,
    `- Distance: ${totals.totalDistanceFormatted} ${distUnit} (${sign(cmp.distanceChangePercent)}%)`,
    `- Duration: ${Math.round(totals.totalDurationMinutes * 100) / 100} min (${sign(cmp.durationChangePercent)}%)`,
    `- Calories: ${totals.totalCaloriesBurned} (${sign(cmp.caloriesChangePercent)}%)`,
    `- Lifted volume: ${totals.totalLiftedVolumeKg} kg over ${totals.totalReps} reps`,
    `- Elevation gain: ${totals.totalElevationGainMeters} m`,
    `- Avg heart rate: ${totals.avgHeartRate ?? 'n/a'}`,
  ];
  return lines.join('\n');
}

function formatTrainingReview(
  review: TrainingReview,
  weightUnit: 'kg' | 'lbs'
): string {
  const { window, effort } = review;
  const weight = (kg: number): string =>
    `${kgInUnit(kg, weightUnit)} ${weightUnit}`;
  const lines = [
    `# Training Review (${window.from} → ${window.to}, ${window.days} days)`,
    '',
    `- Sessions: ${review.sessions} (${review.sessionsPerWeek} per week)`,
  ];
  if (!review.enoughData) {
    lines.push(
      '',
      'Not enough data for a trend: fewer than 3 sessions in the window. Do not recommend removing, swapping or adding exercises on this alone; say what to watch for instead.'
    );
  }
  lines.push('', '## Stalled lifts');
  if (review.stalls.length === 0) {
    lines.push(
      'None. Every lift with 3+ sessions is still improving or holding.'
    );
  } else {
    for (const stall of review.stalls) {
      lines.push(
        `- **${stall.exerciseName}**: ${stall.stalledSessions} sessions in a row without beating the best estimated 1RM (best ${weight(stall.bestEstimatedOneRepMaxKg)}, last ${weight(stall.lastEstimatedOneRepMaxKg)} on ${stall.lastDate}; ${stall.sessions} sessions)`
      );
    }
    lines.push(
      'A stall can also be a deliberate deload; ask before assuming the program is wrong.'
    );
  }
  lines.push('', '## Effort');
  if (effort.averageRpe === null && effort.averageRir === null) {
    lines.push('No RPE or RIR was logged, so effort cannot be read.');
  } else {
    if (effort.averageRpe !== null) {
      lines.push(`- Average RPE: ${effort.averageRpe}`);
    }
    if (effort.averageRir !== null) {
      lines.push(`- Average RIR: ${effort.averageRir}`);
    }
    lines.push(
      effort.nearFailure.length > 0
        ? `- Taken to or near failure: ${effort.nearFailure.join(', ')}`
        : '- No lift is consistently taken to failure.'
    );
  }
  lines.push('', '## Muscle coverage (working sets in the window)');
  const muscles = Object.entries(review.muscleSets).sort(
    ([, a], [, b]) => b - a
  );
  lines.push(
    muscles.length > 0
      ? muscles.map(([muscle, sets]) => `- ${muscle}: ${sets}`).join('\n')
      : 'No working sets with a known muscle.'
  );
  if (review.untrainedMuscles.length > 0) {
    lines.push(
      '',
      `Trained earlier but not in this window: ${review.untrainedMuscles.join(', ')}.`
    );
  }
  lines.push(
    '',
    'Body-weight and cardio exercises are not included in stall detection. Propose changes only with this evidence, and say plainly when nothing warrants one.'
  );
  return lines.join('\n');
}

const KM_PER_MILE = 1.609344;

function formatPace(secPerKm: number, unit: 'km' | 'miles'): string {
  const secs = Math.round(unit === 'miles' ? secPerKm * KM_PER_MILE : secPerKm);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} /${unit === 'miles' ? 'mi' : 'km'}`;
}

function formatVo2MaxReview(review: Vo2MaxReview): string {
  const { window } = review;
  const lines = [
    `# VO2 Max Review (${window.from} → ${window.to}, ${window.days} days)`,
    '',
  ];
  if (!review.latest) {
    lines.push(
      'No VO2 max readings from a watch or health source in this window. Do not guess a value.'
    );
  } else {
    lines.push(
      `- Latest reading: ${review.latest.value} ml/kg/min on ${review.latest.day} (${review.readings.length} days with a reading)`
    );
    if (review.change !== null && review.direction) {
      lines.push(
        `- Change over the window: ${review.change > 0 ? '+' : ''}${review.change} ml/kg/min (${review.direction}); VO2 max moves slowly, so treat a small change as steady.`
      );
    }
    if (review.rating) {
      lines.push(
        `- Rating for a ${review.sex} aged ${review.age}: ${review.rating} (Cooper Institute norms; a rough comparison with the general population, not medical advice).`
      );
    } else {
      lines.push(
        '- No rating: it needs the profile date of birth and sex (male or female), and an age from 20 to 79.'
      );
    }
    if (review.fitnessAge) {
      const limit =
        review.fitnessAge.limit === 'younger'
          ? ' or younger'
          : review.fitnessAge.limit === 'older'
            ? ' or older'
            : '';
      lines.push(
        `- Fitness age from the same norms: ${review.fitnessAge.age}${limit}. This is an estimate, not the figure a watch maker shows.`
      );
    }
  }
  if (review.runEstimate) {
    lines.push(
      '',
      `- Run-based estimate: ${review.runEstimate.value} ml/kg/min from ${review.runEstimate.runs} recent runs. A model estimate from pace and heart rate, never a measurement; say so and do not mix it with the readings above.`
    );
  }
  return lines.join('\n');
}

function formatRunReview(
  review: RunReview,
  load: TrainingLoad,
  unit: 'km' | 'miles'
): string {
  const label = unit === 'miles' ? 'mi' : 'km';
  const dist = (km: number): string =>
    `${Math.round((unit === 'miles' ? km / KM_PER_MILE : km) * 10) / 10} ${label}`;
  const { window } = review;
  const lines = [
    `# Run Review (${window.from} → ${window.to}, ${window.days} days)`,
    '',
    `- Runs: ${review.runs} (${review.runsPerWeek} per week)`,
    `- Distance: ${dist(review.totalKm)} in all, longest run ${dist(review.longestRunKm)}`,
  ];
  if (!review.enoughData) {
    lines.push(
      '',
      'Not enough data for a trend: fewer than 3 runs in the window. Do not recommend changing the plan on this alone; say what to watch for instead.'
    );
  }
  lines.push('', '## Weekly distance (oldest first)');
  for (const week of review.weeks) {
    lines.push(`- week of ${week.start}: ${dist(week.km)} (${week.runs} runs)`);
  }
  if (review.jumps.length > 0) {
    for (const jump of review.jumps) {
      lines.push(
        `- Week of ${jump.weekStart} rose ${jump.increasePercent}% (${dist(jump.fromKm)} to ${dist(jump.toKm)}), more than the usual 10% a week.`
      );
    }
  }
  lines.push('', '## Pace');
  if (review.paceSecPerKm === null) {
    lines.push('No run of 1 km or more with a duration, so no pace.');
  } else {
    lines.push(
      `- Average pace: ${formatPace(review.paceSecPerKm, unit)} (whole runs, any walking included)`
    );
    if (
      review.previousPaceSecPerKm !== null &&
      review.paceChangePercent !== null
    ) {
      const faster = review.paceChangePercent < 0;
      lines.push(
        `- Previous ${window.days} days: ${formatPace(review.previousPaceSecPerKm, unit)} (${Math.abs(review.paceChangePercent)}% ${faster ? 'faster' : 'slower'})`
      );
    } else {
      lines.push('- No earlier runs to compare with.');
    }
    if (review.runningPaceSecPerKm !== null) {
      lines.push(
        `- Running pace: ${formatPace(review.runningPaceSecPerKm, unit)} (warm-up, recovery and cool-down laps left out; from the ${review.runningPaceRuns} of ${review.runs} runs whose laps are labelled)`
      );
      if (
        review.previousRunningPaceSecPerKm !== null &&
        review.runningPaceChangePercent !== null
      ) {
        lines.push(
          `- Running pace, previous ${window.days} days: ${formatPace(review.previousRunningPaceSecPerKm, unit)} (${Math.abs(review.runningPaceChangePercent)}% ${review.runningPaceChangePercent < 0 ? 'faster' : 'slower'})`
        );
      }
    }
  }
  lines.push('', '## Training load (all workouts, last 4 weeks)');
  if (load.status === 'noData' || load.status === 'learning') {
    lines.push(
      'Not enough history yet to judge load (needs about three weeks of workouts).'
    );
  } else {
    lines.push(
      `- Status: ${load.status} (this week against the 4-week average: ${load.ratio ?? 'n/a'})`,
      `- Days since the last workout: ${load.restDays ?? 'n/a'}`,
      `- Recovery hint: ${load.recovery}`
    );
  }
  lines.push(
    '',
    'Treat a distance jump or a high load as a reason to ask how the legs feel, not as a diagnosis. Propose plan changes only with this evidence, change nothing without the user agreeing, and say plainly when nothing warrants one. For a run program, use sparky_manage_run_program.'
  );
  return lines.join('\n');
}

/**
 * The flat input schema lists start_date, end_date and window_days for every
 * action, but the reviews take a trailing window and the summaries a date
 * range (#3713). The two are converted where they mean the same thing: a range
 * ending today is a window, and a window is a range ending today. A value that
 * would change the answer is left for validation to reject with the accepted
 * keys.
 */
function reconcileCrossActionKeys(args: Record<string, unknown>, tz: string) {
  const before = { ...args };
  switch (args.action) {
    case 'training_review':
    case 'run_review':
      rangeToWindow(args, tz, REVIEW_WINDOW_DAYS);
      break;
    case 'stats_summary':
    case 'query_activities':
      windowToRange(args, tz);
      break;
    case 'personal_records':
    case 'matched_courses':
      // All-time results: a range ending today is the same as no range.
      if (!('start_date' in args)) dropTodayDates(args, ['end_date'], tz);
      break;
  }
  const changed = changedKeys(before, args);
  if (changed.length > 0) {
    log(
      'info',
      `[exerciseStatsTools] Reconciled cross-action keys for ${String(args.action)}: ${changed.join(', ')}`
    );
  }
}

function formatStrengthVolume(volume: StrengthVolume): string {
  const { range, deload } = volume;
  const lines = [
    `# Weekly hard sets per muscle (target ${range.min}-${range.max}; week of ${volume.thisWeekStart} vs ${volume.lastWeekStart})`,
    '',
  ];
  if (volume.muscles.length === 0) {
    lines.push('No hard sets logged in the last few weeks.');
  }
  for (const row of volume.muscles) {
    lines.push(
      `- ${row.muscle}: ${row.thisWeek} this week (${row.thisWeekStatus}), ${row.lastWeek} last week (${row.lastWeekStatus})`
    );
  }
  lines.push('', '## Deload');
  if (deload.status === 'suggest' && deload.plan) {
    lines.push(
      `Suggested: a lighter week starting ${deload.plan.weekStart} at ${deload.plan.setsPercent.min}-${deload.plan.setsPercent.max}% of sets and ${deload.plan.loadPercent.min}-${deload.plan.loadPercent.max}% of working loads.`,
      'Reasons:'
    );
    for (const reason of deload.reasons) {
      const items = reason.items.length ? ` (${reason.items.join(', ')})` : '';
      lines.push(`- ${reason.code}${items}`);
    }
    if (deload.plan.muscleTargets.length > 0) {
      lines.push('Hard sets per muscle for that week:');
      for (const target of deload.plan.muscleTargets) {
        lines.push(`- ${target.muscle}: ${target.from}-${target.to}`);
      }
    }
    lines.push(
      'This is advice only; do not change a plan or program without the user confirming.'
    );
  } else {
    lines.push(`No deload suggested (${deload.status}).`);
  }
  return lines.join('\n');
}

function formatSessionAdjustment(
  adjustment: SessionAdjustmentResponse | null
): string {
  if (!adjustment) return 'No planned workout for today.';
  if (!adjustment.available) {
    return 'This workout is not adjusted: these suggestions are turned off in the workout settings, it is a timed format, or the session is made of several plan entries.';
  }
  const lines = adjustment.changes.map((change) => {
    const reason =
      change.reason === 'short_on_time'
        ? 'short on time'
        : change.run
          ? `fresh legs for the ${change.run.kind} run ${['today', 'tomorrow', 'in two days'][change.run.days_ahead]}`
          : change.reason === 'low_readiness'
            ? 'Seven-night recovery trend is low'
            : `${change.muscle} still tired${change.cause ? ` from ${change.cause}` : ''}`;
    if (change.kind === 'fewer_sets') {
      return `- **${change.exercise_name}**: ${change.sets} working sets instead of ${change.planned_sets} (${reason})`;
    }
    return change.replacement
      ? `- Replace **${change.exercise_name}** with **${change.replacement.exercise_name}** (${reason})`
      : `- Skip **${change.exercise_name}** (${reason})`;
  });
  return [
    '# Suggested changes to the workout',
    '',
    ...(lines.length > 0 ? lines : ['None. Do the workout as planned.']),
    '',
    `About ${adjustment.estimated_minutes} minutes.${adjustment.fits_time === false ? ' It still does not fit the time given.' : ''}`,
    'Suggestions only: nothing was saved. The user accepts them in the app before starting.',
  ].join('\n');
}

export function buildExerciseStatsTools(userId: string, tz: string) {
  return {
    sparky_get_exercise_stats: tool({
      description:
        'Read exercise analytics. Use category "mobility" or "cardio" in stats_summary or query_activities to match the corresponding report view, including synced workouts. Read aggregated stats over an interval (stats_summary), advanced activity search (query_activities), personal records / best efforts (personal_records), and matched course groupings (matched_courses), and a training review of recent strength work (training_review: sessions per week, stalled lifts, effort, muscle coverage; optional window_days 7-90, default 28), and a run review (run_review: runs per week, weekly distance and jumps, pace against the period before, training load and recovery; optional window_days 7-90, default 28), and a VO2 max review (vo2_max_review: the latest device reading, its change over the window, a rating for the user age and sex, a fitness age estimate, and the run-based estimate kept apart; optional window_days 14-365, default 90), and weekly hard sets per muscle for this and last week against a 10-20 range plus a deload suggestion (strength_volume), and suggested changes to a planned workout (session_adjustment: replacements or skips for tired muscles, and skips to fit optional minutes; uses the planned workout for today unless workout_preset_id is given). Read-only: a deload suggestion never changes a plan.',
      inputSchema: exerciseStatsInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs as Record<string, unknown>,
          tz,
          VALID_ACTIONS,
          inferAction
        );

        reconcileCrossActionKeys(normalized as Record<string, unknown>, tz);
        const parsed = exerciseStatsSchema.safeParse(normalized);
        if (!parsed.success) {
          return formatActionZodError(
            parsed.error,
            exerciseStatsSchema,
            (normalized as Record<string, unknown>).action,
            tz
          );
        }
        const args: ExerciseStatsInput = parsed.data;
        const category =
          'category' in args ? args.category?.trim().toLowerCase() : undefined;
        const activityGroup =
          category === 'mobility' || category === 'cardio'
            ? category
            : undefined;

        try {
          switch (args.action) {
            case 'stats_summary': {
              const summary =
                await exerciseStatsService.getExerciseStatsSummary(userId, {
                  interval: args.interval ?? 'month',
                  startDate: args.start_date,
                  endDate: args.end_date,
                  category: args.category,
                  activityGroup,
                  unitSystem: args.unit_system ?? 'metric',
                });
              return formatSummary(summary);
            }
            case 'query_activities': {
              const result: ExerciseActivityQueryResponse =
                await exerciseStatsService.queryExerciseActivities(userId, {
                  category: args.category,
                  activityGroup,
                  distanceStandard: args.distance_standard,
                  startDate: args.start_date,
                  endDate: args.end_date,
                  searchKeyword: args.search_keyword,
                  unitSystem: args.unit_system ?? 'metric',
                  sortBy: 'entry_date',
                  sortOrder: 'desc',
                  page: args.page ?? 1,
                  pageSize: args.page_size ?? 20,
                });
              const title = `Activities (page ${result.page}/${result.totalPages}, ${result.totalCount} total)`;
              return formatList(result.items, title, (item) => {
                const dist =
                  item.distanceFormatted !== null
                    ? ` — ${item.distanceFormatted} ${args.unit_system === 'imperial' ? 'mi' : 'km'}`
                    : '';
                const pace = item.formattedPace
                  ? ` @ ${item.formattedPace}`
                  : '';
                const duration =
                  item.durationMinutes > 0
                    ? `, ${item.durationMinutes} min`
                    : '';
                return `**${item.exerciseName}** (${item.entryDate})${dist}${duration}${pace}\n  ID: ${item.id}`;
              });
            }
            case 'personal_records': {
              const matrix: ExercisePRMatrixResponse =
                await exerciseStatsService.getPersonalRecordMatrix(
                  userId,
                  args.unit_system ?? 'metric'
                );
              const cardio = formatList(
                matrix.cardioPRs,
                'Cardio Personal Records',
                (pr) =>
                  `**${pr.label}** — ${pr.formattedTime} (${pr.formattedPace}) on ${pr.achievedAt}\n  ${pr.activityName}`
              );
              const strength = formatList(
                matrix.strength1RMs,
                'Strength 1RM Estimates',
                (s) =>
                  `**${s.exerciseName}** — ${s.estimatedOneRMKg} kg (from ${s.weightKg} kg × ${s.reps}) on ${s.achievedAt}`
              );
              return `${cardio}\n\n${strength}`;
            }
            case 'training_review': {
              const [review, prefs] = await Promise.all([
                trainingReviewService.getTrainingReview(
                  userId,
                  args.window_days
                ),
                preferenceService.getUserPreferences(
                  actorUserIdFor(userId),
                  userId
                ),
              ]);
              return formatTrainingReview(
                review,
                prefs.default_weight_unit === 'lbs' ? 'lbs' : 'kg'
              );
            }
            case 'run_review': {
              const [{ review, load }, prefs] = await Promise.all([
                runReviewService.getRunReview(userId, args.window_days),
                preferenceService.getUserPreferences(
                  actorUserIdFor(userId),
                  userId
                ),
              ]);
              return formatRunReview(
                review,
                load,
                prefs.default_distance_unit === 'miles' ? 'miles' : 'km'
              );
            }
            case 'vo2_max_review': {
              const review = await vo2MaxReviewService.getVo2MaxReview(
                userId,
                args.window_days
              );
              return formatVo2MaxReview(review);
            }
            case 'strength_volume': {
              const volume = await reportService.getStrengthVolume(
                userId,
                userId
              );
              return formatStrengthVolume(volume);
            }
            case 'session_adjustment': {
              const { workout_preset_id: presetId, minutes } = args;
              return formatSessionAdjustment(
                presetId === undefined
                  ? await getTodaysSessionAdjustment(
                      userId,
                      actorUserIdFor(userId),
                      minutes
                    )
                  : await getSessionAdjustment(userId, actorUserIdFor(userId), {
                      workout_preset_id: presetId,
                      minutes,
                    })
              );
            }
            case 'matched_courses': {
              const result: MatchedCoursesResponse =
                await exerciseStatsService.getMatchedCourses(
                  userId,
                  args.unit_system ?? 'metric'
                );
              return formatList(
                result.courses,
                'Matched Courses',
                (c) =>
                  `**${c.courseName}** (${c.activityCount} activities) — avg ${c.avgDistanceFormatted} ${args.unit_system === 'imperial' ? 'mi' : 'km'}, best pace ${c.bestPaceFormatted}\n  ID: ${c.courseId}`
              );
            }
            default:
              return ERRORS.INVALID_ACTION(
                String((args as { action?: string }).action),
                VALID_ACTIONS
              );
          }
        } catch (error) {
          if (error instanceof PlannedWorkoutNotFoundError) {
            return error.message;
          }
          log('error', '[Exercise Stats Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
