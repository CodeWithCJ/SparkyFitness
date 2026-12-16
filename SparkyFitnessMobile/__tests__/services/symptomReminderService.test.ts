import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { SymptomEntryResponse } from '@workspace/shared';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import {
  currentServerConfig,
  currentServerId,
} from '../../src/services/notificationServerScope';
import { addLog } from '../../src/services/LogService';
import type { ServerConfig } from '../../src/services/storage';
import {
  scheduleOngoingEpisodeNudge,
  cancelOngoingEpisodeNudge,
  cancelSymptomNudgesForAccountChange,
  hasScheduledSymptomNudges,
  resumeSymptomNudges,
  stopSymptomNudges,
} from '../../src/services/symptomReminderService';

jest.mock('../../src/services/notificationServerScope', () => ({
  ...jest.requireActual('../../src/services/notificationServerScope'),
  currentServerId: jest.fn(async () => 'server-a'),
  currentServerConfig: jest.fn(async () => ({
    id: 'server-a',
    url: 'https://a.example.com',
    apiKey: 'key-a',
  })),
}));

jest.mock('../../src/services/LogService', () => ({
  addLog: jest.fn(),
}));

const mockGetPerms = Notifications.getPermissionsAsync as jest.MockedFunction<
  typeof Notifications.getPermissionsAsync
>;
const mockSchedule =
  Notifications.scheduleNotificationAsync as jest.MockedFunction<
    typeof Notifications.scheduleNotificationAsync
  >;
const mockCancel =
  Notifications.cancelScheduledNotificationAsync as jest.MockedFunction<
    typeof Notifications.cancelScheduledNotificationAsync
  >;
const mockGetAllScheduled = jest.mocked(
  Notifications.getAllScheduledNotificationsAsync
);
const mockGetPresented = jest.mocked(
  Notifications.getPresentedNotificationsAsync
);
const mockDismiss = jest.mocked(Notifications.dismissNotificationAsync);
const mockCurrentServerId = jest.mocked(currentServerId);
const mockCurrentServerConfig = jest.mocked(currentServerConfig);
const mockAddLog = jest.mocked(addLog);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const SERVER_A: ServerConfig = {
  id: 'server-a',
  url: 'https://a.example.com',
  apiKey: 'key-a',
};
const SERVER_B: ServerConfig = {
  id: 'server-b',
  url: 'https://b.example.com',
  apiKey: 'key-b',
};

/** Makes the given server the active one (null: none is). */
function activate(server: ServerConfig | null): void {
  mockCurrentServerConfig.mockResolvedValue(server);
  mockCurrentServerId.mockResolvedValue(server?.id ?? null);
}

function stoppedKey(serverId: string): string {
  return `@Symptoms:stoppedNudges:${serverId}`;
}

/** A nudge as the switch keeps it while Symptoms is off. */
interface KeptNudge {
  episodeId: string;
  symptomName: string;
  at: number | null;
}

async function keptNudges(
  serverId = 'server-a'
): Promise<{ nudges: KeptNudge[] } | null> {
  const raw = await AsyncStorage.getItem(stoppedKey(serverId));
  return raw === null ? null : (JSON.parse(raw) as { nudges: KeptNudge[] });
}

async function keepNudges(
  nudges: KeptNudge[],
  serverId = 'server-a'
): Promise<void> {
  await AsyncStorage.setItem(stoppedKey(serverId), JSON.stringify({ nudges }));
}

const scheduled = (
  identifier: string,
  data: Record<string, unknown>,
  trigger: Record<string, unknown> | null = null
) =>
  ({
    identifier,
    content: { categoryIdentifier: 'symptom-episode-nudge', data },
    trigger,
  }) as unknown as Notifications.NotificationRequest;

const otherScheduled = (identifier: string) =>
  ({
    identifier,
    content: { data: { kind: 'medication' } },
  }) as unknown as Notifications.NotificationRequest;

