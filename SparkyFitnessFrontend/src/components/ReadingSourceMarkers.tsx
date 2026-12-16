import { useTranslation } from 'react-i18next';
import {
  readingSourceName,
  sourceMarkerPath,
  SOURCE_MARKER_SIZE,
  type ReadingSource,
  type SourceMarkerShape,
} from '@/utils/readingSourceMarkers';

/**
 * One reading's source marker, for a `Line`'s `dot` render prop. A reading
 * without a known source, or without a position, draws nothing.
 */
export function ReadingSourceDot({
  cx,
  cy,
  source,
  shapes,
  color,
}: {
  cx?: number;
  cy?: number;
  source?: string | null;
  shapes: ReadonlyMap<string, SourceMarkerShape>;
  color: string;
}) {
  const name = readingSourceName(source);
  const shape = name ? shapes.get(name) : undefined;
  if (!shape || typeof cx !== 'number' || typeof cy !== 'number') {
    return <g />;
  }
  return (
    <path
      d={sourceMarkerPath(shape, cx, cy)}
      fill={color}
      stroke="hsl(var(--card))"
      strokeWidth={1.5}
      aria-hidden="true"
      pointerEvents="none"
      data-source-shape={shape}
    />
  );
}

/**
 * Names the sources a chart's readings come from. With markers drawn, each
 * name carries its marker's shape; otherwise the names are listed plainly.
 */
export function ReadingSourceLegend({
  sources,
  showShapes,
  color,
}: {
  sources: readonly ReadingSource[];
  showShapes: boolean;
  color: string;
}) {
  const { t } = useTranslation();
  const glyph = SOURCE_MARKER_SIZE + 4;
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      data-testid="reading-source-legend"
    >
      <span>{t('reports.sourceMarkers.legend', 'Sources:')}</span>
      {showShapes
        ? sources.map(({ name, shape }) => (
            <span key={name} className="inline-flex items-center gap-1">
              <svg
                width={glyph}
                height={glyph}
                viewBox={`0 0 ${glyph} ${glyph}`}
                aria-hidden="true"
                data-source-shape={shape}
              >
                <path
                  d={sourceMarkerPath(shape, glyph / 2, glyph / 2)}
                  fill={color}
                />
              </svg>
              {name}
            </span>
          ))
        : sources.map(({ name }) => name).join(', ')}
    </div>
  );
}
