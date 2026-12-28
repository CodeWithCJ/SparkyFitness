import type { Season } from '@workspace/shared';

/** Our own drawings: a six-arm snowflake and a four-point sparkle. */
export function SeasonalShape({
  season,
  size,
}: {
  season: Season;
  size: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {season === 'christmas' ? (
        <path
          d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 3.5l3 2.5 3-2.5M9 20.5l3-2.5 3 2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M12 1c1 6.6 4.4 10 11 11-6.6 1-10 4.4-11 11-1-6.6-4.4-10-11-11 6.6-1 10-4.4 11-11Z"
          fill="currentColor"
        />
      )}
    </svg>
  );
}
