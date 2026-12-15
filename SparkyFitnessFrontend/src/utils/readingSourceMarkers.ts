import { prettifySource } from '@/utils/sourceLabels';

/** Marker shapes in the order sources receive them; later sources share the last. */
export const SOURCE_MARKER_SHAPES = [
  'circle',
  'triangle',
  'square',
  'diamond',
  'plus',
] as const;

export type SourceMarkerShape = (typeof SOURCE_MARKER_SHAPES)[number];

/**
 * Above this many drawn readings a chart gets no source markers: years of
 * daily readings would turn them into a smear that hides the line.
 */
export const MAX_SOURCE_MARKER_READINGS = 150;

/** Marker width and height in pixels. */
export const SOURCE_MARKER_SIZE = 10;

export interface ReadingSource {
  name: string;
  shape: SourceMarkerShape;
}

interface SourcedReading {
  value?: number | null;
  source?: string | null;
}

/** Display name of a stored source tag, or null when the reading has none. */
export const readingSourceName = (source?: string | null): string | null =>
  source && source.trim() ? prettifySource(source) : null;

const isDrawn = (reading: SourcedReading) =>
  typeof reading.value === 'number' && Number.isFinite(reading.value);

/**
 * Which sources a chart's drawn readings come from, and whether each reading
 * gets a marker. Sources are named by display name, ordered alphabetically and
 * given shapes in that order, so a source keeps its shape however many
 * readings it has. Markers are drawn only for two or more sources and at most
 * `MAX_SOURCE_MARKER_READINGS` drawn readings.
 */
export function sourceMarkerPlan(readings: readonly SourcedReading[]): {
  sources: ReadingSource[];
  showMarkers: boolean;
} {
  const drawn = readings.filter(isDrawn);
  const names = new Set<string>();
  for (const reading of drawn) {
    const name = readingSourceName(reading.source);
    if (name) names.add(name);
  }
  const sources = [...names]
    .sort((a, b) => a.localeCompare(b, 'en'))
    .map((name, index) => ({
      name,
      shape:
        SOURCE_MARKER_SHAPES[Math.min(index, SOURCE_MARKER_SHAPES.length - 1)]!,
    }));
  return {
    sources,
    showMarkers:
      sources.length >= 2 && drawn.length <= MAX_SOURCE_MARKER_READINGS,
  };
}

const round = (n: number) => Math.round(n * 100) / 100;

const polygon = (points: ReadonlyArray<readonly [number, number]>) =>
  points
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${round(x)} ${round(y)}`)
    .join(' ') + ' Z';

/**
 * SVG path for a marker centred on (cx, cy), `size` pixels across. Angular
 * shapes are drawn slightly larger than the circle so they look the same size.
 */
export function sourceMarkerPath(
  shape: SourceMarkerShape,
  cx: number,
  cy: number,
  size: number = SOURCE_MARKER_SIZE
): string {
  const r = size / 2;
  switch (shape) {
    case 'circle':
      return `M${round(cx - r)} ${round(cy)} a${r} ${r} 0 1 0 ${size} 0 a${r} ${r} 0 1 0 ${-size} 0 Z`;
    case 'diamond': {
      const d = r * 1.25;
      return polygon([
        [cx, cy - d],
        [cx + d, cy],
        [cx, cy + d],
        [cx - d, cy],
      ]);
    }
    case 'triangle': {
      const t = r * 1.3;
      return polygon([
        [cx, cy - t],
        [cx + t * 0.866, cy + t / 2],
        [cx - t * 0.866, cy + t / 2],
      ]);
    }
    case 'square': {
      const s = r * 0.9;
      return polygon([
        [cx - s, cy - s],
        [cx + s, cy - s],
        [cx + s, cy + s],
        [cx - s, cy + s],
      ]);
    }
    case 'plus': {
      const a = r * 1.15;
      const w = r * 0.4;
      return polygon([
        [cx - w, cy - a],
        [cx + w, cy - a],
        [cx + w, cy - w],
        [cx + a, cy - w],
        [cx + a, cy + w],
        [cx + w, cy + w],
        [cx + w, cy + a],
        [cx - w, cy + a],
        [cx - w, cy + w],
        [cx - a, cy + w],
        [cx - a, cy - w],
        [cx - w, cy - w],
      ]);
    }
  }
}
