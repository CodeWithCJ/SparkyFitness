import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'.
import request from 'supertest';
import express from 'express';
import measurementService from '../services/measurementService.js';
import errorHandler from '../middleware/errorHandler.js';
import measurementRoutes from '../routes/measurementRoutes.js';
import { CustomCategoryExistsError, ValidationError } from '../utils/errors.js';

vi.mock('../services/measurementService.js', () => ({
  default: {
    processHealthData: vi.fn(),
    getWaterIntake: vi.fn(),
    getWaterIntakeByDateRange: vi.fn(),
    getCheckInMeasurements: vi.fn(),
    updateCheckInMeasurements: vi.fn(),
    deleteCheckInMeasurements: vi.fn(),
    getLatestCheckInMeasurementsOnOrBeforeDate: vi.fn(),
    getCustomMeasurementEntriesByDate: vi.fn(),
    getCustomMeasurementTimelineEntries: vi.fn(),
    getLatestManualCustomEntriesOnOrBeforeDate: vi.fn(),
    getCheckInMeasurementsByDateRange: vi.fn(),
    getFirstMeasurementDay: vi.fn(),
    getCustomMeasurementsByDateRange: vi.fn(),
    createCustomCategory: vi.fn(),
    updateCustomCategory: vi.fn(),
    deleteCustomCategory: vi.fn(),
    getRoutinesForDay: vi.fn(),
    logRoutine: vi.fn(),
  },
}));

import type { Request, Response, NextFunction } from 'express';

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () => (req: Request, res: Response, next: NextFunction) => next()
  ),
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = req.originalUserId ?? req.userId;
    next();
  },
  isAdmin: (req: Request, _res: Response, next: NextFunction) => next(),
}));

function createApp(originalUserId?: string) {
  const app = express();
  // Simulate the global JSON parser in SparkyFitnessServer.ts
  app.use(express.json());
  app.use((req, _res, next) => {
    req.userId = 'test-user-id';
    if (originalUserId) req.originalUserId = originalUserId;
    next();
  });
  app.use('/api/measurements', measurementRoutes);
  app.use(errorHandler);
  return app;
}

const app = createApp();

