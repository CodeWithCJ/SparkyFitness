import { describe, expect, it } from 'vitest';
import { sessionLoadParts } from '@workspace/shared';
import { mergeLinkedWatchSessions } from '../models/reportRepository.js';

const floors = [100, 120, 140, 160, 180];

const watch = {
  day: '2026-12-09',
  durationMinutes: 40,
  avgHeartRate: 165,
  zoneSeconds: [{ zoneIndex: 4, seconds: 2400 }],
  muscularLoad: null,
  effortAssumed: false,
  source: 'garmin',
  calorieLinkId: 'link-1',
};

const lift = {
  day: '2026-12-09',
  durationMinutes: 40,
  avgHeartRate: null,
  zoneSeconds: null,
  muscularLoad: 120,
  effortAssumed: true,
  source: 'sparky',
  calorieLinkId: 'link-1',
};

describe('mergeLinkedWatchSessions', () => {
  it('folds linked lifts into the watch so its heart rate counts once', () => {
    const out = mergeLinkedWatchSessions([watch, lift, { ...lift }]);
    expect(out).toEqual([
      {
        day: '2026-12-09',
        durationMinutes: 40,
        avgHeartRate: 165,
        zoneSeconds: [{ zoneIndex: 4, seconds: 2400 }],
        muscularLoad: 240,
        effortAssumed: true,
      },
    ]);
  });

  it('counts a lift listed before its watch once', () => {
    const out = mergeLinkedWatchSessions([lift, watch]);
    expect(out).toHaveLength(1);
    const total = out.reduce(
      (sum, session) => sum + sessionLoadParts(session, floors).load,
      0
    );
    expect(total).toBe(160);
  });

  it("keeps the synced entry's own sets when they say more", () => {
    const synced = {
      ...watch,
      avgHeartRate: null,
      zoneSeconds: null,
      muscularLoad: 200,
      effortAssumed: false,
      source: 'Liftosaur',
    };
    const [session] = mergeLinkedWatchSessions([synced, lift]);
    expect(session).toMatchObject({ muscularLoad: 200, effortAssumed: false });
    expect(sessionLoadParts(session!, floors).load).toBe(200);
    const weaker = { ...synced, muscularLoad: 50 };
    expect(mergeLinkedWatchSessions([lift, weaker])[0]).toMatchObject({
      muscularLoad: 120,
      effortAssumed: true,
    });
  });

  it('treats an app-logged Manual lift as the logged side', () => {
    const manual = { ...lift, source: 'Manual' };
    const out = mergeLinkedWatchSessions([watch, manual]);
    expect(out).toHaveLength(1);
    expect(sessionLoadParts(out[0]!, floors).load).toBe(160);
    // A Manual entry is never picked as the watch.
    const manualOnly = { ...manual, muscularLoad: null, avgHeartRate: 150 };
    expect(mergeLinkedWatchSessions([manualOnly, lift])).toHaveLength(2);
  });

  it("merges only lifts on the watch's own day", () => {
    const nextDay = { ...lift, day: '2026-12-10' };
    const both = mergeLinkedWatchSessions([watch, nextDay]);
    const alone = mergeLinkedWatchSessions([nextDay]);
    expect(both).toHaveLength(2);
    expect(both.find((s) => s.day === '2026-12-10')).toEqual(alone[0]);
  });

  it('adds up a synced session stored as several entries first', () => {
    const garmin = {
      ...watch,
      avgHeartRate: null,
      zoneSeconds: null,
      effortAssumed: false,
    };
    const a = { ...garmin, durationMinutes: 20, muscularLoad: 80 };
    const b = { ...garmin, durationMinutes: 20, muscularLoad: 20 };
    const manual = { ...lift, source: 'Manual', muscularLoad: 60 };
    for (const order of [
      [a, b, manual],
      [b, a, manual],
      [manual, b, a],
    ]) {
      const out = mergeLinkedWatchSessions(order);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ durationMinutes: 40, muscularLoad: 100 });
      expect(sessionLoadParts(out[0]!, floors).load).toBe(100);
    }
  });

  it('combines the heart rate of a several-entry synced session once', () => {
    const half = {
      ...watch,
      durationMinutes: 20,
      zoneSeconds: [{ zoneIndex: 4, seconds: 1200 }],
    };
    const [session] = mergeLinkedWatchSessions([half, { ...half }, lift]);
    // 40 min in zone 4 is 160, above the 120 of the sets.
    expect(sessionLoadParts(session!, floors).load).toBe(160);
  });

  it('keeps whole-session zones stored on the first Garmin entry only', () => {
    const first = {
      ...watch,
      durationMinutes: 20,
      avgHeartRate: null,
      zoneSeconds: [{ zoneIndex: 4, seconds: 2400 }],
    };
    const second = { ...first, zoneSeconds: null };
    for (const order of [
      [first, second, lift],
      [lift, second, first],
    ]) {
      const [session] = mergeLinkedWatchSessions(order);
      expect(sessionLoadParts(session!, floors).load).toBe(160);
    }
  });

  it("keeps an entry's average heart rate when the zones cover only part", () => {
    // Both 20-minute entries average zone 4; only the first has its own
    // 1200 s of zones, which cover half the session.
    const first = {
      ...watch,
      durationMinutes: 20,
      avgHeartRate: 165,
      zoneSeconds: [{ zoneIndex: 4, seconds: 1200 }],
    };
    const second = { ...first, zoneSeconds: null };
    for (const order of [
      [first, second, lift],
      [lift, second, first],
    ]) {
      const [session] = mergeLinkedWatchSessions(order);
      expect(sessionLoadParts(session!, floors).load).toBe(160);
    }
  });

  it('keeps the zones of an entry with no average heart rate next to an uncovered average', () => {
    // 1200 s in zone 5 and no average on the first entry; the second has an
    // average of 100 bpm and no zones. Zones add 100, the other 20 min zone 1.
    const zoned = {
      ...watch,
      durationMinutes: 20,
      avgHeartRate: null,
      zoneSeconds: [{ zoneIndex: 5, seconds: 1200 }],
    };
    const averaged = {
      ...watch,
      durationMinutes: 20,
      avgHeartRate: 100,
      zoneSeconds: null,
    };
    const quietLift = { ...lift, muscularLoad: 40 };
    for (const order of [
      [zoned, averaged, quietLift],
      [quietLift, averaged, zoned],
    ]) {
      const [session] = mergeLinkedWatchSessions(order);
      expect(sessionLoadParts(session!, floors).load).toBe(120);
    }
  });

  it('weights each uncovered entry by its own zone before combining', () => {
    // Uncovered 20-minute entries at 100 bpm (zone 1) and 160 bpm (zone 4),
    // beside a zone-1 entry: 20 + 20 + 80 = 120, not their 130 bpm average.
    const zoned = {
      ...watch,
      durationMinutes: 20,
      avgHeartRate: null,
      zoneSeconds: [{ zoneIndex: 1, seconds: 1200 }],
    };
    const low = { ...zoned, avgHeartRate: 100, zoneSeconds: null };
    const high = { ...low, avgHeartRate: 160 };
    const quietLift = { ...lift, durationMinutes: 20, muscularLoad: 40 };
    for (const order of [
      [zoned, low, high, quietLift],
      [quietLift, high, low, zoned],
    ]) {
      const [session] = mergeLinkedWatchSessions(order);
      expect(sessionLoadParts(session!, floors).load).toBe(120);
    }
  });

  it("uses the logged lift's heart rate when the synced side has none", () => {
    // 40 min at 160 bpm is zone 4: 160 points, above the 120 of the sets.
    const noHr = { ...watch, avgHeartRate: null, zoneSeconds: null };
    const liftWithHr = { ...lift, source: 'Manual', avgHeartRate: 160 };
    for (const order of [
      [noHr, liftWithHr],
      [liftWithHr, noHr],
    ]) {
      const out = mergeLinkedWatchSessions(order);
      expect(out).toHaveLength(1);
      expect(sessionLoadParts(out[0]!, floors)).toEqual({
        load: 160,
        muscular: 0,
      });
    }
    // With heart rate on both sides, only the synced side's counts.
    const [both] = mergeLinkedWatchSessions([watch, liftWithHr]);
    expect(both).toMatchObject({ avgHeartRate: 165 });
  });

  it('keeps the higher heart rate load of a hard linked watch workout', () => {
    // 40 min in zone 4 is 160 points; one lift at RPE 6 is 120.
    const [session] = mergeLinkedWatchSessions([watch, lift]);
    expect(sessionLoadParts(session!, floors)).toEqual({
      load: 160,
      muscular: 0,
    });
  });

  it('lets the sets win over a quiet linked watch', () => {
    const quiet = {
      ...watch,
      avgHeartRate: 100,
      zoneSeconds: [{ zoneIndex: 1, seconds: 2400 }],
    };
    const [session] = mergeLinkedWatchSessions([quiet, lift]);
    expect(sessionLoadParts(session!, floors)).toEqual({
      load: 120,
      muscular: 120,
    });
  });

  it('counts a hand-logged run and its watch copy once', () => {
    // A 30 minute run logged by hand and the watch's copy of it.
    const run = {
      ...lift,
      durationMinutes: 30,
      muscularLoad: null,
      effortAssumed: false,
      source: 'manual',
    };
    const watchRun = { ...watch, durationMinutes: 30 };
    for (const order of [
      [watchRun, run],
      [run, watchRun],
    ]) {
      const out = mergeLinkedWatchSessions(order);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ durationMinutes: 30, avgHeartRate: 165 });
    }
  });

  it('counts a logged run inside a linked session once with its lifts', () => {
    const run = {
      ...lift,
      durationMinutes: 10,
      muscularLoad: null,
      source: 'manual',
    };
    const [session, ...rest] = mergeLinkedWatchSessions([watch, run, lift]);
    expect(rest).toHaveLength(0);
    expect(session).toMatchObject({ durationMinutes: 40, muscularLoad: 120 });
  });

  it('keeps the watch alone when no linked logged entry survived', () => {
    // A zero-length logged entry never reaches here.
    expect(mergeLinkedWatchSessions([watch])).toHaveLength(1);
  });

  it('leaves unlinked and differently linked sessions alone', () => {
    const other = { ...lift, calorieLinkId: 'link-2' };
    const unlinked = { ...watch, calorieLinkId: null };
    expect(mergeLinkedWatchSessions([unlinked, other])).toHaveLength(2);
  });
});

