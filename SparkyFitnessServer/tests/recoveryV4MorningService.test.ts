import {
  addDays,
  recoveryV4ResponseSchema,
  recoveryV4MorningSnapshotPointSchema,
  latestAppleHealthNightSchema,
} from '@workspace/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecoveryV4NightObservation } from '../models/recoveryV4Repository.js';
import type { FixedRecoveryV4Point } from '../models/recoveryV4MorningRepository.js';

const {
  getLatestAppleHealthObservations,
  getRecoveryV4Nights,
  getRecoveryV4Mornings,
  getRecoveryV4SleepRevision,
  saveRecoveryV4Morning,
} = vi.hoisted(() => ({
  getLatestAppleHealthObservations: vi.fn(),
  getRecoveryV4Nights: vi.fn(),
  getRecoveryV4Mornings: vi.fn(),
  getRecoveryV4SleepRevision: vi.fn(),
  saveRecoveryV4Morning: vi.fn(),
}));
vi.mock('../models/recoveryV4Repository.js', () => ({
  getLatestAppleHealthObservations,
  getRecoveryV4Nights,
}));
vi.mock('../models/recoveryV4MorningRepository.js', () => ({
  getRecoveryV4Mornings,
  getRecoveryV4SleepRevision,
  saveRecoveryV4Morning,
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: async () => 'Europe/Berlin',
  loadUserTimezoneWithClient: vi.fn(),
}));
vi.mock('../db/clientScope.js', () => ({
  withClient: async (_context: unknown, run: (client: unknown) => unknown) =>
    run({}),
}));
import { loadUserTimezoneWithClient } from '../utils/timezoneLoader.js';

import {
  getLatestAppleHealthNight,
  finalizeNativeRecoveryV4,
  getNativeRecoveryV4,
} from '../services/recoveryV4Service.js';

