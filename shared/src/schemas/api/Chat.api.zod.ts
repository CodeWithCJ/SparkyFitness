import { z } from 'zod';
import {
  addDays,
  instantToDay,
  isDayString,
  isValidTimeZone,
  localDateToDay,
  todayInZone,
} from '../../utils/timezone.ts';

export const chatApprovalCapabilitySchema = z.object({
  approvals: z.boolean().optional().default(false),
});

export const chatOutsideSourceSchema = z.object({
  servers: z.array(z.string()),
  toolServers: z.record(z.string(), z.string()),
  toolServerIds: z.record(z.string(), z.string()).optional(),
  toolTitles: z.record(z.string(), z.string()).default({}),
  approvalSummaries: z
    .record(
      z.string(),
      z.object({ text: z.string(), kind: z.enum(['delete', 'change']) })
    )
    .default({}),
  approvalSources: z.record(z.string(), z.array(z.string())),
});

export type ChatOutsideSource = z.infer<typeof chatOutsideSourceSchema>;

export function readChatOutsideSource(metadata: unknown): ChatOutsideSource {
  const wrapper = z
    .object({ custom: z.object({ outsideSource: chatOutsideSourceSchema }) })
    .safeParse(metadata);
  return wrapper.success
    ? wrapper.data.custom.outsideSource
    : {
        servers: [],
        toolServers: {},
        toolTitles: {},
        approvalSummaries: {},
        approvalSources: {},
      };
}

function parseChatTimestamp(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/**
 * The conversation an approval was asked in, when the last message is one
 * loaded from history. Each device has conversation IDs of its own, and the
 * server takes an answer only under the one that asked.
 */
export function askedInConversation(
  messages: readonly { role: string; metadata?: unknown }[]
): string | undefined {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return undefined;
  const { metadata } = last;
  const id: unknown =
    metadata && typeof metadata === 'object'
      ? Reflect.get(metadata, 'chat_conversation_id')
      : undefined;
  return typeof id === 'string' ? id : undefined;
}

export function savedChatMessageMetadata(
  metadata: unknown,
  id: string,
  createdAt?: string | Date | null
) {
  const record = metadata && typeof metadata === 'object' ? metadata : {};
  const custom =
    'custom' in record && record.custom && typeof record.custom === 'object'
      ? record.custom
      : {};
  const timestampField =
    createdAt !== undefined
      ? { createdAt: parseChatTimestamp(createdAt)?.toISOString() ?? null }
      : {};
  return {
    ...record,
    custom: { ...custom, ...timestampField, savedMessageId: id },
  };
}

/**
 * Resolves a thread message's creation instant.
 *
 * Persisted history rows carry `metadata.custom.createdAt` (an ISO string, or
 * `null` when the stored row had no valid timestamp) so we never mistake
 * assistant-ui's render-time `createdAtCache` Date for a historical timestamp.
 * Live messages sent or streamed in the current session omit that custom key
 * and fall back to `message.createdAt`.
 */
export function readChatMessageCreatedAt(
  message:
    | {
        createdAt?: Date | string | null;
        metadata?: unknown;
      }
    | null
    | undefined
): Date | null {
  if (!message) return null;
  const custom =
    message.metadata &&
    typeof message.metadata === 'object' &&
    'custom' in message.metadata &&
    message.metadata.custom &&
    typeof message.metadata.custom === 'object'
      ? (message.metadata.custom as Record<string, unknown>)
      : null;
  if (custom && Object.prototype.hasOwnProperty.call(custom, 'createdAt')) {
    return parseChatTimestamp(custom['createdAt']);
  }
  return parseChatTimestamp(message.createdAt);
}

export type ChatMessageTimestampBucket = {
  kind: 'today' | 'yesterday' | 'sameYear' | 'otherYear';
  /** Calendar day (`YYYY-MM-DD`) in the resolved time zone. */
  day: string;
};

/**
 * Classifies a message timestamp's calendar day relative to `today` in the
 * given IANA time zone (or the local zone when omitted/invalid).
 */
export function chatMessageTimestampBucket(
  date: Date,
  today: string,
  timeZone?: string
): ChatMessageTimestampBucket | null {
  if (Number.isNaN(date.getTime())) return null;
  const validZone = timeZone && isValidTimeZone(timeZone) ? timeZone : null;
  const day = validZone ? instantToDay(date, validZone) : localDateToDay(date);
  const referenceToday = isDayString(today)
    ? today
    : validZone
      ? todayInZone(validZone)
      : localDateToDay(new Date());
  if (day === referenceToday) return { kind: 'today', day };
  if (day === addDays(referenceToday, -1)) return { kind: 'yesterday', day };
  if (day.slice(0, 4) === referenceToday.slice(0, 4)) {
    return { kind: 'sameYear', day };
  }
  return { kind: 'otherYear', day };
}

/**
 * Formats a `YYYY-MM-DD` calendar day in the given locale at UTC noon so the
 * displayed date never shifts across host time zones.
 */
export function formatChatCalendarDay(
  day: string,
  locale: string,
  includeYear: boolean
): string {
  const [year = 1970, month = 1, date = 1] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date, 12)).toLocaleDateString(
    locale,
    {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    }
  );
}

