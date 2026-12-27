import express, { RequestHandler } from 'express';
import {
  CreateMedicationBodySchema,
  UpdateMedicationBodySchema,
  UpdateMedicationStockBodySchema,
  CreateScheduleBodySchema,
  UpdateScheduleBodySchema,
  CreatePenBodySchema,
  UpdatePenBodySchema,
  CreateInjectionBodySchema,
  UpdateInjectionBodySchema,
  CreateTitrationStepBodySchema,
  UpdateTitrationStepBodySchema,
  MedicationIdParamSchema,
  ListMedicationsQuerySchema,
  SerumCurveQuerySchema,
  CreateMedicationEntryBodySchema,
  UpdateMedicationEntryBodySchema,
  ListMedicationEntriesQuerySchema,
  UpdateMedicationDisplayPreferencesBodySchema,
  DisplayPreferenceParamsSchema,
} from '../../schemas/medicationSchemas.js';
import { UuidParamSchema } from '../../schemas/measurementSchemas.js';
import checkPermissionMiddleware from '../../middleware/checkPermissionMiddleware.js';
import { canAccessUserData } from '../../utils/permissionUtils.js';
import {
  isBareSlotDecision,
  stripNutritionWritesWithoutDiaryAccess,
} from '../../utils/supplementNutritionAccess.js';
import { getClient } from '../../db/poolManager.js';
import onBehalfOfMiddleware from '../../middleware/onBehalfOfMiddleware.js';
import medicationRepository from '../../models/medicationRepository.js';
import medicationPenRepository from '../../models/medicationPenRepository.js';
import injectionRepository from '../../models/injectionRepository.js';
import titrationRepository from '../../models/titrationRepository.js';
import glp1Service from '../../services/glp1Service.js';
import medicationEntryRepository from '../../models/medicationEntryRepository.js';
import {
  MedicationEntryConflictError,
  MedicationEntryDiaryAccessError,
  MedicationEntryReferenceError,
} from '../../utils/medicationEntryErrors.js';
import medicationDisplayPreferenceRepository from '../../models/medicationDisplayPreferenceRepository.js';
import { loadUserTimezone } from '../../utils/timezoneLoader.js';
import {
  instantToDay,
  SUPPLEMENT_LOOKUP_PROVIDER_TYPE,
  supplementLabelExtractionSchema,
  supplementLabelScanRequestSchema,
  supplementLookupQuerySchema,
  type SupplementLookupProduct,
  todayInZone,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { resolveIsAdmin } from '../../utils/adminCheck.js';
import {
  lookupSupplementByUpc,
  mapScannedLabel,
} from '../../services/supplementLookupService.js';
import {
  extractSupplementLabel,
  type SupplementLabelScanErrorCategory,
} from '../../services/supplementLabelScanService.js';
import { lookupSupplementInOpenFoodFacts } from '../../services/supplementOpenFoodFactsService.js';
import { getActiveProvidersByTypes } from '../../models/externalProviderRepository.js';

const router = express.Router();

// Caregivers may manage a dependent's medications via the on-behalf-of header,
// gated by the 'diary' permission. Owners are unaffected.
router.use(onBehalfOfMiddleware);
router.use(checkPermissionMiddleware('medications'));

// A supplement's nutrient payload is nutrition data: once doses are logged it moves
// the owner's daily totals and report. Managing medications alone therefore does not
// authorise writing it, and the client hiding the editor is only an affordance — the
// API has to enforce this independently of the UI.
//
// Stripping rather than rejecting, because these are the same endpoints a caregiver
// legitimately uses to rename a supplement or fix its schedule.
//
// `is_supplement` is treated differently on the two verbs, and the asymmetry matters:
//   - create: the flag is KEPT. It is a classification, not nutrition, and a supplement
//     with no payload rolls nothing up. Dropping it would silently turn a caregiver's
//     "Add supplement" into a plain medication.
//   - update: the flag is STRIPPED, because setting it on a medication that already
//     carries a payload would start that payload counting — a way to enable nutrition
//     the caller may not write. updateMedication is a sparse patch, so omitting the
//     keys preserves whatever the owner already set.
const stripNutrientFieldsWithoutDiaryAccess = ({
  keepSupplementFlag,
}: {
  keepSupplementFlag: boolean;
}): RequestHandler => {
  return async (req, res, next) => {
    const authUserId =
      req.originalUserId || req.authenticatedUserId || req.userId;
    try {
      await stripNutritionWritesWithoutDiaryAccess(req.body ?? {}, {
        accountId: req.userId,
        actorId: authUserId,
        keepSupplementFlag,
        // On update the body alone does not say whether the target is a
        // supplement, so resolve it: a bare dose_amount patch carries no
        // is_supplement flag.
        targetIsSupplement: () =>
          resolveIsSupplement(req.userId, {
            medicationId: asUuid(oneParam(req.params.id)),
          }),
      });
      return next();
    } catch (error) {
      return next(error);
    }
  };
};

// Logging a supplement dose is also a nutrition write: createEntry snapshots the
// medication's nutrient payload onto the entry, and the report multiplies it by the
// dose. Guarding only the medication create/update paths therefore leaves a side door
// open — a caregiver without diary access could log doses of a supplement the owner
// already set up, or change a dose so future entries scale differently.
//
// Rejecting rather than stripping here, unlike the medication paths: there is no
// harmless subset of "log this dose" to let through. Plain medications are unaffected,
// so a caregiver keeps full access to everything that is not a supplement.
// Route params are typed `string | string[]` here, so normalise before use.
const oneParam = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

// The guard below runs ahead of each route's own UuidParamSchema validation, and its
// lookups compare against uuid columns. A malformed id would therefore reach Postgres
// and raise instead of returning the route's normal 400, so ids are shape-checked here
// and anything invalid is passed straight through to that existing validation.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (value: string | undefined): string | undefined =>
  value !== undefined && UUID_RE.test(value) ? value : undefined;

const resolveIsSupplement = async (
  userId: string,
  {
    medicationId,
    entryId,
    scheduleId,
    slot,
  }: {
    medicationId?: string;
    entryId?: string;
    scheduleId?: string;
    slot?: { medicationId: string; scheduleId: string; entryDate?: string };
  }
): Promise<boolean> => {
  if (slot) {
    // A bare slot decision can complete the slot's snoozed row (the
    // repository replay), and that row keeps feeding the report through
    // its historical nutrients_snapshot even after the medication
    // loses its supplement classification. Inspect exactly the row the
    // write would transition - the repository helper mirrors the
    // replay's selection (newest non-synced row for the slot and day) -
    // and require diary access only when it is a snooze still carrying
    // nutrition (flag OR snapshot, the entry-id test). A terminal row
    // is returned untouched by the governing-decision check, so it
    // cannot feed the report.
    const guarded = await medicationEntryRepository.slotDecisionRowForGuard(
      userId,
      slot.medicationId,
      slot.scheduleId,
      slot.entryDate ?? null
    );
    if (guarded && guarded.status === 'snoozed') {
      // A PRN schedule never replays or completes a stored row: the
      // repository would insert a fresh entry carrying only the
      // medication's CURRENT supplement flag, so demanding diary access
      // on the historical test here would deny a write that touches no
      // nutrition history. A real snooze transition keeps the historical
      // test (flag OR stored snapshot).
      const feedsReport =
        guarded.schedule_type === 'prn'
          ? guarded.is_supplement_current === true
          : guarded.is_supplement;
      if (feedsReport) return true;
    }
    // Nothing the write would transition feeds the report: fall through
    // to the medication's current flag.
  }
  const client = await getClient(userId);
  try {
    if (scheduleId) {
      // A schedule's dose_amount becomes the entry's dose_amount_snapshot, which the
      // report multiplies the nutrient payload by, so editing it changes future
      // nutrition just as surely as editing the payload does.
      const res = await client.query(
        `SELECT m.is_supplement
           FROM medication_schedules ms
           JOIN medications m ON m.id = ms.medication_id
          WHERE ms.id = $1 AND ms.user_id = $2`,
        [scheduleId, userId]
      );
      return Boolean(res.rows[0]?.is_supplement);
    }
    if (entryId) {
      // LEFT JOIN, and the snapshot counts as much as the flag. medication_id is
      // ON DELETE SET NULL, so entries from a deleted supplement keep feeding the
      // report through nutrients_snapshot while having no medication row to read
      // is_supplement from. An inner join reports those orphans as non-supplements
      // and opens the gate on exactly the history it is meant to protect. The
      // snapshot is also the more honest test: it is what the report actually sums.
      const res = await client.query(
        `SELECT (m.is_supplement OR me.nutrients_snapshot IS NOT NULL)
                  AS is_supplement
           FROM medication_entries me
           LEFT JOIN medications m ON m.id = me.medication_id
          WHERE me.id = $1 AND me.user_id = $2`,
        [entryId, userId]
      );
      return Boolean(res.rows[0]?.is_supplement);
    }
    if (medicationId) {
      const res = await client.query(
        'SELECT is_supplement FROM medications WHERE id = $1 AND user_id = $2',
        [medicationId, userId]
      );
      return Boolean(res.rows[0]?.is_supplement);
    }
    return false;
  } finally {
    client.release();
  }
};

const requireDiaryForSupplementDose = (
  locate: (req: Parameters<RequestHandler>[0]) => {
    medicationId?: string;
    entryId?: string;
    scheduleId?: string;
    slot?: {
      medicationId: string;
      scheduleId: string;
      entryDate?: string;
    };
  }
): RequestHandler => {
  return async (req, res, next) => {
    try {
      const target = locate(req);
      if (!target.medicationId && !target.entryId && !target.scheduleId)
        return next();
      const isSupplement = await resolveIsSupplement(req.userId, target);
      if (!isSupplement) return next();

      const authUserId =
        req.originalUserId || req.authenticatedUserId || req.userId;
      const allowed = await canAccessUserData(req.userId, 'diary', authUserId);
      if (!allowed) {
        res.status(403).json({
          error:
            'Managing supplement doses requires food diary access for this profile.',
        });
        return;
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
};

/**
 * @swagger
 * tags:
 *   - name: Medications & GLP-1
 *     description: Medication cabinet, schedules, GLP-1 injections, pen/vial inventory, titration, and modeled PK/site-rotation.
 *
 * /v2/medications:
 *   get:
 *     summary: List the user's medications
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters:
 *       - in: query
 *         name: glp1Only
 *         schema: { type: boolean }
 *       - in: query
 *         name: activeOnly
 *         schema: { type: boolean }
 *     responses:
 *       200: { description: A list of medications. }
 *   post:
 *     summary: Create a medication
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [name], properties: { name: { type: string }, is_glp1: { type: boolean }, is_supplement: { type: boolean }, nutrients: { type: object, description: Fixed-key and custom nutrient amounts per dose }, type_id: { type: string }, strength_value: { type: number }, strength_unit: { type: string } } }
 *     responses:
 *       201: { description: Created. }
 *       400: { description: Invalid request. }
 *
 * /v2/medications/{id}:
 *   get:
 *     summary: Get a medication (with schedules)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses:
 *       200: { description: The medication. }
 *       404: { description: Not found. }
 *   put:
 *     summary: Update a medication (partial)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses:
 *       200: { description: Updated. }
 *       404: { description: Not found. }
 *   delete:
 *     summary: Delete a medication (cascades)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses:
 *       204: { description: Deleted. }
 *       404: { description: Not found. }
 *
 * /v2/medications/{medicationId}/schedules:
 *   post:
 *     summary: Add a schedule rule to a medication
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 201: { description: Created. }, 400: { description: Invalid request. }, 403: { description: Supplement doses require food diary access for this profile. } }
 * /v2/medications/schedules/{id}:
 *   put:
 *     summary: Update a schedule rule (partial)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Updated. }, 400: { description: Invalid request. }, 404: { description: Not found. } }
 *   delete:
 *     summary: Delete a schedule rule
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 204: { description: Deleted. }, 404: { description: Not found. } }
 *
 * /v2/medications/{medicationId}/pens:
 *   get:
 *     summary: List pens/vials for a medication
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Pen/vial inventory. } }
 *   post:
 *     summary: Add a pen/vial (concentration, volume, BUD, doses)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 201: { description: Created. }, 400: { description: Invalid request. } }
 * /v2/medications/pens/{id}:
 *   put:
 *     summary: Update a pen/vial
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Updated. }, 404: { description: Not found. } }
 *   delete:
 *     summary: Delete a pen/vial
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 204: { description: Deleted. }, 404: { description: Not found. } }
 *
 * /v2/medications/{medicationId}/injections:
 *   get:
 *     summary: List injections for a medication
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Injection history. } }
 * /v2/medications/injections:
 *   post:
 *     summary: Log an injection (optionally deduct from a pen/vial; auto-picks the pen when deduct_pen is set without pen_id)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [medication_id], properties: { medication_id: { type: string, format: uuid }, pen_id: { type: string, format: uuid }, site: { type: string }, dose_mg: { type: number }, deduct_pen: { type: boolean } } }
 *     responses: { 201: { description: Created (returns injection + updated pen). }, 400: { description: Invalid request. } }
 * /v2/medications/injections/{id}:
 *   put:
 *     summary: Update an injection (timing, site, dose, notes — not pen deduction)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Updated. }, 404: { description: Not found. } }
 *   delete:
 *     summary: Delete an injection (credits the dose back to its pen when one was deducted)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 204: { description: Deleted. }, 404: { description: Not found. } }
 *
 * /v2/medications/{medicationId}/titration:
 *   get:
 *     summary: List titration/taper steps
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Titration plan steps. } }
 *   post:
 *     summary: Add a titration/taper step
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 201: { description: Created. }, 400: { description: Invalid request. } }
 * /v2/medications/titration/{id}:
 *   put:
 *     summary: Update a titration step
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Updated. }, 404: { description: Not found. } }
 *   delete:
 *     summary: Delete a titration step
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 204: { description: Deleted. }, 404: { description: Not found. } }
 *
 * /v2/medications/{medicationId}/glp1/serum-curve:
 *   get:
 *     summary: Modeled GLP-1 serum-level curve (PK model, not measured)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters:
 *       - { in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }
 *       - { in: query, name: fromDay, schema: { type: number } }
 *       - { in: query, name: toDay, schema: { type: number } }
 *       - { in: query, name: stepDays, schema: { type: number } }
 *     responses:
 *       200: { description: Sampled curve + current modeled level + disclaimer. }
 *       404: { description: Medication not found. }
 * /v2/medications/{medicationId}/glp1/site-suggestion:
 *   get:
 *     summary: Suggest the next injection site (rotation + lipo rest window)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: medicationId, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 200: { description: Suggested site + resting sites + zone map. } }
 *
 * /v2/medications/entries:
 *   get:
 *     summary: List logged adherence doses, merged with GLP-1 injection logs
 *     description: Injection rows are folded into the same feed and flagged with entry_type='injection'; their id is an injection id, so update/delete them via the /injections endpoints.
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters:
 *       - { in: query, name: fromDate, schema: { type: string, format: date } }
 *       - { in: query, name: toDate, schema: { type: string, format: date } }
 *       - { in: query, name: medicationId, schema: { type: string, format: uuid } }
 *     responses: { 200: { description: Logged doses (adherence entries + injections). } }
 *   post:
 *     summary: Log an adherence dose (taken/skipped/snoozed/prn_taken)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [medication_id], properties: { medication_id: { type: string, format: uuid }, schedule_id: { type: string, format: uuid }, status: { type: string, enum: [taken, skipped, snoozed, prn_taken] }, taken_at: { type: string, format: date-time }, entry_date: { type: string, format: date }, notes: { type: string } } }
 *     responses: { 201: { description: Created. }, 400: { description: Invalid request. }, 403: { description: Supplement doses require food diary access for this profile. } }
 * /v2/medications/entries/{id}:
 *   put:
 *     summary: Update a logged dose (e.g. correct the taken-at time or notes)
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object, properties: { status: { type: string, enum: [taken, skipped, snoozed, prn_taken] }, taken_at: { type: string, format: date-time }, scheduled_for: { type: string, format: date-time }, entry_date: { type: string, format: date }, notes: { type: string } } }
 *     responses: { 200: { description: Updated. }, 404: { description: Not found. }, 403: { description: Supplement doses require food diary access for this profile. } }
 *   delete:
 *     summary: Delete a logged dose
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: string, format: uuid } }]
 *     responses: { 204: { description: Deleted. }, 404: { description: Not found. }, 403: { description: Supplement doses require food diary access for this profile. } }
 *
 * /v2/medications/display-preferences:
 *   get:
 *     summary: List the user's medication display preferences
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     responses: { 200: { description: Display preferences per view group and platform. } }
 * /v2/medications/display-preferences/{viewGroup}/{platform}:
 *   put:
 *     summary: Upsert the visible items for a view group and platform
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters:
 *       - { in: path, name: viewGroup, required: true, schema: { type: string } }
 *       - { in: path, name: platform, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [visible_items], properties: { visible_items: { type: array, items: { type: string } } } }
 *     responses: { 200: { description: Upserted preference. }, 400: { description: Invalid request. } }
 *   delete:
 *     summary: Delete a display preference for a view group and platform
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     parameters:
 *       - { in: path, name: viewGroup, required: true, schema: { type: string } }
 *       - { in: path, name: platform, required: true, schema: { type: string } }
 *     responses: { 204: { description: Deleted. }, 404: { description: Not found. } }
 *
 * /v2/medications/supplement-label/scan:
 *   post:
 *     summary: Read a Supplement Facts photo with the user's vision AI provider
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [image, mime_type]
 *             properties:
 *               image: { type: string, description: Base64-encoded label photo }
 *               mime_type: { type: string }
 *     responses:
 *       200: { description: The mapped supplement product. }
 *       400: { description: Invalid request, or an unsupported image type. }
 *       403: { description: The AI provider URL is on a private network. }
 *       422: { description: No usable AI provider, or the model did not return a readable label. }
 *       502: { description: The vision provider failed. }
 *       504: { description: The vision provider timed out. }
 * /v2/medications/supplement-label/map:
 *   post:
 *     summary: Map an on-device Supplement Facts reading onto a supplement product
 *     description: No AI runs here. The server only matches ingredients and converts units.
 *     tags: [Medications & GLP-1]
 *     security: [{ cookieAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, brand, form, serving, ingredients]
 *             properties:
 *               name: { type: string, nullable: true, maxLength: 200 }
 *               brand: { type: string, nullable: true, maxLength: 200 }
 *               form: { type: string, nullable: true, enum: [tablet, capsule, softgel, gummy, powder, liquid] }
 *               serving: { type: string, nullable: true, maxLength: 100 }
 *               ingredients:
 *                 type: array
 *                 maxItems: 120
 *                 items:
 *                   type: object
 *                   required: [name, amount, unit]
 *                   properties:
 *                     name: { type: string, maxLength: 200 }
 *                     amount: { type: number, nullable: true, minimum: 0 }
 *                     unit: { type: string, nullable: true, maxLength: 40 }
 *     responses:
 *       200: { description: The mapped supplement product. }
 *       400: { description: Invalid request. }
 */

// Small helper to send a uniform 400 for Zod failures.
function badRequest(res: express.Response, error: unknown): void {
  res.status(400).json({
    error: 'Invalid request',
    details:
      error && typeof error === 'object' && 'flatten' in error
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (error as any).flatten().fieldErrors
        : undefined,
  });
}

// --- Medications ----------------------------------------------------------

const listMedications: RequestHandler = async (req, res, next) => {
  try {
    const query = ListMedicationsQuerySchema.safeParse(req.query);
    if (!query.success) return badRequest(res, query.error);
    const meds = await medicationRepository.listMedications(req.userId, {
      glp1Only: query.data.glp1Only,
      activeOnly: query.data.activeOnly,
    });
    res.json(meds);
  } catch (error) {
    next(error);
  }
};

const createMedication: RequestHandler = async (req, res, next) => {
  try {
    const body = CreateMedicationBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    // The app repeating a create whose reply was lost.
    if (body.data.id) {
      const stored = await medicationRepository.getMedicationById(
        req.userId,
        body.data.id
      );
      if (stored) {
        res.status(200).json(stored);
        return;
      }
    }
    const med = await medicationRepository.createMedication(
      req.userId,
      body.data
    );
    res.status(201).json(med);
  } catch (error) {
    next(error);
  }
};

const getMedication: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const med = await medicationRepository.getMedicationById(
      req.userId,
      params.data.id
    );
    if (!med) {
      res.status(404).json({ error: 'Medication not found' });
      return;
    }
    res.json(med);
  } catch (error) {
    next(error);
  }
};

const updateMedication: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateMedicationBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const med = await medicationRepository.updateMedication(
      req.userId,
      params.data.id,
      body.data
    );
    if (!med) {
      res.status(404).json({ error: 'Medication not found' });
      return;
    }
    res.json(med);
  } catch (error) {
    next(error);
  }
};