const presented = (
  identifier: string,
  categoryIdentifier: string,
  data: Record<string, unknown> = {}
) =>
  ({
    request: { identifier, content: { categoryIdentifier, data } },
  }) as unknown as Notifications.Notification;

function episode(
  id: string,
  startedAt: string,
  endedAt: string | null = null
): SymptomEntryResponse {
  return {
    id,
    user_id: 'user-1',
    medication_id: null,
    symptom_id: null,
    symptom_name_snapshot: 'Migraine',
    severity: 6,
    severity_label: null,
    logged_at: startedAt,
    entry_date: '2026-12-13',
    started_at: startedAt,
    ended_at: endedAt,
    body_location: null,
    body_locations: [],
    qualities: [],
    associated_symptoms: [],
    triggers: [],
    phases: {},
    impact: null,
    peak_severity: null,
    severity_timeline: [],
    context_text: null,
    bristol_type: null,
    source: 'manual',
    custom_fields: {},
    treatments: [],
    photo_ids: [],
    created_at: startedAt,
    updated_at: startedAt,
  };
}

/** The time the nudge with this identifier was scheduled for. */
function scheduledTimeOf(identifier: string): number | undefined {
  const call = mockSchedule.mock.calls.find(
    ([request]) => request.identifier === identifier
  );
  const trigger = call?.[0].trigger as { date?: Date } | null | undefined;
  return trigger?.date?.getTime();
}

