import { tool } from 'ai';
import {
  addDays,
  daysBetween,
  instantForDay,
  instantToDay,
  localDateTimeToUtc,
  needsBowelWarning,
  todayInZone,
  type TreatmentEffectiveness,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import symptomService from '../../services/symptomService.js';
import bowelTrackingService, {
  MAX_HISTORY_DAYS,
} from '../../services/bowelTrackingService.js';
import { ERRORS } from './errors.js';
import { normalizeActionArgs, normalizeDayValue } from './dates.js';
import { formatActionZodError, settleDate } from './crossActionKeys.js';
import {
  dayString,
  formatConfirmation,
  formatList,
  formatSuccess,
} from './formatting.js';
import {
  manageSymptomsSchema,
  manageSymptomsInput,
  type ManageSymptomsInput,
} from './schemas/symptoms.js';

const VALID_ACTIONS = [
  'list_definitions',
  'create_definition',
  'update_definition',
  'delete_definition',
  'log_entry',
  'start_episode',
  'update_severity',
  'end_episode',
  'list_entries',
  'get_ongoing',
  'mark_symptom_free',
  'list_options',
  'create_option',
  'get_metrics',
  'log_bowel_movement',
  'mark_no_bowel_movement',
  'list_bowel_movements',
];

const LOCAL_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::([0-5]\d(?:\.\d+)?))?$/;

/** A time given without an offset is the user's own: make it an instant. */
function settleLocalTimes(value: unknown, tz: string): void {
  if (!value || typeof value !== 'object') return;
  const args = value as Record<string, unknown>;
  for (const key of ['started_at', 'ended_at', 'at', 'taken_at']) {
    const time = args[key];
    const local = typeof time === 'string' && LOCAL_DATE_TIME.exec(time);
    if (!local) continue;
    // The helper reads hours and minutes only, so the seconds are added here.
    const instant =
      localDateTimeToUtc(local[0], tz).getTime() +
      Math.floor(Number(local[1] ?? 0) * 1000);
    if (!Number.isNaN(instant)) args[key] = new Date(instant).toISOString();
  }
  if (Array.isArray(args.treatments))
    args.treatments.forEach((treatment) => settleLocalTimes(treatment, tz));
}