const owner = 'aaaabbbb-cccc-4ddd-8eee-ffff00001111';
const today = '2024-02-29';
const wakeAt = new Date(`${today}T06:00:00Z`);
const finalizedAt = new Date(`${today}T09:00:00Z`);
const readOptions = { ownerView: true };
let mockNights: RecoveryV4NightObservation[];
let savedPoint: FixedRecoveryV4Point | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(finalizedAt);
  vi.resetAllMocks();
  vi.mocked(loadUserTimezoneWithClient).mockResolvedValue('Europe/Berlin');
  savedPoint = undefined;
  mockNights = Array.from({ length: 68 }, (_, i) => ({
    date: addDays(today, -i),
    source: 'HealthKit',
    hrv: i ? 60 : 15,
    rhr: i ? 48 : 65,
    sleepMinutes: 420,
    wakeAt,
    sleepChangedAt: wakeAt,
  }));
  getRecoveryV4Nights.mockImplementation(async () => mockNights);
  getRecoveryV4SleepRevision.mockResolvedValue('revision-before-calculation');
  getRecoveryV4Mornings.mockImplementation(async () =>
    savedPoint
      ? [{ wake_date: today, snapshot: savedPoint, finalized_at: finalizedAt }]
      : []
  );
  saveRecoveryV4Morning.mockImplementation(async (_id, point) => {
    if (savedPoint) return false;
    savedPoint = point;
    return true;
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Recovery V4 morning results', () => {
  it('sends the skin temperature difference to the owner without scoring or saving it', async () => {
    const before = await getNativeRecoveryV4(owner, 7, today, readOptions);
    mockNights[0]!.skinTempDeviationC = 0.5;
    const report = await getNativeRecoveryV4(owner, 7, today, readOptions);
    const row = recoveryV4ResponseSchema.parse(report).rows.at(-1);
    expect(row?.skinTempDeviationC).toBe(0.5);
    expect(row?.score).toBe(before?.rows.at(-1)?.score);

    await finalizeNativeRecoveryV4(owner, today);
    expect(savedPoint).toBeDefined();
    expect(JSON.stringify(savedPoint)).not.toContain('skinTemp');
    // A morning saved earlier still shows it.
    const saved = await getNativeRecoveryV4(owner, 7, today, readOptions);
    expect(saved?.rows.at(-1)).toMatchObject({
      skinTempDeviationC: 0.5,
      morning: { state: 'fixed' },
    });

    const delegate = await getNativeRecoveryV4(owner, 7, today);
    expect(delegate?.rows.at(-1)).not.toHaveProperty('skinTempDeviationC');
  });

  it('does not save a morning when reading the account timezone fails', async () => {
    vi.mocked(loadUserTimezoneWithClient).mockRejectedValueOnce(
      new Error('Database unavailable')
    );
    await expect(finalizeNativeRecoveryV4(owner, today)).rejects.toThrow(
      'Database unavailable'
    );
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();
  });

  it('shows no readiness time and skips saving when legacy phases exceed the budget', async () => {
    vi.setSystemTime(new Date(`${today}T12:00:00Z`));
    mockNights[0]!.stagesOverflowed = true;
    const value = await getNativeRecoveryV4(owner, 7, today, readOptions);
    expect(value?.rows.at(-1)?.morning).toMatchObject({
      state: 'provisional',
      readyAt: null,
    });

    getRecoveryV4Nights.mockClear();
    getRecoveryV4SleepRevision.mockResolvedValueOnce(null);
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt: null,
    });
    expect(getRecoveryV4Nights).not.toHaveBeenCalled();
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();
  });

  it('keeps GET read-only and waits for both wake and synchronization windows', async () => {
    vi.setSystemTime(new Date(`${today}T07:40:00Z`));
    mockNights[0]!.sleepChangedAt = new Date(`${today}T07:35:00Z`);
    mockNights[0]!.spo2 = 0.97;
    mockNights[0]!.resp = 999;
    const value = await getNativeRecoveryV4(owner, 7, today, readOptions);
    expect(recoveryV4ResponseSchema.parse(value)).toEqual(value);
    expect(value).not.toHaveProperty('canFinalize');
    expect(value?.rows.at(-1)?.morning).toEqual({
      state: 'provisional',
      score: 0,
      fixedAt: null,
      readyAt: `${today}T08:05:00.000Z`,
    });
    expect(value?.rows.at(-2)?.morning.state).toBe('historical');
    expect(value?.rows.at(-1)?.nightInputs).toMatchObject({
      wakeAt: wakeAt.toISOString(),
      hrv: 15,
      rhr: 65,
      sleepMinutes: 420,
      resp: null,
      spo2: 97,
    });
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();

    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt: `${today}T08:05:00.000Z`,
    });
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();
  });

  it('waits 90 minutes from the full split-night wake time', async () => {
    vi.setSystemTime(new Date(`${today}T08:00:00Z`));
    mockNights[0]!.wakeAt = new Date(`${today}T07:30:00Z`);
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt: `${today}T09:00:00.000Z`,
    });
  });

  it('does not fix the first sleep segment while the second sleep segment is still pending', async () => {
    // In Berlin, the first segment ends at 02:30 and the next starts at 04:10.
    const earlyWake = new Date(`${today}T01:30:00Z`);
    const night = mockNights[0]!;
    night.wakeAt = earlyWake;
    night.sleepChangedAt = earlyWake;
    night.sleepMinutes = 240;
    vi.setSystemTime(new Date(`${today}T03:00:00Z`));

    const readyAt = `${today}T06:00:00.000Z`;
    const report = await getNativeRecoveryV4(owner, 7, today, readOptions);
    expect(report?.rows.at(-1)?.morning).toMatchObject({
      state: 'provisional',
      readyAt,
    });
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt,
    });
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();

    // At 06:15 local, the joined night is still in progress.
    vi.setSystemTime(new Date(`${today}T05:15:00Z`));
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt,
    });
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();

    // The repository now returns the combined night, ending at 06:20 local.
    night.wakeAt = new Date(`${today}T05:20:00Z`);
    night.sleepChangedAt = new Date(`${today}T05:25:00Z`);
    night.sleepMinutes = 370;
    vi.setSystemTime(new Date(`${today}T05:30:00Z`));
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt: `${today}T06:50:00.000Z`,
    });
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();

    vi.setSystemTime(new Date(`${today}T06:50:00Z`));
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'fixed',
      readyAt: null,
    });
    expect(savedPoint?.nightInputs).toMatchObject({
      sleepMinutes: 370,
      wakeAt: night.wakeAt.toISOString(),
    });
  });

  it('preserves a real zero and its inputs after a new sync changes the report', async () => {
    const sleepEntryIds = ['11111111-2222-4333-8444-555555555555'];
    mockNights[0]!.sleepEntryIds = sleepEntryIds;
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'fixed',
      readyAt: null,
    });
    expect(savedPoint?.score).toBe(0);
    expect(saveRecoveryV4Morning).toHaveBeenCalledWith(
      owner,
      savedPoint,
      'revision-before-calculation',
      'Europe/Berlin',
      sleepEntryIds
    );
    expect(savedPoint?.nightInputs).toMatchObject({
      hrv: 15,
      rhr: 65,
      wakeAt: wakeAt.toISOString(),
      sleepMinutes: 420,
      sleepGoalMinutes: 420,
    });
    expect(savedPoint).not.toHaveProperty('appleHealthNight');

    mockNights[0]!.hrv = 60;
    mockNights[0]!.rhr = 48;
    await finalizeNativeRecoveryV4(owner, today);
    expect(saveRecoveryV4Morning).toHaveBeenCalledTimes(1);

    const row = (
      await getNativeRecoveryV4(owner, 7, today, readOptions)
    )?.rows.at(-1);
    expect(row?.score).toBe(50);
    expect(row?.nightInputs).toMatchObject({ hrv: 60, rhr: 48 });
    expect(row?.morning).toMatchObject({
      state: 'fixed',
      score: 0,
      fixedAt: finalizedAt.toISOString(),
      point: { nightInputs: { hrv: 15, rhr: 65 } },
    });
  });

  it('does not expose saved mornings or allow fixing from another view', async () => {
    await finalizeNativeRecoveryV4(owner, today);
    getRecoveryV4Mornings.mockClear();
    const ownView = await getNativeRecoveryV4(owner, 7, today, readOptions);
    expect(ownView?.rows.at(-1)?.nightInputs).toBeDefined();
    getRecoveryV4Mornings.mockClear();
    const otherView = await getNativeRecoveryV4(owner, 7, today);
    expect(otherView?.rows.at(-1)?.morning.state).toBe('provisional');
    expect(otherView?.rows.at(-1)?.nightInputs).toBeUndefined();
    expect(otherView?.rows.at(-1)).not.toHaveProperty('appleHealthNight');
    expect(getRecoveryV4Mornings).not.toHaveBeenCalled();
  });

  it('preserves the fallback source and range as part of the stored morning input', async () => {
    for (const [index, night] of mockNights.entries()) {
      night.daily = { date: addDays(night.date, -1), resp: index ? 15 : 19 };
    }
    await finalizeNativeRecoveryV4(owner, today);
    const snapshot = recoveryV4MorningSnapshotPointSchema.parse(savedPoint);
    expect(snapshot.nightInputs).toMatchObject({
      resp: 19,
      dailyFallback: { resp: { date: addDays(today, -1) } },
      ranges: { resp: { low: 14.1, high: 15.9 } },
    });
    mockNights[0]!.resp = 14;
    const point = (
      await getNativeRecoveryV4(owner, 7, today, readOptions)
    )?.rows.at(-1);
    expect(point?.nightInputs).toMatchObject({ resp: 14, dailyFallback: {} });
    expect(point?.morning).toMatchObject({ state: 'fixed', point: snapshot });
  });

  it('does not fix missing values or an old day in the local timezone', async () => {
    mockNights[0]!.hrv = null;
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt: null,
    });
    vi.setSystemTime(new Date(`${today}T23:01:00Z`));
    expect(await finalizeNativeRecoveryV4(owner, today)).toBeNull();
    expect(saveRecoveryV4Morning).not.toHaveBeenCalled();
  });

  it('lets a competing DB winner stand and treats a changed night as pending', async () => {
    saveRecoveryV4Morning.mockImplementationOnce(
      async (_id, _point, revision) => {
        expect(revision).toBe('revision-before-calculation');
        expect(
          getRecoveryV4SleepRevision.mock.invocationCallOrder[0]
        ).toBeLessThan(getRecoveryV4Nights.mock.invocationCallOrder[0]!);
        return false;
      }
    );
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'provisional',
      readyAt: null,
    });
    saveRecoveryV4Morning.mockImplementationOnce(async (_id, point) => {
      savedPoint = point;
      return false;
    });
    expect(await finalizeNativeRecoveryV4(owner, today)).toEqual({
      state: 'fixed',
      readyAt: null,
    });
  });
});

