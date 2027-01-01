import { subscribeAccountChanged } from '../offline/events';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HEALTH_METRICS } from '../HealthMetrics';
import { loadImportMetricStates } from '../services/shared/importMetricStates';
import {
  writebackAccount,
  type WritebackAccount,
} from '../services/shared/writebackAccount';
import {
  runBackfill,
  type BackfillOutcome,
  type BackfillProgress,
} from '../services/backfillService';
import {
  loadBackfillCheckpoint,
  clearBackfillCheckpoint,
  type BackfillCheckpoint,
} from '../services/backfillCheckpoint';

export type BackfillRunnerStatus =
  'loading' | 'idle' | 'running' | 'interrupted' | 'done';

// The checkpoint is the source of truth for the resting state: every outcome
// that leaves a resumable checkpoint lands on 'interrupted', a done checkpoint
// on 'done', and everything else (no-history, cancelled-before-probes,
// server-changed to a config with no checkpoint) back on 'idle'.
const statusFromCheckpoint = (
  checkpoint: BackfillCheckpoint | null
): BackfillRunnerStatus => {
  if (checkpoint === null) return 'idle';
  return checkpoint.status === 'done' ? 'done' : 'interrupted';
};

const loadEnabledRecordTypes = async (
  owner: WritebackAccount
): Promise<Set<string>> => {
  const states = await loadImportMetricStates(owner);
  return new Set(
    HEALTH_METRICS.filter((metric) => states[metric.stateKey]).map(
      (metric) => metric.recordType
    )
  );
};

const recordTypeSetsDiffer = (
  frozen: Set<string>,
  current: Set<string>
): boolean =>
  frozen.size !== current.size ||
  [...frozen].some((recordType) => !current.has(recordType));

export interface BackfillRunner {
  status: BackfillRunnerStatus;
  progress: BackfillProgress | null;
  checkpoint: BackfillCheckpoint | null;
  lastOutcome: BackfillOutcome | 'clear-failed' | null;
  lastError?: string;
  /** The in-progress checkpoint's frozen metric set no longer matches current toggles. */
  frozenSelectionDiffers: boolean;
  preferencesUnavailable: boolean;
  noResumableMetrics: boolean;
  /** Metrics currently enabled for sync, deduped by record type to match what a
   *  fresh import would cover; null until loaded. */
  enabledMetricCount: number | null;
  /** Pace-based estimate from windows completed in this run; null until the
   *  first one completes. Older windows are sparser and faster, so it skews high. */
  estimatedMsRemaining: number | null;
  /** Starts a fresh run, or resumes an interrupted one from its checkpoint. */
  start: () => void;
  /** Stops at the next window boundary; the in-flight window finishes and is kept. */
  cancel: () => void;
  /** Returns to idle only after clearing the checkpoint. A failed reset
   *  leaves the saved progress available for another attempt. */
  startOver: () => void;
}

