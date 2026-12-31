import { z } from 'zod';
import {
  type CheckSpec,
  type FormCheckId,
  type FormReferenceInput,
  type ReferenceSource,
} from './types.ts';

const depthReferenceSchema = z.strictObject({
  usual: z.number().min(0).max(2),
  spread: z.number().min(0).max(2),
});

const angleReferenceSchema = z.strictObject({
  usual: z.number().min(-180).max(180),
  spread: z.number().min(0).max(180),
});

const checksReferenceSchema = z.strictObject({
  hands: angleReferenceSchema.optional(),
  shoulders: angleReferenceSchema.optional(),
  hips: angleReferenceSchema.optional(),
  knees: angleReferenceSchema.optional(),
  depth: depthReferenceSchema.optional(),
  lean: angleReferenceSchema.optional(),
  heels: angleReferenceSchema.optional(),
  straight: angleReferenceSchema.optional(),
  slowing: angleReferenceSchema.optional(),
});

export const formReferenceSchema = z.strictObject({
  version: z.literal(1),
  reps: z.number().int().min(1).max(1000),
  timing: z
    .strictObject({
      lowerMs: z.number().int().min(50).max(60_000),
      liftMs: z.number().int().min(50).max(60_000),
    })
    .nullable(),
  checks: checksReferenceSchema,
});

export type FormReference = z.infer<typeof formReferenceSchema>;

export interface ResolvedLimit {
  limit: number;
  usual: number | null;
  source: ReferenceSource;
}

const REFERENCE_PRIORITY: readonly FormReferenceInput['source'][] = [
  'guide',
  'library',
];

export function selectReference(
  references: readonly FormReferenceInput[] | undefined,
  firstReps: FormReference | null
): { source: ReferenceSource; value: FormReference | null } {
  if (references) {
    for (const source of REFERENCE_PRIORITY) {
      const found = references.find((ref) => ref.source === source);
      if (found) return { source, value: found.value };
    }
  }
  if (firstReps) return { source: 'first_reps', value: firstReps };
  return { source: 'none', value: null };
}

export function resolveCheckLimit(
  id: FormCheckId,
  spec: CheckSpec,
  reference: { source: ReferenceSource; value: FormReference | null },
  wideStance: boolean
): ResolvedLimit | null {
  if (id === 'slowing') {
    return spec.generalLimit !== null
      ? { limit: spec.generalLimit, usual: 1, source: 'none' }
      : null;
  }

  const refEntry = reference.value?.checks[id];
  if (refEntry !== undefined) {
    const band = Math.max(spec.tolerance, 3 * refEntry.spread);
    if (id === 'depth') {
      // Depth tolerance is 15% less than the usual depth.
      return {
        limit: refEntry.usual * (1 - spec.tolerance),
        usual: refEntry.usual,
        source: reference.source,
      };
    }
    let limit =
      spec.direction === 'high_off'
        ? refEntry.usual + band
        : refEntry.usual - band;
    if (reference.source === 'first_reps' && spec.generalLimit !== null) {
      limit =
        spec.direction === 'high_off'
          ? Math.min(limit, spec.generalLimit)
          : Math.max(limit, spec.generalLimit);
    }
    return { limit, usual: refEntry.usual, source: reference.source };
  }

  if (id === 'lean' && wideStance) {
    return null;
  }

  if (spec.generalLimit !== null) {
    return { limit: spec.generalLimit, usual: null, source: 'none' };
  }
  return null;
}

export function isValueOff(
  value: number,
  limit: number,
  direction: CheckSpec['direction']
): { off: boolean; amount: number } {
  if (direction === 'high_off') {
    const amount = value - limit;
    return { off: amount > 0, amount: Math.max(0, amount) };
  }
  const amount = limit - value;
  return { off: amount > 0, amount: Math.max(0, amount) };
}