describe('Measurement Routes - POST /health-data', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('successfully parses valid JSON array when Content-Type is application/json', async () => {
    const payload = [
      {
        type: 'weight',
        value: 73.05,
        date: '2026-05-05',
        source: 'home_assistant',
      },
    ];
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist
    measurementService.processHealthData.mockResolvedValue({
      success: true,
      count: 1,
    });

    const res = await request(app)
      .post('/api/measurements/health-data')
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, count: 1 });
    expect(measurementService.processHealthData).toHaveBeenCalledWith(
      payload,
      'test-user-id',
      'test-user-id',
      { legacyWorkoutSetMinutes: true }
    );
  });

  it('successfully parses single JSON object when Content-Type is application/json', async () => {
    const payload = {
      type: 'weight',
      value: 73.05,
      date: '2026-05-05',
      source: 'home_assistant',
    };
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist
    measurementService.processHealthData.mockResolvedValue({
      success: true,
      count: 1,
    });

    const res = await request(app)
      .post('/api/measurements/health-data')
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(res.statusCode).toBe(200);
    expect(measurementService.processHealthData).toHaveBeenCalledWith(
      [payload],
      'test-user-id',
      'test-user-id',
      { legacyWorkoutSetMinutes: true }
    );
  });

  it('successfully parses raw text JSON array when Content-Type is text/plain', async () => {
    const payload =
      '[{"type":"weight","value":73.05,"date":"2026-05-05","source":"home_assistant"}]';
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist
    measurementService.processHealthData.mockResolvedValue({
      success: true,
      count: 1,
    });

    const res = await request(app)
      .post('/api/measurements/health-data')
      .set('Content-Type', 'text/plain')
      .send(payload);

    expect(res.statusCode).toBe(200);
    expect(measurementService.processHealthData).toHaveBeenCalledWith(
      [
        {
          type: 'weight',
          value: 73.05,
          date: '2026-05-05',
          source: 'home_assistant',
        },
      ],
      'test-user-id',
      'test-user-id',
      { legacyWorkoutSetMinutes: true }
    );
  });

  it('successfully parses concatenated JSON strings when Content-Type is text/plain', async () => {
    const payload =
      '{"type":"weight","value":73.05}{"type":"blood_pressure","value":120}';
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist
    measurementService.processHealthData.mockResolvedValue({
      success: true,
      count: 2,
    });

    const res = await request(app)
      .post('/api/measurements/health-data')
      .set('Content-Type', 'text/plain')
      .send(payload);

    expect(res.statusCode).toBe(200);
    expect(measurementService.processHealthData).toHaveBeenCalledWith(
      [
        { type: 'weight', value: 73.05 },
        { type: 'blood_pressure', value: 120 },
      ],
      'test-user-id',
      'test-user-id',
      { legacyWorkoutSetMinutes: true }
    );
  });

  it('treats X-Workout-Model-Version >= 2 as the seconds-based set model', async () => {
    const payload = [
      {
        type: 'Workout',
        timestamp: '2026-05-05T10:00:00Z',
        activityType: 'Plank',
        sets: [{ set_number: 1, set_type: 'Working Set', duration: 300 }],
      },
    ];
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist
    measurementService.processHealthData.mockResolvedValue({
      success: true,
      count: 1,
    });

    const res = await request(app)
      .post('/api/measurements/health-data')
      .set('Content-Type', 'application/json')
      .set('X-Workout-Model-Version', '2')
      .send(payload);

    expect(res.statusCode).toBe(200);
    expect(measurementService.processHealthData).toHaveBeenCalledWith(
      payload,
      'test-user-id',
      'test-user-id',
      { legacyWorkoutSetMinutes: false }
    );
  });

  it('returns 400 when the array contains non-object elements', async () => {
    const res = await request(app)
      .post('/api/measurements/health-data')
      .set('Content-Type', 'application/json')
      .send([null]);

    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({
      error:
        'Invalid health data format. All entries must be non-null objects.',
    });
  });
});

describe('Measurement Routes - GET /api/measurements/water-intake-range/:startDate/:endDate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service rows with 200', async () => {
    const rows = [{ entry_date: '2026-08-30', water_ml: 750 }];
    vi.mocked(measurementService.getWaterIntakeByDateRange).mockResolvedValue(
      rows
    );

    const res = await request(app).get(
      '/api/measurements/water-intake-range/2026-08-01/2026-08-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(rows);
  });

  it('forwards the validated window to the service', async () => {
    vi.mocked(measurementService.getWaterIntakeByDateRange).mockResolvedValue(
      []
    );

    await request(app).get(
      '/api/measurements/water-intake-range/2026-08-01/2026-08-30'
    );

    expect(measurementService.getWaterIntakeByDateRange).toHaveBeenCalledWith(
      'test-user-id',
      'test-user-id',
      '2026-08-01',
      '2026-08-30'
    );
  });

  it('rejects a malformed date with 400 before reaching the service', async () => {
    vi.mocked(measurementService.getWaterIntakeByDateRange).mockResolvedValue(
      []
    );

    const res = await request(app).get(
      '/api/measurements/water-intake-range/not-a-date/2026-08-30'
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('startDate');
    expect(measurementService.getWaterIntakeByDateRange).not.toHaveBeenCalled();
  });

  it('rejects a well-formed but impossible date with 400', async () => {
    vi.mocked(measurementService.getWaterIntakeByDateRange).mockResolvedValue(
      []
    );

    const res = await request(app).get(
      '/api/measurements/water-intake-range/2026-02-30/2026-08-30'
    );

    expect(res.statusCode).toBe(400);
    expect(measurementService.getWaterIntakeByDateRange).not.toHaveBeenCalled();
  });

  it('maps a Forbidden-prefixed service error to 403', async () => {
    vi.mocked(measurementService.getWaterIntakeByDateRange).mockRejectedValue(
      new Error('Forbidden: You do not have permission to view this data.')
    );

    const res = await request(app).get(
      '/api/measurements/water-intake-range/2026-08-01/2026-08-30'
    );

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({
      error: 'Forbidden: You do not have permission to view this data.',
    });
  });

  it('passes any other service error to the error handler', async () => {
    vi.mocked(measurementService.getWaterIntakeByDateRange).mockRejectedValue(
      new Error('boom')
    );

    const res = await request(app).get(
      '/api/measurements/water-intake-range/2026-08-01/2026-08-30'
    );

    expect(res.statusCode).toBe(500);
  });
});