describe('symptomReminderService', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    mockGetPerms.mockResolvedValue({
      status: 'granted',
      granted: true,
      canAskAgain: true,
      expires: 'never',
    } as never);
    mockSchedule.mockResolvedValue('mock-notif');
    mockCancel.mockResolvedValue(undefined);
    mockGetAllScheduled.mockResolvedValue([]);
    mockGetPresented.mockResolvedValue([]);
    mockDismiss.mockResolvedValue(undefined);
    activate(SERVER_A);
  });

  it('schedules ongoing episode nudge for future timestamp', async () => {
    const futureStart = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(); // 2 hours ago
    await scheduleOngoingEpisodeNudge('ep-123', 'Migraine', futureStart, {
      nudgeHours: 24,
    });

    expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-123');
    expect(mockSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'symptom_nudge_ep-123',
        content: expect.objectContaining({
          categoryIdentifier: 'symptom-episode-nudge',
          data: {
            episodeId: 'ep-123',
            symptomName: 'Migraine',
            serverId: 'server-a',
            at: new Date(futureStart).getTime() + DAY,
          },
        }),
      })
    );
  });

  it('stamps the nudge with the server it was given', async () => {
    const recentStart = new Date().toISOString();
    await scheduleOngoingEpisodeNudge('ep-9', 'Migraine', recentStart, {
      serverId: 'server-b',
    });
    expect(mockSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          data: {
            episodeId: 'ep-9',
            symptomName: 'Migraine',
            serverId: 'server-b',
            at: new Date(recentStart).getTime() + DAY,
          },
        }),
      })
    );
  });

  it('does not schedule a nudge it cannot stamp with a server', async () => {
    mockCurrentServerId.mockResolvedValueOnce(null);
    await scheduleOngoingEpisodeNudge(
      'ep-123',
      'Migraine',
      new Date().toISOString()
    );
    expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-123');
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockAddLog).toHaveBeenCalledWith(
      '[Symptoms] No active server; ongoing episode nudge not scheduled',
      'WARNING'
    );
  });

  it('cancels ongoing episode nudge', async () => {
    await cancelOngoingEpisodeNudge('ep-123');
    expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-123');
  });

  describe('the Symptoms switch', () => {
    it('stops every scheduled nudge, keeps each one, and clears those already shown', async () => {
      const due = Date.now() + 5 * HOUR;
      mockGetAllScheduled.mockResolvedValue([
        scheduled('symptom_nudge_ep-1', {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: due,
        }),
        // Scheduled by an older build, before nudges carried their time, on
        // a platform that does not report the trigger's date either.
        scheduled('symptom_nudge_ep-2', {
          episodeId: 'ep-2',
          symptomName: 'Nausea',
          serverId: 'server-a',
        }),
        otherScheduled('med-1'),
      ]);
      mockGetPresented.mockResolvedValue([
        presented('shown-nudge', 'symptom-episode-nudge'),
        presented('med-2', 'medication-reminder'),
      ]);

      await stopSymptomNudges();

      expect(mockCancel).toHaveBeenCalledTimes(2);
      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-1');
      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-2');
      expect(mockCancel).not.toHaveBeenCalledWith('med-1');
      expect(mockDismiss).toHaveBeenCalledTimes(1);
      expect(mockDismiss).toHaveBeenCalledWith('shown-nudge');
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toEqual({
        nudges: [
          { episodeId: 'ep-1', symptomName: 'Migraine', at: due },
          { episodeId: 'ep-2', symptomName: 'Nausea', at: null },
        ],
      });
    });

    it('keeps the nudges before it cancels them', async () => {
      mockGetAllScheduled.mockResolvedValue([
        scheduled('symptom_nudge_ep-1', {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: Date.now() + HOUR,
        }),
      ]);
      const mockSetItem = jest.mocked(AsyncStorage.setItem);

      await stopSymptomNudges();

      expect(mockSetItem).toHaveBeenCalledWith(
        stoppedKey('server-a'),
        expect.any(String)
      );
      expect(mockSetItem.mock.invocationCallOrder[0]).toBeLessThan(
        mockCancel.mock.invocationCallOrder[0]
      );
    });

    it('remembers that it is stopped even with no nudge scheduled', async () => {
      await stopSymptomNudges();

      expect(mockCancel).not.toHaveBeenCalled();
      expect(await keptNudges()).toEqual({ nudges: [] });
    });

    it('stops and resumes nothing while no server is active', async () => {
      activate(null);
      mockGetAllScheduled.mockResolvedValue([
        scheduled('symptom_nudge_ep-1', {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: Date.now() + HOUR,
        }),
      ]);
      mockGetPresented.mockResolvedValue([
        presented('shown-nudge', 'symptom-episode-nudge'),
      ]);
      const readOngoing = jest.fn(
        async (
          _serverConfig: ServerConfig
        ): Promise<SymptomEntryResponse[]> => []
      );
      const mockSetItem = jest.mocked(AsyncStorage.setItem);

      await stopSymptomNudges();
      await resumeSymptomNudges(readOngoing);

      expect(mockCancel).not.toHaveBeenCalled();
      expect(mockDismiss).not.toHaveBeenCalled();
      expect(mockSetItem).not.toHaveBeenCalled();
      expect(readOngoing).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('keeps the time of an older nudge from its trigger when it did not record one', async () => {
      const due = Date.now() + 9 * HOUR;
      const started = new Date(Date.now() - 2 * HOUR).toISOString();
      mockGetAllScheduled.mockResolvedValue([
        // Scheduled by an older build: no data.at, but the platform reports
        // the trigger's date.
        scheduled(
          'symptom_nudge_ep-1',
          { episodeId: 'ep-1', symptomName: 'Migraine', serverId: 'server-a' },
          { type: 'date', value: due }
        ),
      ]);

      await stopSymptomNudges();

      expect(await keptNudges()).toEqual({
        nudges: [{ episodeId: 'ep-1', symptomName: 'Migraine', at: due }],
      });

      await resumeSymptomNudges(async () => [episode('ep-1', started)]);

      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(scheduledTimeOf('symptom_nudge_ep-1')).toBe(due);
    });

    it('reads the time of an older nudge from a trigger that gives it as a date', async () => {
      const dueA = Date.now() + 9 * HOUR;
      const dueB = Date.now() + 10 * HOUR;
      mockGetAllScheduled.mockResolvedValue([
        scheduled(
          'symptom_nudge_ep-1',
          { episodeId: 'ep-1', symptomName: 'Migraine', serverId: 'server-a' },
          { type: 'date', date: new Date(dueA) }
        ),
        scheduled(
          'symptom_nudge_ep-2',
          { episodeId: 'ep-2', symptomName: 'Nausea', serverId: 'server-a' },
          { type: 'date', date: dueB }
        ),
      ]);

      await stopSymptomNudges();

      expect(await keptNudges()).toEqual({
        nudges: [
          { episodeId: 'ep-1', symptomName: 'Migraine', at: dueA },
          { episodeId: 'ep-2', symptomName: 'Nausea', at: dueB },
        ],
      });
    });

    it('keeps a nudge for an episode logged while stopped, and schedules nothing', async () => {
      await stopSymptomNudges();
      const started = new Date(Date.now() - HOUR).toISOString();

      await scheduleOngoingEpisodeNudge('ep-3', 'Headache', started);

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toEqual({
        nudges: [
          {
            episodeId: 'ep-3',
            symptomName: 'Headache',
            at: new Date(started).getTime() + DAY,
          },
        ],
      });
    });

    it('moves a kept nudge when Still ongoing is pressed while stopped', async () => {
      await stopSymptomNudges();
      const started = new Date(Date.now() - 2 * HOUR).toISOString();
      await scheduleOngoingEpisodeNudge('ep-3', 'Headache', started);

      const pressedAt = new Date().toISOString();
      await scheduleOngoingEpisodeNudge('ep-3', 'Headache', pressedAt, {
        serverId: 'server-a',
      });

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toEqual({
        nudges: [
          {
            episodeId: 'ep-3',
            symptomName: 'Headache',
            at: new Date(pressedAt).getTime() + DAY,
          },
        ],
      });
    });

    it('forgets a kept nudge when its episode ends while stopped', async () => {
      await stopSymptomNudges();
      const started = new Date(Date.now() - HOUR).toISOString();
      await scheduleOngoingEpisodeNudge('ep-3', 'Headache', started);
      await scheduleOngoingEpisodeNudge('ep-4', 'Nausea', started);

      await cancelOngoingEpisodeNudge('ep-3');

      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-3');
      expect(await keptNudges()).toEqual({
        nudges: [
          {
            episodeId: 'ep-4',
            symptomName: 'Nausea',
            at: new Date(started).getTime() + DAY,
          },
        ],
      });
    });

    it('brings back each kept nudge whose episode is still ongoing, at its own time, and nothing else', async () => {
      const now = Date.now();
      const startedA = new Date(now - 3 * HOUR).toISOString();
      const startedB = new Date(now - 2 * HOUR).toISOString();
      const dueA = now + 5 * HOUR;
      await keepNudges([
        { episodeId: 'ep-1', symptomName: 'Migraine', at: dueA },
        // An older build's nudge: no time.
        { episodeId: 'ep-2', symptomName: 'Nausea', at: null },
        { episodeId: 'ep-ended', symptomName: 'Cramps', at: now + HOUR },
        { episodeId: 'ep-missing', symptomName: 'Dizziness', at: now + HOUR },
        { episodeId: 'ep-past', symptomName: 'Fatigue', at: now - HOUR },
      ]);
      const readOngoing = jest.fn(
        async (
          _serverConfig: ServerConfig
        ): Promise<SymptomEntryResponse[]> => [
          episode('ep-1', startedA),
          episode('ep-2', startedB),
          episode('ep-ended', startedA, new Date(now - HOUR).toISOString()),
          episode('ep-past', startedA),
        ]
      );

      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).toHaveBeenCalledTimes(1);
      expect(readOngoing).toHaveBeenCalledWith(SERVER_A);
      expect(mockSchedule).toHaveBeenCalledTimes(2);
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: 'symptom_nudge_ep-1',
          content: expect.objectContaining({
            data: {
              episodeId: 'ep-1',
              symptomName: 'Migraine',
              serverId: 'server-a',
              at: dueA,
            },
          }),
          trigger: expect.objectContaining({ date: new Date(dueA) }),
        })
      );
      const dueB = new Date(startedB).getTime() + DAY;
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: 'symptom_nudge_ep-2',
          content: expect.objectContaining({
            data: {
              episodeId: 'ep-2',
              symptomName: 'Nausea',
              serverId: 'server-a',
              at: dueB,
            },
          }),
          trigger: expect.objectContaining({ date: new Date(dueB) }),
        })
      );
      expect(await keptNudges()).toBeNull();
    });

    it('brings back a nudge with no time on the next whole day when its first time has passed', async () => {
      const now = Date.now();
      // First due 6 hours ago: comes back one day after that.
      const startedYesterday = new Date(now - 30 * HOUR).getTime();
      // First due 2.5 days ago: comes back three days after that.
      const startedDaysAgo = new Date(now - 84 * HOUR).getTime();
      await keepNudges([
        { episodeId: 'ep-1', symptomName: 'Migraine', at: null },
        { episodeId: 'ep-2', symptomName: 'Nausea', at: null },
      ]);

      await resumeSymptomNudges(async () => [
        episode('ep-1', new Date(startedYesterday).toISOString()),
        episode('ep-2', new Date(startedDaysAgo).toISOString()),
      ]);

      expect(mockSchedule).toHaveBeenCalledTimes(2);
      expect(scheduledTimeOf('symptom_nudge_ep-1')).toBe(
        startedYesterday + 2 * DAY
      );
      expect(scheduledTimeOf('symptom_nudge_ep-2')).toBe(
        startedDaysAgo + 4 * DAY
      );
      expect(await keptNudges()).toBeNull();
    });

    it('brings a stopped nudge back at the time it was due', async () => {
      const started = new Date(Date.now() - 2 * HOUR).toISOString();
      const due = Date.now() + 7 * HOUR;
      mockGetAllScheduled.mockResolvedValue([
        scheduled('symptom_nudge_ep-1', {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: due,
        }),
      ]);
      await stopSymptomNudges();
      expect(mockSchedule).not.toHaveBeenCalled();

      await resumeSymptomNudges(async () => [episode('ep-1', started)]);

      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: 'symptom_nudge_ep-1',
          trigger: expect.objectContaining({ date: new Date(due) }),
        })
      );
    });

    it('schedules again once Symptoms is back on', async () => {
      await stopSymptomNudges();
      await resumeSymptomNudges(async () => []);
      const started = new Date(Date.now() - HOUR).toISOString();

      await scheduleOngoingEpisodeNudge('ep-5', 'Migraine', started);

      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(await keptNudges()).toBeNull();
    });

    it('reads nothing and schedules nothing when no nudge was stopped', async () => {
      const readOngoing = jest.fn(async () => [
        episode('ep-1', new Date(Date.now() - HOUR).toISOString()),
      ]);

      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toBeNull();
    });

    it('clears the stopped mark without reading anything when no nudge was kept', async () => {
      await keepNudges([]);
      const readOngoing = jest.fn(async () => [
        episode('ep-1', new Date(Date.now() - HOUR).toISOString()),
      ]);

      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toBeNull();
    });

    it('keeps the stopped nudges when the ongoing episodes cannot be read', async () => {
      const kept: KeptNudge[] = [
        {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          at: Date.now() + 5 * HOUR,
        },
      ];
      await keepNudges(kept);

      await resumeSymptomNudges(async () => {
        throw new Error('offline');
      });

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toEqual({ nudges: kept });
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('offline'),
        'WARNING'
      );

      // The next read that works brings them back.
      await resumeSymptomNudges(async () => [
        episode('ep-1', new Date(Date.now() - HOUR).toISOString()),
      ]);

      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(await keptNudges()).toBeNull();
    });

    it('keeps the stopped nudges and schedules nothing when another account takes over during the read', async () => {
      const kept: KeptNudge[] = [
        {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          at: Date.now() + 5 * HOUR,
        },
      ];
      await keepNudges(kept);
      const readOngoing = jest.fn(
        async (
          _serverConfig: ServerConfig
        ): Promise<SymptomEntryResponse[]> => {
          bumpAccountGeneration();
          return [episode('ep-1', new Date(Date.now() - HOUR).toISOString())];
        }
      );

      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).toHaveBeenCalledTimes(1);
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges()).toEqual({ nudges: kept });
    });

    it('brings the nudges back for the server that was active when the read started', async () => {
      const due = Date.now() + 5 * HOUR;
      await keepNudges([
        { episodeId: 'ep-1', symptomName: 'Migraine', at: due },
      ]);
      const readOngoing = jest.fn(
        async (
          _serverConfig: ServerConfig
        ): Promise<SymptomEntryResponse[]> => {
          // The person switches servers while the read is out.
          activate(SERVER_B);
          return [episode('ep-1', new Date(Date.now() - HOUR).toISOString())];
        }
      );

      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).toHaveBeenCalledWith(SERVER_A);
      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: 'symptom_nudge_ep-1',
          content: expect.objectContaining({
            data: expect.objectContaining({ serverId: 'server-a', at: due }),
          }),
        })
      );
      expect(await keptNudges('server-a')).toBeNull();
      expect(await keptNudges('server-b')).toBeNull();
    });

    it('still brings back the other nudges when one cannot be scheduled', async () => {
      const dueA = Date.now() + 5 * HOUR;
      const dueB = Date.now() + 6 * HOUR;
      const started = new Date(Date.now() - HOUR).toISOString();
      await keepNudges([
        { episodeId: 'ep-1', symptomName: 'Migraine', at: dueA },
        { episodeId: 'ep-2', symptomName: 'Nausea', at: dueB },
      ]);
      mockSchedule.mockRejectedValueOnce(new Error('scheduler busy'));

      await resumeSymptomNudges(async () => [
        episode('ep-1', started),
        episode('ep-2', started),
      ]);

      expect(mockSchedule).toHaveBeenCalledTimes(2);
      expect(scheduledTimeOf('symptom_nudge_ep-1')).toBe(dueA);
      expect(scheduledTimeOf('symptom_nudge_ep-2')).toBe(dueB);
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('scheduler busy'),
        'WARNING'
      );
      expect(await keptNudges()).toBeNull();
    });

    it('still cancels a nudge that was being scheduled when the switch went off', async () => {
      let pending: Notifications.NotificationRequest[] = [];
      mockSchedule.mockImplementation(async (request) => {
        pending.push({
          identifier: request.identifier,
          content: request.content,
        } as unknown as Notifications.NotificationRequest);
        return request.identifier ?? '';
      });
      mockGetAllScheduled.mockImplementation(async () => [...pending]);
      mockCancel.mockImplementation(async (identifier) => {
        pending = pending.filter((n) => n.identifier !== identifier);
      });
      const started = new Date(Date.now() - HOUR).toISOString();

      const scheduling = scheduleOngoingEpisodeNudge(
        'ep-1',
        'Migraine',
        started
      );
      const stopping = stopSymptomNudges();
      await Promise.all([scheduling, stopping]);

      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(pending).toEqual([]);
      expect(await keptNudges()).toEqual({
        nudges: [
          {
            episodeId: 'ep-1',
            symptomName: 'Migraine',
            at: new Date(started).getTime() + DAY,
          },
        ],
      });
    });

    it('says a nudge is scheduled only when one is', async () => {
      expect(await hasScheduledSymptomNudges()).toBe(false);

      mockGetAllScheduled.mockResolvedValue([otherScheduled('med-1')]);
      expect(await hasScheduledSymptomNudges()).toBe(false);

      mockGetAllScheduled.mockResolvedValue([
        otherScheduled('med-1'),
        scheduled('symptom_nudge_ep-1', {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: Date.now() + HOUR,
        }),
      ]);
      expect(await hasScheduledSymptomNudges()).toBe(true);
    });

    it('says none is scheduled when the scheduled list cannot be read', async () => {
      mockGetAllScheduled.mockRejectedValue(new Error('unavailable'));

      expect(await hasScheduledSymptomNudges()).toBe(false);
    });
  });

  describe('an account change', () => {
    it("cancels every server's nudges, clears those shown and drops the held-back lists, leaving other notifications alone", async () => {
      mockGetAllScheduled.mockResolvedValue([
        scheduled('symptom_nudge_ep-a', {
          episodeId: 'ep-a',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: Date.now() + 5 * HOUR,
        }),
        scheduled('symptom_nudge_ep-b', {
          episodeId: 'ep-b',
          symptomName: 'Back pain',
          serverId: 'server-b',
          at: Date.now() + 7 * HOUR,
        }),
        otherScheduled('med_reminder_1'),
      ]);
      mockGetPresented.mockResolvedValue([
        presented('shown-a', 'symptom-episode-nudge', { serverId: 'server-a' }),
        presented('shown-b', 'symptom-episode-nudge', { serverId: 'server-b' }),
        presented('shown-med', 'medication-reminder'),
      ]);
      await keepNudges(
        [{ episodeId: 'ep-c', symptomName: 'Nausea', at: null }],
        'server-a'
      );
      await keepNudges(
        [{ episodeId: 'ep-d', symptomName: 'Cough', at: null }],
        'server-b'
      );
      await AsyncStorage.setItem('unrelated', 'kept');

      await cancelSymptomNudgesForAccountChange();

      expect(mockCancel).toHaveBeenCalledTimes(2);
      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-a');
      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-b');
      expect(mockDismiss).toHaveBeenCalledTimes(2);
      expect(mockDismiss).toHaveBeenCalledWith('shown-a');
      expect(mockDismiss).toHaveBeenCalledWith('shown-b');
      expect(await keptNudges('server-a')).toBeNull();
      expect(await keptNudges('server-b')).toBeNull();
      expect(await AsyncStorage.getItem('unrelated')).toBe('kept');
    });

    it('still clears the shown nudges and drops the held-back lists when the scheduled ones cannot be read', async () => {
      mockGetAllScheduled.mockRejectedValueOnce(new Error('unavailable'));
      mockGetPresented.mockResolvedValue([
        presented('shown-a', 'symptom-episode-nudge', { serverId: 'server-a' }),
      ]);
      await keepNudges([
        { episodeId: 'ep-c', symptomName: 'Nausea', at: null },
      ]);

      await cancelSymptomNudgesForAccountChange();

      expect(mockDismiss).toHaveBeenCalledWith('shown-a');
      expect(await keptNudges('server-a')).toBeNull();
      expect(mockAddLog).toHaveBeenCalledWith(
        expect.stringContaining('could not be read to cancel them'),
        'WARNING'
      );
    });

    it("never brings back the previous account's held-back nudges for the next one", async () => {
      await keepNudges([
        { episodeId: 'ep-a', symptomName: 'Migraine', at: Date.now() + HOUR },
      ]);
      const readOngoing = jest.fn(async () => [
        episode('ep-a', new Date(Date.now() - HOUR).toISOString()),
      ]);

      await cancelSymptomNudgesForAccountChange();
      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('each saved server has its own Symptoms switch', () => {
    it("stops only the active server's nudges and leaves another server's scheduled and shown", async () => {
      const dueA = Date.now() + 5 * HOUR;
      const dueOld = Date.now() + 6 * HOUR;
      mockGetAllScheduled.mockResolvedValue([
        scheduled('symptom_nudge_ep-a', {
          episodeId: 'ep-a',
          symptomName: 'Migraine',
          serverId: 'server-a',
          at: dueA,
        }),
        scheduled('symptom_nudge_ep-b', {
          episodeId: 'ep-b',
          symptomName: 'Back pain',
          serverId: 'server-b',
          at: Date.now() + 7 * HOUR,
        }),
        // An older build's nudge with no server stamp counts as the active
        // server's.
        scheduled('symptom_nudge_ep-old', {
          episodeId: 'ep-old',
          symptomName: 'Nausea',
          at: dueOld,
        }),
      ]);
      mockGetPresented.mockResolvedValue([
        presented('shown-a', 'symptom-episode-nudge', { serverId: 'server-a' }),
        presented('shown-b', 'symptom-episode-nudge', { serverId: 'server-b' }),
        presented('shown-old', 'symptom-episode-nudge'),
      ]);

      await stopSymptomNudges();

      expect(mockCancel).toHaveBeenCalledTimes(2);
      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-a');
      expect(mockCancel).toHaveBeenCalledWith('symptom_nudge_ep-old');
      expect(mockCancel).not.toHaveBeenCalledWith('symptom_nudge_ep-b');
      expect(mockDismiss).toHaveBeenCalledTimes(2);
      expect(mockDismiss).toHaveBeenCalledWith('shown-a');
      expect(mockDismiss).toHaveBeenCalledWith('shown-old');
      expect(mockDismiss).not.toHaveBeenCalledWith('shown-b');
      expect(await keptNudges('server-a')).toEqual({
        nudges: [
          { episodeId: 'ep-a', symptomName: 'Migraine', at: dueA },
          { episodeId: 'ep-old', symptomName: 'Nausea', at: dueOld },
        ],
      });
      expect(await keptNudges('server-b')).toBeNull();
    });

    it('keeps new nudges for a stopped server while another server still schedules them', async () => {
      const started = new Date(Date.now() - HOUR).toISOString();
      await stopSymptomNudges();

      // An episode on another saved server, while server A is active.
      await scheduleOngoingEpisodeNudge('ep-b1', 'Back pain', started, {
        serverId: 'server-b',
      });
      // An episode on the active, stopped server.
      await scheduleOngoingEpisodeNudge('ep-a', 'Migraine', started);
      // Server B becomes the active one.
      activate(SERVER_B);
      await scheduleOngoingEpisodeNudge('ep-b2', 'Cramps', started);

      expect(mockSchedule).toHaveBeenCalledTimes(2);
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: 'symptom_nudge_ep-b1',
          content: expect.objectContaining({
            data: expect.objectContaining({ serverId: 'server-b' }),
          }),
        })
      );
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          identifier: 'symptom_nudge_ep-b2',
          content: expect.objectContaining({
            data: expect.objectContaining({ serverId: 'server-b' }),
          }),
        })
      );
      expect(await keptNudges('server-a')).toEqual({
        nudges: [
          {
            episodeId: 'ep-a',
            symptomName: 'Migraine',
            at: new Date(started).getTime() + DAY,
          },
        ],
      });
      expect(await keptNudges('server-b')).toBeNull();
    });

    it("leaves a stopped server's kept nudges alone while another server is active", async () => {
      const kept: KeptNudge[] = [
        {
          episodeId: 'ep-1',
          symptomName: 'Migraine',
          at: Date.now() + 5 * HOUR,
        },
      ];
      await keepNudges(kept, 'server-a');
      await keepNudges(kept, 'server-b');
      const readOngoing = jest.fn(
        async (
          _serverConfig: ServerConfig
        ): Promise<SymptomEntryResponse[]> => []
      );

      // The episode ends on server A; server B's copy of it is not touched.
      await cancelOngoingEpisodeNudge('ep-1');
      expect(await keptNudges('server-a')).toEqual({ nudges: [] });
      expect(await keptNudges('server-b')).toEqual({ nudges: kept });

      // Server C was never stopped: resuming there reads and changes nothing.
      activate({ id: 'server-c', url: 'https://c.example.com', apiKey: 'c' });
      await resumeSymptomNudges(readOngoing);

      expect(readOngoing).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(await keptNudges('server-a')).toEqual({ nudges: [] });
      expect(await keptNudges('server-b')).toEqual({ nudges: kept });
    });
  });
});
