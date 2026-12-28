import type { CSSProperties } from 'react';
import {
  SEASONAL_PARTICLES,
  SEASONAL_PARTICLES_NARROW,
  type Season,
} from '@workspace/shared';
import { SeasonalShape } from './SeasonalShapes';

const SIZES = [13, 19, 26] as const;

/** Snow or sparkles falling over the page. It never takes a click. */
export function SeasonalParticles({
  season,
  onDark,
}: {
  season: Season;
  /** Over the navy splash, whatever the theme. */
  onDark: boolean;
}) {
  return (
    <div
      className={`pointer-events-none fixed inset-0 z-40 overflow-hidden ${
        season === 'christmas'
          ? onDark
            ? 'text-white'
            : 'text-sky-500 dark:text-white'
          : onDark
            ? 'text-amber-300'
            : 'text-amber-500 dark:text-amber-300'
      }`}
      aria-hidden="true"
      data-testid="seasonal-particles"
    >
      {SEASONAL_PARTICLES.map((particle, index) => (
        <div
          key={index}
          className={`absolute top-0 ${
            index >= SEASONAL_PARTICLES_NARROW ? 'hidden md:block' : ''
          }`}
          style={{
            left: `${particle.x}%`,
            opacity: particle.opacity,
            animation: `season-fall ${particle.fallSeconds}s linear infinite`,
            animationDelay: `-${particle.offset * particle.fallSeconds}s`,
          }}
        >
          <div
            style={
              {
                '--sway': `${particle.sway}px`,
                animation: `season-sway ${particle.fallSeconds / 4}s ease-in-out infinite alternate`,
              } as CSSProperties
            }
          >
            <SeasonalShape season={season} size={SIZES[particle.size]} />
          </div>
        </div>
      ))}
    </div>
  );
}
