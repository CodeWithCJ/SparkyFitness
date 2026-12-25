import { useTranslation } from 'react-i18next';

/**
 * The shape of a shared route, drawn without map tiles so showing a post asks
 * no outside service about the place.
 */
export const RouteDrawing = ({
  route,
}: {
  route: { lat: number; lon: number }[];
}) => {
  const { t } = useTranslation();
  if (route.length < 2) return null;
  // Longitude shrinks with latitude; without this a route looks stretched.
  const squeeze = Math.cos((route[0]!.lat * Math.PI) / 180);
  const points = route.map((p) => [p.lon * squeeze, -p.lat] as const);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX || 1e-6;
  const height = Math.max(...ys) - minY || 1e-6;
  const scale = Math.min(560 / width, 180 / height);
  const path = points
    .map(
      ([x, y], i) =>
        `${i ? 'L' : 'M'}${((x - minX) * scale + (600 - width * scale) / 2).toFixed(1)} ${((y - minY) * scale + (220 - height * scale) / 2).toFixed(1)}`
    )
    .join(' ');
  return (
    <svg
      viewBox="0 0 600 220"
      role="img"
      aria-label={t('social.card.route', 'Route')}
      className="h-auto w-full rounded-lg bg-background text-primary"
    >
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
