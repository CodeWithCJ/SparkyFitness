import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { SymptomEntryResponse } from '@workspace/shared';
import i18n from '../localization/i18n';
import { accountGeneration } from '../offline/accountGeneration';
import { addLog } from './LogService';
import {
  hasNotificationPermission,
  SYMPTOM_EPISODE_NUDGE_CATEGORY,
} from './notifications';
import {
  belongsToOtherServer,
  currentServerConfig,
  currentServerId,
} from './notificationServerScope';
import type { ServerConfig } from './storage';

const SYMPTOM_REMINDER_CHANNEL_ID = 'symptom-reminders';

const ONGOING_NUDGE_PREFIX = 'symptom_nudge_';

const DEFAULT_NUDGE_HOURS = 24;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The nudges held back while Symptoms is turned off in Settings → Features,
 * one list per saved server, since each server's account has its own switch.
 * A server's key exists only while its nudges are stopped, so it is also the
 * "stopped" flag, and it outlives the app: the background task can stop them
 * with the app closed.
 */
const STOPPED_NUDGES_KEY_PREFIX = '@Symptoms:stoppedNudges:';

function stoppedNudgesKey(serverId: string): string {
  return `${STOPPED_NUDGES_KEY_PREFIX}${serverId}`;
}

/** A nudge held back while Symptoms is off. */
interface StoppedNudge {
  episodeId: string;
  symptomName: string;
  /** When it was due (ms); null when an older build did not record it. */
  at: number | null;
}

function isStoppedNudge(value: unknown): value is StoppedNudge {
  if (typeof value !== 'object' || value === null) return false;
  const nudge = value as Record<string, unknown>;
  return (
    typeof nudge.episodeId === 'string' &&
    typeof nudge.symptomName === 'string' &&
    (typeof nudge.at === 'number' || nudge.at === null)
  );
}

/** A server's held-back nudges, or null while they are not stopped. */
async function readStoppedNudges(
  serverId: string
): Promise<StoppedNudge[] | null> {
  const raw = await AsyncStorage.getItem(stoppedNudgesKey(serverId));
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const nudges =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as { nudges?: unknown }).nudges
        : undefined;
    return Array.isArray(nudges) ? nudges.filter(isStoppedNudge) : [];
  } catch {
    // Still stopped, with nothing that can be brought back.
    return [];
  }
}

async function writeStoppedNudges(
  serverId: string,
  nudges: StoppedNudge[]
): Promise<void> {
  await AsyncStorage.setItem(
    stoppedNudgesKey(serverId),
    JSON.stringify({ nudges })
  );
}

/** One per episode: a later nudge for the same episode replaces the first. */
function withNudge(
  nudges: StoppedNudge[],
  nudge: StoppedNudge
): StoppedNudge[] {
  return [...nudges.filter((n) => n.episodeId !== nudge.episodeId), nudge];
}

/**
 * When a held-back nudge comes back: its own time, or for one an older build
 * scheduled without it, 24 hours after the episode started, or (a Still
 * ongoing nudge, which fires later) the next whole day after that.
 */
function nudgeTimeFor(nudge: StoppedNudge, startedAt: string): number {
  if (nudge.at !== null) return nudge.at;
  const first = new Date(startedAt).getTime() + DAY_MS;
  const now = Date.now();
  if (first > now) return first;
  return first + (Math.floor((now - first) / DAY_MS) + 1) * DAY_MS;
}

let queue: Promise<void> = Promise.resolve();

/**
 * Every change to the nudges runs one after another, so a switch turned off
 * while a nudge is being scheduled still cancels that nudge.
 */
function enqueue(what: string, work: () => Promise<void>): Promise<void> {
  queue = queue.then(work).catch((err: unknown) => {
    addLog(`${what} failed: ${String(err)}`, 'ERROR');
  });
  return queue;
}

interface NudgeOptions {
  nudgeHours?: number;
  /** The server the episode lives on; defaults to the active one. */
  serverId?: string;
  /** When to fire (ms), in place of `startedAt` plus `nudgeHours`. */
  at?: number;
}