const updateMedicationStock: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateMedicationStockBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const found = await medicationRepository.updateStock(
      req.userId,
      params.data.id,
      body.data
    );
    const med = found
      ? await medicationRepository.getMedicationById(req.userId, params.data.id)
      : null;
    if (!med) {
      res.status(404).json({ error: 'Medication not found' });
      return;
    }
    res.json(med);
  } catch (error) {
    next(error);
  }
};

const deleteMedication: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok = await medicationRepository.deleteMedication(
      req.userId,
      params.data.id
    );
    if (!ok) {
      res.status(404).json({ error: 'Medication not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

// --- Medication Entries (Adherence) ---------------------------------------

const listEntries: RequestHandler = async (req, res, next) => {
  try {
    const query = ListMedicationEntriesQuerySchema.safeParse(req.query);
    if (!query.success) return badRequest(res, query.error);
    const entries = await medicationEntryRepository.listEntriesWithInjections(
      req.userId,
      {
        fromDate: query.data.fromDate ?? undefined,
        toDate: query.data.toDate ?? undefined,
        medicationId: query.data.medicationId ?? undefined,
      }
    );
    res.json(entries);
  } catch (error) {
    next(error);
  }
};

// An entry that names a medication or schedule the caller does not own is a
// client error, not a server one: 404 for the medication, 400 for the schedule.
const respondEntryReferenceError = (
  res: Parameters<RequestHandler>[1],
  error: unknown
): boolean => {
  if (!(error instanceof MedicationEntryReferenceError)) return false;
  res
    .status(error.reason === 'medication_not_found' ? 404 : 400)
    .json({ error: error.message });
  return true;
};

/**
 * Resolve the entry's effective day BEFORE the diary gate runs, so the
 * gate's historical-row check and the repository's slot write act on the
 * SAME day: a missing or empty entry_date means the owner's timezone-aware
 * today (the handler's own default - it treats "" as falsy too), never the
 * database server's day. A non-empty value the client did send is left
 * untouched - the gate passes it through the same ::date cast the
 * repository uses, so both see the same day whatever the loose schema
 * accepts. Resolution failure leaves the body as-is; the handler resolves
 * (or fails) exactly as before.
 */
const resolveEntryDate: RequestHandler = async (req, _res, next) => {
  try {
    const body = req.body as Record<string, unknown> | null | undefined;
    if (
      body &&
      (body.entry_date === undefined ||
        body.entry_date === null ||
        body.entry_date === '')
    ) {
      const tz = await loadUserTimezone(req.userId);
      req.body = { ...body, entry_date: todayInZone(tz) };
    }
  } catch {
    // Leave the body untouched - the handler's own resolution (or
    // failure) still takes over, exactly as before.
  }
  next();
};

const createEntry: RequestHandler = async (req, res, next) => {
  try {
    const body = CreateMedicationEntryBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    if (body.data.client_id) {
      const stored = await medicationEntryRepository.findEntryByClientId(
        req.userId,
        body.data.client_id
      );
      if (stored) {
        res.status(200).json(stored);
        return;
      }
    }
    // Resolve timezone-aware defaults so we don't fall back to UTC CURRENT_DATE
    if (!body.data.entry_date) {
      const tz = await loadUserTimezone(req.userId);
      body.data.entry_date = todayInZone(tz);
    }
    if (!body.data.taken_at) {
      body.data.taken_at = new Date().toISOString();
    }
    const entry = await medicationEntryRepository.createEntry(
      req.userId,
      body.data
    );
    res.status(201).json(entry);
  } catch (error) {
    if (respondEntryReferenceError(res, error)) return;
    // Backstop: the route middleware normally refuses a supplement dose
    // without diary access before the handler runs, but the shared write's
    // own guard can still fire on a race - answer 403 like the middleware.
    if (error instanceof MedicationEntryDiaryAccessError) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof MedicationEntryConflictError) {
      // The transition race lost to another writer's decision: 409 lets
      // the caller keep the action instead of resolving with a decision
      // the day does not have - the same answer the PUT handler gives a
      // stale precondition.
      res.status(409).json({ error: error.message });
      return;
    }
    next(error);
  }
};

const updateEntry: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateMedicationEntryBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const entry = await medicationEntryRepository.updateEntry(
      req.userId,
      params.data.id,
      body.data
    );
    if (!entry) {
      res.status(404).json({ error: 'Medication entry not found' });
      return;
    }
    res.json(entry);
  } catch (error) {
    if (respondEntryReferenceError(res, error)) return;
    // Backstop: the route middleware normally refuses a supplement dose
    // without diary access before the handler runs, but the shared write's
    // own guard can still fire on a race - answer 403 like the sibling
    // handlers.
    if (error instanceof MedicationEntryDiaryAccessError) {
      res.status(403).json({ error: error.message });
      return;
    }
    if (error instanceof MedicationEntryConflictError) {
      // The row's status changed between the caller's read and this write:
      // the expected_status precondition rejected it. 409 lets the client
      // treat the slot as unchanged instead of overwriting the newer
      // decision with a stale one.
      res.status(409).json({ error: error.message });
      return;
    }
    next(error);
  }
};

