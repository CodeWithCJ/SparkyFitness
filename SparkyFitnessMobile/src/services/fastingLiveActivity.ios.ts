import { AppState } from 'react-native';
import { addLog } from './LogService';
import { copyLiveActivityIcon } from './liveActivityAppIcon';
import { createConcurrencyLimiter } from '../utils/concurrency';
import FastingLiveActivityFactory, {
  type FastingLiveActivityProps,
} from './FastingLiveActivityLayout';

export interface FastingActivityState {
  startMs: number;
  title: string;
  goalLabel: string;
}

/**
 * Keeps the fast's Live Activity in step with the fast (#2192). iOS only lets
 * one be started from the foreground and ends it after 8 hours, so a long
 * fast's is started again when the app is opened; the app never ends one in the
 * background that it could not put back. A failure is only logged.
 */
const FASTING_URL = 'sparkyfitnessmobile://fasting';
const RESTART_AFTER_MS = 60 * 60 * 1000;

type Activity = ReturnType<typeof FastingLiveActivityFactory.start>;
let activity: Activity | null = null;
let shown = '';
let startedAt = 0;
let appIconUri: string | null | undefined;
const runExclusive = createConcurrencyLimiter(1);

function logError(what: string, error: unknown): void {
  addLog(
    `[FastingLiveActivity] ${what}: ${error instanceof Error ? error.message : String(error)}`,
    'WARNING'
  );
}

async function endAll(): Promise<void> {
  for (const instance of FastingLiveActivityFactory.getInstances()) {
    await instance.end('immediate').catch((e) => logError('end', e));
  }
  activity = null;
  shown = '';
}

async function replace(
  props: FastingLiveActivityProps,
  next: string
): Promise<void> {
  await endAll();
  activity = FastingLiveActivityFactory.start(props, FASTING_URL);
  startedAt = Date.now();
  shown = next;
}

async function show(state: FastingActivityState): Promise<void> {
  try {
    if (appIconUri === undefined) {
      appIconUri = await copyLiveActivityIcon(
        'fasting-live-activity-icon.png'
      ).catch((e) => {
        logError('app icon', e);
        return null;
      });
    }
    const props: FastingLiveActivityProps = { ...state, appIconUri };
    const next = JSON.stringify(props);
    const stale = activity == null || Date.now() - startedAt > RESTART_AFTER_MS;
    if (stale && AppState.currentState === 'active') {
      await replace(props, next);
    } else if (activity != null && next !== shown) {
      try {
        await activity.update(props);
        shown = next;
      } catch (error) {
        // A widget or the person ended it, and the handle is no use now.
        logError('update', error);
        activity = null;
        shown = '';
        if (AppState.currentState === 'active') await replace(props, next);
      }
    }
  } catch (error) {
    logError('show', error);
  }
}

export function showFastingActivity(state: FastingActivityState): void {
  void runExclusive(() => show(state));
}

/** Also ends any activity left over from an earlier run of the app. */
export function endFastingActivity(): void {
  void runExclusive(() => endAll().catch((e) => logError('end', e)));
}