export const useBackfillRunner = (): BackfillRunner => {
  const [status, setStatus] = useState<BackfillRunnerStatus>('loading');
  const [progress, setProgress] = useState<BackfillProgress | null>(null);
  const [checkpoint, setCheckpoint] = useState<BackfillCheckpoint | null>(null);
  const [lastOutcome, setLastOutcome] =
    useState<BackfillRunner['lastOutcome']>(null);
  const [lastError, setLastError] = useState<string | undefined>(undefined);
  const [enabled, setEnabled] = useState<Set<string> | null>(null);
  const [estimatedMsRemaining, setEstimatedMsRemaining] = useState<
    number | null
  >(null);
  const cancelRef = useRef(false);
  const paceAnchorRef = useRef<{ time: number; importedDays: number } | null>(
    null
  );
  const runningRef = useRef(false);
  // Actions (including delayed confirmation callbacks) belong to the profile
  // whose progress was displayed when the action was offered.
  const [owner, setOwner] = useState<WritebackAccount | null>(null);
  const generation = useRef(0);
  const refreshFromCheckpoint = useCallback(
    async (token: number, runOwner?: WritebackAccount) => {
      // A completed run already verified this destination. Its checkpoint is
      // local and remains readable offline. Every mutation still re-verifies.
      const account = runOwner ?? (await writebackAccount());
      const loaded = account
        ? await loadBackfillCheckpoint(account.importKey(''))
        : null;
      const current = account
        ? await loadEnabledRecordTypes(account).catch(() => null)
        : null;
      if (generation.current !== token) return;
      // Discard local reads if the owner changed while they were in flight.
      if (!account?.current()) {
        if (!runOwner) {
          setStatus('idle');
          setLastOutcome('no-server');
        }
        return;
      }
      setOwner(account);
      setStatus(statusFromCheckpoint(loaded));
      setCheckpoint(loaded);
      setEnabled(current);
    },
    []
  );

  const reload = useCallback(() => {
    cancelRef.current = true;
    runningRef.current = false;
    setOwner(null);
    setStatus('loading');
    setCheckpoint(null);
    setProgress(null);
    setEstimatedMsRemaining(null);
    setLastOutcome(null);
    setLastError(undefined);
    setEnabled(null);
    void refreshFromCheckpoint(++generation.current);
  }, [refreshFromCheckpoint]);

  useEffect(() => {
    const invalidate = () => ++generation.current;
    const unsubscribe = subscribeAccountChanged(reload);
    void refreshFromCheckpoint(invalidate());
    return () => {
      unsubscribe();
      invalidate();
      cancelRef.current = true;
    };
  }, [refreshFromCheckpoint, reload]);

  const finishAction = useCallback(
    (token: number, account: WritebackAccount) => {
      // An account change already triggered a reload. A failed credential
      // save can invalidate the account without that event, so reload here.
      if (generation.current !== token) return;
      if (account.current()) runningRef.current = false;
      else reload();
    },
    [reload]
  );

  const start = useCallback(() => {
    if (runningRef.current) return;
    if (!owner?.current() || !enabled) {
      reload();
      return;
    }
    const token = generation.current;
    runningRef.current = true;
    cancelRef.current = false;
    setStatus('running');
    setProgress(null);
    setLastOutcome(null);
    setLastError(undefined);
    setEstimatedMsRemaining(null);
    paceAnchorRef.current = null;

    void (async () => {
      const result = await runBackfill({
        expectedScope: owner.importKey(''),
        shouldCancel: () =>
          cancelRef.current || generation.current !== token || !owner.current(),
        onProgress: (update) => {
          if (generation.current !== token || !owner.current()) return;
          setProgress(update);
          if (update.phase !== 'importing') return;
          // Pace is anchored at this run's first importing emission (nonzero
          // importedDays on a resume), so prior sessions never dilute the rate.
          const now = Date.now();
          const anchor = paceAnchorRef.current;
          if (anchor === null) {
            paceAnchorRef.current = {
              time: now,
              importedDays: update.importedDays,
            };
          } else if (
            update.importedDays > anchor.importedDays &&
            now > anchor.time
          ) {
            const msPerDay =
              (now - anchor.time) / (update.importedDays - anchor.importedDays);
            setEstimatedMsRemaining(
              (update.totalDays - update.importedDays) * msPerDay
            );
          }
        },
      });
      if (generation.current !== token) return;
      setLastOutcome(result.outcome);
      setLastError(result.error);
      // A current owner can still resume from the local checkpoint offline.
      if (owner.current()) await refreshFromCheckpoint(token, owner);
      finishAction(token, owner);
    })();
  }, [refreshFromCheckpoint, owner, enabled, reload, finishAction]);

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  const startOver = useCallback(() => {
    if (runningRef.current) return;
    if (!owner?.current()) {
      // Never carry a request to clear progress over to a refreshed profile.
      reload();
      return;
    }
    const token = generation.current;
    runningRef.current = true;
    void (async () => {
      try {
        const verified = await writebackAccount();
        const scope = owner.importKey('');
        if (generation.current !== token || !owner.current()) return;
        if (!verified?.current() || verified.importKey('') !== scope) {
          setLastOutcome(verified ? 'server-changed' : 'no-server');
          return;
        }
        const cleared = await clearBackfillCheckpoint(scope);
        if (generation.current !== token || !owner.current()) return;
        if (!cleared) {
          setLastOutcome('clear-failed');
          setLastError(undefined);
          return;
        }
        setCheckpoint(null);
        setProgress(null);
        setLastOutcome(null);
        setLastError(undefined);
        setEstimatedMsRemaining(null);
        setStatus('idle');
      } finally {
        finishAction(token, owner);
      }
    })();
  }, [owner, reload, finishAction]);

  const frozen =
    checkpoint?.status === 'in-progress' ? checkpoint.enabledRecordTypes : null;
  return {
    status,
    progress,
    checkpoint,
    lastOutcome,
    lastError,
    frozenSelectionDiffers: !!(
      frozen &&
      enabled &&
      recordTypeSetsDiffer(new Set(frozen), enabled)
    ),
    preferencesUnavailable: !!owner && enabled === null,
    noResumableMetrics: !!(
      frozen &&
      enabled &&
      !frozen.some((type) => enabled.has(type))
    ),
    enabledMetricCount: enabled?.size ?? null,
    estimatedMsRemaining,
    start,
    cancel,
    startOver,
  };
};
