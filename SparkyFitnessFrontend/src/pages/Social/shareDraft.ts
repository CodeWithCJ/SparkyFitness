import type { SocialAttachmentRequest } from '@workspace/shared';

/** A diary entry chosen for a post: what to send, and its name to show. */
export interface SharedEntry {
  request: SocialAttachmentRequest;
  label: string;
}

const KINDS = ['food', 'meal', 'workout', 'session', 'day', 'award'] as const;
type ShareKind = (typeof KINDS)[number];

/** The link "Share to Social" in the diary points at. */
export const shareLink = (kind: ShareKind, id: string, label: string) =>
  `/social?${new URLSearchParams({ share: kind, id, label })}`;

export function entryFor(
  kind: string | null,
  id: string | null,
  label: string
): SharedEntry | null {
  if (!id || !(KINDS as readonly string[]).includes(kind ?? '')) return null;
  if (kind === 'award') {
    // `badge:tier`, where an event badge's own id has a colon too, or `level`.
    const [, badge, tier] = /^(.+):(\d)$/.exec(id) ?? [];
    if (!badge && id !== 'level') return null;
    return {
      request: badge
        ? { kind: 'award', badge, tier: Number(tier) }
        : { kind: 'award' },
      label,
    };
  }
  const request: SocialAttachmentRequest =
    kind === 'day'
      ? { kind: 'day', date: id }
      : kind === 'food'
        ? { kind: 'food', food_entry_id: id }
        : kind === 'meal'
          ? { kind: 'meal', food_entry_meal_id: id }
          : kind === 'session'
            ? { kind: 'workout', exercise_preset_entry_id: id }
            : { kind: 'workout', exercise_entry_id: id };
  return { request, label };
}