describe('Measurement Routes - GET /api/measurements/water-intake/:date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service result with 200 for a valid date', async () => {
    const waterTotals = {
      water_ml: 750,
      manual_ml: 750,
      ledger_ml: 750,
      food_ml: 0,
    };
    vi.mocked(measurementService.getWaterIntake).mockResolvedValue(waterTotals);

    const res = await request(app).get(
      '/api/measurements/water-intake/2026-08-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(waterTotals);
  });

  it('rejects a malformed date with 400 before reaching the service', async () => {
    const res = await request(app).get(
      '/api/measurements/water-intake/not-a-date'
    );

    expect(res.statusCode).toBe(400);
    expect(measurementService.getWaterIntake).not.toHaveBeenCalled();
  });

  it('rejects a well-formed but impossible date with 400', async () => {
    const res = await request(app).get(
      '/api/measurements/water-intake/2026-02-30'
    );

    expect(res.statusCode).toBe(400);
    expect(measurementService.getWaterIntake).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - GET /api/measurements/check-in/:date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service result with 200 for a valid date', async () => {
    vi.mocked(measurementService.getCheckInMeasurements).mockResolvedValue({
      weight: 72.5,
    });

    const res = await request(app).get('/api/measurements/check-in/2026-08-30');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ weight: 72.5 });
  });

  it('rejects a malformed date with 400 before reaching the service', async () => {
    const res = await request(app).get('/api/measurements/check-in/not-a-date');

    expect(res.statusCode).toBe(400);
    expect(measurementService.getCheckInMeasurements).not.toHaveBeenCalled();
  });

  it('rejects a well-formed but impossible date with 400', async () => {
    const res = await request(app).get('/api/measurements/check-in/2026-02-30');

    expect(res.statusCode).toBe(400);
    expect(measurementService.getCheckInMeasurements).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - GET /api/measurements/check-in/latest-on-or-before-date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service result with 200 for a valid date', async () => {
    vi.mocked(
      measurementService.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({ weight: 72.5 });

    const res = await request(app).get(
      '/api/measurements/check-in/latest-on-or-before-date?date=2026-08-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ weight: 72.5 });
  });

  it('rejects a malformed date query param with 400 before reaching the service', async () => {
    const res = await request(app).get(
      '/api/measurements/check-in/latest-on-or-before-date?date=not-a-date'
    );

    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getLatestCheckInMeasurementsOnOrBeforeDate
    ).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - GET /api/measurements/custom-entries/:date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service result with 200 for a valid date', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementEntriesByDate
    ).mockResolvedValue([]);

    const res = await request(app).get(
      '/api/measurements/custom-entries/2026-08-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('opts into timestamp-day reads without changing the legacy route', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementTimelineEntries
    ).mockResolvedValue([]);
    const res = await request(app).get(
      '/api/measurements/custom-entries/2026-11-03?byTimestamp=true'
    );
    expect(res.statusCode).toBe(200);
    expect(
      measurementService.getCustomMeasurementTimelineEntries
    ).toHaveBeenCalledWith('test-user-id', 'test-user-id', '2026-11-03');
    expect(
      measurementService.getCustomMeasurementEntriesByDate
    ).not.toHaveBeenCalled();
  });

  it('rejects invalid timestamp-day modes before reaching either service', async () => {
    const res = await request(app).get(
      '/api/measurements/custom-entries/2026-11-03?byTimestamp=invalid'
    );
    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getCustomMeasurementTimelineEntries
    ).not.toHaveBeenCalled();
  });

  it('rejects a malformed date with 400 before reaching the service', async () => {
    const res = await request(app).get(
      '/api/measurements/custom-entries/not-a-date'
    );

    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getCustomMeasurementEntriesByDate
    ).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - GET /api/measurements/first-measurement-day', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the first day for the user the request acts for', async () => {
    vi.mocked(measurementService.getFirstMeasurementDay).mockResolvedValue(
      '2019-04-02'
    );

    const res = await request(app).get(
      '/api/measurements/first-measurement-day'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ day: '2019-04-02' });
    expect(measurementService.getFirstMeasurementDay).toHaveBeenCalledWith(
      'test-user-id'
    );
  });

  it('returns null when nothing is recorded', async () => {
    vi.mocked(measurementService.getFirstMeasurementDay).mockResolvedValue(
      null
    );

    const res = await request(app).get(
      '/api/measurements/first-measurement-day'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ day: null });
  });
});

