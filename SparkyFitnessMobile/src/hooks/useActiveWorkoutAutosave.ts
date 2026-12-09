import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type {
  PresetSessionExerciseRequest,
  PresetSessionResponse,
} from '@workspace/shared';
import {
  createWorkout,
  getWorkout,
  updateWorkout,
} from '../services/api/exerciseApi';
import { ApiError } from '../services/api/errors';
import { syncExerciseSessionInCache } from './syncExerciseSessionInCache';
import { invalidateExerciseCache } from './invalidateExerciseCache';
import {
  buildActiveWorkoutCreateBody,
  buildActiveWorkoutUpdateBody,
} from '../utils/activeWorkoutPayload';
import { serverMayBeDown } from '../utils/serverErrors';
import { serverSessionMatchesSent } from '../offline/sessionsEqual';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import { addLog } from '../services/LogService';
import { normalizeDate } from '../utils/dateUtils';
import { runAfterKeyboardSettles } from '../utils/keyboardFocus';

export const AUTOSAVE_DEBOUNCE_MS = 1500;

export type ActiveWorkoutSaveOutcome = 'clean' | 'saved' | 'failed';

/** The latest save; each save waits for it so two never overlap. */
let saveQueue: Promise<unknown> = Promise.resolve();

/**
 * A save response held back because it landed while a set was being edited.
 * Adopting it swaps in the server's copy of the session, which re-renders
 * every card under the open keyboard. It carries the ids the server assigned,
 * so it is adopted before any later save builds its payload, and otherwise
 * once editing ends or the app leaves the foreground (see
 * `useActiveWorkoutAutosave`): it lives only in memory, and an app killed in
 * the background must come back with those ids in the persisted store.
 *
 * A single slot is only safe because `saveNow` adopts it before every save
 * and saves are serialized through `saveQueue`, so a second response can
 * never land while one is still held.
 */
/**
 * The exercises of the last save sent for the live session, whatever came of
 * it. Compared with the server's copy when a save is refused as "changed
 * elsewhere", to recognise this phone's own save whose answer was lost.
 */
let lastSentExercises: PresetSessionExerciseRequest[] | null = null;

let heldResponse: {
  result: PresetSessionResponse;
  sentRevision: number;
  sentEntryIds: string[];
  sentSetIds: string[][];
  sessionId: string;
  startedAt: number | null;
} | null = null;

/**
 * Fold a held response into the store. The store already drops a response for
 * another session, and keeps newer local edits (grafting only the ids) when
 * the revision moved on. A held response from an earlier live run of the same
 * session (discarded and started again) is dropped here: that store is still
 * dirty, so the next save resends everything it holds.
 */
function adoptHeldServerSession(): boolean {
  const held = heldResponse;
  if (held == null) return false;
  heldResponse = null;
  const state = useActiveWorkoutStore.getState();
  if (state.sessionId !== held.sessionId || state.startedAt !== held.startedAt)
    return false;
  state.applyServerSession(
    held.result,
    held.sentRevision,
    held.sentEntryIds,
    held.sentSetIds
  );
  return true;
}

/**
 * Whether the latest failed save failed only because the server could not be
 * reached. The workout is then safe on this phone and goes up later, which is
 * not something to alarm the person about.
 */
let lastFailureWasServerAway = false;

/**
 * One-shot save of the live session's unsaved edits. Shared by the autosave
 * hook and by callers that must flush without the hook mounted (the HUD's
 * workout-complete dismiss paths after a cold start, the watch bridge's
 * per-set flush).
 *
 * Saves run one at a time across all callers. Two in flight would each send
 * the same new sets without ids; the later request replaces the rows the
 * earlier one inserted, and if the earlier response lands last it hands the
 * store set ids that no longer exist, so every later save is rejected with
 * "Set does not belong to this exercise entry". A queued save re-reads the
 * store when its turn comes, so it sends the ids the previous response
 * assigned (or finds nothing left to save).
 */
export function saveActiveWorkoutSession(
  queryClient: QueryClient,
  options?: {
    /**
     * Read when the response lands: true holds it back instead of adopting
     * it (the screen, while a set is being edited).
     */
    holdAdoption?: () => boolean;
  }
): Promise<ActiveWorkoutSaveOutcome> {
  const run = saveQueue.then(() => saveNow(queryClient, options?.holdAdoption));
  saveQueue = run.catch(() => undefined);
  return run;
}

/**
 * Runs a caller-supplied live workout save behind `saveQueue` after adopting
 * any held autosave response, so guarded watch saves cannot race with an
 * in-flight autosave and revert newer edits.
 */
