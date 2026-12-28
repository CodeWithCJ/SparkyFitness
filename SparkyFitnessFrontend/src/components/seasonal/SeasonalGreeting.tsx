import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

const GREETING_MS = 4000;

/** The splash on the first visit of the day; a click or four seconds ends it. */
export function SeasonalGreeting({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();

  useEffect(() => {
    const timer = window.setTimeout(onDone, GREETING_MS);
    return () => window.clearTimeout(timer);
  }, [onDone]);

  return (
    <button
      type="button"
      onClick={onDone}
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#003b85] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500"
    >
      <img
        src="/images/holiday-greeting.jpg"
        alt={t(
          'seasonal.posterLabel',
          'Merry Christmas and Happy New Year from SparkyFitness'
        )}
        className="h-full w-full object-contain [@media(max-aspect-ratio:13/20)]:object-cover"
      />
    </button>
  );
}