const deleteEntry: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok = await medicationEntryRepository.deleteEntry(
      req.userId,
      params.data.id
    );
    if (!ok) {
      res.status(404).json({ error: 'Medication entry not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    // The shared write's own diary boundary can fire on delete: taking a
    // counted supplement dose out of the owner's totals needs diary
    // access, and the chat delete tool reaches the repository without
    // the REST gate.
    if (error instanceof MedicationEntryDiaryAccessError) {
      res.status(403).json({ error: error.message });
      return;
    }
    next(error);
  }
};

// Finds a supplement by the barcode on its package so the app can fill in its name,
// form and nutrition. The NIH label database answers first; Open Food Facts covers
// products it lacks (mostly outside the US). Each source runs only while the user
// can see it as an active external provider (`dsld`, `openfoodfacts`), so either
// can be switched off like the other providers. A miss is an ordinary answer.
const lookupSupplement: RequestHandler = async (req, res, next) => {
  try {
    const query = supplementLookupQuerySchema.safeParse(req.query);
    if (!query.success) return badRequest(res, query.error);
    const providers = await getActiveProvidersByTypes(req.userId, [
      SUPPLEMENT_LOOKUP_PROVIDER_TYPE,
      'openfoodfacts',
    ]);
    const useDsld = providers.some(
      (p: { provider_type: string }) =>
        p.provider_type === SUPPLEMENT_LOOKUP_PROVIDER_TYPE
    );
    const offProvider = providers.find(
      (p: { id: string; provider_type: string }) =>
        p.provider_type === 'openfoodfacts'
    );
    if (!useDsld && !offProvider) {
      return res.status(404).json({
        error: 'No supplement barcode source is enabled',
      });
    }

    let product: SupplementLookupProduct | null = null;
    let dsldFailed = false;
    if (useDsld) {
      try {
        product = await lookupSupplementByUpc(query.data.upc);
      } catch (error) {
        dsldFailed = true;
        log(
          'warn',
          `Supplement label lookup failed: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    if (!product && offProvider) {
      product = await lookupSupplementInOpenFoodFacts(query.data.upc, {
        userId: req.userId,
        providerId: offProvider.id,
      });
    }
    if (!product && dsldFailed) {
      return res
        .status(502)
        .json({ error: 'The supplement label database is unavailable' });
    }
    res.json({ product });
  } catch (error) {
    next(error);
  }
};

const SUPPLEMENT_LABEL_ERROR_HTTP_STATUS: Record<
  SupplementLabelScanErrorCategory,
  number
> = {
  no_ai_configured: 422,
  unsupported_provider: 422,
  api_key_missing: 422,
  custom_url_missing: 422,
  private_network_forbidden: 403,
  unsupported_media: 400,
  image_too_large: 400,
  refused: 422,
  truncated: 422,
  no_content: 422,
  parse_error: 422,
  upstream_error: 502,
  timeout: 504,
};

// Reads a photographed Supplement Facts panel with the user's vision AI provider
// and answers with the same product the barcode lookup does.
const scanSupplementLabel: RequestHandler = async (req, res, next) => {
  try {
    const body = supplementLabelScanRequestSchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const isAdmin = await resolveIsAdmin(req.user, req.authenticatedUserId);
    const result = await extractSupplementLabel(
      body.data.image,
      body.data.mime_type,
      req.userId,
      isAdmin
    );
    if (!result.success) {
      const status = SUPPLEMENT_LABEL_ERROR_HTTP_STATUS[result.category] ?? 500;
      return res.status(status).json({ error: result.error });
    }
    res.json({ product: mapScannedLabel(result.label) });
  } catch (error) {
    next(error);
  }
};

// Maps a panel the phone already read on device. No AI runs here: the server
// only matches the ingredients to nutrients and converts the units, so both
// readers share one set of rules.
const mapSupplementLabel: RequestHandler = async (req, res, next) => {
  try {
    const body = supplementLabelExtractionSchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    res.json({ product: mapScannedLabel(body.data) });
  } catch (error) {
    next(error);
  }
};

router.get('/', listMedications);
router.get('/supplement-lookup', lookupSupplement);
router.post('/supplement-label/scan', scanSupplementLabel);
router.post('/supplement-label/map', mapSupplementLabel);
router.post(
  '/',
  stripNutrientFieldsWithoutDiaryAccess({ keepSupplementFlag: true }),
  createMedication
);
router.get('/entries', listEntries);
router.post(
  '/entries',
  resolveEntryDate,
  requireDiaryForSupplementDose((req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const medicationId = asUuid(body.medication_id as string | undefined);
    const scheduleId = asUuid(body.schedule_id as string | undefined);
    // A bare slot decision (batch mark, reminder POST) can complete the
    // slot's snoozed row through the repository replay. When that row
    // still carries a nutrient snapshot from before the medication lost
    // its supplement classification, the current flag no longer says so -
    // check the row the write would transition, the way the entry-id gate
    // checks history. Only a terminal request (taken/skipped, or the
    // taken default) can transition, so anything else passes through to
    // the flag check. Invalid ids/dates are left out and fail validation
    // in the handler.
    const canTransition =
      body.status === undefined ||
      body.status === 'taken' ||
      body.status === 'skipped';
    // The day the write will use: the client's value passed through the
    // same ::date cast the repository applies (the schema is deliberately
    // loose - never re-interpret it here), or the owner-local today that
    // resolveEntryDate resolved above for a missing value.
    const entryDate =
      typeof body.entry_date === 'string' ? body.entry_date : undefined;
    return {
      medicationId,
      ...(medicationId !== undefined &&
      scheduleId !== undefined &&
      canTransition &&
      isBareSlotDecision(body)
        ? { slot: { medicationId, scheduleId, entryDate } }
        : {}),
    };
  }),
  createEntry
);
router.put(
  '/entries/:id',
  requireDiaryForSupplementDose((req) => ({
    entryId: asUuid(oneParam(req.params.id)),
  })),
  updateEntry
);
router.delete(
  '/entries/:id',
  requireDiaryForSupplementDose((req) => ({
    entryId: asUuid(oneParam(req.params.id)),
  })),
  deleteEntry
);
// --- Display Preferences --------------------------------------------------

const getDisplayPreferences: RequestHandler = async (req, res, next) => {
  try {
    const prefs =
      await medicationDisplayPreferenceRepository.getMedicationDisplayPreferences(
        req.userId
      );
    res.json(prefs);
  } catch (error) {
    next(error);
  }
};

const upsertDisplayPreference: RequestHandler = async (req, res, next) => {
  try {
    const params = DisplayPreferenceParamsSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateMedicationDisplayPreferencesBodySchema.safeParse(
      req.body
    );
    if (!body.success) return badRequest(res, body.error);
    const pref =
      await medicationDisplayPreferenceRepository.upsertMedicationDisplayPreference(
        req.userId,
        params.data.viewGroup,
        params.data.platform,
        body.data.visible_items
      );
    res.json(pref);
  } catch (error) {
    next(error);
  }
};

const deleteDisplayPreference: RequestHandler = async (req, res, next) => {
  try {
    const params = DisplayPreferenceParamsSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok =
      await medicationDisplayPreferenceRepository.deleteMedicationDisplayPreference(
        req.userId,
        params.data.viewGroup,
        params.data.platform
      );
    if (!ok) {
      res.status(404).json({ error: 'Display preference not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

router.get('/display-preferences', getDisplayPreferences);
router.put(
  '/display-preferences/:viewGroup/:platform',
  upsertDisplayPreference
);
router.delete(
  '/display-preferences/:viewGroup/:platform',
  deleteDisplayPreference
);

router.get('/:id', getMedication);
router.put(
  '/:id',
  stripNutrientFieldsWithoutDiaryAccess({ keepSupplementFlag: false }),
  updateMedication
);
router.delete('/:id', deleteMedication);

/**
 * @swagger
 * /v2/medications/{id}/stock:
 *   put:
 *     summary: Set, refill or stop tracking a medication's stock
 *     tags: [Medications]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string, format: uuid } }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               quantity: { type: number, nullable: true }
 *               add: { type: number }
 *               units_per_dose: { type: number, nullable: true }
 *               low_stock_threshold: { type: number, nullable: true }
 *               low_stock_days: { type: integer, nullable: true }
 *     responses:
 *       200: { description: The medication with its stock_remaining }
 *       404: { description: Medication not found }
 */
router.put('/:id/stock', updateMedicationStock);

// --- Schedules ------------------------------------------------------------

const addSchedule: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = CreateScheduleBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    // The app repeating a create whose reply was lost.
    if (body.data.id) {
      const stored = await medicationRepository.findSchedule(
        req.userId,
        body.data.id
      );
      if (stored) {
        res.status(200).json(stored);
        return;
      }
    }
    const schedule = await medicationRepository.addSchedule(
      req.userId,
      params.data.medicationId,
      body.data
    );
    res.status(201).json(schedule);
  } catch (error) {
    next(error);
  }
};

const updateSchedule: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateScheduleBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const schedule = await medicationRepository.updateSchedule(
      req.userId,
      params.data.id,
      body.data
    );
    if (!schedule) {
      res.status(404).json({ error: 'Schedule not found' });
      return;
    }
    res.json(schedule);
  } catch (error) {
    next(error);
  }
};

const deleteSchedule: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok = await medicationRepository.deleteSchedule(
      req.userId,
      params.data.id
    );
    if (!ok) {
      res.status(404).json({ error: 'Schedule not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

router.post(
  '/:medicationId/schedules',
  requireDiaryForSupplementDose((req) => ({
    medicationId: asUuid(oneParam(req.params.medicationId)),
  })),
  addSchedule
);
router.put(
  '/schedules/:id',
  requireDiaryForSupplementDose((req) => ({
    scheduleId: asUuid(oneParam(req.params.id)),
  })),
  updateSchedule
);
router.delete(
  '/schedules/:id',
  // Deleting a schedule drops its dose override, so future entries fall back to the
  // medication dose. That changes the multiplier applied to a supplement's nutrients
  // just as editing it does, so it carries the same gate.
  requireDiaryForSupplementDose((req) => ({
    scheduleId: asUuid(oneParam(req.params.id)),
  })),
  deleteSchedule
);

// --- Pens / vials ---------------------------------------------------------

const listPens: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const pens = await medicationPenRepository.listPens(
      req.userId,
      params.data.medicationId
    );
    res.json(pens);
  } catch (error) {
    next(error);
  }
};

const createPen: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = CreatePenBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    // The app repeating a create whose reply was lost.
    if (body.data.id) {
      const stored = await medicationPenRepository.findPen(
        req.userId,
        body.data.id
      );
      if (stored) {
        res.status(200).json(stored);
        return;
      }
    }
    const pen = await medicationPenRepository.createPen(
      req.userId,
      params.data.medicationId,
      body.data
    );
    res.status(201).json(pen);
  } catch (error) {
    next(error);
  }
};

const updatePen: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdatePenBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const pen = await medicationPenRepository.updatePen(
      req.userId,
      params.data.id,
      body.data
    );
    if (!pen) {
      res.status(404).json({ error: 'Pen not found' });
      return;
    }
    res.json(pen);
  } catch (error) {
    next(error);
  }
};

const deletePen: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok = await medicationPenRepository.deletePen(
      req.userId,
      params.data.id
    );
    if (!ok) {
      res.status(404).json({ error: 'Pen not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

router.get('/:medicationId/pens', listPens);
router.post('/:medicationId/pens', createPen);
router.put('/pens/:id', updatePen);
router.delete('/pens/:id', deletePen);

// --- Injections -----------------------------------------------------------

const listInjections: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const injections = await injectionRepository.listInjections(req.userId, {
      medicationId: params.data.medicationId,
    });
    res.json(injections);
  } catch (error) {
    next(error);
  }
};

const createInjection: RequestHandler = async (req, res, next) => {
  try {
    const body = CreateInjectionBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    if (body.data.client_id) {
      const stored = await injectionRepository.findInjectionByClientId(
        req.userId,
        body.data.client_id
      );
      if (stored) {
        res.status(200).json(stored);
        return;
      }
    }
    // Resolve timezone-aware defaults so we don't fall back to UTC CURRENT_DATE
    if (!body.data.entry_date) {
      const tz = await loadUserTimezone(req.userId);
      body.data.entry_date = body.data.injected_at
        ? instantToDay(body.data.injected_at, tz)
        : todayInZone(tz);
    }
    if (!body.data.injected_at) {
      body.data.injected_at = new Date().toISOString();
    }
    const injection = await injectionRepository.createInjection(
      req.userId,
      body.data
    );
    res.status(201).json(injection);
  } catch (error) {
    // The medication or pen was deleted: retrying cannot help, so say so.
    if ((error as { code?: string }).code === '23503') {
      res.status(400).json({ error: 'Medication or pen not found' });
      return;
    }
    next(error);
  }
};

const updateInjection: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateInjectionBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    if (body.data.injected_at && body.data.entry_date === undefined) {
      const tz = await loadUserTimezone(req.userId);
      body.data.entry_date = instantToDay(body.data.injected_at, tz);
    }
    const injection = await injectionRepository.updateInjection(
      req.userId,
      params.data.id,
      body.data
    );
    if (!injection) {
      res.status(404).json({ error: 'Injection not found' });
      return;
    }
    res.json(injection);
  } catch (error) {
    next(error);
  }
};

const deleteInjection: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok = await injectionRepository.deleteInjection(
      req.userId,
      params.data.id
    );
    if (!ok) {
      res.status(404).json({ error: 'Injection not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

router.get('/:medicationId/injections', listInjections);
router.post('/injections', createInjection);
router.put('/injections/:id', updateInjection);
router.delete('/injections/:id', deleteInjection);

// --- Titration / taper steps ---------------------------------------------

const listSteps: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const steps = await titrationRepository.listSteps(
      req.userId,
      params.data.medicationId
    );
    res.json(steps);
  } catch (error) {
    next(error);
  }
};

const createStep: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = CreateTitrationStepBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    // The app repeating a create whose reply was lost.
    if (body.data.id) {
      const stored = await titrationRepository.findStep(
        req.userId,
        body.data.id
      );
      if (stored) {
        res.status(200).json(stored);
        return;
      }
    }
    const step = await titrationRepository.createStep(
      req.userId,
      params.data.medicationId,
      body.data
    );
    res.status(201).json(step);
  } catch (error) {
    next(error);
  }
};

const updateStep: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const body = UpdateTitrationStepBodySchema.safeParse(req.body);
    if (!body.success) return badRequest(res, body.error);
    const step = await titrationRepository.updateStep(
      req.userId,
      params.data.id,
      body.data
    );
    if (!step) {
      res.status(404).json({ error: 'Titration step not found' });
      return;
    }
    res.json(step);
  } catch (error) {
    next(error);
  }
};

const deleteStep: RequestHandler = async (req, res, next) => {
  try {
    const params = UuidParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const ok = await titrationRepository.deleteStep(req.userId, params.data.id);
    if (!ok) {
      res.status(404).json({ error: 'Titration step not found' });
      return;
    }
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

router.get('/:medicationId/titration', listSteps);
router.post('/:medicationId/titration', createStep);
router.put('/titration/:id', updateStep);
router.delete('/titration/:id', deleteStep);

// --- GLP-1 derived data (PK curve, site rotation) -------------------------

const getSerumCurve: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const query = SerumCurveQuerySchema.safeParse(req.query);
    if (!query.success) return badRequest(res, query.error);
    const result = await glp1Service.getSerumCurve(
      req.userId,
      params.data.medicationId,
      query.data
    );
    res.json(result);
  } catch (error) {
    if (error instanceof Error && error.message === 'Medication not found') {
      res.status(404).json({ error: error.message });
      return;
    }
    next(error);
  }
};

const getSiteSuggestion: RequestHandler = async (req, res, next) => {
  try {
    const params = MedicationIdParamSchema.safeParse(req.params);
    if (!params.success) return badRequest(res, params.error);
    const result = await glp1Service.getSiteSuggestion(
      req.userId,
      params.data.medicationId
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
};

router.get('/:medicationId/glp1/serum-curve', getSerumCurve);
router.get('/:medicationId/glp1/site-suggestion', getSiteSuggestion);

export default router;