describe('Measurement Routes - GET /api/measurements/check-in-measurements-range/:startDate/:endDate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service result with 200 for a valid range', async () => {
    vi.mocked(
      measurementService.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([{ entry_date: '2026-08-30', weight: 72.5 }]);

    const res = await request(app).get(
      '/api/measurements/check-in-measurements-range/2026-08-01/2026-08-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([{ entry_date: '2026-08-30', weight: 72.5 }]);
  });

  it('rejects a malformed startDate with 400 before reaching the service', async () => {
    const res = await request(app).get(
      '/api/measurements/check-in-measurements-range/not-a-date/2026-08-30'
    );

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('startDate');
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });

  it('rejects a well-formed but impossible date with 400', async () => {
    const res = await request(app).get(
      '/api/measurements/check-in-measurements-range/2026-02-30/2026-08-30'
    );

    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getCheckInMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - GET /api/measurements/custom-measurements-range/:categoryId/:startDate/:endDate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service result with 200 for a valid range', async () => {
    vi.mocked(
      measurementService.getCustomMeasurementsByDateRange
    ).mockResolvedValue([]);

    const res = await request(app).get(
      '/api/measurements/custom-measurements-range/cat-1/2026-08-01/2026-08-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('rejects a malformed startDate with 400 before reaching the service', async () => {
    const res = await request(app).get(
      '/api/measurements/custom-measurements-range/cat-1/not-a-date/2026-08-30'
    );

    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getCustomMeasurementsByDateRange
    ).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - GET /custom-entries/latest-manual-on-or-before-date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the per-category latest manual values and passes the day through', async () => {
    vi.mocked(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).mockResolvedValue([
      {
        id: 'entry-1',
        category_id: 'cat-1',
        value: '72.5',
        entry_date: '2026-05-04',
        source: 'manual',
      },
    ]);

    const res = await request(app).get(
      '/api/measurements/custom-entries/latest-manual-on-or-before-date?date=2026-05-10'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([
      {
        id: 'entry-1',
        category_id: 'cat-1',
        value: '72.5',
        entry_date: '2026-05-04',
        source: 'manual',
      },
    ]);
    // Both actor and target resolve to the authenticated user.
    expect(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).toHaveBeenCalledWith('test-user-id', 'test-user-id', '2026-05-10');
  });

  it('is not captured by the /custom-entries/:date route', async () => {
    // The literal segment and the date parameter share a prefix; if the literal
    // route were registered second it would read as date="latest-manual-...".
    vi.mocked(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).mockResolvedValue([]);

    const res = await request(app).get(
      '/api/measurements/custom-entries/latest-manual-on-or-before-date?date=2026-05-10'
    );

    expect(res.statusCode).toBe(200);
    expect(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing date with 400', async () => {
    const res = await request(app).get(
      '/api/measurements/custom-entries/latest-manual-on-or-before-date'
    );

    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).not.toHaveBeenCalled();
  });

  it('rejects a malformed date with 400 instead of letting it reach the database', async () => {
    const res = await request(app).get(
      '/api/measurements/custom-entries/latest-manual-on-or-before-date?date=05-10-2026'
    );

    expect(res.statusCode).toBe(400);
    expect(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).not.toHaveBeenCalled();
  });

  it('maps a Forbidden-prefixed service error to 403', async () => {
    vi.mocked(
      measurementService.getLatestManualCustomEntriesOnOrBeforeDate
    ).mockRejectedValue(
      new Error('Forbidden: You do not have permission to view this data.')
    );

    const res = await request(app).get(
      '/api/measurements/custom-entries/latest-manual-on-or-before-date?date=2026-05-10'
    );

    expect(res.statusCode).toBe(403);
  });
});

describe('Measurement Routes - POST /api/measurements/custom-categories', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers 409 when the user already has a category with that name', async () => {
    vi.mocked(measurementService.createCustomCategory).mockRejectedValue(
      new CustomCategoryExistsError('Waist')
    );

    const res = await request(app)
      .post('/api/measurements/custom-categories')
      .send({ name: 'Waist', frequency: 'Daily', measurement_type: 'cm' });

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      error: 'A category named "Waist" already exists.',
    });
  });

  it('answers 400 with the allowed values for an unknown frequency', async () => {
    const res = await request(app)
      .post('/api/measurements/custom-categories')
      .send({ name: 'Bad', frequency: 'Unlimited', measurement_type: 'unit' });

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('All, Daily, Hourly');
    expect(measurementService.createCustomCategory).not.toHaveBeenCalled();
  });

  it('answers 400 for an unknown frequency on update', async () => {
    const res = await request(app)
      .put(
        '/api/measurements/custom-categories/3fa85f64-5717-4562-b3fc-2c963f66afa6'
      )
      .send({ frequency: 'Weekly' });

    expect(res.statusCode).toBe(400);
  });

  it('still accepts a frequency padded with spaces', async () => {
    vi.mocked(measurementService.createCustomCategory).mockResolvedValue({
      id: 'c1',
    } as never);

    const res = await request(app)
      .post('/api/measurements/custom-categories')
      .send({ name: 'Pad', frequency: ' All ', measurement_type: 'unit' });

    expect(res.statusCode).toBe(201);
    expect(measurementService.createCustomCategory).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ frequency: 'All' })
    );
  });

  it('answers 400 for a routine on a numeric category', async () => {
    const res = await request(app)
      .post('/api/measurements/custom-categories')
      .send({
        name: 'Brush teeth',
        frequency: 'Daily',
        measurement_type: 'unit',
        data_type: 'numeric',
        is_routine: true,
      });

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('Only yes/no categories can be routines');
    expect(measurementService.createCustomCategory).not.toHaveBeenCalled();
  });

  it('answers 400 when an update would leave a routine on a non-boolean type', async () => {
    vi.mocked(measurementService.updateCustomCategory).mockRejectedValue(
      new ValidationError('Only yes/no categories can be routines')
    );

    const res = await request(app)
      .put(
        '/api/measurements/custom-categories/3fa85f64-5717-4562-b3fc-2c963f66afa6'
      )
      .send({ data_type: 'numeric' });

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('Only yes/no categories can be routines');
  });

  it('answers 400 for a specific-days routine without weekdays', async () => {
    const res = await request(app)
      .post('/api/measurements/custom-categories')
      .send({
        name: 'Shave',
        frequency: 'Daily',
        measurement_type: 'unit',
        data_type: 'boolean',
        is_routine: true,
        schedule_type: 'specific_days',
      });

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toContain('weekdays');
    expect(measurementService.createCustomCategory).not.toHaveBeenCalled();
  });
});

