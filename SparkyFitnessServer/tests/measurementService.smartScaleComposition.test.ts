import { beforeEach, describe, expect, it, vi } from 'vitest';
import measurementRepository from '../models/measurementRepository.js';
import measurementService from '../services/measurementService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(),
}));
vi.mock('../models/measurementRepository');
vi.mock('../models/userRepository');
vi.mock('../models/exerciseRepository');
vi.mock('../models/exerciseEntry');
vi.mock('../models/sleepRepository');
vi.mock('../models/waterContainerRepository');
vi.mock('../models/activityDetailsRepository');

// Muscle mass, bone mass, and body water used to have no handler, so every
// provider's values fell through to auto-created custom_measurements
// categories. They now share the check-in write path with weight and body fat.
describe('smart-scale composition routes to check_in_measurements', () => {
  const userId = 'user-123';
  const actingUserId = 'user-123';

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadUserTimezone).mockResolvedValue('UTC');
    measurementRepository.getCustomCategories = vi.fn().mockResolvedValue([]);
    // A fresh create stores what it was given.
    measurementRepository.createCustomCategory = vi
      .fn()
      .mockImplementation(async (data) => ({
        id: 'cat-new',
        created: true,
        category: { ...data, id: 'cat-new' },
      }));
    measurementRepository.bulkUpsertCustomMeasurements = vi
      .fn()
      .mockResolvedValue([{ id: 'entry-1' }]);
    measurementRepository.bulkUpsertCheckInMeasurements = vi
      .fn()
      .mockResolvedValue([{ id: 'checkin-1' }]);
  });

  const checkInWrites = () =>
    // @ts-expect-error vi.fn() assignment above is untyped on the repository
    measurementRepository.bulkUpsertCheckInMeasurements.mock.calls[0][2];

  it('writes Garmin column-named types into their check-in columns', async () => {
    await measurementService.processHealthData(
      [
        {
          type: 'muscle_mass_kg',
          value: 34.2,
          date: '2026-07-30',
          source: 'garmin',
        },
        {
          type: 'bone_mass_kg',
          value: 3.1,
          date: '2026-07-30',
          source: 'garmin',
        },
        {
          type: 'body_water_percentage',
          value: 55.4,
          date: '2026-07-30',
          source: 'garmin',
        },
      ],
      userId,
      actingUserId
    );

    expect(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).toHaveBeenCalledTimes(1);
    expect(
      checkInWrites().map((w: { measurements: unknown }) => w.measurements)
    ).toEqual([
      { muscle_mass_kg: 34.2 },
      { bone_mass_kg: 3.1 },
      { body_water_percentage: 55.4 },
    ]);
    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).not.toHaveBeenCalled();
  });

  it('maps Health Connect bone mass spellings onto bone_mass_kg', async () => {
    await measurementService.processHealthData(
      [
        {
          type: 'BoneMass',
          value: 3.4,
          date: '2026-07-30',
          source: 'HealthConnect',
        },
        {
          type: 'bone_mass',
          value: 3.5,
          date: '2026-07-31',
          source: 'HealthConnect',
        },
      ],
      userId,
      actingUserId
    );

    expect(
      checkInWrites().map((w: { measurements: unknown }) => w.measurements)
    ).toEqual([{ bone_mass_kg: 3.4 }, { bone_mass_kg: 3.5 }]);
  });

  describe('timestamped body water', () => {
    const date = '2026-08-03';
    const source = 'Health Connect';
    const timestamp = date + 'T07:00:00Z';
    const water = { date, source, timestamp, type: 'BodyWaterMass', value: 40 };
    const percentage = { ...water, type: 'body_water_percentage', value: 50 };
    const weight = { ...water, type: 'weight', value: 80 };

    it.each([
      ['equivalent offset', '2026-08-03T00:00:00-07:00'],
      ['epoch milliseconds', Date.parse(timestamp)],
      ['space separator', '2026-08-03 07:00:00Z'],
      ['Date', new Date(timestamp)],
    ])(
      'matches a later entry by instant in both directions (%s)',
      async (_, time) => {
        const result = await measurementService.processHealthData(
          [
            water,
            percentage,
            { ...weight, timestamp: time },
            { ...weight, value: 82, source: 'Garmin' },
            { ...weight, value: 0 },
          ],
          userId,
          actingUserId
        );
        // A rejected weight must not make the valid pair ambiguous.
        expect(result.errors).toHaveLength(1);
        const [mass, pct] = checkInWrites();
        expect(mass.measurements).toEqual({ body_water_percentage: 50 });
        expect(mass.bodyWaterMassKg).toBe(40);
        expect(pct.bodyWaterMassKg).toBe(40);
      }
    );

    it.each([
      ['another source', [{ ...weight, source: 'Garmin' }]],
      ['another day', [{ ...weight, date: '2026-08-04' }]],
      ['another instant', [{ ...weight, timestamp: date + 'T18:00:00Z' }]],
      ['conflicting weights', [weight, { ...weight, value: 81 }]],
      ['duplicate weights', [weight, weight]],
    ] as const)('keeps the daily fallback for %s', async (_, candidates) => {
      await measurementService.processHealthData(
        [water, percentage, ...candidates],
        userId,
        actingUserId
      );
      const [mass, pct] = checkInWrites();
      expect(mass.fromWeight(82)).toEqual({ body_water_percentage: 48.78 });
      expect(mass.bodyWaterMassKg).toBe(40);
      expect(pct.bodyWaterMassKg).toBeUndefined();
    });

    it('uses a real midnight supplied in date when timestamp is absent', async () => {
      const midnight = date + 'T00:00:00.000Z';
      await measurementService.processHealthData(
        [
          { ...weight, timestamp: undefined, date: midnight },
          { ...water, timestamp: midnight },
        ],
        userId,
        actingUserId
      );
      expect(checkInWrites()[1].measurements).toEqual({
        body_water_percentage: 50,
      });
    });

    it.each([undefined, '', date, date + 'Z', 'invalid'])(
      'does not pair synthetic midnight with a real midnight (%s)',
      async (time) => {
        await measurementService.processHealthData(
          [
            { ...water, timestamp: time },
            { ...percentage, timestamp: time },
            { ...weight, timestamp: date + 'T00:00:00Z' },
          ],
          userId,
          actingUserId
        );
        const [mass, pct] = checkInWrites();
        expect(mass.fromWeight(82)).toEqual({ body_water_percentage: 48.78 });
        expect(pct.bodyWaterMassKg).toBeUndefined();
      }
    );
  });

  it('keeps lean body mass as a custom measurement', async () => {
    await measurementService.processHealthData(
      [
        {
          type: 'lean_body_mass',
          value: 60,
          date: '2026-07-30',
          source: 'HealthConnect',
        },
      ],
      userId,
      actingUserId
    );

    expect(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).not.toHaveBeenCalled();
    expect(
      measurementRepository.bulkUpsertCustomMeasurements
    ).toHaveBeenCalledTimes(1);
  });

  it('rejects an out-of-range body water percentage instead of storing it', async () => {
    const result = await measurementService.processHealthData(
      [
        {
          type: 'body_water_percentage',
          value: 155,
          date: '2026-07-30',
          source: 'garmin',
        },
      ],
      userId,
      actingUserId
    );

    expect(
      measurementRepository.bulkUpsertCheckInMeasurements
    ).not.toHaveBeenCalled();
    expect(result.errors.length).toBe(1);
  });
});
