import { tool } from 'ai';
import { log } from '../../config/logging.js';
import habitRepository from '../../models/habitRepository.js';
import { ERRORS } from './errors.js';
import { dayString, formatConfirmation, formatList } from './formatting.js';
import {
  manageHabitsSchema,
  manageHabitsInput,
  type ManageHabitsInput,
} from './schemas/habits.js';
import { normalizeActionArgs } from './dates.js';
import { formatActionZodError, settleDate } from './crossActionKeys.js';

const VALID_ACTIONS = ['list_habits', 'log_habit', 'get_habit_history'];

interface HabitRow {
  id: string;
  name: string;
  display_name: string | null;
  is_routine?: boolean | null;
  routine_group?: string | null;
}

interface HabitHistoryRow {
  id: string;
  value: string | boolean | null;
  entry_date: string | Date;
  created_at: string | Date;
}

export function buildHabitTools(userId: string, tz: string) {
  return {
    sparky_manage_habits: tool({
      description: `Habit tracking: list habits, log completions, and view history.

This tool takes a FLAT object with an "action" field. Do NOT nest fields under the action name.

Actions:
- action: 'list_habits' — returns all habits (custom categories with boolean type)
- action: 'log_habit' (fields: habit_id, entry_date, completed) — logs whether a habit was done on a specific date
- action: 'get_habit_history' (fields: habit_id, start_date?, end_date?) — returns completion history for a habit`,
      inputSchema: manageHabitsInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs,
          tz,
          VALID_ACTIONS,
          (args) => {
            if (args.start_date !== undefined || args.end_date !== undefined) {
              return 'get_habit_history';
            }
            if (args.completed !== undefined) {
              return 'log_habit';
            }
            if (args.habit_id !== undefined) {
              return 'get_habit_history';
            }
            return 'list_habits';
          }
        );
        settleDate(normalized, manageHabitsSchema);
        const parsed = manageHabitsSchema.safeParse(normalized);
        if (!parsed.success) {
          return formatActionZodError(
            parsed.error,
            manageHabitsSchema,
            (normalized as { action?: unknown } | null)?.action,
            tz
          );
        }
        const args: ManageHabitsInput = parsed.data;
        try {
          switch (args.action) {
            case 'list_habits': {
              const habits = (await habitRepository.listHabits(
                userId
              )) as HabitRow[];
              return formatList(
                habits,
                'Available Habits',
                (h: HabitRow) =>
                  `**${h.display_name || h.name}**${
                    h.is_routine
                      ? ` (routine${h.routine_group ? ` · ${h.routine_group}` : ''})`
                      : ''
                  }\n  ID: ${h.id}`
              );
            }

            case 'log_habit': {
              await habitRepository.upsertHabitLog(
                userId,
                args.habit_id,
                args.entry_date,
                args.completed ? 'true' : 'false'
              );
              return formatConfirmation(
                `Habit ${args.completed ? 'completed' : 'not completed'} for ${args.entry_date}.`
              );
            }

            case 'get_habit_history': {
              const rows = (await habitRepository.getHabitHistory(
                userId,
                args.habit_id,
                args.start_date,
                args.end_date
              )) as HabitHistoryRow[];
              const history = rows.map((row: HabitHistoryRow) => ({
                id: row.id,
                completed: row.value === true || String(row.value) === 'true',
                entry_date: dayString(row.entry_date),
                created_at: row.created_at,
              }));
              return formatList(
                history,
                'Habit History',
                (h: { entry_date: string; completed: boolean }) =>
                  `${h.entry_date}: ${h.completed ? '✅ Completed' : '❌ Missed'}`
              );
            }

            default:
              return ERRORS.INVALID_ACTION(
                String((args as { action?: string }).action ?? 'unknown'),
                VALID_ACTIONS
              );
          }
        } catch (error) {
          log('error', '[Habit Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