export function runSerializedActiveWorkoutSave<T>(
  work: () => Promise<T>
): Promise<T> {
  const run = saveQueue.then(async () => {
    adoptHeldServerSession();
    // Clear any prior autosave's lost-answer echo snapshot so a queued
    // autosave running after a guarded 409 cannot auto-rebase over a remote
    // edit that changed fields outside `serverSessionMatchesSent`.
    lastSentExercises = null;
    return work();
  });
  saveQueue = run.catch(() => undefined);
  return run;
}

async function saveNow(
  queryClient: QueryClient,
  holdAdoption?: () => boolean,
  followUp = false
): Promise<ActiveWorkoutSaveOutcome> {
  // A held response carries the ids the server assigned to new sets; a payload
  // built without them would make the server insert those sets again.
  adoptHeldServerSession();
  const state = useActiveWorkoutStore.getState();
  if (
    !state.hasUnsavedChanges ||
    state.sessionId == null ||
    state.session == null
  ) {
    return 'clean';
  }
  if (state.session.exercises.length === 0) {
    // The update schema rejects an empty exercises array. Nothing sensible to
    // autosave — the user emptied the session; leave the server copy as is
    // rather than destructively deleting it from a background save.
    addLog(
      'Active workout autosave skipped: session has no exercises',
      'WARNING'
    );
    return 'clean';
  }

  const sentRevision = state.sessionRevision;
  // Entry-id order at send time: applyServerSession compares it against the
  // local session so a mid-flight reorder/delete can't be grafted positionally.
  const sentEntryIds = state.session.exercises.map((e) => e.id);
  // Set-id order at send time. A warm-up insert changes both the count and
  // the order, which a positional id graft would assign to the wrong sets.
  const sentSetIds = state.session.exercises.map((e) =>
    e.sets.map((s) => String(s.id))
  );
  // Captured before the request: the user may end or swap the session while
  // it is in flight, so the failure log must describe the session that was
  // being saved, not whatever the store holds at catch time.
  const sessionId = state.sessionId;
  const sessionSource = state.session.source ?? 'unknown';
  try {
    if (state.pendingCreate != null) {
      // The server does not have this session yet: create it, carrying the
      // session id this phone minted, so a repeat cannot make a second one.
      const createBody = buildActiveWorkoutCreateBody({
        ...state,
        session: state.session,
      });
      // Remembered so a discard knows the server may hold this session.
      useActiveWorkoutStore.setState({ createAttempted: true });
      await createWorkout(createBody!);
      if (
        useActiveWorkoutStore.getState().sessionId !== sessionId ||
        useActiveWorkoutStore.getState().startedAt !== state.startedAt
      ) {
        // The workout was ended or swapped while the create was in flight.
        return 'saved';
      }
      useActiveWorkoutStore.setState({ pendingCreate: null });
      // The create's answer is not taken as the current workout. An earlier
      // create may have reached the server with its answer lost, in which
      // case this one came back with that older stored copy, and sets logged
      // since would be rolled back on screen. The store is still dirty, so
      // an ordinary update follows at once: it sends the sets as they stand
      // and its answer brings the ids the server assigned.
      return saveNow(queryClient, holdAdoption);
    }

    const updateBody = buildActiveWorkoutUpdateBody({
      ...state,
      session: state.session,
    });
    let result: PresetSessionResponse;
    if (state.offlineBaseRevision == null) {
      result = await updateWorkout(sessionId, updateBody);
    } else {
      // First save after a stretch without the server: present the revision
      // last seen, so a change made elsewhere meanwhile is noticed.
      try {
        result = await updateWorkout(sessionId, {
          ...updateBody,
          revision: state.offlineBaseRevision,
        });
      } catch (error) {
        if (!(error instanceof ApiError) || error.statusCode !== 409) {
          throw error;
        }
        const serverCopy = await getWorkout(sessionId);
        if (
          lastSentExercises == null ||
          !serverSessionMatchesSent(serverCopy, lastSentExercises, updateBody)
        ) {
          // Changed somewhere else. Keep everything on the phone; the person
          // chooses which copy to keep when the workout is finished.
          throw error;
        }
        // The "change" is this phone's own earlier save whose answer was
        // lost. Nothing to ask about. The retry still presents the revision
        // just read, so a save from another device that lands before it is
        // refused again and kept for the person to decide.
        result = await updateWorkout(sessionId, {
          ...updateBody,
          ...(serverCopy.revision != null
            ? { revision: Number(serverCopy.revision) }
            : {}),
        });
      }
      useActiveWorkoutStore.setState({ offlineBaseRevision: null });
    }
    lastSentExercises = updateBody.exercises ?? null;
    let adopted = false;
    if (holdAdoption?.() === true) {
      heldResponse = {
        result,
        sentRevision,
        sentEntryIds,
        sentSetIds,
        sessionId,
        startedAt: state.startedAt,
      };
    } else {
      useActiveWorkoutStore
        .getState()
        .applyServerSession(result, sentRevision, sentEntryIds, sentSetIds);
      adopted = true;
    }
    syncExerciseSessionInCache(queryClient, result);
    lastFailureWasServerAway = false;
    const after = useActiveWorkoutStore.getState();
    if (
      adopted &&
      !followUp &&
      after.hasUnsavedChanges &&
      after.sessionId === sessionId &&
      after.sessionRevision === sentRevision
    ) {
      // Nothing changed meanwhile, yet the reply left the store dirty: it
      // showed the server stores set starts, and this save was built before
      // that was known (#2840). No edit will come to trigger the autosave,
      // so send them now, once.
      return saveNow(queryClient, holdAdoption, true);
    }
    return 'saved';
  } catch (error) {
    // Losing the server while changing a session it already has: remember
    // the revision last seen, to be presented once it is back.
    lastFailureWasServerAway = serverMayBeDown(error);
    if (serverMayBeDown(error)) {
      lastSentExercises =
        buildActiveWorkoutUpdateBody({
          ...state,
          session: state.session,
        }).exercises ?? null;
      const current = useActiveWorkoutStore.getState();
      if (
        current.sessionId === sessionId &&
        current.pendingCreate == null &&
        current.offlineBaseRevision == null &&
        current.session?.revision != null
      ) {
        useActiveWorkoutStore.setState({
          offlineBaseRevision: current.session.revision,
        });
      }
    }
    const errorMessage = error instanceof Error ? error.message : String(error);

    const statusCode = error instanceof ApiError ? error.statusCode : undefined;

    const responseBody = error instanceof ApiError ? error.body : undefined;

    addLog('Active workout autosave failed', 'ERROR', [
      `sessionId: ${sessionId}`,
      `session source: ${sessionSource}`,
      `status: ${statusCode ?? 'unknown'}`,
      `server response: ${responseBody ?? errorMessage}`,
    ]);
    return 'failed';
  }
}