describe('Measurement Routes - routines', () => {
  const ROUTINE_ID = '123e4567-e89b-12d3-a456-426614174000';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists routines for a valid date', async () => {
    const payload = {
      date: '2026-06-26',
      routines: [
        {
          id: ROUTINE_ID,
          name: 'brush_teeth',
          display_name: 'Brush teeth',
          routine_group: 'Care',
          notes: null,
          schedule_type: 'daily',
          schedule_days_of_week: null,
          schedule_interval_days: null,
          schedule_start_date: null,
          reminder_times: ['08:00'],
          due: true,
          done: true,
          streak: 2,
        },
      ],
    };
    vi.mocked(measurementService.getRoutinesForDay).mockResolvedValue(
      payload as never
    );

    const res = await request(app).get(
      '/api/measurements/routines?date=2026-06-26'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(payload);
    expect(measurementService.getRoutinesForDay).toHaveBeenCalledWith(
      'test-user-id',
      'test-user-id',
      '2026-06-26'
    );
  });

  it('rejects a missing or malformed date with 400', async () => {
    const missing = await request(app).get('/api/measurements/routines');
    expect(missing.statusCode).toBe(400);
    const invalid = await request(app).get(
      '/api/measurements/routines?date=2026-02-30'
    );
    expect(invalid.statusCode).toBe(400);
    expect(measurementService.getRoutinesForDay).not.toHaveBeenCalled();
  });

  it('maps a Forbidden error on the day route to 403', async () => {
    vi.mocked(measurementService.getRoutinesForDay).mockRejectedValue(
      new Error('Forbidden: no checkin access')
    );
    const res = await request(app).get(
      '/api/measurements/routines?date=2026-06-26'
    );
    expect(res.statusCode).toBe(403);
  });

  it('ticks a routine for a day', async () => {
    vi.mocked(measurementService.logRoutine).mockResolvedValue({
      id: ROUTINE_ID,
      date: '2026-06-26',
      done: true,
      routine: null,
    });

    const res = await request(app)
      .put(`/api/measurements/routines/${ROUTINE_ID}/log`)
      .send({ date: '2026-06-26', done: true });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      id: ROUTINE_ID,
      date: '2026-06-26',
      done: true,
      routine: null,
    });
    expect(measurementService.logRoutine).toHaveBeenCalledWith(
      'test-user-id',
      ROUTINE_ID,
      '2026-06-26',
      true
    );
  });

  it('rejects a malformed routine id or log body with 400', async () => {
    const badId = await request(app)
      .put('/api/measurements/routines/not-a-uuid/log')
      .send({ date: '2026-06-26', done: true });
    expect(badId.statusCode).toBe(400);
    const badBody = await request(app)
      .put(`/api/measurements/routines/${ROUTINE_ID}/log`)
      .send({ date: '26-06-2026', done: true });
    expect(badBody.statusCode).toBe(400);
    expect(measurementService.logRoutine).not.toHaveBeenCalled();
  });

  it('maps a missing routine to 404 and Forbidden to 403', async () => {
    vi.mocked(measurementService.logRoutine).mockRejectedValueOnce(
      new Error('Routine not found.')
    );
    const missing = await request(app)
      .put(`/api/measurements/routines/${ROUTINE_ID}/log`)
      .send({ date: '2026-06-26', done: false });
    expect(missing.statusCode).toBe(404);

    vi.mocked(measurementService.logRoutine).mockRejectedValueOnce(
      new Error('Forbidden: no checkin access')
    );
    const forbidden = await request(app)
      .put(`/api/measurements/routines/${ROUTINE_ID}/log`)
      .send({ date: '2026-06-26', done: false });
    expect(forbidden.statusCode).toBe(403);
  });
});

