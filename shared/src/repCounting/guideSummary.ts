import type { CameraGuide } from './guide.ts';
import type { FormCheckId } from './form/types.ts';

export interface CameraGuideSummaryFacts {
  repsTaught: number;
  updatedAt: string;
  bendRangeDeg: number;
  paceSec: number | null;
  hasForm: boolean;
  depth: { usualPct: number; variedPct: number } | null;
  formPace: { lowerSec: number; liftSec: number } | null;
  lean: { usualDeg: number; variedDeg: number } | null;
  heels: { usualDeg: number; variedDeg: number } | null;
  straight: { usualDeg: number; variedDeg: number } | null;
}

function readCheck(
  checks: Partial<Record<FormCheckId, { usual: number; spread: number }>>,
  id: FormCheckId
): { usual: number; spread: number } | null {
  const val = checks[id];
  return val ? { usual: val.usual, spread: val.spread } : null;
}

/**
 * Extracts plain numeric facts from a camera movement guide for UI formatting
 * in both mobile and web without duplicating calculations.
 */
export function summarizeCameraGuide(
  guide: CameraGuide,
  repsTaught: number,
  updatedAt: string
): CameraGuideSummaryFacts {
  const bendRangeDeg = guide.range
    ? Math.max(0, Math.round(guide.range.high - guide.range.low))
    : 0;
  const paceSec =
    typeof guide.repMs === 'number' && guide.repMs > 0
      ? Math.round((guide.repMs / 1000) * 10) / 10
      : null;
  const form = guide.form;
  if (!form) {
    return {
      repsTaught,
      updatedAt,
      bendRangeDeg,
      paceSec,
      hasForm: false,
      depth: null,
      formPace: null,
      lean: null,
      heels: null,
      straight: null,
    };
  }

  const d = readCheck(form.checks, 'depth');
  const l = readCheck(form.checks, 'lean');
  const h = readCheck(form.checks, 'heels');
  const s = readCheck(form.checks, 'straight');

  return {
    repsTaught,
    updatedAt,
    bendRangeDeg,
    paceSec: form.timing === null ? null : paceSec,
    hasForm: true,
    depth: d
      ? {
          usualPct: Math.round(d.usual * 100),
          variedPct: Math.round(d.spread * 100),
        }
      : null,
    formPace: form.timing
      ? {
          lowerSec: Math.round((form.timing.lowerMs / 1000) * 10) / 10,
          liftSec: Math.round((form.timing.liftMs / 1000) * 10) / 10,
        }
      : null,
    lean: l
      ? { usualDeg: Math.round(l.usual), variedDeg: Math.round(l.spread) }
      : null,
    heels: h
      ? { usualDeg: Math.round(h.usual), variedDeg: Math.round(h.spread) }
      : null,
    straight: s
      ? { usualDeg: Math.round(s.usual), variedDeg: Math.round(s.spread) }
      : null,
  };
}