/**
 * Flush-if-dirty used before `clearWorkout()` from outside the active-workout
 * screen. Returns false when unsaved changes could not be saved, so callers
 * can confirm before discarding them. Invalidates date-keyed caches on
 * success — clearing the workout is a flush point.
 */
export async function flushActiveWorkoutBeforeClear(
  queryClient: QueryClient
): Promise<boolean> {
  const entryDate =
    useActiveWorkoutStore.getState().session?.entry_date ?? null;
  const outcome = await saveActiveWorkoutSession(queryClient);
  if (outcome === 'saved' && entryDate) {
    invalidateExerciseCache(queryClient, normalizeDate(entryDate));
  }
  return outcome !== 'failed';
}

/**
 * Save-as-you-log for the active workout screen. Debounces on the store's
 * `sessionRevision`, keeps a single request in flight (a revision landing
 * mid-save queues exactly one trailing save), and folds every response back
 * through `applyServerSession` so recreated ids re-attach to completion state.
 *
 * `editing` (a set cell is focused) keeps the response away from the
 * keyboard: saves still go out on the usual debounce, but a response landing
 * while editing is held and adopted once editing ends and the keyboard has
 * closed (or by the next save, a flush, or the app leaving the foreground,
 * whichever comes first). A response that lands while the app is not in the
 * foreground (iOS reports inactive before background) is never held. Local
 * edits are never touched by the hold: the store stays dirty until the held
 * response is adopted.
 *
 * Deliberately not `useCrudMutation`: that toasts on every failure, but
 * background retries must be silent — failures are logged, the store stays
 * dirty, and the user is told only at flush points (once per failure streak).
 * Date-keyed cache invalidation also happens only at flush, not per save.
 */
