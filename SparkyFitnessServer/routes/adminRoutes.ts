import express from 'express';
import {
  AI_REQUEST_TIMEOUT_MAX_SECONDS,
  AI_REQUEST_TIMEOUT_MIN_SECONDS,
  aiServiceSettingsMutatorSchema,
  createAccountInviteRequestSchema,
  MCP_SERVER_PROVIDER_TYPE,
  mcpServerToolsRequestSchema,
} from '@workspace/shared';
import { authenticate, isAdmin } from '../middleware/authMiddleware.js';
import authService from '../services/authService.js';
import userRepository from '../models/userRepository.js';
import chatRepository from '../models/chatRepository.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import {
  CreateGlobalExternalDataProviderBodySchema,
  UpdateGlobalExternalDataProviderBodySchema,
} from '../schemas/externalProviderSchemas.js';
import { log } from '../config/logging.js';
import { findIdentityById } from '../models/accountRepository.js';
import {
  createInvite,
  listOpenInvites,
  revokeInvite,
} from '../services/accountInviteService.js';
import { isSmtpConfigured } from '../services/emailService.js';
import { requireFreshProof } from '../utils/accountSecurity.js';
import { logAdminAction } from '../services/authService.js';
import {
  removeSampleDataForUser,
  seedSampleDataForUser,
} from '../services/demoSeedService.js';
import { requiresApiKey } from '../ai/providerDispatch.js';
import { sampleDataGuard } from '../middleware/demoGuardMiddleware.js';
import {
  assertOutboundUrlShapeAndLiteralAllowed,
  requiresUserSuppliedAiUrl,
} from '../utils/outboundUrlPolicy.js';
import { auth } from '../auth.js';
import { invalidateOpenFoodFactsSession } from '../integrations/openfoodfacts/openFoodFactsAuth.js';
import { evaluateOpenFoodFactsProviderCredentials } from '../services/openFoodFactsProviderCredentials.js';
import externalProviderService from '../services/externalProviderService.js';
import {
  listToolsForAdmin,
  McpServerListError,
} from '../ai/tools/mcpServerTools.js';
const router = express.Router();
// Middleware to ensure only admins can access these routes
// This will be enhanced later to prioritize SPARKY_FITNESS_ADMIN_EMAIL
router.use(authenticate);
router.use(isAdmin);
router.use((req, res, next) => {
  if (
    req.path.startsWith('/ai-service-settings/global') &&
    req.body?.reasoning_effort !== undefined &&
    !aiServiceSettingsMutatorSchema.shape.reasoning_effort.safeParse(
      req.body.reasoning_effort
    ).success
  ) {
    res.status(400).json({ error: 'Invalid reasoning effort.' });
    return;
  }
  if (
    req.path.startsWith('/ai-service-settings/global') &&
    req.body?.request_timeout_seconds !== undefined &&
    !aiServiceSettingsMutatorSchema.shape.request_timeout_seconds.safeParse(
      req.body.request_timeout_seconds
    ).success
  ) {
    res.status(400).json({
      error: `Request timeout must be a whole number of seconds from ${AI_REQUEST_TIMEOUT_MIN_SECONDS} to ${AI_REQUEST_TIMEOUT_MAX_SECONDS}.`,
    });
    return;
  }
  next();
});

// Validates a provider_type value against the external_provider_types lookup
// table. The set of valid types is dynamic (extended via migrations), so this
// is checked at runtime rather than with a static Zod enum.
async function isValidProviderType(providerType: string): Promise<boolean> {
  const types = await externalProviderRepository.getExternalProviderTypes();
  return types.some((t: { id: string }) => t.id === providerType);
}

/**
 * @swagger
 * /admin/users:
 *   get:
 *     summary: Get all users with pagination and search
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 10
 *         description: The maximum number of users to return.
 *       - in: query
 *         name: offset
 *         schema:
 *           type: integer
 *           default: 0
 *         description: The number of users to skip before starting to return results.
 *       - in: query
 *         name: searchTerm
 *         schema:
 *           type: string
 *         description: Search term for user names or emails.
 *     responses:
 *       200:
 *         description: A list of users.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/User' # Assuming a User schema exists
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 *       500:
 *         description: Server error.
 */
