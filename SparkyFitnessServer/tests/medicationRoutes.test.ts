import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error supertest has no bundled types in this project
import request from 'supertest';
import express from 'express';
import medicationRepository from '../models/medicationRepository.js';
import medicationPenRepository from '../models/medicationPenRepository.js';
import injectionRepository from '../models/injectionRepository.js';
import titrationRepository from '../models/titrationRepository.js';
import medicationEntryRepository from '../models/medicationEntryRepository.js';
import {
  MedicationEntryConflictError,
  MedicationEntryDiaryAccessError,
  MedicationEntryReferenceError,
} from '../utils/medicationEntryErrors.js';
import medicationDisplayPreferenceRepository from '../models/medicationDisplayPreferenceRepository.js';
import glp1Service from '../services/glp1Service.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import medicationRoutes from '../routes/v2/medicationRoutes.js';
import {
  lookupSupplementByUpc,
  mapScannedLabel,
} from '../services/supplementLookupService.js';
import { extractSupplementLabel } from '../services/supplementLabelScanService.js';
import { lookupSupplementInOpenFoodFacts } from '../services/supplementOpenFoodFactsService.js';
import { getActiveProvidersByTypes } from '../models/externalProviderRepository.js';
import type { MedicationDetail } from '@workspace/shared';

vi.mock('../models/medicationRepository.js');
vi.mock('../models/medicationPenRepository.js');
vi.mock('../models/injectionRepository.js');
vi.mock('../models/titrationRepository.js');
vi.mock('../models/medicationEntryRepository.js');
vi.mock('../models/medicationDisplayPreferenceRepository.js');
vi.mock('../services/glp1Service.js');
vi.mock('../models/externalProviderRepository.js', () => ({
  getActiveProvidersByTypes: vi.fn(),
}));
vi.mock('../services/supplementLookupService.js', () => ({
  lookupSupplementByUpc: vi.fn(),
  mapScannedLabel: vi.fn(),
}));
vi.mock('../services/supplementLabelScanService.js', () => ({
  extractSupplementLabel: vi.fn(),
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdmin: vi.fn(async () => false),
}));
vi.mock('../services/supplementOpenFoodFactsService.js', () => ({
  lookupSupplementInOpenFoodFacts: vi.fn(),
}));
vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn(),
}));

// resolveIsSupplement reads the medication's subtype directly, so steer it per-test.
const supplementLookup = { is_supplement: false };
// Records every statement the subtype resolver runs so a test can assert its shape.
const executedSql: string[] = [];
vi.mock('../db/poolManager.js', () => ({
  signedInUserIdOr: vi.fn((userId: string) => userId),
  getClient: vi.fn(async () => ({
    query: vi.fn(async (sql: string) => {
      executedSql.push(String(sql));
      return { rows: [supplementLookup] };
    }),
    release: vi.fn(),
  })),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
      ) =>
        next()
  ),
}));
vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => next(),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'America/New_York'),
  resolveTemplateStartDay: vi.fn(async () => '2026-07-28'),
}));

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  if (req.headers.cookie && req.headers.cookie.includes('userId=')) {
    const m = req.headers.cookie.match(/userId=([^;]+)/);
    if (m) req.userId = m[1];
  }
  next();
});
app.use('/api/v2/medications', medicationRoutes);

const UID = '550e8400-e29b-41d4-a716-446655440000';
const cookie = ['userId=testUser'];

