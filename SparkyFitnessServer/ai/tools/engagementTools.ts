import { getTimeOffStateOrNone } from '../../services/trainingBreakService.js';
import { tool } from 'ai';
import {
  addDays,
  detectWeightPlateau,
  loggingStreakWithTimeOff,
  todayInZone,
  weightGoalDirection,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import engagementRepository from '../../models/engagementRepository.js';
import preferenceService from '../../services/preferenceService.js';
import maintenanceRangeService from '../../services/maintenanceRangeService.js';
import { ERRORS } from './errors.js';
import { dayString, formatSuccess } from './formatting.js';
import {
  CheckEngagementSchema,
  GetLoggingStreakSchema,
  GetContextualNudgeSchema,
} from './schemas/engagement.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

/** Weigh-ins read for the plateau check; longer than any plateau worth reporting needs. */
const PLATEAU_LOOKBACK_DAYS = 90;

// Whole days between two day strings. Day strings parse as UTC midnight per
// the ES spec, so the difference is exact and DST-free.
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / MS_PER_DAY);
}

export function buildEngagementTools(userId: string, tz: string) {
  return {
    sparky_check_engagement: tool({
      description:
        "Scans the user's data for moments that require a proactive nudge (e.g., missed workout, plateau, achievement).",
      inputSchema: CheckEngagementSchema,
      execute: async () => {
        try {
          const triggers: Array<{ type: string; message: string }> = [];

          // Missed workouts (no exercise in 3+ days), never during time off
          const timeOff = await getTimeOffStateOrNone(userId);
          const lastExerciseDate =
            await engagementRepository.getLastExerciseDate(userId);
          if (lastExerciseDate !== null) {
            const daysSince = daysBetween(
              dayString(lastExerciseDate),
              todayInZone(tz)
            );
            if (daysSince >= 3 && !timeOff.quiet) {
              triggers.push({
                type: 'missed_workout',
                message: `No workout logged in ${daysSince} days. Time to get moving!`,
              });
            }
          } else if (!timeOff.quiet) {
            triggers.push({
              type: 'no_workouts',
              message:
                'No workouts logged yet. Start your fitness journey today!',
            });
          }

          // Weight plateau: the same shared check the web and mobile weight
          // charts use, so the assistant and the app never disagree.
          const today = todayInZone(tz);
          const [weightRows, prefs] = await Promise.all([
            engagementRepository.getWeightsSince(
              userId,
              addDays(today, -(PLATEAU_LOOKBACK_DAYS - 1))
            ),
            preferenceService.getUserPreferences(
              actorUserIdFor(userId),
              userId
            ),
          ]);
          const direction = weightGoalDirection(prefs);
          const plateau = detectWeightPlateau(
            weightRows.map((r) => ({
              date: dayString(r.entry_date),
              weight: Number(r.weight),
            })),
            direction,
            {
              today,
              trend: {
                method: prefs.weight_trend_smoothing,
                alpha: prefs.weight_trend_ema_alpha,
              },
            }
          );
          if (plateau) {
            const goal =
              plateau.direction === 'lose' ? 'losing weight' : 'gaining weight';
            triggers.push({
              type: 'weight_plateau',
              message: `The weight trend has been flat for ${plateau.days} days (${plateau.weighIns} weigh-ins) while the goal is ${goal}. This is common: check that logging is complete, see whether the adaptive TDEE is still adjusting, allow for water and scale noise, or consider a stretch at maintenance.`,
            });
          }

          // Maintenance range: the same answer the web and mobile cards give,
          // and only for the person's own account.
          if (actorUserIdFor(userId) === userId) {
            const maintenance =
              await maintenanceRangeService.getMaintenanceRange(userId);
            if (maintenance.card === 'above') {
              triggers.push({
                type: 'above_maintenance_range',
                message: `The weight trend has been a little above the maintenance range for a week. Small changes are easiest now: portions, snacks and drinks, weekends and steps are worth a look. Do not describe it as a failure.${
                  maintenance.stoppedMedicine
                    ? ' Some gain is common after stopping a weight-loss medicine; their doctor can help. Do not suggest restarting it.'
                    : ''
                }`,
              });
            } else if (maintenance.card === 'below') {
              triggers.push({
                type: 'below_maintenance_range',
                message:
                  'The weight trend has been below the maintenance range for a week. If they were not trying to lose, suggest mentioning it to their doctor.',
              });
            }
          }

          // Achievements (logged days in the past week)
          const streakDays = await engagementRepository.getWeeklyLoggedDayCount(
            userId,
            todayInZone(tz)
          );
          if (streakDays >= 7) {
            triggers.push({
              type: 'achievement',
              message:
                "Amazing! You've logged data every day for the past week. Keep it up!",
            });
          } else if (streakDays >= 3) {
            triggers.push({
              type: 'streak_building',
              message: `You're on a ${streakDays}-day logging streak. Keep going!`,
            });
          }

          return formatSuccess(
            {
              triggers,
              trigger_count: triggers.length,
              checked_at: new Date().toISOString(),
            },
            'Engagement Triggers'
          );
        } catch (error) {
          log('error', '[Engagement Tool] checkEngagement error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_logging_streak: tool({
      description:
        "Retrieves the user's current consecutive logging streak for any health or fitness data.",
      inputSchema: GetLoggingStreakSchema,
      execute: async () => {
        try {
          const rows = await engagementRepository.getLoggedDates(userId);
          if (rows.length === 0) {
            return formatSuccess(
              { current_streak: 0, last_logged: null },
              'Logging Streak'
            );
          }

          // Rows arrive newest first with no duplicate days (SELECT DISTINCT).
          const days = rows.map((r: { entry_date: string | Date }) =>
            dayString(r.entry_date)
          );
          const { pauses } = await getTimeOffStateOrNone(userId);
          const { days: streak, daysOff } = loggingStreakWithTimeOff(
            days,
            todayInZone(tz),
            pauses
          );

          return formatSuccess(
            {
              current_streak: streak,
              last_logged: days[0],
              // Said only when there were some: a streak that skips days says so.
              ...(daysOff > 0 ? { days_off_not_counted: daysOff } : {}),
            },
            'Logging Streak'
          );
        } catch (error) {
          log('error', '[Engagement Tool] getLoggingStreak error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_contextual_nudge: tool({
      description:
        'Generates a context-aware nudge based on recent user activity or inactivity.',
      inputSchema: GetContextualNudgeSchema,
      execute: async () => {
        try {
          const counts = await engagementRepository.getTodayActivityCounts(
            userId,
            todayInZone(tz),
            tz
          );
          const { quiet } = await getTimeOffStateOrNone(userId);
          const foodCount = counts.food_count;
          const exerciseCount = counts.exercise_count;
          const checkinCount = counts.checkin_count;

          let nudge: string;
          let nudge_type: string;

          if (foodCount === 0 && exerciseCount === 0 && checkinCount === 0) {
            nudge =
              "You haven't logged anything today yet. Start with a quick check-in or log your breakfast!";
            nudge_type = 'start_day';
          } else if (foodCount > 0 && exerciseCount === 0 && !quiet) {
            nudge =
              "You've logged your meals but no exercise today. Even a short walk counts!";
            nudge_type = 'suggest_exercise';
          } else if (exerciseCount > 0 && foodCount === 0) {
            nudge =
              "Great workout! Don't forget to log your meals to track your nutrition.";
            nudge_type = 'suggest_food';
          } else if (checkinCount === 0) {
            nudge =
              "You're doing great with logging today! Consider a quick check-in to track your weight or mood.";
            nudge_type = 'suggest_checkin';
          } else {
            nudge =
              "Excellent! You've been thorough with your logging today. Keep up the great work!";
            nudge_type = 'encouragement';
          }

          return formatSuccess(
            {
              nudge,
              nudge_type,
              today_summary: {
                food_entries: foodCount,
                exercise_entries: exerciseCount,
                checkin_entries: checkinCount,
              },
              generated_at: new Date().toISOString(),
            },
            'Contextual Nudge'
          );
        } catch (error) {
          log('error', '[Engagement Tool] getContextualNudge error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