describe('check-in row identity', () => {
  const id = '3ceff154-638e-47e1-b3f2-2c9aedfbcc13';
  const url = `/api/measurements/check-in/${id}`;
  const day = '2026-09-24';
  const callers = [
    { scenario: 'owner fallback', app, actor: 'test-user-id' },
    {
      scenario: 'delegate',
      app: createApp('delegate-id'),
      actor: 'delegate-id',
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(callers)(
    'forwards the row id and actor on edit and returns 404 for a stale id ($scenario)',
    async ({ app, actor }) => {
      vi.mocked(
        measurementService.updateCheckInMeasurements
      ).mockRejectedValueOnce(
        new Error('Check-in measurement not found or not authorized to update.')
      );
      await request(app)
        .put(url)
        .send({ entry_date: day, weight: 75 })
        .expect(404);
      expect(measurementService.getCheckInMeasurements).not.toHaveBeenCalled();
      expect(measurementService.updateCheckInMeasurements).toHaveBeenCalledWith(
        'test-user-id',
        actor,
        day,
        { weight: 75 },
        id
      );
    }
  );

  it('requires the day before attempting the edit', async () => {
    await request(app).put(url).send({ weight: 75 }).expect(400);
    expect(measurementService.updateCheckInMeasurements).not.toHaveBeenCalled();
  });

  it('keeps forbidden edits and deletes distinct from missing records', async () => {
    const denied = new Error('Forbidden: check-in access denied');
    vi.mocked(
      measurementService.updateCheckInMeasurements
    ).mockRejectedValueOnce(denied);
    vi.mocked(
      measurementService.deleteCheckInMeasurements
    ).mockRejectedValueOnce(denied);
    await request(app)
      .put(url)
      .send({ entry_date: day, weight: 75 })
      .expect(403);
    await request(app).delete(url).expect(403);
  });

  it.each(callers)(
    'forwards the actor on delete ($scenario)',
    async ({ app, actor }) => {
      vi.mocked(
        measurementService.deleteCheckInMeasurements
      ).mockResolvedValueOnce({ message: 'Deleted' });
      await request(app).delete(url).expect(200);
      expect(measurementService.deleteCheckInMeasurements).toHaveBeenCalledWith(
        'test-user-id',
        id,
        actor
      );
    }
  );
});

describe('custom category visibility', () => {
  const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
  const path = '/api/measurements/custom-categories/' + id;
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it.each([
    ['', 'hide'],
    ['?mode=hide', 'hide'],
    ['?mode=delete_with_history', 'delete_with_history'],
  ])('passes the mode for DELETE %s', async (query, mode) => {
    await request(createApp('delegate'))
      .delete(path + query)
      .expect(200);
    expect(measurementService.deleteCustomCategory).toHaveBeenCalledWith(
      'test-user-id',
      id,
      'delegate',
      mode
    );
  });
  it.each(['', 'delete', 'hide&mode=delete_with_history'])(
    'rejects invalid mode %s',
    async (mode) => {
      await request(app)
        .delete(path + '?mode=' + mode)
        .expect(400, {
          error: 'mode must be one of: hide, delete_with_history.',
        });
      expect(measurementService.deleteCustomCategory).not.toHaveBeenCalled();
    }
  );
  it('accepts a restore alone and rejects string flags', async () => {
    vi.mocked(measurementService.updateCustomCategory).mockReset();
    await request(app).put(path).send({ is_archived: 'false' }).expect(400);
    await request(app).put(path).send({ is_archived: false }).expect(200);
    expect(measurementService.updateCustomCategory).toHaveBeenCalledWith(
      'test-user-id',
      id,
      { is_archived: false },
      'test-user-id'
    );
  });
});