describe('Medication Routes V2', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    executedSql.length = 0;
    // Default to an actor who may write diary data (the ordinary self-serve case).
    vi.mocked(canAccessUserData).mockResolvedValue(true);
  });

  describe('GET /api/v2/medications', () => {
    it('lists medications for the user', async () => {
      const meds = [{ id: UID, name: 'Wegovy', is_glp1: true }];
      vi.mocked(medicationRepository.listMedications).mockResolvedValue(meds);
      const res = await request(app)
        .get('/api/v2/medications')
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(meds);
      expect(medicationRepository.listMedications).toHaveBeenCalledWith(
        'testUser',
        expect.any(Object)
      );
    });

    it('passes glp1Only filter through', async () => {
      vi.mocked(medicationRepository.listMedications).mockResolvedValue([]);
      await request(app)
        .get('/api/v2/medications?glp1Only=true')
        .set('Cookie', cookie);
      expect(medicationRepository.listMedications).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({ glp1Only: true })
      );
    });
  });

  describe('POST /api/v2/medications', () => {
    it('creates a medication', async () => {
      const created = { id: UID, name: 'Wegovy' };
      vi.mocked(medicationRepository.createMedication).mockResolvedValue(
        created
      );
      const res = await request(app)
        .post('/api/v2/medications')
        .set('Cookie', cookie)
        .send({
          name: 'Wegovy',
          is_glp1: true,
          strength_value: 1,
          strength_unit: 'mg',
        });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(created);
    });

    it('creates a medication with initial schedules', async () => {
      const created: MedicationDetail = {
        id: UID,
        user_id: 'user-1',
        name: 'Amoxicillin',
        display_name: null,
        type_id: null,
        route_id: null,
        strength_value: null,
        strength_unit: null,
        dose_amount: 500,
        dose_unit: 'mg',
        rxnorm_rxcui: null,
        ndc: null,
        prescriber: null,
        pharmacy: null,
        rx_number: null,
        reason_text: null,
        effectiveness_rating: null,
        color: null,
        icon: null,
        photo_path: null,
        is_active: true,
        is_quick: false,
        is_glp1: false,
        is_supplement: false,
        nutrients: {},
        notes: null,
        source: 'manual',
        custom_fields: {},
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        schedules: [
          {
            id: 'sched-1',
            medication_id: UID,
            schedule_type_id: 'daily',
            time_of_day: '08:00',
            dose_amount: null,
            days_of_week: null,
            interval_days: null,
            day_of_month: null,
            cycle_on_days: null,
            cycle_off_days: null,
            with_meal: null,
            prn_reason: null,
            prn_max_per_day: null,
            start_date: null,
            end_date: null,
            active: true,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'sched-2',
            medication_id: UID,
            schedule_type_id: 'daily',
            time_of_day: '20:00',
            dose_amount: null,
            days_of_week: null,
            interval_days: null,
            day_of_month: null,
            cycle_on_days: null,
            cycle_off_days: null,
            with_meal: null,
            prn_reason: null,
            prn_max_per_day: null,
            start_date: null,
            end_date: null,
            active: true,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
          },
        ],
      };
      vi.mocked(medicationRepository.createMedication).mockResolvedValue(
        created
      );
      const res = await request(app)
        .post('/api/v2/medications')
        .set('Cookie', cookie)
        .send({
          name: 'Amoxicillin',
          dose_amount: 500,
          dose_unit: 'mg',
          schedules: [
            { schedule_type_id: 'daily', time_of_day: '08:00' },
            { schedule_type_id: 'daily', time_of_day: '20:00' },
          ],
        });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(created);
      expect(medicationRepository.createMedication).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          name: 'Amoxicillin',
          schedules: [
            expect.objectContaining({
              schedule_type_id: 'daily',
              time_of_day: '08:00',
            }),
            expect.objectContaining({
              schedule_type_id: 'daily',
              time_of_day: '20:00',
            }),
          ],
        })
      );
    });

    it('returns 400 when name is missing', async () => {
      const res = await request(app)
        .post('/api/v2/medications')
        .set('Cookie', cookie)
        .send({ is_glp1: true });
      expect(res.statusCode).toBe(400);
      expect(res.body).toHaveProperty('error', 'Invalid request');
    });

    // A supplement's nutrient payload feeds the owner's daily nutrition totals, so
    // writing it needs diary permission on top of the medication permission that
    // guards this router. The client hides the editor, but that is only an
    // affordance — these cases pin the server-side half.
    it('keeps nutrient fields when the actor has diary access', async () => {
      vi.mocked(canAccessUserData).mockResolvedValue(true);
      vi.mocked(medicationRepository.createMedication).mockResolvedValue({
        id: UID,
        name: 'Vitamin D',
      });

      await request(app)
        .post('/api/v2/medications')
        .set('Cookie', cookie)
        .send({
          name: 'Vitamin D',
          is_supplement: true,
          nutrients: { custom_nutrients: { 'Vitamin D': 25 } },
        });

      const body = vi.mocked(medicationRepository.createMedication).mock
        .calls[0][1];
      expect(body).toMatchObject({
        is_supplement: true,
        nutrients: { custom_nutrients: { 'Vitamin D': 25 } },
      });
    });

    it('strips nutrient fields when the actor lacks diary access', async () => {
      vi.mocked(canAccessUserData).mockResolvedValue(false);
      vi.mocked(medicationRepository.createMedication).mockResolvedValue({
        id: UID,
        name: 'Vitamin D',
      });

      const res = await request(app)
        .post('/api/v2/medications')
        .set('Cookie', cookie)
        .send({
          name: 'Vitamin D',
          is_supplement: true,
          nutrients: { calories: 500 },
        });

      // Stripped rather than rejected: the caregiver may still manage the
      // medication itself, they just cannot attach nutrition to it.
      expect(res.statusCode).toBe(201);
      const body = vi.mocked(medicationRepository.createMedication).mock
        .calls[0][1];
      expect(body).not.toHaveProperty('nutrients');
      // The classification is KEPT on create: it is not nutrition, a supplement with
      // no payload rolls nothing up, and dropping it would silently turn the
      // caregiver's "Add supplement" into a plain medication.
      expect(body).toMatchObject({ name: 'Vitamin D', is_supplement: true });
    });

    it('strips the supplement flag on UPDATE when the actor lacks diary access', async () => {
      vi.mocked(canAccessUserData).mockResolvedValue(false);
      vi.mocked(medicationRepository.updateMedication).mockResolvedValue({
        id: UID,
        name: 'Vitamin D',
      });

      // Unlike create, setting the flag on an existing medication could switch on a
      // nutrient payload the owner already stored — nutrition this caller may not write.
      await request(app)
        .put(`/api/v2/medications/${UID}`)
        .set('Cookie', cookie)
        .send({ is_supplement: true, nutrients: { calories: 500 } });

      const body = vi.mocked(medicationRepository.updateMedication).mock
        .calls[0][2];
      expect(body).not.toHaveProperty('nutrients');
      expect(body).not.toHaveProperty('is_supplement');
    });

    it('rejects logging a supplement dose without diary access', async () => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(false);

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({ medication_id: UID, status: 'taken' });

      // Rejected, not stripped: there is no harmless subset of "log this dose",
      // and createEntry would snapshot the nutrients server-side regardless.
      expect(res.statusCode).toBe(403);
      expect(medicationEntryRepository.createEntry).not.toHaveBeenCalled();
      // The gate must ask for diary specifically — asking for 'medications' would
      // always pass here and silently reopen the hole.
      expect(canAccessUserData).toHaveBeenCalledWith(
        expect.anything(),
        'diary',
        expect.anything()
      );
    });

    it('allows logging a supplement dose with diary access', async () => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(true);
      vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
        id: UID,
      });

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({ medication_id: UID, status: 'taken' });

      expect(res.statusCode).toBe(201);
      expect(canAccessUserData).toHaveBeenCalledWith(
        expect.anything(),
        'diary',
        expect.anything()
      );
    });

    it('resolves an empty entry_date before the slot gate reads it', async () => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(true);
      vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
        id: UID,
      });
      const scheduleId = '99999999-9999-4999-9999-999999999999';

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          schedule_id: scheduleId,
          status: 'taken',
          entry_date: '',
        });

      // The schema lets "" through and the handler defaults it to the
      // owner-local today; the gate must see that same effective day
      // instead of casting "" to a date.
      expect(res.statusCode).toBe(201);
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      expect(
        medicationEntryRepository.slotDecisionRowForGuard
      ).toHaveBeenCalledWith('testUser', UID, scheduleId, today);
    });

    it('answers 409 when the shared write loses the transition race', async () => {
      supplementLookup.is_supplement = false;
      vi.mocked(medicationEntryRepository.createEntry).mockRejectedValue(
        new MedicationEntryConflictError('status_conflict')
      );

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({ medication_id: UID, status: 'taken' });

      // The POST handler must map the conflict like PUT does - the
      // centralized handler would otherwise default it to 500.
      expect(res.statusCode).toBe(409);
    });

    it('lets a PRN slot write through on a historical snapshot alone', async () => {
      // PRN schedules never replay: the repository would insert a fresh
      // row carrying only the current flag, so a reclassified-away med's
      // stale snapshot must not demand diary access here.
      supplementLookup.is_supplement = false;
      vi.mocked(
        medicationEntryRepository.slotDecisionRowForGuard
      ).mockResolvedValue({
        status: 'snoozed',
        is_supplement: true,
        is_supplement_current: false,
        schedule_type: 'prn',
      });
      vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
        id: UID,
      });

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          schedule_id: '99999999-9999-4999-9999-999999999999',
          status: 'taken',
        });

      expect(res.statusCode).toBe(201);
      expect(canAccessUserData).not.toHaveBeenCalled();
    });

    it('still gates a scheduled slot on the historical snapshot', async () => {
      supplementLookup.is_supplement = false;
      vi.mocked(
        medicationEntryRepository.slotDecisionRowForGuard
      ).mockResolvedValue({
        status: 'snoozed',
        is_supplement: true,
        is_supplement_current: false,
        schedule_type: 'standard',
      });
      vi.mocked(canAccessUserData).mockResolvedValue(false);

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          schedule_id: '99999999-9999-4999-9999-999999999999',
          status: 'taken',
        });

      // A real (non-PRN) snooze transition keeps the historical test.
      expect(res.statusCode).toBe(403);
      expect(medicationEntryRepository.createEntry).not.toHaveBeenCalled();
    });

    it('rejects a supplement schedule dose change without diary access', async () => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(false);

      // A schedule's dose_amount becomes the entry's dose_amount_snapshot, which the
      // report multiplies the nutrient payload by, so this is a nutrition write too.
      const res = await request(app)
        .put(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie)
        .send({ dose_amount: 3 });

      expect(res.statusCode).toBe(403);
      expect(medicationRepository.updateSchedule).not.toHaveBeenCalled();
      expect(canAccessUserData).toHaveBeenCalledWith(
        expect.anything(),
        'diary',
        expect.anything()
      );
    });

    // The guard runs ahead of each route's UuidParamSchema and its lookups compare
    // against uuid columns, so a malformed id must not reach the database. It should
    // fall through to the route's own validation and still produce a 400.
    it.each([
      ['put', '/api/v2/medications/schedules/not-a-uuid'],
      ['delete', '/api/v2/medications/schedules/not-a-uuid'],
      ['put', '/api/v2/medications/entries/not-a-uuid'],
    ])('returns 400 for a malformed id on %s %s', async (method, url) => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(false);

      const res = await (method === 'put'
        ? request(app).put(url).set('Cookie', cookie).send({ dose_amount: 3 })
        : request(app).delete(url).set('Cookie', cookie));

      expect(res.statusCode).toBe(400);
      expect(canAccessUserData).not.toHaveBeenCalled();
    });

    it('treats an orphaned entry as a supplement via its snapshot', async () => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(false);

      await request(app)
        .put(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie)
        .send({ status: 'skipped' });

      // medication_id is ON DELETE SET NULL, so an entry whose supplement was
      // deleted has no medication row to read is_supplement from while still
      // feeding the report through its snapshot. An inner join would report it as
      // a plain medication and open the gate on exactly that history.
      expect(executedSql.some((q) => q.includes('LEFT JOIN medications'))).toBe(
        true
      );
      expect(
        executedSql.some((q) => q.includes('me.nutrients_snapshot IS NOT NULL'))
      ).toBe(true);
    });

    it('strips dose_amount when updating a supplement without diary access', async () => {
      supplementLookup.is_supplement = true;
      vi.mocked(canAccessUserData).mockResolvedValue(false);
      vi.mocked(medicationRepository.updateMedication).mockResolvedValue({
        id: UID,
      });

      // The entry snapshot multiplies the payload by dose_amount, so a bare dose
      // patch is a nutrition write even with no nutrients in the body.
      await request(app)
        .put(`/api/v2/medications/${UID}`)
        .set('Cookie', cookie)
        .send({ dose_amount: 3, name: 'Vitamin D' });

      const body = vi.mocked(medicationRepository.updateMedication).mock
        .calls[0][2];
      expect(body).not.toHaveProperty('dose_amount');
      expect(body).toMatchObject({ name: 'Vitamin D' });
    });

    it('leaves plain medication dose logging ungated', async () => {
      supplementLookup.is_supplement = false;
      vi.mocked(canAccessUserData).mockResolvedValue(false);
      vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue({
        id: UID,
      });

      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({ medication_id: UID, status: 'taken' });

      expect(res.statusCode).toBe(201);
    });

    it('does not consult diary permission for a plain medication', async () => {
      vi.mocked(medicationRepository.createMedication).mockResolvedValue({
        id: UID,
        name: 'Metformin',
      });

      await request(app)
        .post('/api/v2/medications')
        .set('Cookie', cookie)
        .send({ name: 'Metformin' });

      expect(canAccessUserData).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v2/medications/supplement-lookup', () => {
    beforeEach(() => {
      vi.mocked(getActiveProvidersByTypes).mockResolvedValue([
        { id: 'p1', provider_type: 'dsld', provider_name: 'NIH DSLD' },
      ]);
    });

    it('is refused while no barcode source is active for the user', async () => {
      vi.mocked(getActiveProvidersByTypes).mockResolvedValue([]);

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(404);
      expect(getActiveProvidersByTypes).toHaveBeenCalledWith(
        expect.anything(),
        ['dsld', 'openfoodfacts']
      );
      expect(lookupSupplementByUpc).not.toHaveBeenCalled();
      expect(lookupSupplementInOpenFoodFacts).not.toHaveBeenCalled();
    });

    it('asks Open Food Facts when the label database has no match', async () => {
      vi.mocked(getActiveProvidersByTypes).mockResolvedValue([
        { id: 'p1', provider_type: 'dsld' },
        { id: 'p2', provider_type: 'openfoodfacts' },
      ] as never);
      vi.mocked(lookupSupplementByUpc).mockResolvedValue(null);
      const product = { source: 'off', sourceId: '4009932008937', name: 'Mg' };
      vi.mocked(lookupSupplementInOpenFoodFacts).mockResolvedValue(
        product as never
      );

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=4009932008937')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ product });
      expect(lookupSupplementInOpenFoodFacts).toHaveBeenCalledWith(
        '4009932008937',
        expect.objectContaining({ providerId: 'p2' })
      );
    });

    it('does not ask Open Food Facts when the label database matched', async () => {
      vi.mocked(getActiveProvidersByTypes).mockResolvedValue([
        { id: 'p1', provider_type: 'dsld' },
        { id: 'p2', provider_type: 'openfoodfacts' },
      ] as never);
      vi.mocked(lookupSupplementByUpc).mockResolvedValue({
        source: 'dsld',
        name: 'Vitamin D3',
      } as never);

      await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(lookupSupplementInOpenFoodFacts).not.toHaveBeenCalled();
    });

    it('still uses Open Food Facts when the label database is off', async () => {
      vi.mocked(getActiveProvidersByTypes).mockResolvedValue([
        { id: 'p2', provider_type: 'openfoodfacts' },
      ] as never);
      vi.mocked(lookupSupplementInOpenFoodFacts).mockResolvedValue(null);

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=4009932008937')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(200);
      expect(lookupSupplementByUpc).not.toHaveBeenCalled();
    });

    it('is a 502 only when the label database failed and nothing else answered', async () => {
      vi.mocked(getActiveProvidersByTypes).mockResolvedValue([
        { id: 'p1', provider_type: 'dsld' },
        { id: 'p2', provider_type: 'openfoodfacts' },
      ] as never);
      vi.mocked(lookupSupplementByUpc).mockRejectedValue(new Error('timeout'));
      vi.mocked(lookupSupplementInOpenFoodFacts).mockResolvedValue(null);

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(502);
    });

    it('returns the product found for a barcode', async () => {
      const product = { source: 'dsld', sourceId: '65059', name: 'Vitamin D3' };
      vi.mocked(lookupSupplementByUpc).mockResolvedValue(product as never);

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ product });
      expect(lookupSupplementByUpc).toHaveBeenCalledWith('858849003115');
    });

    it('answers with no product when nothing matches', async () => {
      vi.mocked(lookupSupplementByUpc).mockResolvedValue(null);

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ product: null });
    });

    it('rejects a missing barcode', async () => {
      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(400);
      expect(lookupSupplementByUpc).not.toHaveBeenCalled();
    });

    it('reports a database that cannot be reached', async () => {
      vi.mocked(lookupSupplementByUpc).mockRejectedValue(new Error('timeout'));

      const res = await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(res.statusCode).toBe(502);
    });

    it('is not mistaken for a medication id', async () => {
      vi.mocked(lookupSupplementByUpc).mockResolvedValue(null);

      await request(app)
        .get('/api/v2/medications/supplement-lookup?upc=858849003115')
        .set('Cookie', cookie);

      expect(medicationRepository.getMedicationById).not.toHaveBeenCalled();
    });
  });

  describe('supplement label scan', () => {
    const label = {
      name: 'Zinc',
      brand: null,
      form: null,
      serving: null,
      ingredients: [{ name: 'Zinc', amount: 15, unit: 'mg' }],
    };
    const product = { source: 'label', name: 'Zinc' };

    it('maps a label the phone read on device without running an AI', async () => {
      vi.mocked(mapScannedLabel).mockReturnValue(product as never);

      const res = await request(app)
        .post('/api/v2/medications/supplement-label/map')
        .set('Cookie', cookie)
        .send(label);

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ product });
      expect(extractSupplementLabel).not.toHaveBeenCalled();
    });

    it('rejects a label with no ingredients list', async () => {
      const res = await request(app)
        .post('/api/v2/medications/supplement-label/map')
        .set('Cookie', cookie)
        .send({ name: 'Zinc' });

      expect(res.statusCode).toBe(400);
    });

    it('scans a photo with the vision provider', async () => {
      vi.mocked(extractSupplementLabel).mockResolvedValue({
        success: true,
        label,
      } as never);
      vi.mocked(mapScannedLabel).mockReturnValue(product as never);

      const res = await request(app)
        .post('/api/v2/medications/supplement-label/scan')
        .set('Cookie', cookie)
        .send({ image: 'abc', mime_type: 'image/jpeg' });

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual({ product });
      expect(extractSupplementLabel).toHaveBeenCalledWith(
        'abc',
        'image/jpeg',
        expect.anything(),
        false
      );
    });

    it('answers 422 when no vision AI is configured', async () => {
      vi.mocked(extractSupplementLabel).mockResolvedValue({
        success: false,
        category: 'no_ai_configured',
        error: 'No AI service configured',
      });

      const res = await request(app)
        .post('/api/v2/medications/supplement-label/scan')
        .set('Cookie', cookie)
        .send({ image: 'abc', mime_type: 'image/jpeg' });

      expect(res.statusCode).toBe(422);
    });

    it('rejects a scan with no image', async () => {
      const res = await request(app)
        .post('/api/v2/medications/supplement-label/scan')
        .set('Cookie', cookie)
        .send({});

      expect(res.statusCode).toBe(400);
      expect(extractSupplementLabel).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v2/medications/:id', () => {
    it('returns a medication', async () => {
      const med = { id: UID, name: 'Wegovy', schedules: [] };
      vi.mocked(medicationRepository.getMedicationById).mockResolvedValue(med);
      const res = await request(app)
        .get(`/api/v2/medications/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(med);
    });

    it('returns 404 when not found', async () => {
      vi.mocked(medicationRepository.getMedicationById).mockResolvedValue(null);
      const res = await request(app)
        .get(`/api/v2/medications/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(404);
    });

    it('returns 400 for an invalid uuid', async () => {
      const res = await request(app)
        .get('/api/v2/medications/not-a-uuid')
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(400);
    });
  });

  describe('DELETE /api/v2/medications/:id', () => {
    it('deletes and returns 204', async () => {
      vi.mocked(medicationRepository.deleteMedication).mockResolvedValue(true);
      const res = await request(app)
        .delete(`/api/v2/medications/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(204);
    });

    it('returns 404 when nothing deleted', async () => {
      vi.mocked(medicationRepository.deleteMedication).mockResolvedValue(false);
      const res = await request(app)
        .delete(`/api/v2/medications/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(404);
    });
  });

  describe('POST /api/v2/medications/injections', () => {
    it('logs an injection (with pen auto-deduct passthrough)', async () => {
      const result = {
        id: 'inj-1',
        site: 'left_thigh',
        pen: { doses_used: 1 },
      };
      vi.mocked(injectionRepository.createInjection).mockResolvedValue(result);
      const res = await request(app)
        .post('/api/v2/medications/injections')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          site: 'left_thigh',
          dose_mg: 1,
          deduct_pen: true,
        });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(result);
      expect(injectionRepository.createInjection).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({ medication_id: UID, deduct_pen: true })
      );
    });

    it('returns 400 when medication_id is missing', async () => {
      const res = await request(app)
        .post('/api/v2/medications/injections')
        .set('Cookie', cookie)
        .send({ site: 'left_thigh' });
      expect(res.statusCode).toBe(400);
    });

    it('files a backdated entry under the day it was administered, not today', async () => {
      vi.mocked(injectionRepository.createInjection).mockResolvedValue({
        id: 'inj-1',
      });
      await request(app)
        .post('/api/v2/medications/injections')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          injected_at: '2026-06-24T15:45:00.000Z',
        });
      expect(injectionRepository.createInjection).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({ entry_date: '2026-06-24' })
      );
    });

    it('resolves the day in the user timezone, not UTC', async () => {
      vi.mocked(injectionRepository.createInjection).mockResolvedValue({
        id: 'inj-1',
      });
      await request(app)
        .post('/api/v2/medications/injections')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          injected_at: '2026-06-25T02:00:00.000Z',
        });
      expect(injectionRepository.createInjection).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({ entry_date: '2026-06-24' })
      );
    });

    it('honors an explicit entry_date over the administration time', async () => {
      vi.mocked(injectionRepository.createInjection).mockResolvedValue({
        id: 'inj-1',
      });
      await request(app)
        .post('/api/v2/medications/injections')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          injected_at: '2026-06-24T15:45:00.000Z',
          entry_date: '2026-06-30',
        });
      expect(injectionRepository.createInjection).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({ entry_date: '2026-06-30' })
      );
    });

    it('falls back to today when no administration time is supplied', async () => {
      vi.mocked(injectionRepository.createInjection).mockResolvedValue({
        id: 'inj-1',
      });
      await request(app)
        .post('/api/v2/medications/injections')
        .set('Cookie', cookie)
        .send({ medication_id: UID });
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      expect(injectionRepository.createInjection).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({ entry_date: today })
      );
    });
  });

  describe('PUT /api/v2/medications/injections/:id', () => {
    it('updates an injection', async () => {
      const updated = { id: UID, site: 'right_thigh', dose_mg: 0.5 };
      vi.mocked(injectionRepository.updateInjection).mockResolvedValue(updated);
      const res = await request(app)
        .put(`/api/v2/medications/injections/${UID}`)
        .set('Cookie', cookie)
        .send({ site: 'right_thigh', dose_mg: 0.5 });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(updated);
      expect(injectionRepository.updateInjection).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ site: 'right_thigh', dose_mg: 0.5 })
      );
    });

    it('moves entry_date when the administration time is corrected', async () => {
      vi.mocked(injectionRepository.updateInjection).mockResolvedValue({
        id: UID,
      });
      await request(app)
        .put(`/api/v2/medications/injections/${UID}`)
        .set('Cookie', cookie)
        .send({ injected_at: '2026-07-01T22:00:00.000Z' });
      expect(injectionRepository.updateInjection).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ entry_date: '2026-07-01' })
      );
    });

    it('leaves entry_date alone when the administration time is unchanged', async () => {
      vi.mocked(injectionRepository.updateInjection).mockResolvedValue({
        id: UID,
      });
      await request(app)
        .put(`/api/v2/medications/injections/${UID}`)
        .set('Cookie', cookie)
        .send({ site: 'right_thigh' });
      const arg = vi.mocked(injectionRepository.updateInjection).mock
        .calls[0][2];
      expect(arg).not.toHaveProperty('entry_date');
    });

    it('honors an explicit entry_date alongside a corrected time', async () => {
      vi.mocked(injectionRepository.updateInjection).mockResolvedValue({
        id: UID,
      });
      await request(app)
        .put(`/api/v2/medications/injections/${UID}`)
        .set('Cookie', cookie)
        .send({
          injected_at: '2026-07-01T22:00:00.000Z',
          entry_date: '2026-07-05',
        });
      expect(injectionRepository.updateInjection).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ entry_date: '2026-07-05' })
      );
    });

    it('returns 404 when the injection is missing', async () => {
      vi.mocked(injectionRepository.updateInjection).mockResolvedValue(null);
      const res = await request(app)
        .put(`/api/v2/medications/injections/${UID}`)
        .set('Cookie', cookie)
        .send({ site: 'right_thigh' });
      expect(res.statusCode).toBe(404);
    });

    it('returns 400 for an invalid uuid', async () => {
      const res = await request(app)
        .put('/api/v2/medications/injections/not-a-uuid')
        .set('Cookie', cookie)
        .send({ site: 'right_thigh' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('Pens', () => {
    it('creates a pen/vial', async () => {
      const pen = { id: 'pen-1', kind: 'vial', concentration_mg_ml: 2.5 };
      vi.mocked(medicationPenRepository.createPen).mockResolvedValue(pen);
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/pens`)
        .set('Cookie', cookie)
        .send({
          kind: 'vial',
          concentration_mg_ml: 2.5,
          volume_ml: 1,
          doses_total: 4,
        });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(pen);
    });
  });

  describe('Schedules', () => {
    it('adds a schedule', async () => {
      const schedule = { id: 'sched-1', schedule_type_id: 'daily' };
      vi.mocked(medicationRepository.addSchedule).mockResolvedValue(schedule);
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/schedules`)
        .set('Cookie', cookie)
        .send({ schedule_type_id: 'daily', time_of_day: '08:00' });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(schedule);
      expect(medicationRepository.addSchedule).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ schedule_type_id: 'daily' })
      );
    });

    it('accepts away_from_meals as a with_meal value', async () => {
      const schedule = { id: 'sched-2', schedule_type_id: 'daily' };
      vi.mocked(medicationRepository.addSchedule).mockResolvedValue(schedule);
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/schedules`)
        .set('Cookie', cookie)
        .send({ schedule_type_id: 'daily', with_meal: 'away_from_meals' });
      expect(res.statusCode).toBe(201);
      expect(medicationRepository.addSchedule).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ with_meal: 'away_from_meals' })
      );
    });

    it('rejects an invalid with_meal value', async () => {
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/schedules`)
        .set('Cookie', cookie)
        .send({ schedule_type_id: 'daily', with_meal: 'bedtime' });
      expect(res.statusCode).toBe(400);
      expect(medicationRepository.addSchedule).not.toHaveBeenCalled();
    });

    it('returns 400 when schedule_type_id is missing on create', async () => {
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/schedules`)
        .set('Cookie', cookie)
        .send({ time_of_day: '08:00' });
      expect(res.statusCode).toBe(400);
      expect(medicationRepository.addSchedule).not.toHaveBeenCalled();
    });

    it('updates a schedule, passing explicit-null discriminators through', async () => {
      const updated = { id: UID, schedule_type_id: 'daily' };
      vi.mocked(medicationRepository.updateSchedule).mockResolvedValue(updated);
      const res = await request(app)
        .put(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie)
        .send({
          schedule_type_id: 'daily',
          time_of_day: '09:00',
          dose_amount: 2,
          days_of_week: null,
          interval_days: null,
          day_of_month: null,
          cycle_on_days: null,
          cycle_off_days: null,
          with_meal: null,
          prn_reason: null,
          prn_max_per_day: null,
          start_date: null,
          end_date: null,
          active: true,
        });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(updated);
      expect(medicationRepository.updateSchedule).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({
          schedule_type_id: 'daily',
          time_of_day: '09:00',
          dose_amount: 2,
          days_of_week: null,
          interval_days: null,
          day_of_month: null,
          cycle_on_days: null,
          cycle_off_days: null,
          with_meal: null,
          prn_reason: null,
          prn_max_per_day: null,
          start_date: null,
          end_date: null,
          active: true,
        })
      );
    });

    it('returns 200 with the current row on an empty update', async () => {
      const current = { id: UID, schedule_type_id: 'weekly' };
      vi.mocked(medicationRepository.updateSchedule).mockResolvedValue(current);
      const res = await request(app)
        .put(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie)
        .send({});
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(current);
    });

    it('returns 404 when the schedule to update is missing', async () => {
      vi.mocked(medicationRepository.updateSchedule).mockResolvedValue(null);
      const res = await request(app)
        .put(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie)
        .send({ time_of_day: '09:00' });
      expect(res.statusCode).toBe(404);
    });

    it('returns 400 when updating with an out-of-range weekday', async () => {
      const res = await request(app)
        .put(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie)
        .send({ days_of_week: [9] });
      expect(res.statusCode).toBe(400);
      expect(medicationRepository.updateSchedule).not.toHaveBeenCalled();
    });

    it('deletes a schedule', async () => {
      vi.mocked(medicationRepository.deleteSchedule).mockResolvedValue(true);
      const res = await request(app)
        .delete(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(204);
    });

    it('returns 404 when the schedule to delete is missing', async () => {
      vi.mocked(medicationRepository.deleteSchedule).mockResolvedValue(false);
      const res = await request(app)
        .delete(`/api/v2/medications/schedules/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(404);
    });
  });

  describe('Titration / taper', () => {
    it('adds a titration step', async () => {
      const step = { id: 'step-1', dose_mg: 0.5, status: 'planned' };
      vi.mocked(titrationRepository.createStep).mockResolvedValue(step);
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/titration`)
        .set('Cookie', cookie)
        .send({ dose_mg: 0.5, planned_weeks: 4, status: 'planned' });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(step);
      expect(titrationRepository.createStep).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ dose_mg: 0.5 })
      );
    });

    it('returns 400 when dose_mg is missing', async () => {
      const res = await request(app)
        .post(`/api/v2/medications/${UID}/titration`)
        .set('Cookie', cookie)
        .send({ planned_weeks: 4 });
      expect(res.statusCode).toBe(400);
    });

    it('updates a titration step', async () => {
      const updated = { id: UID, dose_mg: 1, status: 'active' };
      vi.mocked(titrationRepository.updateStep).mockResolvedValue(updated);
      const res = await request(app)
        .put(`/api/v2/medications/titration/${UID}`)
        .set('Cookie', cookie)
        .send({ dose_mg: 1, status: 'active' });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(updated);
      expect(titrationRepository.updateStep).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ dose_mg: 1, status: 'active' })
      );
    });

    it('returns 404 when the titration step is missing', async () => {
      vi.mocked(titrationRepository.updateStep).mockResolvedValue(null);
      const res = await request(app)
        .put(`/api/v2/medications/titration/${UID}`)
        .set('Cookie', cookie)
        .send({ dose_mg: 1 });
      expect(res.statusCode).toBe(404);
    });

    it('returns 400 when updating with an invalid status', async () => {
      const res = await request(app)
        .put(`/api/v2/medications/titration/${UID}`)
        .set('Cookie', cookie)
        .send({ status: 'bogus' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('GLP-1 derived', () => {
    it('returns the modeled serum curve', async () => {
      const payload = {
        drugId: 'semaglutide',
        curve: [{ day: 0, level: 1, fraction: 1 }],
        currentLevelFraction: 0.7,
        doseDays: [0],
        anchorDate: '2026-01-01T09:00:00.000Z',
        disclaimer: 'Modeled estimate',
      };
      vi.mocked(glp1Service.getSerumCurve).mockResolvedValue(payload);
      const res = await request(app)
        .get(`/api/v2/medications/${UID}/glp1/serum-curve`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(payload);
    });

    it.each([
      'stepDays=0',
      'stepDays=-1',
      'stepDays=abc',
      'stepDays=0.0000001',
      'fromDay=10&toDay=0',
      'fromDay=0&toDay=1e9',
      'fromDay=Infinity',
    ])('refuses an unbounded curve query (%s)', async (qs) => {
      vi.mocked(glp1Service.getSerumCurve).mockClear();
      const res = await request(app)
        .get(`/api/v2/medications/${UID}/glp1/serum-curve?${qs}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(400);
      expect(glp1Service.getSerumCurve).not.toHaveBeenCalled();
    });

    it('accepts a curve request with no parameters', async () => {
      vi.mocked(glp1Service.getSerumCurve).mockResolvedValue({
        drugId: null,
        curve: [],
        currentLevelFraction: null,
        doseDays: [],
        anchorDate: null,
        disclaimer: 'x',
      });
      const res = await request(app)
        .get(`/api/v2/medications/${UID}/glp1/serum-curve`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
    });

    it('returns the site suggestion', async () => {
      const payload = {
        suggestedSiteId: 'right_arm',
        restingSiteIds: ['left_thigh'],
        sites: [],
        restDays: 7,
        activeSiteIds: null,
      };
      vi.mocked(glp1Service.getSiteSuggestion).mockResolvedValue(payload);
      const res = await request(app)
        .get(`/api/v2/medications/${UID}/glp1/site-suggestion`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body.suggestedSiteId).toBe('right_arm');
    });

    it('returns 404 when the medication is missing for the curve', async () => {
      vi.mocked(glp1Service.getSerumCurve).mockRejectedValue(
        new Error('Medication not found')
      );
      const res = await request(app)
        .get(`/api/v2/medications/${UID}/glp1/serum-curve`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(404);
    });
  });

  describe('Entries', () => {
    it('lists medication entries merged with injections', async () => {
      const entries = [
        {
          id: 'inj-1',
          medication_id: UID,
          status: 'taken',
          entry_type: 'injection',
        },
        {
          id: 'entry-1',
          medication_id: UID,
          status: 'taken',
          entry_type: 'entry',
        },
      ];
      vi.mocked(
        medicationEntryRepository.listEntriesWithInjections
      ).mockResolvedValue(entries);
      const res = await request(app)
        .get(
          '/api/v2/medications/entries?fromDate=2026-06-01&toDate=2026-06-30'
        )
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(entries);
      expect(
        medicationEntryRepository.listEntriesWithInjections
      ).toHaveBeenCalledWith(
        'testUser',
        expect.objectContaining({
          fromDate: '2026-06-01',
          toDate: '2026-06-30',
        })
      );
    });

    it('creates a medication entry', async () => {
      const entry = { id: 'entry-1', medication_id: UID, status: 'taken' };
      vi.mocked(medicationEntryRepository.createEntry).mockResolvedValue(entry);
      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          status: 'taken',
          entry_date: '2026-06-25',
        });
      expect(res.statusCode).toBe(201);
      expect(res.body).toEqual(entry);
    });

    it("returns 404 when the medication is not the caller's", async () => {
      vi.mocked(medicationEntryRepository.createEntry).mockRejectedValue(
        new MedicationEntryReferenceError('medication_not_found')
      );
      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({ medication_id: UID, status: 'taken' });
      expect(res.statusCode).toBe(404);
      expect(res.body).toEqual({ error: 'Medication not found' });
    });

    it("returns 400 when the schedule is not the medication's", async () => {
      vi.mocked(medicationEntryRepository.createEntry).mockRejectedValue(
        new MedicationEntryReferenceError('schedule_mismatch')
      );
      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({ medication_id: UID, schedule_id: UID, status: 'taken' });
      expect(res.statusCode).toBe(400);
    });

    it('returns 400 when an update names a schedule of another medication', async () => {
      vi.mocked(medicationEntryRepository.updateEntry).mockRejectedValue(
        new MedicationEntryReferenceError('schedule_mismatch')
      );
      const res = await request(app)
        .put(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie)
        .send({ schedule_id: UID });
      expect(res.statusCode).toBe(400);
    });

    it('returns 400 when creating with invalid status', async () => {
      const res = await request(app)
        .post('/api/v2/medications/entries')
        .set('Cookie', cookie)
        .send({
          medication_id: UID,
          status: 'invalid_status',
        });
      expect(res.statusCode).toBe(400);
    });

    it('updates an entry (edit the taken-at time)', async () => {
      const updated = {
        id: UID,
        medication_id: UID,
        status: 'prn_taken',
        taken_at: '2026-06-25T08:30:00.000Z',
      };
      vi.mocked(medicationEntryRepository.updateEntry).mockResolvedValue(
        updated
      );
      const res = await request(app)
        .put(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie)
        .send({
          taken_at: '2026-06-25T08:30:00.000Z',
          entry_date: '2026-06-25',
        });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(updated);
      expect(medicationEntryRepository.updateEntry).toHaveBeenCalledWith(
        'testUser',
        UID,
        expect.objectContaining({ taken_at: '2026-06-25T08:30:00.000Z' })
      );
    });

    it('returns 404 when the entry to update is missing', async () => {
      vi.mocked(medicationEntryRepository.updateEntry).mockResolvedValue(null);
      const res = await request(app)
        .put(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie)
        .send({ notes: 'later' });
      expect(res.statusCode).toBe(404);
    });

    it('returns 400 when updating with an invalid status', async () => {
      const res = await request(app)
        .put(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie)
        .send({ status: 'bogus' });
      expect(res.statusCode).toBe(400);
    });

    it('answers 403 when updating a counted supplement dose without diary access', async () => {
      vi.mocked(medicationEntryRepository.updateEntry).mockRejectedValue(
        new MedicationEntryDiaryAccessError()
      );
      const res = await request(app)
        .put(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie)
        .send({ status: 'taken' });
      expect(res.statusCode).toBe(403);
    });

    it('deletes an entry', async () => {
      vi.mocked(medicationEntryRepository.deleteEntry).mockResolvedValue(true);
      const res = await request(app)
        .delete(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(204);
    });

    it('answers 403 when deleting a counted supplement dose without diary access', async () => {
      vi.mocked(medicationEntryRepository.deleteEntry).mockRejectedValue(
        new MedicationEntryDiaryAccessError()
      );
      const res = await request(app)
        .delete(`/api/v2/medications/entries/${UID}`)
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(403);
    });
  });

  describe('Display Preferences', () => {
    it('lists display preferences', async () => {
      const prefs = [
        {
          id: 'pref-1',
          view_group: 'reports',
          platform: 'web',
          visible_items: ['a'],
        },
      ];
      vi.mocked(
        medicationDisplayPreferenceRepository.getMedicationDisplayPreferences
      ).mockResolvedValue(prefs);
      const res = await request(app)
        .get('/api/v2/medications/display-preferences')
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(prefs);
    });

    it('upserts a display preference', async () => {
      const pref = {
        id: 'pref-1',
        view_group: 'reports',
        platform: 'web',
        visible_items: ['a'],
      };
      vi.mocked(
        medicationDisplayPreferenceRepository.upsertMedicationDisplayPreference
      ).mockResolvedValue(pref);
      const res = await request(app)
        .put('/api/v2/medications/display-preferences/reports/web')
        .set('Cookie', cookie)
        .send({ visible_items: ['a'] });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(pref);
      expect(
        medicationDisplayPreferenceRepository.upsertMedicationDisplayPreference
      ).toHaveBeenCalledWith('testUser', 'reports', 'web', ['a']);
    });

    it('deletes a display preference', async () => {
      vi.mocked(
        medicationDisplayPreferenceRepository.deleteMedicationDisplayPreference
      ).mockResolvedValue(true);
      const res = await request(app)
        .delete('/api/v2/medications/display-preferences/reports/web')
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(204);
    });

    it('returns 404 when display preference to delete is not found', async () => {
      vi.mocked(
        medicationDisplayPreferenceRepository.deleteMedicationDisplayPreference
      ).mockResolvedValue(false);
      const res = await request(app)
        .delete('/api/v2/medications/display-preferences/reports/web')
        .set('Cookie', cookie);
      expect(res.statusCode).toBe(404);
    });
  });
});