async function scheduleNudge(
  episodeId: string,
  symptomName: string,
  startedAt: string,
  {
    nudgeHours = DEFAULT_NUDGE_HOURS,
    serverId: knownServerId,
    at,
  }: NudgeOptions
): Promise<void> {
  const notifId = `${ONGOING_NUDGE_PREFIX}${episodeId}`;
  await Notifications.cancelScheduledNotificationAsync(notifId);

  const triggerTime =
    at ?? new Date(startedAt).getTime() + nudgeHours * 60 * 60 * 1000;
  if (!(triggerTime > Date.now())) return;

  const serverId = knownServerId ?? (await currentServerId());
  if (!serverId) {
    // Without a server stamp a button press could act on whichever server
    // is active later, so don't schedule a nudge that can't be scoped.
    addLog(
      '[Symptoms] No active server; ongoing episode nudge not scheduled',
      'WARNING'
    );
    return;
  }

  const stopped = await readStoppedNudges(serverId);
  if (stopped !== null) {
    // Symptoms is turned off for this server: it is kept for when it is back
    // on, and comes back then only if the episode is still ongoing.
    await writeStoppedNudges(
      serverId,
      withNudge(stopped, { episodeId, symptomName, at: triggerTime })
    );
    return;
  }

  if (!(await hasNotificationPermission())) return;

  await Notifications.scheduleNotificationAsync({
    identifier: notifId,
    content: {
      title: i18n.t('symptoms.notification.nudgeTitle', {
        defaultValue: 'Episode still active?',
      }),
      body: i18n.t('symptoms.notification.nudgeBody', {
        defaultValue:
          '{{name}} has been running for {{hours}} hours. Is it still ongoing or ended?',
        name: symptomName,
        hours: nudgeHours,
      }),
      sound: true,
      categoryIdentifier: SYMPTOM_EPISODE_NUDGE_CATEGORY,
      // The server the episode lives on, so a button pressed after a server
      // switch is not sent to another server, and the time it fires, so a
      // nudge stopped by the Symptoms switch comes back at the same time.
      data: { episodeId, symptomName, serverId, at: triggerTime },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: new Date(triggerTime),
      channelId: SYMPTOM_REMINDER_CHANNEL_ID,
    },
  });
}

export function scheduleOngoingEpisodeNudge(
  episodeId: string,
  symptomName: string,
  startedAt: string,
  options: NudgeOptions = {}
): Promise<void> {
  return enqueue('scheduleOngoingEpisodeNudge', () =>
    scheduleNudge(episodeId, symptomName, startedAt, options)
  );
}

export function cancelOngoingEpisodeNudge(episodeId: string): Promise<void> {
  return enqueue('cancelOngoingEpisodeNudge', async () => {
    try {
      await Notifications.cancelScheduledNotificationAsync(
        `${ONGOING_NUDGE_PREFIX}${episodeId}`
      );
    } catch {
      // ignore
    }
    const serverId = await currentServerId();
    if (!serverId) return;
    const stopped = await readStoppedNudges(serverId);
    if (stopped?.some((n) => n.episodeId === episodeId)) {
      await writeStoppedNudges(
        serverId,
        stopped.filter((n) => n.episodeId !== episodeId)
      );
    }
  });
}

async function scheduledNudges(): Promise<Notifications.NotificationRequest[]> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  return scheduled.filter((n) => n.identifier.startsWith(ONGOING_NUDGE_PREFIX));
}

/** Whether a nudge is scheduled (the background task's cheap first check). */
export async function hasScheduledSymptomNudges(): Promise<boolean> {
  try {
    return (await scheduledNudges()).length > 0;
  } catch {
    return false;
  }
}

function serverStampOf(content: Notifications.NotificationContent): unknown {
  return (content.data as Record<string, unknown> | null | undefined)?.serverId;
}

/** Whether a nudge belongs to the given server (unstamped ones do). */
function isNudgeOfServer(
  content: Notifications.NotificationContent,
  serverId: string
): boolean {
  const stamp = serverStampOf(content);
  return !belongsToOtherServer(
    typeof stamp === 'string' ? stamp : null,
    serverId
  );
}

/** The time a scheduled date trigger fires, where the platform gives it. */
function triggerTimeOf(trigger: unknown): number | null {
  const date = trigger as { value?: unknown; date?: unknown } | null;
  if (typeof date?.value === 'number') return date.value;
  if (date?.date instanceof Date) return date.date.getTime();
  if (typeof date?.date === 'number') return date.date;
  return null;
}

function stoppedNudgeFrom(
  request: Notifications.NotificationRequest
): StoppedNudge {
  const data = (request.content.data ?? {}) as Record<string, unknown>;
  return {
    episodeId:
      typeof data.episodeId === 'string'
        ? data.episodeId
        : request.identifier.slice(ONGOING_NUDGE_PREFIX.length),
    symptomName: typeof data.symptomName === 'string' ? data.symptomName : '',
    at: typeof data.at === 'number' ? data.at : triggerTimeOf(request.trigger),
  };
}

/**
 * Clears the nudges already shown in the notification tray: a server's, or
 * every server's when `serverId` is null.
 */
async function dismissShownNudges(serverId: string | null): Promise<void> {
  if (
    typeof Notifications.getPresentedNotificationsAsync !== 'function' ||
    typeof Notifications.dismissNotificationAsync !== 'function'
  ) {
    return;
  }
  const presented = await Notifications.getPresentedNotificationsAsync().catch(
    () => []
  );
  await Promise.all(
    presented
      .filter(
        (n) =>
          (n.request.content.categoryIdentifier ===
            SYMPTOM_EPISODE_NUDGE_CATEGORY ||
            n.request.identifier.startsWith(ONGOING_NUDGE_PREFIX)) &&
          (serverId === null || isNudgeOfServer(n.request.content, serverId))
      )
      .map(async (n) => {
        try {
          await Notifications.dismissNotificationAsync(n.request.identifier);
        } catch {
          // already dismissed
        }
      })
  );
}