it('keeps Apple Health measurements separate from the score provider', async () => {
  getLatestAppleHealthObservations.mockResolvedValueOnce([
    { date: today, source: 'healthkit', sleepMinutes: 20, hrv: 60 },
    {
      date: today,
      source: 'HealthKit',
      sleepMinutes: 420,
      hrv: 0,
      rhr: 48,
      wrist: 35.4,
    },
  ]);
  expect(await getLatestAppleHealthNight(owner, today, today)).toEqual({
    date: today,
    measurements: { sleepMinutes: 420, hrv: null, rhr: 48, wrist: 35.4 },
  });
  getLatestAppleHealthObservations.mockResolvedValueOnce([]);
  expect(await getLatestAppleHealthNight(owner, today, today)).toBeNull();
  expect(getRecoveryV4Nights).not.toHaveBeenCalled();
  expect(getRecoveryV4Mornings).not.toHaveBeenCalled();
});

it('rejects malformed health data in the shared response contracts', async () => {
  const report = await getNativeRecoveryV4(owner, 7, today, readOptions);
  const last = report!.rows.at(-1)!;
  for (const invalid of [
    { score: -1 },
    { status: 'invalid' },
    { morning: undefined },
  ]) {
    expect(
      recoveryV4ResponseSchema.safeParse({
        ...report,
        rows: [{ ...last, ...invalid }],
      }).success
    ).toBe(false);
  }
  for (const invalid of [
    { sleepMinutes: 0 },
    { hrv: -1 },
    { rhr: Infinity },
    { wrist: 99 },
  ]) {
    expect(
      latestAppleHealthNightSchema.safeParse({
        date: today,
        measurements: {
          sleepMinutes: 420,
          hrv: 55,
          rhr: 60,
          wrist: null,
          ...invalid,
        },
      }).success
    ).toBe(false);
  }
});
