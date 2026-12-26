import { vi, beforeEach, describe, expect, it } from 'vitest';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import {
  egvsToSamples,
  parseSystemTime,
  processDexcomEgvs,
} from '../integrations/dexcom/dexcomDataProcessor.js';
import { HEALTH_METRIC_SAMPLES_RESERVED_SOURCES } from '@workspace/shared';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/healthMetricSampleWriter.js', () => ({
  upsertSamplesByDay: vi.fn().mockResolvedValue(1),
}));

const WINDOW = {
  startMs: Date.parse('2026-12-01T00:00:00Z'),
  endMs: Date.parse('2026-12-02T23:59:59Z'),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Dexcom readings to glucose samples', () => {
  it('reads systemTime as UTC whether or not it carries a zone', () => {
    expect(parseSystemTime('2026-12-01T10:00:00')).toBe(
      Date.parse('2026-12-01T10:00:00Z')
    );
    expect(parseSystemTime('2026-12-01T12:00:00+02:00')).toBe(
      Date.parse('2026-12-01T10:00:00Z')
    );
    expect(parseSystemTime('not a time')).toBeNull();
  });

  it('converts mg/dL, keeps mmol/L, and skips readings without a usable value', () => {
    const samples = egvsToSamples([
      { systemTime: '2026-12-01T10:00:00', value: 108.108, unit: 'mg/dL' },
      { systemTime: '2026-12-01T10:05:00', value: 5.5, unit: 'mmol/L' },
      { systemTime: '2026-12-01T10:10:00', value: null, status: 'low' },
      { systemTime: '2026-12-01T10:15:00', value: 120, unit: 'unknown' },
      { systemTime: '2026-12-01T10:20:00', value: 0, unit: 'mg/dL' },
      { systemTime: '2026-12-01T10:25:00', value: 2000, unit: 'mmol/L' },
      { systemTime: null, value: 100, unit: 'mg/dL' },
    ]);
    expect(samples).toEqual([
      { t: '2026-12-01T10:00:00.000Z', mmol_l: 6 },
      { t: '2026-12-01T10:05:00.000Z', mmol_l: 5.5 },
    ]);
  });

  it('keeps one reading per instant, oldest first', () => {
    const samples = egvsToSamples([
      { systemTime: '2026-12-01T10:05:00', value: 6, unit: 'mmol/L' },
      { systemTime: '2026-12-01T10:00:00Z', value: 5, unit: 'mmol/L' },
      { systemTime: '2026-12-01T10:00:00', value: 5.2, unit: 'mmol/L' },
    ]);
    expect(samples).toEqual([
      { t: '2026-12-01T10:00:00.000Z', mmol_l: 5.2 },
      { t: '2026-12-01T10:05:00.000Z', mmol_l: 6 },
    ]);
  });

  it('merges the readings under Dexcom inside the pulled window, by local day', async () => {
    const result = await processDexcomEgvs(
      'user-1',
      'user-1',
      [
        { systemTime: '2026-12-01T23:30:00', value: 90.09, unit: 'mg/dL' },
        { systemTime: '2026-12-02T00:30:00', value: 5, unit: 'mmol/L' },
      ],
      WINDOW,
      'America/New_York'
    );

    expect(result).toEqual({ samples: 2, skipped: 0, days: 1 });
    const [userId, actor, metric, source, flat, options] =
      vi.mocked(upsertSamplesByDay).mock.calls[0];
    expect([userId, actor, metric, source]).toEqual([
      'user-1',
      'user-1',
      'blood_glucose',
      'Dexcom',
    ]);
    expect(options).toEqual({ mode: 'merge', window: WINDOW });
    expect(flat).toEqual([
      {
        entry_date: '2026-12-01',
        timestamp: new Date('2026-12-01T23:30:00Z'),
        device_name: 'Dexcom',
        mmol_l: 5,
      },
      {
        entry_date: '2026-12-01',
        timestamp: new Date('2026-12-02T00:30:00Z'),
        device_name: 'Dexcom',
        mmol_l: 5,
      },
    ]);
  });

  it('writes nothing when a pull has no usable reading', async () => {
    const result = await processDexcomEgvs(
      'user-1',
      'user-1',
      [{ systemTime: '2026-12-01T10:00:00', value: null, status: 'high' }],
      WINDOW,
      'UTC'
    );
    expect(result).toEqual({ samples: 0, skipped: 1, days: 0 });
    expect(upsertSamplesByDay).not.toHaveBeenCalled();

    await processDexcomEgvs('user-1', 'user-1', [], WINDOW, 'UTC');
    expect(upsertSamplesByDay).not.toHaveBeenCalled();
  });

  it('reserves the Dexcom source for the server', () => {
    expect(HEALTH_METRIC_SAMPLES_RESERVED_SOURCES).toContain('Dexcom');
  });
});