export function useActiveWorkoutAutosave(options?: { editing?: boolean }): {
  flush: () => Promise<boolean>;
} {
  const editing = options?.editing ?? false;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const sessionRevision = useActiveWorkoutStore((s) => s.sessionRevision);
  const hasUnsavedChanges = useActiveWorkoutStore((s) => s.hasUnsavedChanges);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const trailingRef = useRef(false);
  /** True once any save landed since the last date-cache invalidation. */
  const savedSinceInvalidateRef = useRef(false);
  /** Suppresses repeat flush-failure toasts until a save succeeds again. */
  const failureToastShownRef = useRef(false);
  /** `editing` for responses that land after the render that set it. */
  const editingRef = useRef(editing);
  /** The latest `runSave`, for the adoption that runs once editing ends. */
  const runSaveRef = useRef<() => Promise<boolean>>(async () => true);

  useEffect(() => {
    editingRef.current = editing;
    if (editing) return;
    // Editing ended: take in a response held meanwhile, after the keyboard
    // has finished closing so the re-render does not land mid-animation.
    return runAfterKeyboardSettles(() => {
      // A reply that leaves work unsent (a set start the save was built
      // without, #2840) changes neither the revision nor the dirty flag, so
      // the debounce would not run again: save it now. Edits made while
      // the reply was held moved the revision and have their own debounce.
      const sentRevision = heldResponse?.sentRevision;
      if (!adoptHeldServerSession()) return;
      const after = useActiveWorkoutStore.getState();
      if (after.hasUnsavedChanges && after.sessionRevision === sentRevision) {
        void runSaveRef.current();
      }
    }, 0);
  }, [editing]);

  // Leaving the screen mid-edit releases the hold too.
  useEffect(
    () => () => {
      editingRef.current = false;
      adoptHeldServerSession();
    },
    []
  );

  // So does leaving the foreground: the app may be killed in the background.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') adoptHeldServerSession();
    });
    return () => subscription.remove();
  }, []);

  const performSave = useCallback(async (): Promise<boolean> => {
    const outcome = await saveActiveWorkoutSession(queryClient, {
      holdAdoption: () =>
        editingRef.current && AppState.currentState === 'active',
    });
    if (outcome === 'saved') {
      savedSinceInvalidateRef.current = true;
      failureToastShownRef.current = false;
    }
    return outcome !== 'failed';
  }, [queryClient]);

  const runSave = useCallback((): Promise<boolean> => {
    const existing = inFlightRef.current;
    if (existing) {
      trailingRef.current = true;
      return existing;
    }
    const promise = (async () => {
      try {
        let ok = await performSave();
        while (trailingRef.current) {
          trailingRef.current = false;
          ok = await performSave();
        }
        return ok;
      } finally {
        inFlightRef.current = null;
      }
    })();
    inFlightRef.current = promise;
    return promise;
  }, [performSave]);

  useEffect(() => {
    runSaveRef.current = runSave;
  }, [runSave]);

  // Debounced background save: every revision bump restarts the timer.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void runSave();
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => {
      if (timerRef.current != null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [sessionRevision, hasUnsavedChanges, runSave]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timerRef.current != null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const before = useActiveWorkoutStore.getState();
    const entryDate = before.session?.entry_date ?? null;
    const needsSave = before.hasUnsavedChanges || inFlightRef.current != null;
    let ok = needsSave ? await runSave() : true;
    // A flush is a sync point (leaving the screen, finishing): whatever the
    // server sent back is taken in now, even mid-edit.
    if (
      adoptHeldServerSession() &&
      ok &&
      useActiveWorkoutStore.getState().hasUnsavedChanges
    ) {
      // The held reply left something unsent (a set start the save was
      // built without, #2840): report success only once that is saved.
      ok = await runSave();
      adoptHeldServerSession();
    }

    if (ok) {
      if (savedSinceInvalidateRef.current && entryDate) {
        invalidateExerciseCache(queryClient, normalizeDate(entryDate));
        savedSinceInvalidateRef.current = false;
      }
    } else if (!failureToastShownRef.current) {
      failureToastShownRef.current = true;
      if (lastFailureWasServerAway) {
        Toast.show({
          type: 'info',
          text1: t('activeWorkoutAutosave.offlineTitle', {
            defaultValue: 'Saved on this phone',
          }),
          text2: t('activeWorkoutAutosave.offlineMessage', {
            defaultValue:
              'Your workout uploads when your server can be reached.',
          }),
        });
      } else {
        Toast.show({
          type: 'error',
          text1: t('activeWorkoutAutosave.failedTitle', {
            defaultValue: 'Workout not saved',
          }),
          text2: t('activeWorkoutAutosave.failedMessage', {
            defaultValue: 'Changes are kept on this device and will retry.',
          }),
        });
      }
    }
    return ok;
  }, [queryClient, runSave, t]);

  return { flush };
}