router.get('/users', async (req, res, next) => {
  try {
    const { limit = 10, offset = 0, searchTerm = '' } = req.query;
    const users = await userRepository.getAllUsers(
      // @ts-expect-error TS(2345): Argument of type 'string | ParsedQs | (string | Pa... Remove this comment to see the full error message
      parseInt(limit),
      // @ts-expect-error TS(2345): Argument of type 'string | ParsedQs | (string | Pa... Remove this comment to see the full error message
      parseInt(offset),
      typeof searchTerm === 'string' ? searchTerm : undefined
    );
    res.status(200).json(users);
  } catch (error) {
    log('error', 'Error fetching all users in adminRoutes:', error);
    next(error);
  }
});
/**
 * @swagger
 * /admin/users/{userId}:
 *   delete:
 *     summary: Delete a user
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to delete.
 *     responses:
 *       200:
 *         description: User deleted successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden (e.g., cannot delete primary admin).
 *       404:
 *         description: User not found.
 *       500:
 *         description: Server error.
 */
router.delete('/users/:userId', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const user = await userRepository.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (user.email === process.env.SPARKY_FITNESS_ADMIN_EMAIL) {
      return res
        .status(403)
        .json({ error: 'Cannot delete the primary admin user.' });
    }
    await requireFreshProof(req, req.body?.currentPassword);
    const success = await userRepository.deleteUser(userId);
    if (success) {
      // target_user_id is deliberately null: the row it would point at no
      // longer exists, and a foreign key cannot reference a deleted user. The
      // identity is preserved in details instead, so the entry still says who
      // was removed. Logging after the delete (not before) keeps a failed
      // deletion from leaving a log entry claiming it succeeded.
      await logAdminAction(req.authenticatedUserId, null, 'USER_DELETED', {
        deletedUserId: userId,
        deletedUserEmail: user.email,
      });
      res.status(200).json({ message: 'User deleted successfully.' });
    } else {
      res
        .status(404)
        .json({ error: 'User not found or could not be deleted.' });
    }
  } catch (error) {
    log(
      'error',
      `Error deleting user ${req.params.userId} in adminRoutes:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /admin/users/{userId}/status:
 *   put:
 *     summary: Update user status (active/inactive)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               isActive:
 *                 type: boolean
 *             required:
 *               - isActive
 *     responses:
 *       200:
 *         description: User status updated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       400:
 *         description: Invalid request body.
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden (e.g., cannot change primary admin status).
 *       404:
 *         description: User not found.
 *       500:
 *         description: Server error.
 */
router.put('/users/:userId/status', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const { isActive } = req.body; // Expecting a boolean value
    if (typeof isActive !== 'boolean') {
      return res
        .status(400)
        .json({ error: 'isActive must be a boolean value.' });
    }
    const user = await userRepository.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (user.email === process.env.SPARKY_FITNESS_ADMIN_EMAIL) {
      return res
        .status(403)
        .json({ error: 'Cannot change status of the primary admin user.' });
    }
    const success = await userRepository.updateUserStatus(userId, isActive);
    if (success) {
      await logAdminAction(
        req.authenticatedUserId,
        userId,
        'USER_STATUS_UPDATED',
        {
          targetUserId: userId,
          newStatus: isActive,
        }
      );
      res.status(200).json({
        message: `User status updated to ${isActive ? 'active' : 'inactive'}.`,
      });
    } else {
      res
        .status(404)
        .json({ error: 'User not found or status could not be updated.' });
    }
  } catch (error) {
    log(
      'error',
      `Error updating user status for user ${req.params.userId} in adminRoutes:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /admin/users/{userId}/role:
 *   put:
 *     summary: Update user role (user/admin)
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               currentPassword: { type: string, description: The admin's own password. }
 *               role:
 *                 type: string
 *                 enum: [user, admin]
 *             required:
 *               - role
 *     responses:
 *       200:
 *         description: User role updated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       400:
 *         description: Invalid request body.
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden (e.g., cannot change primary admin role).
 *       404:
 *         description: User not found.
 *       500:
 *         description: Server error.
 */
router.put('/users/:userId/role', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const { role } = req.body;
    if (!role || (role !== 'user' && role !== 'admin')) {
      return res
        .status(400)
        .json({ error: 'Role must be either "user" or "admin".' });
    }
    const user = await userRepository.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (
      user.email === process.env.SPARKY_FITNESS_ADMIN_EMAIL &&
      role !== 'admin'
    ) {
      return res.status(403).json({
        error: 'Cannot change role of the primary admin user from admin.',
      });
    }
    await requireFreshProof(req, req.body?.currentPassword);
    if (
      role === 'admin' &&
      (await findIdentityById(userId))?.is_restricted_child
    ) {
      return res
        .status(400)
        .json({ error: 'A child account cannot be an admin.' });
    }
    const success = await userRepository.updateUserRole(userId, role);
    if (success) {
      await logAdminAction(
        req.authenticatedUserId,
        userId,
        'USER_ROLE_UPDATED',
        {
          targetUserId: userId,
          newRole: role,
        }
      );
      res.status(200).json({ message: `User role updated to ${role}.` });
    } else {
      res
        .status(404)
        .json({ error: 'User not found or role could not be updated.' });
    }
  } catch (error) {
    log(
      'error',
      `Error updating user role for user ${req.params.userId} in adminRoutes:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /admin/users/{userId}/full-name:
 *   put:
 *     summary: Update user's full name
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to update.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fullName:
 *                 type: string
 *             required:
 *               - fullName
 *     responses:
 *       200:
 *         description: User full name updated successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       400:
 *         description: Invalid request body.
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: User not found.
 *       500:
 *         description: Server error.
 */
router.put('/users/:userId/full-name', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const { fullName } = req.body;
    if (!fullName) {
      return res.status(400).json({ error: 'Full name is required.' });
    }
    const success = await userRepository.updateUserFullName(userId, fullName);
    if (success) {
      // The signed-in admin, not a family account they switched into
      // (req.userId), which isAdmin does not check.
      await logAdminAction(
        req.authenticatedUserId,
        userId,
        'USER_FULL_NAME_UPDATED',
        { targetUserId: userId, newFullName: fullName }
      );
      res.status(200).json({ message: 'User full name updated successfully.' });
    } else {
      res
        .status(404)
        .json({ error: 'User not found or full name could not be updated.' });
    }
  } catch (error) {
    log(
      'error',
      `Error updating user full name for user ${req.params.userId} in adminRoutes:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /admin/users/{userId}/reset-password:
 *   post:
 *     summary: Initiate a password reset for a user
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to reset the password for.
 *     responses:
 *       200:
 *         description: Password reset email sent successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       401:
 *         description: Unauthorized.
 *       403:
 *         description: Forbidden.
 *       404:
 *         description: User not found.
 *       500:
 *         description: Server error.
 */
router.post('/users/:userId/reset-password', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    // For password reset via Better Auth, we use their API
    const user = await userRepository.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (!isSmtpConfigured()) {
      return res.status(400).json({
        error:
          'Email is not set up on this server, so no reset email can be sent.',
      });
    }
    await auth.api.requestPasswordReset({
      body: {
        email: user.email,
        redirectTo:
          (process.env.SPARKY_FITNESS_FRONTEND_URL || 'http://localhost:8080') +
          '/reset-password',
      },
    });

    await logAdminAction(
      req.authenticatedUserId,
      userId,
      'USER_PASSWORD_RESET_INITIATED',
      {
        targetUserId: userId,
        email: user.email,
      }
    );
    res.status(200).json({ message: 'Password reset email sent to user.' });
  } catch (error) {
    log(
      'error',
      `Error initiating password reset for user ${req.params.userId} in adminRoutes:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /admin/users/{userId}/mfa/reset:
 *   post:
 *     summary: Reset MFA for a user
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to reset MFA for.
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               currentPassword: { type: string, description: The admin's own password. }
 *     responses:
 *       200:
 *         description: MFA reset successfully.
 *       404:
 *         description: User not found.
 */
router.post('/users/:userId/mfa/reset', async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    const user = await userRepository.findUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    await requireFreshProof(req, req.body?.currentPassword);
    await authService.resetUserMfa(req.authenticatedUserId, userId);
    res.status(200).json({ message: 'MFA reset successfully.' });
  } catch (error) {
    log(
      'error',
      `Error resetting MFA for user ${req.params.userId} in adminRoutes:`,
      error
    );
    next(error);
  }
});
// Invites (#3006): the person chooses their own password, and the admin gets a
// link only when the server cannot email it.
//
// Changing a role, deleting a user, resetting MFA and creating an invite all
// need `currentPassword` in the body. An admin without a password (single
// sign-on) needs a sign-in from the last 15 minutes instead.
/**
 * @swagger
 * /admin/invites:
 *   get:
 *     summary: List open account invites
 *     tags: [Admin]
 *     responses:
 *       200:
 *         description: Open invites.
 *   post:
 *     summary: Invite someone by email
 *     tags: [Admin]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email: { type: string, format: email }
 *               currentPassword:
 *                 type: string
 *                 description: The admin's own password. Leave out for an account without one.
 *     responses:
 *       201:
 *         description: The invite, with its link when the server cannot email it.
 *       403:
 *         description: Password wrong, or the sign-in is too old.
 * /admin/invites/{inviteId}:
 *   delete:
 *     summary: Revoke an open invite
 *     tags: [Admin]
 *     parameters:
 *       - { in: path, name: inviteId, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Revoked.
 *       404:
 *         description: No open invite with that id.
 */
router.get('/invites', async (req, res) => {
  res.json({ invites: await listOpenInvites() });
});

router.post('/invites', async (req, res) => {
  const input = createAccountInviteRequestSchema.safeParse(req.body);
  if (!input.success) {
    return res.status(400).json({ error: 'A valid email is required.' });
  }
  await requireFreshProof(req, input.data.currentPassword);
  const created = await createInvite(req.authenticatedUserId, input.data.email);
  await logAdminAction(req.authenticatedUserId, null, 'USER_INVITED', {
    email: input.data.email,
  });
  res.status(201).json(created);
});

router.delete('/invites/:inviteId', async (req, res) => {
  const inviteId = String(req.params.inviteId);
  await revokeInvite(inviteId);
  await logAdminAction(req.authenticatedUserId, null, 'USER_INVITE_REVOKED', {
    inviteId,
  });
  res.status(200).json({ message: 'Invite revoked.' });
});

/**
 * @swagger
 * /admin/ai-service-settings/global:
 *   get:
 *     summary: Get all global AI service settings
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: List of global AI service settings
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.get('/ai-service-settings/global', async (req, res, next) => {
  try {
    const settings = await chatRepository.getGlobalAiServiceSettings();
    res.status(200).json(settings);
  } catch (error) {
    log('error', 'Error fetching global AI service settings:', error);
    next(error);
  }
});
/**
 * @swagger
 * /admin/ai-service-settings/global:
 *   post:
 *     summary: Create a new global AI service setting
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               service_name:
 *                 type: string
 *               service_type:
 *                 type: string
 *               api_key:
 *                 type: string
 *               custom_url:
 *                 type: string
 *               system_prompt:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *               model_name:
 *                 type: string
 *               chat_tool_profile:
 *                 type: string
 *                 enum: [full, core]
 *               request_timeout_seconds:
 *                 type: integer
 *                 nullable: true
 *                 minimum: 30
 *                 maximum: 1800
 *     responses:
 *       201:
 *         description: Global AI service setting created
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.post('/ai-service-settings/global', async (req, res, next) => {
  try {
    const {
      service_name,
      service_type,
      api_key,
      custom_url,
      system_prompt,
      is_active,
      model_name,
      chat_tool_profile,
      reasoning_effort,
      request_timeout_seconds,
      supports_audio_input,
    } = req.body;
    if (!service_name || !service_type) {
      return res
        .status(400)
        .json({ error: 'service_name and service_type are required.' });
    }
    if (requiresApiKey(service_type) && !api_key) {
      return res
        .status(400)
        .json({ error: 'api_key is required for this service type.' });
    }
    if (requiresUserSuppliedAiUrl(service_type) && !custom_url) {
      return res
        .status(400)
        .json({ error: 'custom_url is required for this service type.' });
    }
    if (custom_url) {
      try {
        assertOutboundUrlShapeAndLiteralAllowed(custom_url, {
          allowPrivateNetwork: true,
          reason: 'admin',
        });
      } catch (error) {
        return res.status(400).json({
          error:
            error instanceof Error
              ? error.message
              : 'custom_url is invalid for this service type.',
        });
      }
    }
    const settingData = {
      service_name,
      service_type,
      api_key,
      custom_url: custom_url || null,
      system_prompt: system_prompt || null,
      is_active: is_active || false,
      model_name: model_name || null,
      chat_tool_profile: chat_tool_profile || 'full',
      reasoning_effort: reasoning_effort || 'medium',
      request_timeout_seconds: request_timeout_seconds ?? null,
      supports_audio_input: supports_audio_input === true,
    };
    const result =
      await chatRepository.upsertGlobalAiServiceSetting(settingData);

    await logAdminAction(
      req.authenticatedUserId,
      null,
      'GLOBAL_AI_SETTING_CREATED',
      {
        settingId: result.id,
        serviceName: service_name,
      }
    );
    res.status(201).json(result);
  } catch (error) {
    log('error', 'Error creating global AI service setting:', error);
    next(error);
  }
});
/**
 * @swagger
 * /admin/ai-service-settings/global/{id}:
 *   put:
 *     summary: Update a global AI service setting
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               service_name:
 *                 type: string
 *               service_type:
 *                 type: string
 *               api_key:
 *                 type: string
 *               custom_url:
 *                 type: string
 *               system_prompt:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *               model_name:
 *                 type: string
 *               chat_tool_profile:
 *                 type: string
 *                 enum: [full, core]
 *               request_timeout_seconds:
 *                 type: integer
 *                 nullable: true
 *                 minimum: 30
 *                 maximum: 1800
 *     responses:
 *       200:
 *         description: Global AI service setting updated
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Setting not found
 */
router.put('/ai-service-settings/global/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const {
      service_name,
      service_type,
      api_key,
      custom_url,
      system_prompt,
      is_active,
      model_name,
      chat_tool_profile,
      reasoning_effort,
      request_timeout_seconds,
      supports_audio_input,
    } = req.body;
    // Verify the setting exists and is global
    const existing = await chatRepository.getGlobalAiServiceSettingById(id);
    if (!existing) {
      return res
        .status(404)
        .json({ error: 'Global AI service setting not found.' });
    }
    if (!service_name || !service_type) {
      return res
        .status(400)
        .json({ error: 'service_name and service_type are required.' });
    }
    if (requiresUserSuppliedAiUrl(service_type) && !custom_url) {
      return res
        .status(400)
        .json({ error: 'custom_url is required for this service type.' });
    }
    if (custom_url) {
      try {
        assertOutboundUrlShapeAndLiteralAllowed(custom_url, {
          allowPrivateNetwork: true,
          reason: 'admin',
        });
      } catch (error) {
        return res.status(400).json({
          error:
            error instanceof Error
              ? error.message
              : 'custom_url is invalid for this service type.',
        });
      }
    }
    const settingData = {
      id,
      service_name,
      service_type,
      api_key, // Will be encrypted in repository
      custom_url: custom_url || null,
      system_prompt: system_prompt || null,
      is_active: is_active !== undefined ? is_active : existing.is_active,
      model_name: model_name || null,
      chat_tool_profile: chat_tool_profile ?? null,
      reasoning_effort: reasoning_effort ?? undefined,
      request_timeout_seconds,
      supports_audio_input:
        typeof supports_audio_input === 'boolean'
          ? supports_audio_input
          : undefined,
    };
    const result =
      await chatRepository.upsertGlobalAiServiceSetting(settingData);

    await logAdminAction(
      req.authenticatedUserId,
      null,
      'GLOBAL_AI_SETTING_UPDATED',
      {
        settingId: id,
        serviceName: service_name,
      }
    );
    res.status(200).json(result);
  } catch (error) {
    log(
      'error',
      `Error updating global AI service setting ${req.params.id}:`,
      error
    );
    next(error);
  }
});
/**
 * @swagger
 * /admin/ai-service-settings/global/{id}:
 *   delete:
 *     summary: Delete a global AI service setting
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Global AI service setting deleted
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Setting not found
 */
router.delete('/ai-service-settings/global/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    // Verify the setting exists and is global
    const existing = await chatRepository.getGlobalAiServiceSettingById(id);
    if (!existing) {
      return res
        .status(404)
        .json({ error: 'Global AI service setting not found.' });
    }
    const success = await chatRepository.deleteGlobalAiServiceSetting(id);
    if (success) {
      await logAdminAction(
        req.authenticatedUserId,
        null,
        'GLOBAL_AI_SETTING_DELETED',
        {
          settingId: id,
          serviceName: existing.service_name,
        }
      );
      res
        .status(200)
        .json({ message: 'Global AI service setting deleted successfully.' });
    } else {
      res.status(404).json({ error: 'Global AI service setting not found.' });
    }
  } catch (error) {
    log(
      'error',
      `Error deleting global AI service setting ${req.params.id}:`,
      error
    );
    next(error);
  }
});

/**
 * @swagger
 * /admin/external-data-providers/global:
 *   get:
 *     summary: Get all global external data providers
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: List of global external data providers
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.get('/external-data-providers/global', async (req, res, next) => {
  try {
    const providers =
      await externalProviderRepository.getGlobalExternalDataProviders();
    res
      .status(200)
      .json(
        providers.map(externalProviderService.redactGlobalProviderForBrowser)
      );
  } catch (error) {
    log('error', 'Error fetching global external data providers:', error);
    next(error);
  }
});

/**
 * @swagger
 * /admin/external-data-providers/global:
 *   post:
 *     summary: Create a new global external data provider
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               provider_name:
 *                 type: string
 *               provider_type:
 *                 type: string
 *               app_id:
 *                 type: string
 *               app_key:
 *                 type: string
 *               base_url:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *               provider_options:
 *                 type: object
 *                 description: MCP tool servers only.
 *                 required: [allowed_tools, send_user_id]
 *                 properties:
 *                   allowed_tools:
 *                     type: array
 *                     items:
 *                       type: object
 *                       additionalProperties: false
 *                       required: [name, fingerprint]
 *                       properties:
 *                         name:
 *                           type: string
 *                           minLength: 1
 *                           maxLength: 128
 *                         fingerprint:
 *                           type: string
 *                           pattern: '^[0-9a-f]{64}$'
 *                   send_user_id:
 *                     type: boolean
 *                   trust_results:
 *                     type: boolean
 *                     description: Chat adds food and water after this server's results without an approval card.
 *     responses:
 *       201:
 *         description: Global external data provider created
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 */
router.post('/external-data-providers/global', async (req, res, next) => {
  try {
    const bodyResult = CreateGlobalExternalDataProviderBodySchema.safeParse(
      req.body
    );
    if (!bodyResult.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: bodyResult.error.flatten().fieldErrors,
      });
    }
    const {
      provider_name,
      provider_type,
      app_id,
      app_key,
      base_url,
      is_active,
      provider_options,
    } = bodyResult.data;

    if (!(await isValidProviderType(provider_type))) {
      return res
        .status(400)
        .json({ error: `Invalid provider_type: '${provider_type}'.` });
    }
    const resolvedProviderOptions =
      await externalProviderService.resolveGlobalProviderOptions({
        authenticatedUserId: req.authenticatedUserId,
        providerType: provider_type,
        baseUrl: base_url,
        providerOptions: provider_options,
      });
    const providerData = {
      provider_name,
      provider_type,
      app_id: app_id || null,
      app_key: app_key || null,
      base_url: base_url || null,
      is_active: is_active || false,
      user_id: req.authenticatedUserId,
      provider_options: resolvedProviderOptions,
    };
    const openFoodFactsCredentials = evaluateOpenFoodFactsProviderCredentials(
      undefined,
      providerData
    );
    Object.assign(providerData, openFoodFactsCredentials.credentialPatch);
    const result =
      await externalProviderRepository.createGlobalExternalDataProvider(
        providerData
      );
    await logAdminAction(
      req.authenticatedUserId,
      null,
      'GLOBAL_PROVIDER_CREATED',
      {
        providerId: result.id,
        providerName: provider_name,
      }
    );
    res.status(201).json(result);
  } catch (error) {
    log('error', 'Error creating global external data provider:', error);
    next(error);
  }
});

/**
 * @swagger
 * /admin/external-data-providers/mcp-server/tools:
 *   post:
 *     summary: List the tools an MCP tool server offers
 *     description: Asks the server for its tools, so an admin can choose which ones chat may use. Without app_key, the stored token of provider_id is used only for its saved URL.
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [base_url]
 *             properties:
 *               base_url:
 *                 type: string
 *               app_key:
 *                 type: string
 *               provider_id:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       200:
 *         description: The server's tools. Each includes a fingerprint to echo on save and a stable problem code, or null.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 tools:
 *                   type: array
 *                   items:
 *                     type: object
 *                     required: [name, description, fingerprint, problem]
 *                     properties:
 *                       name:
 *                         type: string
 *                       description:
 *                         type: string
 *                       fingerprint:
 *                         type: string
 *                         pattern: '^[0-9a-f]{64}$'
 *                       problem:
 *                         type: string
 *                         nullable: true
 *       400:
 *         description: Invalid request body, provider_id is not a public MCP tool server, or a different URL needs a token.
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       502:
 *         description: The server URL was refused, or the server could not be reached or did not list its tools.
 */
router.post(
  '/external-data-providers/mcp-server/tools',
  async (req, res, next) => {
    try {
      const bodyResult = mcpServerToolsRequestSchema.safeParse(req.body);
      if (!bodyResult.success) {
        return res.status(400).json({
          error: 'Invalid request body',
          details: bodyResult.error.flatten().fieldErrors,
        });
      }
      const { base_url, app_key, provider_id } = bodyResult.data;
      let token = app_key || null;
      if (!token && provider_id) {
        const stored =
          await externalProviderRepository.getExternalDataProviderById(
            provider_id
          );
        if (
          !stored ||
          stored.provider_type !== MCP_SERVER_PROVIDER_TYPE ||
          !stored.is_public
        ) {
          return res
            .status(400)
            .json({ error: 'That provider is not an MCP tool server.' });
        }
        if (stored.has_app_key && base_url !== stored.base_url) {
          return res.status(400).json({
            error: 'Enter the token to load tools from a different URL.',
          });
        }
        token = stored.app_key;
      }
      const tools = await listToolsForAdmin({
        id: provider_id ?? 'new',
        user_id: req.authenticatedUserId,
        provider_name: 'new',
        base_url,
        app_key: token,
        provider_options: null,
        updated_at: new Date(),
      });
      return res.status(200).json({ tools });
    } catch (error) {
      if (error instanceof McpServerListError) {
        return res.status(502).json({ error: error.message, code: error.code });
      }
      next(error);
    }
  }
);

/**
 * @swagger
 * /admin/external-data-providers/global/{id}:
 *   put:
 *     summary: Update a global external data provider
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               provider_name:
 *                 type: string
 *               provider_type:
 *                 type: string
 *               app_id:
 *                 type: string
 *               app_key:
 *                 type: string
 *               base_url:
 *                 type: string
 *               is_active:
 *                 type: boolean
 *               provider_options:
 *                 type: object
 *                 description: MCP tool servers only.
 *                 required: [allowed_tools, send_user_id]
 *                 properties:
 *                   allowed_tools:
 *                     type: array
 *                     items:
 *                       type: object
 *                       additionalProperties: false
 *                       required: [name, fingerprint]
 *                       properties:
 *                         name:
 *                           type: string
 *                           minLength: 1
 *                           maxLength: 128
 *                         fingerprint:
 *                           type: string
 *                           pattern: '^[0-9a-f]{64}$'
 *                   send_user_id:
 *                     type: boolean
 *                   trust_results:
 *                     type: boolean
 *                     description: Chat adds food and water after this server's results without an approval card.
 *     responses:
 *       200:
 *         description: Global external data provider updated
 *       400:
 *         description: Invalid request
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Provider not found
 */
router.put('/external-data-providers/global/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const bodyResult = UpdateGlobalExternalDataProviderBodySchema.safeParse(
      req.body
    );
    if (!bodyResult.success) {
      return res.status(400).json({
        error: 'Invalid request body',
        details: bodyResult.error.flatten().fieldErrors,
      });
    }
    const {
      provider_name,
      provider_type,
      app_id,
      app_key,
      base_url,
      is_active,
      provider_options,
    } = bodyResult.data;

    // Only validate provider_type when the caller is changing it.
    if (
      provider_type !== undefined &&
      !(await isValidProviderType(provider_type))
    ) {
      return res
        .status(400)
        .json({ error: `Invalid provider_type: '${provider_type}'.` });
    }

    const existingProvider =
      await externalProviderRepository.getExternalDataProviderById(id);
    if (!existingProvider || existingProvider.is_public !== true) {
      return res
        .status(404)
        .json({ error: 'Global external data provider not found.' });
    }

    const resolvedProviderOptions =
      await externalProviderService.resolveGlobalProviderOptions({
        authenticatedUserId: req.authenticatedUserId,
        providerType: provider_type,
        existingProviderType: existingProvider.provider_type,
        existingBaseUrl: existingProvider.base_url,
        existingHasAppKey: existingProvider.has_app_key,
        existingProviderOptions: existingProvider.provider_options,
        appKey: app_key,
        baseUrl: base_url,
        providerOptions: provider_options,
      });
    const updateData = {
      provider_name,
      provider_type,
      app_id: app_id !== undefined ? app_id : undefined,
      app_key: app_key !== undefined ? app_key : undefined,
      base_url,
      is_active,
      provider_options: resolvedProviderOptions,
    };
    const openFoodFactsCredentials = evaluateOpenFoodFactsProviderCredentials(
      existingProvider,
      updateData
    );
    Object.assign(updateData, openFoodFactsCredentials.credentialPatch);
    const result =
      await externalProviderRepository.updateGlobalExternalDataProvider(
        id,
        updateData
      );
    if (!result) {
      return res
        .status(404)
        .json({ error: 'Global external data provider not found.' });
    }
    if (openFoodFactsCredentials.shouldInvalidateSession) {
      invalidateOpenFoodFactsSession(req.authenticatedUserId, id);
    }
    await logAdminAction(
      req.authenticatedUserId,
      null,
      'GLOBAL_PROVIDER_UPDATED',
      {
        providerId: id,
        providerName: provider_name || result.provider_name,
      }
    );
    res.status(200).json(result);
  } catch (error) {
    log(
      'error',
      `Error updating global external data provider ${req.params.id}:`,
      error
    );
    next(error);
  }
});

/**
 * @swagger
 * /admin/external-data-providers/global/{id}:
 *   delete:
 *     summary: Delete a global external data provider
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Global external data provider deleted
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden
 *       404:
 *         description: Provider not found
 */
router.delete('/external-data-providers/global/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const success =
      await externalProviderRepository.deleteGlobalExternalDataProvider(id);
    if (success) {
      invalidateOpenFoodFactsSession(req.authenticatedUserId, id);
      await logAdminAction(
        req.authenticatedUserId,
        null,
        'GLOBAL_PROVIDER_DELETED',
        { providerId: id }
      );
      res.status(200).json({
        message: 'Global external data provider deleted successfully.',
      });
    } else {
      res
        .status(404)
        .json({ error: 'Global external data provider not found.' });
    }
  } catch (error) {
    log(
      'error',
      `Error deleting global external data provider ${req.params.id}:`,
      error
    );
    next(error);
  }
});

/**
 * @swagger
 * /admin/users/{userId}/seed-sample-data:
 *   post:
 *     summary: Replace a user's records with fresh sample data
 *     description: >
 *       Clears the account's records, then writes sample foods, meals, water,
 *       workouts, sleep, weight, fasting, medication, lab, immunization,
 *       symptom, mood, oral care, cycle, journal and chat records, spanning the
 *       past 120 days by default so trends and reports have history. The
 *       account and its login stay; cycle setup, goal settings and display
 *       choices go back to their defaults. Available only in demo mode,
 *       because it wipes the target account's records.
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to fill with sample data.
 *     responses:
 *       200:
 *         description: Sample data written.
 *       404:
 *         description: User not found.
 *       403:
 *         description: The server does not run in demo mode.
 *       500:
 *         description: Server error.
 */
router.post(
  '/users/:userId/seed-sample-data',
  sampleDataGuard,
  async (req, res, next) => {
    try {
      const userId = String(req.params.userId);
      const user = await userRepository.findUserById(userId);
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }

      const result = await seedSampleDataForUser(userId);
      await logAdminAction(
        req.authenticatedUserId,
        userId,
        'USER_SAMPLE_DATA_SEEDED',
        {
          targetUserId: userId,
          email: user.email,
          ...result,
        }
      );
      res.status(200).json({ message: 'Sample data reset.', ...result });
    } catch (error) {
      log(
        'error',
        `Error seeding sample data for user ${req.params.userId} in adminRoutes:`,
        error
      );
      next(error);
    }
  }
);

/**
 * @swagger
 * /admin/users/{userId}/sample-data:
 *   delete:
 *     summary: Remove a user's sample data
 *     description: >
 *       Deletes the account's food, water, workout, sleep, weight, medication,
 *       cycle, fasting, goal, lab, immunization, symptom, mood, oral care,
 *       journal and chat records, and clears the sampled goal weight and
 *       weekly calorie rule. It is the undo for the seed button, but it cannot
 *       tell seeded records from the person's own, so it clears all of them.
 *       The account and its login stay; cycle setup, goal settings and
 *       display choices go back to their defaults.
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: userId
 *         schema:
 *           type: string
 *           format: uuid
 *         required: true
 *         description: The ID of the user to clear.
 *     responses:
 *       200:
 *         description: Records removed.
 *       404:
 *         description: User not found.
 *       403:
 *         description: The server does not run in demo mode.
 *       500:
 *         description: Server error.
 */
router.delete(
  '/users/:userId/sample-data',
  sampleDataGuard,
  async (req, res, next) => {
    try {
      const userId = String(req.params.userId);
      const user = await userRepository.findUserById(userId);
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }

      await removeSampleDataForUser(userId);
      await logAdminAction(
        req.authenticatedUserId,
        userId,
        'USER_SAMPLE_DATA_REMOVED',
        {
          targetUserId: userId,
          email: user.email,
        }
      );
      res.status(200).json({ message: 'Sample data removed.' });
    } catch (error) {
      log(
        'error',
        `Error removing sample data for user ${req.params.userId} in adminRoutes:`,
        error
      );
      next(error);
    }
  }
);

export default router;
