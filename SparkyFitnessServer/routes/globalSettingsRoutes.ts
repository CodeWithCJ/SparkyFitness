import { resolveIsAdmin } from '../utils/adminCheck.js';
import { mcpOAuthAllowedRedirectUriSchema } from '@workspace/shared';
import express from 'express';
import { z } from 'zod';
import globalSettingsRepository from '../models/globalSettingsRepository.js';
import { log } from '../config/logging.js';
import {
  TURN_ON_MFA_REQUIREMENT_REFUSED,
  refusesTurningOnMfaRequirement,
} from '../utils/mfaRequirement.js';
import { isAdmin, authenticate } from '../middleware/authMiddleware.js';
import {
  getOpenFoodFactsAdminSyncStatus,
  saveGlobalSettingsWithOpenFoodFactsSync,
} from '../services/openFoodFactsSyncSettingsService.js';
const router = express.Router();

const globalSettingsUpdateSchema = z
  .object({
    mcp_oauth_allowed_redirect_uris: z
      .array(mcpOAuthAllowedRedirectUriSchema)
      .optional(),
    is_mfa_mandatory: z.boolean().nullish(),
  })
  .passthrough();

router.get(
  '/openfoodfacts-contributions/status',
  isAdmin,
  async (_req, res) => {
    try {
      res.json(await getOpenFoodFactsAdminSyncStatus());
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log('error', `Error retrieving Open Food Facts sync status: ${message}`);
      res.status(500).json({
        message: 'Error retrieving Open Food Facts sync status',
      });
    }
  }
);
/**
 * @swagger
 * /admin/global-settings:
 *   get:
 *     summary: GET Global Authentication Settings (Admin Only)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Global settings.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/GlobalSettings'
 */
router.get('/', isAdmin, async (req, res) => {
  try {
    const settings = await globalSettingsRepository.getGlobalSettings();
    res.json(settings);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error getting global auth settings: ${error.message}`);
    res.status(500).json({ message: 'Error retrieving global auth settings' });
  }
});
/**
 * @swagger
 * /admin/global-settings:
 *   put:
 *     summary: Update Global Authentication Settings (Admin Only)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/GlobalSettings'
 *     responses:
 *       200:
 *         description: Settings updated successfully.
 *       409:
 *         description: is_mfa_mandatory turned on by an admin who has not set up two-step sign-in (code MFA_REQUIRED_FOR_ADMIN).
 */
router.put('/', isAdmin, async (req, res) => {
  try {
    const parsed = globalSettingsUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: 'Invalid global settings',
        errors: parsed.error.issues.map((issue) => issue.message),
      });
    }

    if (
      await refusesTurningOnMfaRequirement(
        { ...req.user, id: req.authenticatedUserId },
        parsed.data.is_mfa_mandatory
      )
    ) {
      return res.status(409).json(TURN_ON_MFA_REQUIREMENT_REFUSED);
    }

    const newSettings = await saveGlobalSettingsWithOpenFoodFactsSync(
      parsed.data
    );
    log('info', 'Global auth settings updated successfully.');
    res.status(200).json(newSettings);
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error updating global auth settings: ${error.message}`);
    res.status(500).json({ message: 'Error updating global auth settings' });
  }
});
/**
 * @swagger
 * /global-settings/allow-user-ai-config:
 *   get:
 *     summary: Check if users are allowed to configure AI services (Public)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Returns whether user AI config is allowed.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 allow_user_ai_config:
 *                   type: boolean
 */
router.get('/allow-user-ai-config', authenticate, async (req, res) => {
  try {
    const isAllowed = await globalSettingsRepository.isUserAiConfigAllowed();
    res.json({ allow_user_ai_config: isAllowed });
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    log('error', `Error checking user AI config permission: ${error.message}`);
    res
      .status(500)
      .json({ message: 'Error checking user AI config permission' });
  }
});
/**
 * @swagger
 * /global-settings/mock-data-enabled:
 *   get:
 *     summary: Check if the runtime mock-data options are available to the caller (Authenticated)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: >
 *           Whether the caller may use the per-sync mock-data options: the
 *           global setting is on AND the caller is an admin. Mirrors the
 *           server-side gate in utils/mockDataOptions.ts so the sync dialog
 *           only offers what the server will honour.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 mock_data_enabled:
 *                   type: boolean
 */
router.get('/mock-data-enabled', authenticate, async (req, res) => {
  try {
    // Same two gates as resolveMockDataOptions: the captured bundle is stored
    // per provider rather than per user, so replay is admin-only.
    const isEnabled = await globalSettingsRepository.isMockDataEnabled();
    const available =
      isEnabled && (await resolveIsAdmin(req.user, req.authenticatedUserId));
    res.json({ mock_data_enabled: available });
  } catch (error) {
    log(
      'error',
      `Error checking mock data setting: ${error instanceof Error ? error.message : String(error)}`
    );
    res.status(500).json({ message: 'Error checking mock data setting' });
  }
});
export default router;