describe('mergeLinkedWatchSessions, two synced workouts', () => {
  const primary = {
    ...watch,
    source: 'healthkit',
    calorieLinkRole: 'primary',
  };
  const secondary = {
    ...watch,
    source: 'garmin',
    calorieLinkRole: 'secondary',
  };

  it('keeps one session for the same run from two sources', () => {
    for (const rows of [
      [primary, secondary],
      [secondary, primary],
    ]) {
      const out = mergeLinkedWatchSessions(rows);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ avgHeartRate: 165 });
    }
  });

  it('gives the kept side the heart rate of the dropped one when it has none', () => {
    const noHeartRate = {
      ...secondary,
      avgHeartRate: 0,
      zoneSeconds: null,
    };
    const [session] = mergeLinkedWatchSessions([primary, noHeartRate]);
    expect(session).toMatchObject({
      avgHeartRate: 165,
      zoneSeconds: [{ zoneIndex: 4, seconds: 2400 }],
    });
  });

  it('keeps its own heart rate when it has one', () => {
    const own = { ...secondary, avgHeartRate: 150, zoneSeconds: null };
    const [session] = mergeLinkedWatchSessions([primary, own]);
    expect(session).toMatchObject({ avgHeartRate: 150, zoneSeconds: null });
  });

  it('does not copy a zero heart rate from the dropped side', () => {
    const empty = { ...primary, avgHeartRate: 0, zoneSeconds: null };
    const none = { ...secondary, avgHeartRate: null, zoneSeconds: null };
    const [session] = mergeLinkedWatchSessions([empty, none]);
    expect(session).toMatchObject({ avgHeartRate: null, zoneSeconds: null });
  });

  it('keeps a primary whose secondary is on another day or link', () => {
    const otherDay = { ...secondary, day: '2026-12-10' };
    expect(mergeLinkedWatchSessions([primary, otherDay])).toHaveLength(2);
    const otherLink = { ...secondary, calorieLinkId: 'link-2' };
    expect(mergeLinkedWatchSessions([primary, otherLink])).toHaveLength(2);
  });

  it('takes a supplier value once for a side of several entries', () => {
    const primary = {
      ...watch,
      calorieLinkRole: 'primary',
      linkSupplies: ['route', 'heart_rate'],
      durationMinutes: 30,
      avgHeartRate: 150,
      zoneSeconds: null,
    };
    const secondary = {
      ...watch,
      calorieLinkRole: 'secondary',
      linkSupplies: ['exercises'],
      durationMinutes: 20,
      avgHeartRate: 120,
      zoneSeconds: null,
    };

    const out = mergeLinkedWatchSessions([
      primary,
      secondary,
      { ...secondary },
    ]);

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ durationMinutes: 30, avgHeartRate: 150 });
  });

  it('uses the logged heart rate when a link without roles chooses it', () => {
    const [session] = mergeLinkedWatchSessions([
      { ...watch, avgHeartRate: 120, zoneSeconds: null },
      { ...lift, avgHeartRate: 160, linkSupplies: ['exercises', 'heart_rate'] },
    ]);

    expect(session).toMatchObject({ durationMinutes: 40, avgHeartRate: 160 });
  });

  it('keeps the heart rate the zones left uncovered when time is replaced', () => {
    const secondary = {
      ...watch,
      calorieLinkRole: 'secondary',
      durationMinutes: 20,
      zoneSeconds: null,
      avgHeartRate: 130,
    };
    const [session] = mergeLinkedWatchSessions([
      {
        ...watch,
        calorieLinkRole: 'primary',
        linkSupplies: ['route'],
        zoneSeconds: null,
        avgHeartRate: null,
      },
      { ...secondary, zoneSeconds: [{ zoneIndex: 2, seconds: 600 }] },
      secondary,
    ]);

    expect(session).toMatchObject({
      durationMinutes: 40,
      uncoveredHeartRate: [{ minutes: 20, bpm: 130 }],
    });
  });
});
