import type { CSSProperties } from 'react';
import {
  SEASONAL_FIREWORK_SPARKS,
  SEASONAL_FIREWORKS,
} from '@workspace/shared';

/** New Year bursts. They never take a click. */
export function SeasonalFireworks() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
      aria-hidden="true"
      data-testid="seasonal-fireworks"
    >
      {SEASONAL_FIREWORKS.map((firework, index) => (
        <div
          key={index}
          className="absolute"
          style={{ left: `${firework.x}%`, top: `${firework.y}%` }}
        >
          {Array.from({ length: SEASONAL_FIREWORK_SPARKS }, (_, spark) => {
            const angle = (spark / SEASONAL_FIREWORK_SPARKS) * Math.PI * 2;
            return (
              <span
                key={spark}
                className="absolute h-1.5 w-1.5 rounded-full opacity-0"
                style={
                  {
                    backgroundColor: firework.color,
                    '--dx': `${Math.cos(angle) * firework.radius}px`,
                    '--dy': `${Math.sin(angle) * firework.radius}px`,
                    animation: `season-burst ${firework.periodSeconds}s ease-out ${firework.delaySeconds}s infinite`,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
