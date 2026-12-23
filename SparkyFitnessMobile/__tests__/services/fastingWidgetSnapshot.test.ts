import { buildFastingWidgetSnapshot } from '../../src/services/fastingWidgetSnapshot';
import type { FastingLog } from '../../src/types/fasting';

const NOW = Date.parse('2026-12-22T12:00:00.000Z');

const fast = (overrides: Partial<FastingLog> = {}): FastingLog => ({
  id: 'fast-1',
  user_id: 'user-1',
  start_time: '2026-12-22T04:00:00.000Z',
  end_time: null,
  target_end_time: '2026-12-22T20:00:00.000Z',
  duration_minutes: null,
  fasting_type: '16:8',
  status: 'ACTIVE',
  created_at: null,
  updated_at: null,
  ...overrides,
});

const build = (
  currentFast: FastingLog | null | undefined,
  overrides: Partial<Parameters<typeof buildFastingWidgetSnapshot>[0]> = {}
) =>
  buildFastingWidgetSnapshot({
    featureState: 'on',
    currentFast,
    targetFastingHours: 18,
    liveTimer: true,
    now: NOW,
    ...overrides,
  });

describe('buildFastingWidgetSnapshot', () => {
  it('writes nothing while the switch or the fast is not known', () => {
    expect(build(fast(), { featureState: 'unknown' })).toBeNull();
    expect(build(undefined)).toBeNull();
  });

  it('says off, with no fast, while Fasting is turned off', () => {
    expect(build(fast(), { featureState: 'off' })).toMatchObject({
      state: 'off',
      fastId: '',
      startMs: 0,
    });
  });

  it('describes a running fast with its goal', () => {
    expect(build(fast())).toEqual({
      state: 'fasting',
      fastId: 'fast-1',
      startMs: Date.parse('2026-12-22T04:00:00.000Z'),
      targetMs: Date.parse('2026-12-22T20:00:00.000Z'),
      canEnd: true,
      startHours: 18,
      liveTimer: true,
    });
  });

  it('leaves a fast with no goal at zero', () => {
    expect(build(fast({ target_end_time: null }))?.targetMs).toBe(0);
  });

  it('offers no End for a fast worked out from meals', () => {
    expect(build(fast({ is_auto_calculated: true }))?.canEnd).toBe(false);
  });

  it('shows the end of an eating window', () => {
    const snapshot = build(
      fast({ is_eating_window: true, eating_window_remaining_minutes: 90 })
    );
    expect(snapshot).toMatchObject({
      state: 'eating',
      targetMs: Date.parse('2026-12-22T20:00:00.000Z'),
      canEnd: false,
    });
  });

  it('counts the minutes left when the window has no end time', () => {
    const snapshot = build(
      fast({
        is_eating_window: true,
        eating_window_remaining_minutes: 90,
        target_end_time: null,
      })
    );
    expect(snapshot?.targetMs).toBe(NOW + 90 * 60_000);
  });

  it('starts a 16 hour fast when no goal is set', () => {
    expect(build(null, { targetFastingHours: undefined })).toMatchObject({
      state: 'none',
      startHours: 16,
    });
  });
});
