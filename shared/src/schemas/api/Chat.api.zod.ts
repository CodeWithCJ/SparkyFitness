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