export interface ChatTimestampLabels {
  today: (time: string) => string;
  yesterday: (time: string) => string;
  date: (date: string, time: string) => string;
}

export interface FormattedChatTimestampParts {
  label: string;
  fullTitle: string;
  iso: string;
}

/**
 * Resolves the calendar day bucket, formatted display label, full-date title,
 * and ISO timestamp for a chat or coach message. Each client supplies only its
 * clock formatter and translated label templates.
 */
export function formatChatTimestampParts(
  date: Date,
  options: {
    today?: string;
    locale: string;
    timeZone?: string;
    formatTime: (date: Date, validTimeZone?: string) => string;
    labels: ChatTimestampLabels;
  }
): FormattedChatTimestampParts | null {
  const validZone =
    options.timeZone && isValidTimeZone(options.timeZone)
      ? options.timeZone
      : undefined;
  const today =
    options.today ??
    (validZone ? todayInZone(validZone) : localDateToDay(new Date()));
  const bucket = chatMessageTimestampBucket(date, today, validZone);
  if (!bucket) return null;

  const time = options.formatTime(date, validZone);
  const fullDate = formatChatCalendarDay(bucket.day, options.locale, true);
  const fullTitle = options.labels.date(fullDate, time);

  let label: string;
  if (bucket.kind === 'today') {
    label = options.labels.today(time);
  } else if (bucket.kind === 'yesterday') {
    label = options.labels.yesterday(time);
  } else if (bucket.kind === 'otherYear') {
    label = fullTitle;
  } else {
    const shortDate = formatChatCalendarDay(bucket.day, options.locale, false);
    label = options.labels.date(shortDate, time);
  }

  return {
    label,
    fullTitle,
    iso: date.toISOString(),
  };
}

export function chatApprovalResponsesReady({
  messages,
}: {
  messages: readonly {
    role: string;
    parts: readonly { type: string; state?: string; preliminary?: boolean }[];
  }[];
}): boolean {
  const message = messages.at(-1);
  if (!message || message.role !== 'assistant') return false;
  if (message.parts.some((part) => part.state === 'approval-requested'))
    return false;
  const stepStart = message.parts
    .map((part) => part.type)
    .lastIndexOf('step-start');
  const tools = message.parts
    .slice(stepStart + 1)
    .filter(
      (part) => part.type.startsWith('tool-') || part.type === 'dynamic-tool'
    );
  return (
    tools.some((part) => part.state === 'approval-responded') &&
    tools.every(
      (part) =>
        (part.state === 'output-available' && part.preliminary !== true) ||
        part.state === 'output-error' ||
        part.state === 'output-denied' ||
        part.state === 'approval-responded'
    )
  );
}