export function buildSymptomTools(userId: string, tz: string) {
  return {
    sparky_manage_symptoms: tool({
      description: `Manage and track symptoms, episodes (e.g. migraines, headaches, pain, flare-ups), severity timeline, symptom-free days, options, and relief treatments.

Actions:
- list_definitions()
- create_definition(name, category?, template?, scale_type?, unit?, is_episodic?, color?, icon?, is_pinned?)
- update_definition(id, name?, category?, template?, scale_type?, unit?, is_episodic?, is_pinned?, is_archived?)
- delete_definition(id)
- log_entry(symptom_name, symptom_id?, severity?, entry_date?, started_at?, ended_at?, body_locations?, qualities?, associated_symptoms?, triggers?, impact?, context_text?, treatments?)
- start_episode(symptom_name, symptom_id?, severity?, started_at?, body_locations?, qualities?, associated_symptoms?, triggers?, impact?, context_text?, treatments?)
- update_severity(id, severity, at?, impact?)
- end_episode(id, ended_at?, treatments?)
- list_entries(from?, to?, symptom_id?, episodes_only?)
- get_ongoing()
- mark_symptom_free(entry_date?)
- list_options(kind?)
- create_option(kind, name)
- get_metrics(from, to)
- log_bowel_movement(bristol_type?, entry_date?, at?, amount?, colour?, urgency?, pain?, blood?, straining?, incomplete?, mucus?, duration_seconds?, context_text?)
- mark_no_bowel_movement(entry_date?)
- list_bowel_movements(from, to): also gives the totals. Use these three for bowel movements, not log_entry.

symptom_id is a definition id (UUID); id is an entry id (from log_entry, list_entries or get_ongoing) for update_severity/end_episode and a definition id (from list_definitions) for update_definition/delete_definition. severity is 0-10. entry_date/from/to are YYYY-MM-DD; started_at/ended_at/at/taken_at are ISO datetimes in the user's local time without an offset (e.g. 2026-11-25T08:00:00). treatments: [{name_snapshot, kind?: medication|relief, effectiveness?, taken_at?, notes?}]`,
      inputSchema: manageSymptomsInput,
      execute: async (rawArgs: Record<string, unknown>) => {
        const normalized = normalizeActionArgs(rawArgs, tz, VALID_ACTIONS);
        // from/to are days too, but have no "date" in their names.
        for (const key of ['from', 'to']) {
          if (
            normalized &&
            typeof normalized === 'object' &&
            Object.hasOwn(normalized, key)
          ) {
            const args = normalized as Record<string, unknown>;
            args[key] = normalizeDayValue(args[key], tz);
          }
        }
        settleLocalTimes(normalized, tz);
        settleDate(normalized, manageSymptomsSchema);
        const parsed = manageSymptomsSchema.safeParse(normalized);
        if (!parsed.success) {
          return formatActionZodError(
            parsed.error,
            manageSymptomsSchema,
            (normalized as { action?: unknown } | null)?.action,
            tz
          );
        }
        const input: ManageSymptomsInput = parsed.data;

        try {
          switch (input.action) {
            case 'list_definitions': {
              const defs = await symptomService.listDefinitions(userId);
              if (defs.length === 0) {
                return 'No custom symptom definitions found.';
              }
              return formatList(
                defs,
                'Symptom Definitions',
                (d) =>
                  `• ${d.name} (${d.category}, template: ${d.template}, scale: ${d.scale_type}${d.is_episodic ? ', episodic' : ''}) [ID: ${d.id}]`
              );
            }

            case 'create_definition': {
              const created = await symptomService.createDefinition(userId, {
                name: input.name,
                category: input.category,
                template: input.template,
                scale_type: input.scale_type,
                unit: input.unit,
                is_episodic: input.is_episodic,
                color: input.color,
                icon: input.icon,
                is_pinned: input.is_pinned,
              });
              return formatConfirmation(
                `Created symptom definition "${created.name}" (ID: ${created.id}).`
              );
            }

            case 'update_definition': {
              const updated = await symptomService.updateDefinition(
                userId,
                input.id,
                {
                  name: input.name,
                  category: input.category,
                  template: input.template,
                  scale_type: input.scale_type,
                  unit: input.unit,
                  is_episodic: input.is_episodic,
                  is_pinned: input.is_pinned,
                  is_archived: input.is_archived,
                }
              );
              return formatConfirmation(
                `Updated symptom definition "${updated.name}".`
              );
            }

            case 'delete_definition': {
              await symptomService.deleteDefinition(userId, input.id);
              return formatSuccess('Symptom definition deleted successfully.');
            }

            case 'log_entry': {
              const entryDate =
                input.entry_date ||
                (input.started_at ? undefined : todayInZone(tz));
              const entry = await symptomService.createEntry(userId, {
                symptom_name_snapshot: input.symptom_name,
                symptom_id: input.symptom_id ?? null,
                severity: input.severity ?? null,
                entry_date: entryDate,
                started_at: input.started_at ?? null,
                ended_at: input.ended_at ?? null,
                body_locations: input.body_locations ?? [],
                qualities: input.qualities ?? [],
                associated_symptoms: input.associated_symptoms ?? [],
                triggers: input.triggers ?? [],
                impact: input.impact ?? null,
                context_text: input.context_text ?? null,
                treatments: (input.treatments ?? []).map((t) => ({
                  name_snapshot: t.name_snapshot,
                  kind: t.kind ?? 'relief',
                  effectiveness: (t.effectiveness === 'unknown'
                    ? null
                    : t.effectiveness) as TreatmentEffectiveness | null,
                  taken_at: t.taken_at ?? null,
                  notes: t.notes ?? null,
                })),
              });
              const details = [
                input.severity !== null && input.severity !== undefined
                  ? `Severity: ${input.severity}`
                  : null,
                input.body_locations?.length
                  ? `Locations: ${input.body_locations.join(', ')}`
                  : null,
                input.triggers?.length
                  ? `Triggers: ${input.triggers.join(', ')}`
                  : null,
              ]
                .filter(Boolean)
                .join(' | ');

              return formatConfirmation(
                `Logged ${input.symptom_name} for ${dayString(entry.entry_date)}${details ? ` (${details})` : ''}. Entry ID: ${entry.id}`
              );
            }

            case 'start_episode': {
              const startedAt = input.started_at || new Date().toISOString();
              const entry = await symptomService.createEntry(userId, {
                symptom_name_snapshot: input.symptom_name,
                symptom_id: input.symptom_id ?? null,
                severity: input.severity ?? null,
                started_at: startedAt,
                body_locations: input.body_locations ?? [],
                qualities: input.qualities ?? [],
                associated_symptoms: input.associated_symptoms ?? [],
                triggers: input.triggers ?? [],
                impact: input.impact ?? null,
                context_text: input.context_text ?? null,
                treatments: (input.treatments ?? []).map((t) => ({
                  name_snapshot: t.name_snapshot,
                  kind: t.kind ?? 'relief',
                  effectiveness: (t.effectiveness === 'unknown'
                    ? null
                    : t.effectiveness) as TreatmentEffectiveness | null,
                  taken_at: t.taken_at ?? null,
                  notes: t.notes ?? null,
                })),
              });
              return formatConfirmation(
                `Started ongoing episode for ${input.symptom_name} at ${new Date(startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz })}. Entry ID: ${entry.id}`
              );
            }

            case 'update_severity': {
              const updated = await symptomService.addSeverity(
                userId,
                input.id,
                {
                  severity: input.severity,
                  at: input.at || new Date().toISOString(),
                  ...(input.impact ? { impact: input.impact } : {}),
                }
              );
              return formatConfirmation(
                `Recorded severity ${input.severity}${input.impact ? ` and impact ${input.impact}` : ''} for episode. Current peak severity: ${updated.peak_severity}.`
              );
            }

            case 'end_episode': {
              const ended = await symptomService.endEpisode(userId, input.id, {
                ended_at: input.ended_at || new Date().toISOString(),
                treatments: input.treatments?.map((t) => ({
                  name_snapshot: t.name_snapshot,
                  kind: t.kind ?? 'relief',
                  effectiveness: (t.effectiveness === 'unknown'
                    ? null
                    : t.effectiveness) as TreatmentEffectiveness | null,
                  taken_at: t.taken_at ?? null,
                  notes: t.notes ?? null,
                })),
              });
              return formatConfirmation(
                `Ended episode for ${ended.symptom_name_snapshot || 'symptom'}. Total duration recorded.`
              );
            }

            case 'list_entries': {
              const entries = await symptomService.listEntries(userId, {
                fromDate: input.from,
                toDate: input.to,
                symptomId: input.symptom_id,
                episodesOnly: input.episodes_only,
              });
              if (entries.length === 0) {
                return 'No symptom entries found for the specified criteria.';
              }
              return formatList(
                entries.slice(0, 20),
                `Symptom Entries (${entries.length} total, showing latest ${Math.min(entries.length, 20)})`,
                (e) => {
                  const name = e.symptom_name_snapshot || 'Symptom';
                  const sev =
                    e.severity !== null && e.severity !== undefined
                      ? ` · Severity ${e.severity}`
                      : '';
                  const ongoing =
                    e.started_at && !e.ended_at ? ' [ONGOING]' : '';
                  const locs = e.body_locations.length
                    ? ` (${e.body_locations.join(', ')})`
                    : '';
                  return `• ${dayString(e.entry_date)}: ${name}${sev}${ongoing}${locs} [ID: ${e.id}]`;
                }
              );
            }

            case 'get_ongoing': {
              const ongoing = await symptomService.listOngoing(userId);
              if (ongoing.length === 0) {
                return 'No ongoing symptom episodes active right now.';
              }
              return formatList(ongoing, 'Active Ongoing Episodes', (e) => {
                const name = e.symptom_name_snapshot || 'Episode';
                const started = e.started_at
                  ? new Date(e.started_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      timeZone: tz,
                    })
                  : '';
                const sev =
                  e.severity !== null && e.severity !== undefined
                    ? ` · Severity: ${e.severity}`
                    : '';
                return `• ${name} (Started ${started}${sev}) [ID: ${e.id}]`;
              });
            }

            case 'mark_symptom_free': {
              const targetDate = input.entry_date || todayInZone(tz);
              await symptomService.markSymptomFree(userId, targetDate);
              return formatConfirmation(
                `Marked ${dayString(targetDate)} as a symptom-free day.`
              );
            }

            case 'list_options': {
              const options = await symptomService.listOptions(
                userId,
                input.kind
              );
              if (options.length === 0) {
                return 'No custom symptom options found.';
              }
              return formatList(
                options,
                'Symptom Options',
                (o) => `• [${o.kind}] ${o.name}`
              );
            }

            case 'create_option': {
              const opt = await symptomService.createOption(userId, {
                kind: input.kind,
                name: input.name,
              });
              return formatConfirmation(
                `Created option "${opt.name}" for ${opt.kind}.`
              );
            }

            case 'get_metrics': {
              const entries = await symptomService.listEntries(userId, {
                fromDate: input.from,
                toDate: input.to,
              });
              const symptomDays = new Set(entries.map((e) => e.entry_date))
                .size;
              const episodeCount = entries.filter(
                (e) => e.started_at !== null && e.started_at !== undefined
              ).length;
              return formatConfirmation(
                `Symptom metrics from ${input.from} to ${input.to}: ${symptomDays} symptom day(s), ${episodeCount} episode(s), ${entries.length} total logged entries.`
              );
            }

            case 'log_bowel_movement': {
              const occurredAt = input.at ?? new Date().toISOString();
              const entryDate =
                input.entry_date ?? instantToDay(occurredAt, tz);
              const { row } = await bowelTrackingService.createMovement(
                userId,
                actorUserIdFor(userId),
                {
                  entry_date: entryDate,
                  occurred_at:
                    input.at ??
                    (entryDate === todayInZone(tz)
                      ? occurredAt
                      : instantForDay(entryDate, tz).toISOString()),
                  bristol_type: input.bristol_type,
                  amount: input.amount,
                  colour: input.colour,
                  urgency: input.urgency,
                  pain: input.pain,
                  blood: input.blood,
                  straining: input.straining,
                  incomplete: input.incomplete,
                  mucus: input.mucus,
                  duration_seconds: input.duration_seconds,
                  notes: input.context_text,
                }
              );
              const warning = needsBowelWarning(row)
                ? ' Blood, or black or red stool, is worth telling a doctor about; urgent help if bleeding is heavy or does not stop.'
                : '';
              return formatConfirmation(
                `Logged a bowel movement for ${dayString(row.entry_date)}${row.bristol_type ? ` (Bristol type ${row.bristol_type})` : ''}. ID: ${row.id}.${warning}`
              );
            }

            case 'mark_no_bowel_movement': {
              const day = input.entry_date || todayInZone(tz);
              const marked = await bowelTrackingService.markNoMovement(
                userId,
                actorUserIdFor(userId),
                day
              );
              return marked
                ? formatConfirmation(
                    `Marked ${dayString(day)} as having no bowel movement.`
                  )
                : `A bowel movement is already logged for ${dayString(day)}, so it was not marked.`;
            }

            case 'list_bowel_movements': {
              const earliest = addDays(input.to, 1 - MAX_HISTORY_DAYS);
              const from =
                daysBetween(input.from, input.to) >= MAX_HISTORY_DAYS
                  ? earliest
                  : input.from;
              const history = await bowelTrackingService.getHistory(
                userId,
                userId,
                from,
                input.to
              );
              const { summary } = history;
              const totals = `${summary.movements} movement(s) over ${summary.logged_days} logged day(s), ${summary.no_movement_days} marked with none. Hard (1-2): ${summary.consistency.hard}, typical (3-4): ${summary.consistency.typical}, loose (5-7): ${summary.consistency.loose}. Days with nothing logged are unknown, not zero.`;
              if (history.entries.length === 0) return totals;
              return `${totals}\n${formatList(
                history.entries.slice(0, 30),
                `Bowel movements from ${from} to ${input.to}, latest first`,
                (m) =>
                  `• ${dayString(m.entry_date)}: ${m.bristol_type ? `type ${m.bristol_type}` : 'type not noted'}${m.blood ? ', blood' : ''}${m.colour ? `, ${m.colour}` : ''} [ID: ${m.id}]`
              )}`;
            }

            default: {
              const actionName =
                (input as { action?: string }).action ?? 'unknown';
              return ERRORS.INVALID_ACTION(actionName, VALID_ACTIONS);
            }
          }
        } catch (error) {
          log(
            'error',
            `sparky_manage_symptoms failed for user ${userId}`,
            error
          );
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