/**
 * Another account signed in, or the same one again. A nudge names a symptom
 * of the account that logged it and carries only the server, so every one is
 * cancelled, those shown are cleared and the lists the Symptoms switch held
 * back are dropped, for every server, as the medication and vaccine reminders
 * are. Queued with the other changes, so one already under way for the
 * previous account cannot schedule a nudge after it.
 */
export function cancelSymptomNudgesForAccountChange(): Promise<void> {
  return enqueue('cancelSymptomNudgesForAccountChange', async () => {
    // Each step runs on its own, so one that fails never leaves the others
    // undone.
    try {
      const nudges = await scheduledNudges();
      await Promise.all(
        nudges.map(async (n) => {
          try {
            await Notifications.cancelScheduledNotificationAsync(n.identifier);
          } catch {
            // already gone
          }
        })
      );
    } catch (err) {
      addLog(
        `[Symptoms] Scheduled episode nudges could not be read to cancel them after an account change: ${String(err)}`,
        'WARNING'
      );
    }
    await dismissShownNudges(null);
    try {
      const heldBack = (await AsyncStorage.getAllKeys()).filter((key) =>
        key.startsWith(STOPPED_NUDGES_KEY_PREFIX)
      );
      if (heldBack.length > 0) await AsyncStorage.multiRemove(heldBack);
    } catch (err) {
      addLog(
        `[Symptoms] Held-back episode nudges could not be dropped after an account change: ${String(err)}`,
        'WARNING'
      );
    }
  });
}

/**
 * Symptoms was turned off in Settings → Features for the active server: its
 * nudges are kept on the phone, then cancelled, and those already shown are
 * cleared; another server's nudges are left alone. Until
 * `resumeSymptomNudges`, a new nudge for that server (a log, Still ongoing)
 * is kept rather than scheduled. Never writes a preference.
 */
export function stopSymptomNudges(): Promise<void> {
  return enqueue('stopSymptomNudges', async () => {
    const serverId = await currentServerId();
    if (!serverId) return;
    const nudges = (await scheduledNudges()).filter((n) =>
      isNudgeOfServer(n.content, serverId)
    );
    let stopped = (await readStoppedNudges(serverId)) ?? [];
    for (const request of nudges) {
      stopped = withNudge(stopped, stoppedNudgeFrom(request));
    }
    // Kept before they are cancelled, so none is lost halfway.
    await writeStoppedNudges(serverId, stopped);
    await Promise.all(
      nudges.map(async (n) => {
        try {
          await Notifications.cancelScheduledNotificationAsync(n.identifier);
        } catch {
          // already gone
        }
      })
    );
    await dismissShownNudges(serverId);
  });
}

/**
 * Symptoms is on again for the active server: each nudge the switch held
 * back comes back at its own time, if its episode is still ongoing and that
 * time is still ahead. Reads nothing unless some were held back. The server
 * is taken once, before the read; a failed read, or another account taking
 * over meanwhile, keeps them for the next try.
 */
export function resumeSymptomNudges(
  readOngoing: (serverConfig: ServerConfig) => Promise<SymptomEntryResponse[]>
): Promise<void> {
  return enqueue('resumeSymptomNudges', async () => {
    const serverConfig = await currentServerConfig();
    if (!serverConfig) return;
    const stopped = await readStoppedNudges(serverConfig.id);
    if (stopped === null) return;
    if (stopped.length === 0) {
      await AsyncStorage.removeItem(stoppedNudgesKey(serverConfig.id));
      return;
    }
    const generation = accountGeneration();
    let ongoing: SymptomEntryResponse[];
    try {
      ongoing = await readOngoing(serverConfig);
    } catch (err) {
      addLog(
        `[Symptoms] Ongoing episodes could not be read; episode nudges stay stopped: ${String(err)}`,
        'WARNING'
      );
      return;
    }
    // Another account took over during the read: the next read of its
    // choices decides.
    if (accountGeneration() !== generation) return;
    const episodes = new Map(ongoing.map((episode) => [episode.id, episode]));
    // Cleared first, so the nudges below are scheduled rather than kept.
    await AsyncStorage.removeItem(stoppedNudgesKey(serverConfig.id));
    for (const nudge of stopped) {
      const episode = episodes.get(nudge.episodeId);
      if (!episode?.started_at || episode.ended_at) continue;
      try {
        await scheduleNudge(
          nudge.episodeId,
          nudge.symptomName,
          episode.started_at,
          {
            serverId: serverConfig.id,
            at: nudgeTimeFor(nudge, episode.started_at),
          }
        );
      } catch (err) {
        // One that fails never takes the others with it.
        addLog(
          `[Symptoms] An episode nudge could not be brought back: ${String(err)}`,
          'WARNING'
        );
      }
    }
  });
}
