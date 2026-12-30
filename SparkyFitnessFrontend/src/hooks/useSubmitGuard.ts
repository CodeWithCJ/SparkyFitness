import { useCallback, useRef, useState } from 'react';

/**
 * Runs one save at a time for a form: a call while one is still running is
 * ignored, and `isSubmitting` stays true until it settles, so the form can
 * disable its button. The ref blocks a second click before the state change
 * has rendered.
 */
export function useSubmitGuard() {
  const running = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const run = useCallback(async (save: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setIsSubmitting(true);
    try {
      await save();
    } finally {
      running.current = false;
      setIsSubmitting(false);
    }
  }, []);
  return { isSubmitting, run };
}
