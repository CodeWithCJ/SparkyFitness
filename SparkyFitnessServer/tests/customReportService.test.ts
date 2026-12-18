import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getCustomReportData } from '../services/customReportService.js';
import compareRepository from '../models/compareRepository.js';
import * as compareService from '../services/compareService.js';
import * as rangeService from '../services/adaptiveTdeeRangeService.js';
import * as metricsRepo from '../models/customReportMetricsRepository.js';

vi.mock('../models/compareRepository.js', () => ({
  default: { getCheckInDays: vi.fn() },
}));
vi.mock('../services/compareService.js', () => ({
  loadMetricDays: vi.fn(),
  loadFoodNutrientDays: vi.fn(),
}));
vi.mock('../models/customReportMetricsRepository.js', () => ({
  getWaterDays: vi.fn(),
  getBodyMeasurementDays: vi.fn(),
  getBloodPressureDays: vi.fn(),
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: {
    resolveZonesForUser: vi
      .fn()
      .mockResolvedValue({ floors: [100, 120, 140, 160, 180] }),
  },
}));
vi.mock('../services/adaptiveTdeeRangeService.js', () => ({
  getAdaptiveTdeeRange: vi.fn(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('America/New_York'),
}));

const base = { startDate: '2026-11-10', endDate: '2026-11-20' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getCustomReportData', () => {
  it('returns each requested metric once, from the loaders Compare uses', async () => {
    vi.mocked(compareService.loadMetricDays).mockImplementation(
      async (_u, key) => ({
        '2026-11-12': key === 'protein' ? 120 : 2000,
      })
    );
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['protein', 'calories'],
    });
    expect(result.metrics).toEqual({
      protein: { '2026-11-12': 120 },
      calories: { '2026-11-12': 2000 },
    });
    expect(compareService.loadMetricDays).toHaveBeenCalledTimes(2);
    expect(compareService.loadMetricDays).toHaveBeenCalledWith(
      'u1',
      'protein',
      '2026-11-10',
      '2026-11-20',
      expect.objectContaining({ tz: 'America/New_York' })
    );
  });

  it('reads a rolling metric from 6 days earlier but returns only the days asked for', async () => {
    vi.mocked(compareService.loadMetricDays).mockResolvedValue({
      '2026-11-05': 30,
      '2026-11-10': 25,
      '2026-11-15': 20,
    });
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['bedtimeConsistency'],
    });
    expect(compareService.loadMetricDays).toHaveBeenCalledWith(
      'u1',
      'bedtimeConsistency',
      '2026-11-04',
      '2026-11-20',
      expect.anything()
    );
    expect(result.metrics.bedtimeConsistency).toEqual({
      '2026-11-10': 25,
      '2026-11-15': 20,
    });
  });

  it('does not read earlier for a metric that is not rolling', async () => {
    vi.mocked(compareService.loadMetricDays).mockResolvedValue({});
    await getCustomReportData('u1', { ...base, metrics: ['steps'] });
    expect(compareService.loadMetricDays).toHaveBeenCalledWith(
      'u1',
      'steps',
      '2026-11-10',
      '2026-11-20',
      expect.anything()
    );
  });

  it('reads raw scale weights, skipping days without one', async () => {
    vi.mocked(compareRepository.getCheckInDays).mockResolvedValue([
      { day: '2026-11-10', weight: 81.2, steps: null },
      { day: '2026-11-11', weight: null, steps: 9000 },
      { day: '2026-11-12', weight: 80.9, steps: null },
    ] as never);
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['weight'],
    });
    expect(result.metrics.weight).toEqual({
      '2026-11-10': 81.2,
      '2026-11-12': 80.9,
    });
    expect(compareService.loadMetricDays).not.toHaveBeenCalled();
  });

  it('keeps only expenditure days learned from the person own data, never the formula baseline', async () => {
    vi.mocked(rangeService.getAdaptiveTdeeRange).mockResolvedValue({
      granularity: 'daily',
      days: [
        {
          date: '2026-11-10',
          tdee: 2200,
          confidence: 'LOW',
          isFallback: true,
          daysOfData: 3,
          estimateStatus: 'fallback',
        },
        {
          date: '2026-11-11',
          tdee: 2450,
          confidence: 'HIGH',
          isFallback: false,
          daysOfData: 30,
          estimateStatus: 'adaptive',
        },
        {
          date: '2026-11-12',
          tdee: 2460,
          confidence: 'MEDIUM',
          isFallback: false,
          daysOfData: 31,
          estimateStatus: 'learning',
        },
      ],
    });
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['expenditure'],
    });
    expect(result.metrics.expenditure).toEqual({
      '2026-11-11': 2450,
      '2026-11-12': 2460,
    });
    expect(rangeService.getAdaptiveTdeeRange).toHaveBeenCalledWith('u1', {
      startDate: '2026-11-10',
      endDate: '2026-11-20',
      granularity: 'auto',
    });
  });

  it('weights a training load by the person own heart rate zones only when asked for it', async () => {
    vi.mocked(compareService.loadMetricDays).mockResolvedValue({});
    await getCustomReportData('u1', { ...base, metrics: ['trainingLoad'] });
    expect(compareService.loadMetricDays).toHaveBeenCalledWith(
      'u1',
      'trainingLoad',
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ zoneFloors: [100, 120, 140, 160, 180] })
    );
  });

  it('reads the extra food nutrients through the nutrient loader with their own columns', async () => {
    vi.mocked(compareService.loadFoodNutrientDays).mockImplementation(
      async (_u, column) => ({ '2026-11-12': column === 'sodium' ? 2300 : 31 })
    );
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['fiber', 'sodium', 'saturatedFat'],
    });
    expect(result.metrics).toEqual({
      fiber: { '2026-11-12': 31 },
      sodium: { '2026-11-12': 2300 },
      saturatedFat: { '2026-11-12': 31 },
    });
    const columns = vi
      .mocked(compareService.loadFoodNutrientDays)
      .mock.calls.map((call) => call[1])
      .sort();
    expect(columns).toEqual(['dietary_fiber', 'saturated_fat', 'sodium']);
    expect(compareService.loadMetricDays).not.toHaveBeenCalled();
  });

  it('leaves out a day whose foods recorded none of a micronutrient, rather than charting 0', async () => {
    vi.mocked(compareService.loadFoodNutrientDays).mockResolvedValue({
      '2026-11-11': 0,
      '2026-11-12': 18,
    });
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['fiber'],
    });
    expect(result.metrics.fiber).toEqual({ '2026-11-12': 18 });
  });

  it('reads water, body measurements and blood pressure from their own readers', async () => {
    vi.mocked(metricsRepo.getWaterDays).mockResolvedValue({
      '2026-11-11': 1800,
    });
    vi.mocked(metricsRepo.getBodyMeasurementDays).mockImplementation(
      async (_u, column) => ({ '2026-11-12': column === 'waist' ? 92 : 24.5 })
    );
    vi.mocked(metricsRepo.getBloodPressureDays).mockImplementation(
      async (_u, part) => ({ '2026-11-13': part === 'systolic' ? 121 : 79 })
    );
    const result = await getCustomReportData('u1', {
      ...base,
      metrics: ['water', 'bodyFat', 'waist', 'systolic', 'diastolic'],
    });
    expect(result.metrics).toEqual({
      water: { '2026-11-11': 1800 },
      bodyFat: { '2026-11-12': 24.5 },
      waist: { '2026-11-12': 92 },
      systolic: { '2026-11-13': 121 },
      diastolic: { '2026-11-13': 79 },
    });
    expect(metricsRepo.getBodyMeasurementDays).toHaveBeenCalledWith(
      'u1',
      'body_fat_percentage',
      base.startDate,
      base.endDate
    );
  });
});
