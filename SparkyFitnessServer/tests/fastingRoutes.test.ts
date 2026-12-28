import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import { instantToDay } from '@workspace/shared';
import fastingRoutes from '../routes/fastingRoutes.js';
import fastingRepository from '../models/fastingRepository.js';
import fastingPreferencesRepository from '../models/fastingPreferencesRepository.js';
import fastingAutoCalculationService from '../services/fastingAutoCalculationService.js';
import moodRepository from '../models/moodRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

// Mock repositories and middleware
vi.mock('../models/fastingRepository.js');
vi.mock('../models/fastingPreferencesRepository.js');
vi.mock('../services/fastingAutoCalculationService.js');
vi.mock('../models/moodRepository.js');
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: vi.fn((req, res, next) => {
    req.userId = 'testUserId';
    next();
  }),
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(() => (req: any, res: any, next: any) => next()),
}));

const app = express();
app.use(express.json());
app.use('/fasting', fastingRoutes);

describe('Fasting Routes', () => {
  beforeEach(() => {
    // Each case sets what these find; none may leak into the next.
    vi.mocked(fastingRepository.findFastNearStartTime).mockReset();
    vi.mocked(fastingRepository.hasOverlappingFast).mockReset();
    vi.mocked(fastingRepository.withUserLock).mockImplementation(
      (_userId, fn) => fn(undefined as any)
    );
    vi.clearAllMocks();
  });

  describe('PUT /fasting/:id', () => {
    it('should update fast details and recalculate duration_minutes', async () => {
      const mockFast = {
        id: 'fast-id',
        user_id: 'testUserId',
        start_time: '2026-07-18T10:00:00.000Z',
        end_time: '2026-07-18T16:00:00.000Z',
        duration_minutes: 360,
        fasting_type: '16:8 Leangains',
        status: 'COMPLETED',
      };

      const mockUpdatedFast = {
        ...mockFast,
        start_time: '2026-07-18T09:00:00.000Z',
        duration_minutes: 420,
      };

      // @ts-expect-error TS(2339)
      fastingRepository.lockFast.mockResolvedValue(mockFast);
      // @ts-expect-error TS(2339)
      fastingRepository.updateFast.mockResolvedValue(mockUpdatedFast);

      const res = await request(app).put('/fasting/fast-id').send({
        start_time: '2026-07-18T09:00:00.000Z',
      });

      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(mockUpdatedFast);
      expect(fastingRepository.updateFast).toHaveBeenCalledWith(
        'fast-id',
        'testUserId',
        expect.objectContaining({
          start_time: '2026-07-18T09:00:00.000Z',
          duration_minutes: 420,
        }),
        undefined
      );
    });

    it('should return 400 error if start_time is after end_time', async () => {
      const mockFast = {
        id: 'fast-id',
        user_id: 'testUserId',
        start_time: '2026-07-18T10:00:00.000Z',
        end_time: '2026-07-18T16:00:00.000Z',
        duration_minutes: 360,
      };

      // @ts-expect-error TS(2339)
      fastingRepository.lockFast.mockResolvedValue(mockFast);

      const res = await request(app).put('/fasting/fast-id').send({
        start_time: '2026-07-18T17:00:00.000Z',
      });

      expect(res.statusCode).toEqual(400);
      expect(res.body.error).toContain('start_time must be before end_time');
    });

    it('should nullify duration_minutes if end_time is nullified', async () => {
      const mockFast = {
        id: 'fast-id',
        user_id: 'testUserId',
        start_time: '2026-07-18T10:00:00.000Z',
        end_time: '2026-07-18T16:00:00.000Z',
        duration_minutes: 360,
      };

      const mockUpdatedFast = {
        ...mockFast,
        end_time: null,
        duration_minutes: null,
        status: 'ACTIVE',
      };

      // @ts-expect-error TS(2339)
      fastingRepository.lockFast.mockResolvedValue(mockFast);
      // @ts-expect-error TS(2339)
      fastingRepository.updateFast.mockResolvedValue(mockUpdatedFast);

      const res = await request(app).put('/fasting/fast-id').send({
        end_time: null,
        status: 'ACTIVE',
      });

      expect(res.statusCode).toEqual(200);
      expect(res.body.duration_minutes).toBeNull();
      expect(fastingRepository.updateFast).toHaveBeenCalledWith(
        'fast-id',
        'testUserId',
        expect.objectContaining({
          end_time: null,
          duration_minutes: null,
        }),
        undefined
      );
    });

    it('should return 404 if fast does not exist', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.lockFast.mockResolvedValue(null);

      const res = await request(app)
        .put('/fasting/nonexistent-id')
        .send({ fasting_type: '16:8 Leangains' });

      expect(res.statusCode).toEqual(404);
      expect(res.body.error).toContain('Fast not found');
    });
  });

  describe('DELETE /fasting/:id', () => {
    it('should delete fast successfully and return 200', async () => {
      const mockDeletedFast = {
        id: 'fast-id',
        user_id: 'testUserId',
        start_time: '2026-07-18T10:00:00.000Z',
      };

      // @ts-expect-error TS(2339)
      fastingRepository.deleteFastingLog.mockResolvedValue(mockDeletedFast);

      const res = await request(app).delete('/fasting/fast-id');

      expect(res.statusCode).toEqual(200);
      expect(res.body.message).toContain('deleted successfully');
      expect(res.body.deletedFast).toEqual(mockDeletedFast);
      expect(fastingRepository.deleteFastingLog).toHaveBeenCalledWith(
        'fast-id',
        'testUserId'
      );
    });

    it('should return 404 if fast does not exist during delete', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.deleteFastingLog.mockResolvedValue(null);

      const res = await request(app).delete('/fasting/nonexistent-id');

      expect(res.statusCode).toEqual(404);
      expect(res.body.error).toContain('Fast not found');
    });
  });

  describe('POST /fasting/end mood', () => {
    const endTime = '2026-07-18T16:00:00.000Z';
    const activeFast = {
      id: 'fast-id',
      user_id: 'testUserId',
      start_time: '2026-07-18T00:00:00.000Z',
    };

    it('brings the mood into the range the mood column carries', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });

      const res = await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 8 } });

      expect(res.statusCode).toEqual(200);
      expect(moodRepository.createCheckin).toHaveBeenCalledWith('testUserId', {
        moodValue: 10,
        notes: null,
        entryTimestamp: endTime,
        entryDate: instantToDay(endTime, 'UTC'),
      });
    });

    it('dates the check-in in the user timezone, not the UTC day', async () => {
      const lateEnd = '2026-10-20T03:30:00.000Z';
      vi.mocked(loadUserTimezone).mockResolvedValue('America/Chicago');
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });

      const res = await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: lateEnd, mood: { value: 50 } });

      expect(res.statusCode).toEqual(200);
      expect(moodRepository.createCheckin).toHaveBeenCalledWith('testUserId', {
        moodValue: 50,
        notes: null,
        entryTimestamp: lateEnd,
        entryDate: '2026-10-19',
      });
      vi.mocked(loadUserTimezone).mockResolvedValue('UTC');
    });

    it('clamps the mood on the auto-calculated fast too', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValue({ id: 'auto' });

      const res = await request(app)
        .post('/fasting/end')
        .send({
          id: 'auto-current',
          end_time: endTime,
          mood: { value: 150, notes: 'Done' },
        });

      expect(res.statusCode).toEqual(200);
      expect(moodRepository.createCheckin).toHaveBeenCalledWith('testUserId', {
        moodValue: 100,
        notes: 'Done',
        entryTimestamp: endTime,
        entryDate: instantToDay(endTime, 'UTC'),
      });
    });

    it('ends an auto-calculated fast with an auto-prefixed id from the client', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
        target_end_time: '2026-07-18T16:00:00.000Z',
        fasting_type: '16:8',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValue({
        id: 'completed-uuid',
        start_time: '2026-07-18T00:00:00.000Z',
        end_time: endTime,
        duration_minutes: 960,
      });

      const res = await request(app).post('/fasting/end').send({
        id: 'auto-2026-07-18T00:00:00.000Z',
        start_time: '2026-07-18T00:00:00.000Z',
        end_time: endTime,
      });

      expect(res.statusCode).toEqual(200);
      expect(fastingRepository.createCompletedFast).toHaveBeenCalledWith(
        'testUserId',
        '2026-07-18T00:00:00.000Z',
        endTime,
        '2026-07-18T16:00:00.000Z',
        960,
        '16:8'
      );
      expect(fastingRepository.getFastingById).not.toHaveBeenCalled();
    });

    it('rejects ending an eating window as a fast', async () => {
      const res = await request(app).post('/fasting/end').send({
        id: 'auto-eating-window-2026-07-18T00:00:00.000Z',
        start_time: '2026-07-18T00:00:00.000Z',
        end_time: endTime,
      });

      expect(res.statusCode).toEqual(400);
      expect(res.body.error).toContain('Cannot end an eating window');
      expect(fastingRepository.createCompletedFast).not.toHaveBeenCalled();
    });

    it('rejects invalid timestamp dates in fast end request', async () => {
      const res = await request(app).post('/fasting/end').send({
        id: 'auto-current',
        start_time: 'not-a-date',
        end_time: endTime,
      });

      expect(res.statusCode).toEqual(400);
      expect(res.body.error).toContain('Valid start_time and end_time');
      expect(fastingRepository.createCompletedFast).not.toHaveBeenCalled();
    });

    it('rejects a non-string fast id', async () => {
      const res = await request(app).post('/fasting/end').send({
        id: 12345,
        end_time: endTime,
      });

      expect(res.statusCode).toEqual(400);
      expect(res.body.error).toContain('Valid fast id is required');
    });

    it('rejects a mood that is not a number before ending anything', async () => {
      const res = await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 'great' } });

      expect(res.statusCode).toEqual(400);
      expect(res.body.error).toBe('Mood value must be a number');
      expect(fastingRepository.getFastingById).not.toHaveBeenCalled();
      expect(fastingRepository.endFast).not.toHaveBeenCalled();
      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });

    it('logs the mood only after the fast has ended', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });

      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 50 } })
        .expect(200);

      const ended = vi.mocked(fastingRepository.endFast).mock
        .invocationCallOrder[0]!;
      const logged = vi.mocked(moodRepository.createCheckin).mock
        .invocationCallOrder[0]!;
      expect(logged).toBeGreaterThan(ended);
    });

    it('logs no mood when ending the fast fails', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockRejectedValueOnce(new Error('db down'));

      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 50 } })
        .expect(500);

      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });

    it('refuses to end a generated fast over one that already covers the time', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.findFastNearStartTime.mockResolvedValue(null);
      // @ts-expect-error TS(2339)
      fastingRepository.hasOverlappingFast.mockResolvedValueOnce(true);

      await request(app)
        .post('/fasting/end')
        .send({ id: 'auto-current', end_time: endTime, mood: { value: 50 } })
        .expect(409);

      expect(fastingRepository.createCompletedFast).not.toHaveBeenCalled();
      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });

    it('logs no second mood when a retried end finds the first check-in', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValueOnce({
        ...activeFast,
        status: 'COMPLETED',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });
      vi.mocked(moodRepository.hasManualCheckinAt).mockResolvedValueOnce(true);

      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 50 } })
        .expect(200);

      expect(fastingRepository.endFast).toHaveBeenCalled();
      expect(moodRepository.hasManualCheckinAt).toHaveBeenCalledWith(
        'testUserId',
        endTime
      );
      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });

    it('recovers the mood on a retry after its first write failed', async () => {
      // First attempt: the fast ends, then the mood write fails.
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValueOnce(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });
      vi.mocked(moodRepository.createCheckin).mockRejectedValueOnce(
        new Error('db down')
      );
      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 50 } })
        .expect(500);

      // Retry: the fast is already completed and no check-in was stored.
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValueOnce({
        ...activeFast,
        status: 'COMPLETED',
      });
      vi.mocked(moodRepository.hasManualCheckinAt).mockResolvedValueOnce(false);
      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { value: 50 } })
        .expect(200);

      expect(moodRepository.createCheckin).toHaveBeenCalledTimes(2);
      expect(moodRepository.createCheckin).toHaveBeenLastCalledWith(
        'testUserId',
        expect.objectContaining({ moodValue: 50, entryTimestamp: endTime })
      );
    });

    it('stores the answers on an auto-calculated fast that was completed first, keeping its times', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValueOnce(null);
      // @ts-expect-error TS(2339)
      fastingRepository.findFastNearStartTime.mockResolvedValue({
        id: 'synced-fast',
        status: 'COMPLETED',
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValueOnce({
        id: 'synced-fast',
        status: 'COMPLETED',
        outcome: 'ended_early',
      });

      const res = await request(app)
        .post('/fasting/end')
        .send({ id: 'auto-current', end_time: endTime, outcome: 'ended_early' })
        .expect(200);

      expect(fastingRepository.updateFast).toHaveBeenCalledWith(
        'synced-fast',
        'testUserId',
        expect.objectContaining({ outcome: 'ended_early' })
      );
      expect(fastingRepository.endFast).not.toHaveBeenCalled();
      expect(res.body.outcome).toBe('ended_early');
    });

    it.each([
      ['a different fast that starts nearby', 'COMPLETED', 409],
      ['a cancelled fast', 'CANCELLED', 409],
    ])('does not write the answers on %s', async (_name, status, code) => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValueOnce(null);
      // @ts-expect-error TS(2339)
      fastingRepository.findFastNearStartTime.mockResolvedValue({
        id: 'other-fast',
        status,
        start_time: '2026-07-17T23:15:00.000Z',
      });

      await request(app)
        .post('/fasting/end')
        .send({ id: 'auto-current', end_time: endTime, outcome: 'ended_early' })
        .expect(code);

      expect(fastingRepository.updateFast).not.toHaveBeenCalled();
    });

    it('logs no mood for a cancelled fast it refuses to end', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValueOnce(null);
      // @ts-expect-error TS(2339)
      fastingRepository.findFastNearStartTime.mockResolvedValue({
        id: 'cancelled-fast',
        status: 'CANCELLED',
        start_time: '2026-07-18T00:00:00.000Z',
      });

      await request(app)
        .post('/fasting/end')
        .send({ id: 'auto-current', end_time: endTime, mood: { value: 50 } })
        .expect(409);

      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });

    it('logs no second mood when the auto-calculated fast and its check-in are already recorded', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // A retry: the insert finds the fast it already stored and returns null.
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValueOnce(null);
      vi.mocked(moodRepository.hasManualCheckinAt).mockResolvedValueOnce(true);

      await request(app)
        .post('/fasting/end')
        .send({ id: 'auto-current', end_time: endTime, mood: { value: 50 } })
        .expect(200);

      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });

    it('recovers the auto-calculated fast mood when its check-in is missing on a retry', async () => {
      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCurrentAutoFast.mockResolvedValue({
        start_time: '2026-07-18T00:00:00.000Z',
      });
      // @ts-expect-error TS(2339)
      fastingRepository.createCompletedFast.mockResolvedValueOnce(null);
      vi.mocked(moodRepository.hasManualCheckinAt).mockResolvedValueOnce(false);

      await request(app)
        .post('/fasting/end')
        .send({ id: 'auto-current', end_time: endTime, mood: { value: 50 } })
        .expect(200);

      expect(moodRepository.createCheckin).toHaveBeenCalledWith(
        'testUserId',
        expect.objectContaining({ moodValue: 50, entryTimestamp: endTime })
      );
    });

    it('ends the fast without logging a mood that carries no value', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });

      const res = await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, mood: { notes: 'Fine' } });

      expect(res.statusCode).toEqual(200);
      expect(fastingRepository.endFast).toHaveBeenCalled();
      expect(moodRepository.createCheckin).not.toHaveBeenCalled();
    });
  });

  describe('Fasting Preferences & Auto Calculation', () => {
    it('GET /fasting/preferences should return preferences', async () => {
      const mockPrefs = {
        user_id: 'testUserId',
        auto_calculate: true,
        default_protocol: '16-8',
        target_fasting_hours: 16,
        target_eating_hours: 8,
        calorie_threshold: 10,
        pre_end_alert_minutes: 30,
        eating_window_alert: false,
      };

      // @ts-expect-error TS(2339)
      fastingPreferencesRepository.getFastingPreferences.mockResolvedValue(
        mockPrefs
      );

      const res = await request(app).get('/fasting/preferences');
      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(mockPrefs);
    });

    it('PUT /fasting/preferences should update and return preferences', async () => {
      const updatedPrefs = {
        user_id: 'testUserId',
        auto_calculate: true,
        default_protocol: '18-6',
        target_fasting_hours: 18,
        target_eating_hours: 6,
        calorie_threshold: 15,
        pre_end_alert_minutes: 30,
        eating_window_alert: true,
      };

      // @ts-expect-error TS(2339)
      fastingPreferencesRepository.upsertFastingPreferences.mockResolvedValue(
        updatedPrefs
      );

      const res = await request(app)
        .put('/fasting/preferences')
        .send(updatedPrefs);
      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(updatedPrefs);
    });

    it('PUT /fasting/preferences accepts a meal duration up to 60 minutes (#4046)', async () => {
      const updatedPrefs = {
        user_id: 'testUserId',
        auto_calculate: true,
        default_protocol: '16-8',
        target_fasting_hours: 16,
        target_eating_hours: 8,
        calorie_threshold: 10,
        pre_end_alert_minutes: 30,
        eating_window_alert: false,
        meal_duration_minutes: 30,
      };
      // @ts-expect-error TS(2339)
      fastingPreferencesRepository.upsertFastingPreferences.mockResolvedValue(
        updatedPrefs
      );

      const res = await request(app)
        .put('/fasting/preferences')
        .send({ meal_duration_minutes: 30 });
      expect(res.statusCode).toEqual(200);
      expect(
        fastingPreferencesRepository.upsertFastingPreferences
      ).toHaveBeenCalledWith('testUserId', { meal_duration_minutes: 30 });
    });

    it('PUT /fasting/preferences rejects a meal duration over 60 minutes', async () => {
      const res = await request(app)
        .put('/fasting/preferences')
        .send({ meal_duration_minutes: 90 });
      expect(res.statusCode).toEqual(400);
    });

    it('GET /fasting/calculated should return calculated history', async () => {
      const mockCalculated = [
        {
          id: 'auto-1',
          user_id: 'testUserId',
          start_time: '2026-10-02T19:00:00.000Z',
          end_time: '2026-10-03T11:00:00.000Z',
          target_end_time: '2026-10-03T11:00:00.000Z',
          duration_minutes: 960,
          fasting_type: '16:8 Leangains',
          status: 'COMPLETED',
          is_auto_calculated: true,
        },
      ];

      // @ts-expect-error TS(2339)
      fastingAutoCalculationService.getCalculatedFastingHistory.mockResolvedValue(
        mockCalculated
      );

      const res = await request(app).get(
        '/fasting/calculated?startDate=2026-10-01&endDate=2026-10-03'
      );
      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(mockCalculated);
    });
  });

  describe('POST /fasting/start client_id idempotency', () => {
    const CLIENT_UUID = '33333333-3333-4333-8333-333333333333';
    const baseBody = {
      start_time: '2026-11-26T10:00:00.000Z',
      target_end_time: '2026-11-27T02:00:00.000Z',
      fasting_type: '16:8 Leangains',
    };

    it('creates a fast with valid UUID client_id and returns 201', async () => {
      const createdRow = {
        id: 'fast-1',
        user_id: 'testUserId',
        ...baseBody,
        status: 'ACTIVE',
        client_id: CLIENT_UUID,
      };
      vi.mocked(fastingRepository.findFastingLogByClientId).mockResolvedValue(
        null
      );
      vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue(null);
      vi.mocked(fastingRepository.createFastingLog).mockResolvedValue(
        createdRow as never
      );

      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });

      expect(res.statusCode).toEqual(201);
      expect(res.body).toEqual(createdRow);
      expect(fastingRepository.createFastingLog).toHaveBeenCalledWith(
        'testUserId',
        baseBody.start_time,
        baseBody.target_end_time,
        baseBody.fasting_type,
        CLIENT_UUID
      );
    });

    it('rejects non-UUID client_id with 400', async () => {
      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: 'not-a-uuid' });

      expect(res.statusCode).toEqual(400);
      expect(res.body.error).toEqual('client_id must be a UUID.');
      expect(fastingRepository.findFastingLogByClientId).not.toHaveBeenCalled();
    });

    it('replays an active fast with 200 without calling getCurrentFast or createFastingLog', async () => {
      const existingActive = {
        id: 'fast-active-1',
        user_id: 'testUserId',
        ...baseBody,
        status: 'ACTIVE',
        client_id: CLIENT_UUID,
      };
      vi.mocked(fastingRepository.findFastingLogByClientId).mockResolvedValue(
        existingActive as never
      );

      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });

      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(existingActive);
      expect(fastingRepository.getCurrentFast).not.toHaveBeenCalled();
      expect(fastingRepository.createFastingLog).not.toHaveBeenCalled();
    });

    it('replays an already-completed fast with 200', async () => {
      const existingCompleted = {
        id: 'fast-done-1',
        user_id: 'testUserId',
        ...baseBody,
        end_time: '2026-11-26T11:00:00.000Z',
        status: 'COMPLETED',
        client_id: CLIENT_UUID,
      };
      vi.mocked(fastingRepository.findFastingLogByClientId).mockResolvedValue(
        existingCompleted as never
      );

      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });

      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(existingCompleted);
      expect(fastingRepository.getCurrentFast).not.toHaveBeenCalled();
    });

    it('resolves concurrent unique-violation 23505 on idx_fasting_logs_user_client_id with 200', async () => {
      const winnerRow = {
        id: 'fast-winner',
        user_id: 'testUserId',
        ...baseBody,
        status: 'ACTIVE',
        client_id: CLIENT_UUID,
      };
      vi.mocked(fastingRepository.findFastingLogByClientId)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winnerRow as never);
      vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue(null);
      vi.mocked(fastingRepository.createFastingLog).mockRejectedValue(
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'idx_fasting_logs_user_client_id',
        })
      );

      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });

      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(winnerRow);
    });

    it('returns 400 when an active fast exists for a different or omitted client_id', async () => {
      vi.mocked(fastingRepository.findFastingLogByClientId).mockResolvedValue(
        null
      );
      vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue({
        id: 'other-fast',
      } as never);

      const resDifferent = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });
      expect(resDifferent.statusCode).toEqual(400);

      const resOmitted = await request(app)
        .post('/fasting/start')
        .send(baseBody);
      expect(resOmitted.statusCode).toEqual(400);
    });

    it('returns 500 when 23505 race-recovery lookup rejects', async () => {
      vi.mocked(fastingRepository.findFastingLogByClientId)
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('lookup failed'));
      vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue(null);
      vi.mocked(fastingRepository.createFastingLog).mockRejectedValue(
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint: 'idx_fasting_logs_user_client_id',
        })
      );

      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });

      expect(res.statusCode).toEqual(500);
      expect(res.body).toEqual({ error: 'Failed to start fast' });
    });

    it('replays 200 when initial client_id lookup misses, active fast hits, and re-lookup finds the committed row', async () => {
      const winnerRow = {
        id: 'fast-raced-active',
        user_id: 'testUserId',
        ...baseBody,
        status: 'ACTIVE',
        client_id: CLIENT_UUID,
      };
      vi.mocked(fastingRepository.findFastingLogByClientId)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winnerRow as never);
      vi.mocked(fastingRepository.getCurrentFast).mockResolvedValue({
        id: 'fast-raced-active',
      } as never);

      const res = await request(app)
        .post('/fasting/start')
        .send({ ...baseBody, client_id: CLIENT_UUID });

      expect(res.statusCode).toEqual(200);
      expect(res.body).toEqual(winnerRow);
      expect(fastingRepository.createFastingLog).not.toHaveBeenCalled();
    });
  });

  describe('fast outcome fields (#2521)', () => {
    const activeFast = {
      id: 'fast-id',
      user_id: 'testUserId',
      start_time: '2026-07-18T10:00:00.000Z',
      status: 'ACTIVE',
    };
    const endTime = '2026-07-19T02:00:00.000Z';

    it('stores the outcome, reasons, difficulty and note when a fast ends', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });

      await request(app)
        .post('/fasting/end')
        .send({
          id: 'fast-id',
          end_time: endTime,
          outcome: 'ended_early',
          end_reason: 'hunger',
          secondary_reasons: ['social', 'hunger', 'social'],
          difficulty: 7,
          notes: 'Dinner out',
        })
        .expect(200);

      expect(fastingRepository.endFast).toHaveBeenCalledWith(
        'fast-id',
        'testUserId',
        endTime,
        expect.any(Number),
        activeFast.start_time,
        undefined,
        {
          outcome: 'ended_early',
          end_reason: 'hunger',
          // the main reason and repeats are dropped
          secondary_reasons: ['social'],
          difficulty: 7,
          notes: 'Dinner out',
        }
      );
    });

    it('ends a fast without outcome fields exactly as before', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.getFastingById.mockResolvedValue(activeFast);
      // @ts-expect-error TS(2339)
      fastingRepository.endFast.mockResolvedValue({ id: 'fast-id' });

      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime })
        .expect(200);

      expect(vi.mocked(fastingRepository.endFast).mock.calls[0]).toHaveLength(
        5
      );
    });

    it.each([
      ['an unknown outcome', { outcome: 'nope' }],
      ['an unknown reason', { end_reason: 'nope' }],
      ['a difficulty above 10', { difficulty: 11 }],
      ['a difficulty below 0', { difficulty: -1 }],
      ['a note over 1000 characters', { notes: 'x'.repeat(1001) }],
    ])('rejects %s when ending a fast', async (_label, extra) => {
      await request(app)
        .post('/fasting/end')
        .send({ id: 'fast-id', end_time: endTime, ...extra })
        .expect(400);

      expect(fastingRepository.endFast).not.toHaveBeenCalled();
    });

    it('lets an edit set and clear the outcome fields', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.lockFast.mockResolvedValue({
        ...activeFast,
        status: 'COMPLETED',
        end_time: endTime,
      });
      // @ts-expect-error TS(2339)
      fastingRepository.updateFast.mockResolvedValue({ id: 'fast-id' });

      await request(app)
        .put('/fasting/fast-id')
        .send({ outcome: 'completed', end_reason: null, difficulty: 3 })
        .expect(200);

      expect(fastingRepository.updateFast).toHaveBeenCalledWith(
        'fast-id',
        'testUserId',
        expect.objectContaining({
          outcome: 'completed',
          end_reason: null,
          difficulty: 3,
        }),
        undefined
      );
    });

    it('rejects an invalid outcome on an edit', async () => {
      await request(app)
        .put('/fasting/fast-id')
        .send({ outcome: 'nope' })
        .expect(400);

      expect(fastingRepository.updateFast).not.toHaveBeenCalled();
    });
  });

  describe('POST /fasting/manual (#2502)', () => {
    const body = {
      start_time: '2026-07-01T20:00:00.000Z',
      end_time: '2026-07-02T12:00:00.000Z',
      fasting_type: '16:8 Leangains',
    };

    it('adds a completed past fast with its duration', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.createManualFast.mockResolvedValue({ id: 'new-fast' });

      const res = await request(app)
        .post('/fasting/manual')
        .send({ ...body, outcome: 'completed', difficulty: 2 })
        .expect(201);

      expect(res.body).toEqual({ id: 'new-fast' });
      expect(fastingRepository.createManualFast).toHaveBeenCalledWith(
        'testUserId',
        {
          startTime: body.start_time,
          endTime: body.end_time,
          targetEndTime: null,
          durationMinutes: 960,
          fastingType: '16:8 Leangains',
        },
        { outcome: 'completed', difficulty: 2 }
      );
    });

    it('answers 409 when the fast overlaps another one', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.createManualFast.mockResolvedValue(null);

      const res = await request(app)
        .post('/fasting/manual')
        .send(body)
        .expect(409);

      expect(res.body.error).toMatch(/overlaps/i);
    });

    it('rejects a fast that ends before it starts', async () => {
      await request(app)
        .post('/fasting/manual')
        .send({ ...body, end_time: body.start_time })
        .expect(400);

      expect(fastingRepository.createManualFast).not.toHaveBeenCalled();
    });

    it('rejects a fast that ends in the future', async () => {
      const future = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
      const start = new Date(Date.now() - 60 * 60 * 1000).toISOString();

      await request(app)
        .post('/fasting/manual')
        .send({ start_time: start, end_time: future })
        .expect(400);

      expect(fastingRepository.createManualFast).not.toHaveBeenCalled();
    });

    it('rejects a missing end time', async () => {
      await request(app)
        .post('/fasting/manual')
        .send({ start_time: body.start_time })
        .expect(400);
    });

    it('defaults the fasting type to Custom', async () => {
      // @ts-expect-error TS(2339)
      fastingRepository.createManualFast.mockResolvedValue({ id: 'new-fast' });

      await request(app)
        .post('/fasting/manual')
        .send({ start_time: body.start_time, end_time: body.end_time })
        .expect(201);

      expect(fastingRepository.createManualFast).toHaveBeenCalledWith(
        'testUserId',
        expect.objectContaining({ fastingType: 'Custom' }),
        expect.anything()
      );
    });
  });
});
