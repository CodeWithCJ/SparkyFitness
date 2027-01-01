import { useEffect, useRef } from 'react';
import { useBodyMapSvgQuery } from '@/hooks/Exercises/useExercises';
import { svgClassToMuscleKey, type BodyFigure } from '@workspace/shared';
import './MuscleBodyFigure.css';

interface MuscleBodyFigureProps {
  figure: BodyFigure;
  /**
   * The CSS class that tints a region and its accessible name. Keep it stable
   * (`useCallback`): the figure is redrawn when it changes.
   */
  describeMuscle: (key: string) => { className: string; label: string };
  pickedKey: string | null;
  onPick: (update: (current: string | null) => string | null) => void;
}

/** Front and back body figure whose muscle regions are tinted and pickable. */
export const MuscleBodyFigure = ({
  figure,
  describeMuscle,
  pickedKey,
  onPick,
}: MuscleBodyFigureProps) => {
  const svgContainerRef = useRef<HTMLDivElement>(null);
  const { data: svgContent } = useBodyMapSvgQuery(figure);

  useEffect(() => {
    const container = svgContainerRef.current;
    if (!container) return;
    // While a newly picked figure loads, or if it fails, show nothing rather
    // than leave the previous figure under the new selection.
    if (!svgContent) {
      container.replaceChildren();
      return;
    }
    container.innerHTML = svgContent;

    const svgElement = container.querySelector('svg');
    if (!svgElement) return;

    svgElement.setAttribute('width', '100%');
    svgElement.style.maxWidth = '280px';
    svgElement.style.height = 'auto';

    const cleanups: (() => void)[] = [];

    svgElement.querySelectorAll('path[class]').forEach((path) => {
      const svgClassName = path.getAttribute('class') || '';
      const key = svgClassToMuscleKey(svgClassName);
      const { className, label } = describeMuscle(key);
      path.classList.add(className);
      path.setAttribute('data-muscle', key);
      path.setAttribute('role', 'button');
      path.setAttribute('tabindex', '0');
      path.setAttribute('aria-label', label);

      const pick = () => {
        onPick((current) => (current === key ? null : key));
      };
      const onKeyDown = (event: Event) => {
        const keyEvent = event as KeyboardEvent;
        if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return;
        keyEvent.preventDefault();
        pick();
      };
      path.addEventListener('click', pick);
      path.addEventListener('keydown', onKeyDown);
      cleanups.push(() => {
        path.removeEventListener('click', pick);
        path.removeEventListener('keydown', onKeyDown);
      });
    });

    svgElement.querySelectorAll('path[data-muscle="lats"]').forEach((path) => {
      svgElement.appendChild(path);
    });

    return () => {
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [svgContent, describeMuscle, onPick]);

  useEffect(() => {
    const container = svgContainerRef.current;
    if (!container) return;
    container.querySelectorAll('path[data-muscle]').forEach((path) => {
      const selected = path.getAttribute('data-muscle') === pickedKey;
      path.classList.toggle('is-selected', selected);
      path.classList.toggle('is-dimmed', pickedKey !== null && !selected);
      path.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }, [pickedKey, svgContent, describeMuscle]);

  return (
    <div
      ref={svgContainerRef}
      className="muscle-heatmap w-full flex justify-center overflow-hidden max-w-[280px]"
    />
  );
};
