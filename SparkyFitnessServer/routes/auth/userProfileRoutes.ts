import express from 'express';
import { authenticate } from '../../middleware/authMiddleware.js';
import {
  demoGuard,
  isDemoEmail,
} from '../../middleware/demoGuardMiddleware.js';
import authService from '../../services/authService.js';
import { menstruationStatusSchema } from '@workspace/shared';
import { makeIpRateLimit } from '../../middleware/ipRateLimit.js';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getClientIp } from '../../utils/clientIp.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'mult... Remove this comment to see the full error message
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { log } from '../../config/logging.js';
import type { MfaStatusResponse } from '@workspace/shared';
import { isSmtpConfigured } from '../../services/emailService.js';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();
// The sign-in gate asks for this on open and on resume; keep a stuck client
// from asking in a loop.
const mfaStatusRateLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: false,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(getClientIp(req)),
});
const baseUploadsDir = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY)
  : path.join(__dirname, '../../uploads');
const UPLOADS_DIR = path.join(baseUploadsDir, 'avatars');
log('info', 'UserProfileRoutes UPLOADS_DIR:', UPLOADS_DIR);
// Ensure the uploads directory exists
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const storage = multer.diskStorage({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  destination: (req: any, file: any, cb: any) => {
    cb(null, UPLOADS_DIR);
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filename: (req: any, file: any, cb: any) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const fileExtension = path.extname(file.originalname);
    cb(null, req.userId + '-' + uniqueSuffix + fileExtension);
  },
});
// Email->userId lookup is an existence/UUID oracle; without a limit it can be
// enumerated freely by any authenticated caller (including read-only API keys).
const findByEmailRateLimit = makeIpRateLimit('find-by-email', 20, 60 * 1000);
const upload = multer({
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fileFilter: (req: any, file: any, cb: any) => {
    const allowedTypes = /jpeg|jpg|png|gif/;
    const extname = allowedTypes.test(
      path.extname(file.originalname).toLowerCase()
    );
    const mimetype = allowedTypes.test(file.mimetype);
    if (mimetype && extname) {
      return cb(null, true);
    } else {
      cb(new Error('Only images (jpeg, jpg, png, gif) are allowed.'));
    }
  },
});
/**
 * @swagger
 * /identity/user:
 *   get:
 *     summary: Get current user's information
 *     tags: [Identity & Security]
 *     description: Retrieves the profile information for the currently authenticated user.
 *     responses:
 *       200:
 *         description: The user's profile information.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 authenticatedUserId:
 *                   type: string
 *                   format: uuid
 *                 authenticatedUserEmail:
 *                   type: string
 *                 role:
 *                   type: string
 *                 activeUserId:
 *                   type: string
 *                   format: uuid
 *                 activeUserEmail:
 *                   type: string
 *                 activeUserFullName:
 *                   type: string
 *                   nullable: true
 *                 isDemo:
 *                   type: boolean
 *                   description: >
 *                     True when the authenticated account is the demo sandbox.
 *                     Clients use it to skip calls the demo guard will refuse.
 *                     Keyed on the authenticated identity, never the active
 *                     context, so switching context cannot shed it.
 *       404:
 *         description: User not found.
 */
router.get('/user', authenticate, async (req, res, next) => {
  try {
    // Fetch both the logged-in user and the active context user
    const [authenticatedUser, activeUser] = await Promise.all([
      authService.getUser(req.authenticatedUserId),

      authService.getUser(req.userId),
    ]);
    res.status(200).json({
      // The actual logged-in user
      authenticatedUserId: authenticatedUser.id,
      authenticatedUserEmail: authenticatedUser.email,
      role: authenticatedUser.role,
      // The user context we are currently operating in
      activeUserId: activeUser.id,
      activeUserEmail: activeUser.email,
      activeUserFullName: activeUser.full_name,
      // Lets the client skip calls to endpoints the demo guard will refuse
      // anyway. Keyed on the authenticated identity, never the active context,
      // so switching context cannot shed the restriction -- same rule the
      // server-side guard follows.
      isDemo: isDemoEmail(authenticatedUser.email),
    });
  } catch (error) {
    // Use a more specific error check if available from the service layer
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.includes('not found')) {
      return res.status(404).json({ error: 'User not found.' });
    }
    next(error);
  }
});
/**
 * @swagger
 * /identity/switch-context:
 *   post:
 *     summary: Switch active user context
 *     tags: [Identity & Security]
 *     description: Switches the active user identity for the current session.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - targetUserId
 *             properties:
 *               targetUserId:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       200:
 *         description: Context switched successfully.
 *       403:
 *         description: Forbidden.
 *       500:
 *         description: Internal server error.
 */
router.post('/switch-context', authenticate, async (req, res, next) => {
  const { targetUserId } = req.body;
  if (!targetUserId) {
    return res.status(400).json({ error: 'targetUserId is required.' });
  }
  try {
    const { activeUserId } = await authService.switchUserContext(
      req.authenticatedUserId,
      targetUserId
    );
    // Set the new active user ID in the cookie
    res.cookie('sparky_active_user_id', activeUserId, {
      httpOnly: true,
      secure: req.secure,
      sameSite: 'strict',
      path: '/',
    });
    res
      .status(200)
      .json({ message: 'Context switched successfully.', activeUserId });
  } catch (error) {
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.message.startsWith('Forbidden')) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /identity/users/find-by-email:
 *   get:
 *     summary: Find a user by email
 *     tags: [Identity & Security]
 *     description: Retrieves the user ID for a given email address.
 *     parameters:
 *       - in: query
 *         name: email
 *         required: true
 *         schema:
 *           type: string
 *           format: email
 *     responses:
 *       200:
 *         description: The user ID.
 *       400:
 *         description: Email parameter is missing.
 *       404:
 *         description: User not found.
 */
router.get(
  '/users/find-by-email',
  findByEmailRateLimit,
  // codeql[js/missing-rate-limiting] findByEmailRateLimit above (makeIpRateLimit,
  // DB-backed) is this repo's own rate limiter; CodeQL's query only recognizes a
  // fixed set of known libraries (e.g. express-rate-limit) and does not credit
  // an in-house one, so it still flags this route as unprotected. The same
  // limiter already guards /auth/mfa-factors elsewhere in this file without
  // complaint, because CodeQL only reports NEW alerts in a diff — this route is
  // simply the first new one to carry it.
  authenticate,
  async (req, res, next) => {
    const { email } = req.query;
    if (!email) {
      return res.status(400).json({ error: 'Email parameter is required.' });
    }
    try {
      const userId = await authService.findUserIdByEmail(email);
      res.status(200).json({ userId });
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message.startsWith('Forbidden')) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(403).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.message === 'User not found.') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /identity/profiles:
 *   get:
 *     summary: Get the current user's profile
 *     tags: [Identity & Security]
 *     description: Retrieves the profile for the currently authenticated user.
 *     responses:
 *       200:
 *         description: The user's profile information.
 *       403:
 *         description: User is not authorized to access this profile.
 */
router.get('/profiles', authenticate, async (req, res, next) => {
  try {
    // Always fetch the profile for the active user context

    const profile = await authService.getUserProfile(req.userId);
    if (!profile) {
      // Return an empty object, but not an error, if a profile doesn't exist yet
      return res.status(200).json({});
    }
    res.status(200).json(profile);
  } catch (error) {
    // Error handling can be improved with custom error types
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.constructor.name === 'ForbiddenError') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /identity/profiles:
 *   put:
 *     summary: Update the current user's profile
 *     tags: [Identity & Security]
 *     description: Updates the profile for the currently authenticated user.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               full_name:
 *                 type: string
 *               phone_number:
 *                 type: string
 *               date_of_birth:
 *                 type: string
 *                 format: date
 *               bio:
 *                 type: string
 *               avatar_url:
 *                 type: string
 *               gender:
 *                 type: string
 *               menstruation_status:
 *                 type: string
 *                 nullable: true
 *                 enum: [menstruating, not_menstruating, postmenopausal]
 *                 description: Women only, optional. Read only by the D-A-CH and EFSA nutrient options. Leave it out to keep the stored value; null clears it.
 *     responses:
 *       200:
 *         description: Profile updated successfully.
 *       400:
 *         description: Request body is missing or is not a JSON object.
 *       403:
 *         description: User is not authorized to update this profile.
 *       404:
 *         description: Profile not found or no changes made.
 */
router.put('/profiles', authenticate, async (req, res, next) => {
  try {
    // A non-JSON content-type leaves req.body undefined, which previously threw
    // a raw destructuring TypeError (500) that leaked internal field names.
    // Reject it as a clean 400 instead.
    if (!req.body || typeof req.body !== 'object') {
      return res
        .status(400)
        .json({ error: 'Request body must be a JSON object.' });
    }
    if ('menstruation_status' in req.body) {
      const parsed = menstruationStatusSchema
        .nullable()
        .safeParse(req.body.menstruation_status);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Invalid request body',
          details: {
            menstruation_status: parsed.error.issues.map((i) => i.message),
          },
        });
      }
    }
    // Profile updates should apply to the active user context
    const updatedProfile = await authService.updateUserProfile(
      req.userId,
      req.body
    );
    res.status(200).json({
      message: 'Profile updated successfully.',
      profile: updatedProfile,
    });
  } catch (error) {
    // Example of improved error handling
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.constructor.name === 'ForbiddenError') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(403).json({ error: error.message });
    }
    // @ts-expect-error TS(2571): Object is of type 'unknown'.
    if (error.constructor.name === 'NotFoundError') {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      return res.status(404).json({ error: error.message });
    }
    next(error);
  }
});
/**
 * @swagger
 * /identity/update-email:
 *   post:
 *     summary: Update user email
 *     tags: [Identity & Security]
 *     description: Allows an authenticated user to update their email address. A verification process will be initiated for the new email.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - newEmail
 *             properties:
 *               newEmail:
 *                 type: string
 *                 format: email
 *                 description: The new email address for the user.
 *     responses:
 *       200:
 *         description: Email update initiated. User will need to verify new email.
 *       400:
 *         description: New email is required.
 *       401:
 *         description: Unauthorized, authentication token is missing or invalid.
 *       404:
 *         description: User not found.
 *       409:
 *         description: Email already in use by another account.
 *       500:
 *         description: Server error.
 */
router.post(
  '/update-email',
  authenticate,
  demoGuard,
  async (req, res, next) => {
    const { newEmail, currentPassword } = req.body;
    if (!newEmail) {
      return res.status(400).json({ error: 'New email is required.' });
    }
    try {
      // Security: Email updates must always apply to the authenticated user

      await authService.updateUserEmail(
        req.authenticatedUserId,
        newEmail,
        currentPassword
      );
      res.status(200).json({
        message: 'Email update initiated. User will need to verify new email.',
      });
    } catch (error) {
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (typeof error.statusCode === 'number') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(error.statusCode).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.constructor.name === 'ConflictError') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(409).json({ error: error.message });
      }
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      if (error.constructor.name === 'NotFoundError') {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        return res.status(404).json({ error: error.message });
      }
      next(error);
    }
  }
);
/**
 * @swagger
 * /identity/profiles/avatar:
 *   post:
 *     summary: Upload user avatar
 *     tags: [Identity & Security]
 *     description: Uploads a new avatar image for the authenticated user.
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               avatar:
 *                 type: string
 *                 format: binary
 *                 description: The image file to upload (jpeg, jpg, png, gif).
 *     responses:
 *       200:
 *         description: Avatar uploaded successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 avatar_url:
 *                   type: string
 *       400:
 *         description: No file uploaded or invalid file type.
 *       401:
 *         description: Unauthorized.
 *       500:
 *         description: Internal server error.
 */
router.post(
  '/profiles/avatar',
  authenticate,
  demoGuard,
  upload.single('avatar'),
  async (req, res, next) => {
    try {
      // @ts-expect-error TS(2339): Property 'file' does not exist on type 'Request<{}... Remove this comment to see the full error message
      if (!req.file) {
        return res
          .status(400)
          .json({ error: 'No file uploaded or invalid file type.' });
      }
      // The avatar URL should be a relative path that the frontend can use.
      // The logic for serving the file will handle the rest.
      // @ts-expect-error TS(2339): Property 'file' does not exist on type 'Request<{}... Remove this comment to see the full error message
      const avatarUrl = `/uploads/avatars/${req.file.filename}`;
      // Update the profile of the active user context

      await authService.updateUserProfile(req.userId, {
        avatar_url: avatarUrl,
      });
      res.status(200).json({
        message: 'Avatar uploaded successfully.',
        avatar_url: avatarUrl,
      });
    } catch (error) {
      log('error', 'Error in avatar upload route:', error);
      next(error);
    }
  }
);
/**
 * @swagger
 * /identity/profiles/avatar/{filename}:
 *   get:
 *     summary: Get user avatar image
 *     tags: [Identity & Security]
 *     description: Retrieves the avatar image file by its filename.
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: filename
 *         required: true
 *         schema:
 *           type: string
 *         description: The filename of the avatar image.
 *     responses:
 *       200:
 *         description: The avatar image file.
 *         content:
 *           image/*:
 *             schema:
 *               type: string
 *               format: binary
 *       404:
 *         description: Avatar not found.
 *       500:
 *         description: Internal server error.
 */
router.get('/profiles/avatar/:filename', authenticate, (req, res, next) => {
  try {
    const { filename } = req.params;
    const avatarPath = path.join(UPLOADS_DIR, filename);
    // Security check: Ensure the filename is safe to prevent directory traversal
    if (filename.includes('..')) {
      return res.status(400).json({ error: 'Invalid filename.' });
    }
    if (fs.existsSync(avatarPath)) {
      res.sendFile(avatarPath);
    } else {
      res.status(404).json({ error: 'Avatar not found.' });
    }
  } catch (error) {
    log('error', `Error serving avatar file ${req.params.filename}:`, error);
    next(error);
  }
});
/**
 * @swagger
 * /identity/mfa-status:
 *   get:
 *     summary: Two-step sign-in requirement for the signed-in user
 *     tags: [Identity & Security]
 *     description: >
 *       Whether the server requires two-step sign-in ("Enforce MFA for all
 *       users"), whether the signed-in person already has it (TOTP or email
 *       codes, or no password so they sign in only by passkey or SSO), and
 *       whether email codes can be offered. Reachable before the person has
 *       set up MFA.
 *     responses:
 *       200:
 *         description: The requirement and the person's state.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [required, enrolled, emailCodesAvailable]
 *               properties:
 *                 required:
 *                   type: boolean
 *                 enrolled:
 *                   type: boolean
 *                 emailCodesAvailable:
 *                   type: boolean
 *       401:
 *         description: Not signed in.
 */
router.get(
  '/mfa-status',
  mfaStatusRateLimiter,
  authenticate,
  (req, res, next) => {
    try {
      // authenticate worked this out for the session; the demo account is never
      // required to enrol, and an impersonation session follows the admin who
      // started it.
      const state = req.mfaState ?? { required: false, enrolled: true };
      const body: MfaStatusResponse = {
        required: state.required,
        enrolled: state.enrolled,
        emailCodesAvailable: isSmtpConfigured(),
      };
      res.json(body);
    } catch (error) {
      next(error);
    }
  }
);
/**
 * @swagger
 * /identity/mfa/email-toggle:
 *   post:
 *     summary: Toggle Email MFA
 *     tags: [Identity & Security]
 *     description: Enables or disables Email MFA for the currently authenticated user.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - enabled
 *             properties:
 *               enabled:
 *                 type: boolean
 *               currentPassword:
 *                 type: string
 *                 format: password
 *                 description: Required when disabling, unless the account has no local password (SSO only).
 *     responses:
 *       200:
 *         description: MFA settings updated successfully.
 *       400:
 *         description: enabled is missing or not a boolean, or email codes were asked for while the server cannot send email.
 *       401:
 *         description: Current password is incorrect.
 */
router.post(
  '/mfa/email-toggle',
  authenticate,
  demoGuard,
  async (req, res, next) => {
    const { enabled, currentPassword } = req.body ?? {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be a boolean.' });
    }
    // Sign-in security is the person's own to change: a key (which this route
    // stays open to before enrolment) must not be able to satisfy it for them.
    if (req.viaApiKey) {
      return res.status(403).json({
        error: 'Sign-in security cannot be changed with an API key.',
      });
    }
    // Codes are sent by email, so without the server's email settings they
    // could never arrive and the person could not sign in again.
    if (enabled && !isSmtpConfigured()) {
      return res.status(400).json({
        error:
          'Email codes are not available because this server cannot send email.',
        code: 'EMAIL_MFA_UNAVAILABLE',
      });
    }
    try {
      // Security: MFA settings must apply to the authenticated user
      // Turning email MFA off needs the current password, like Better Auth's
      // two-factor/disable does for TOTP.
      if (!enabled) {
        await authService.verifyCurrentPassword(
          req.authenticatedUserId,
          currentPassword
        );
      }

      // The authenticator app's own flag is left alone: it is set when setup
      // starts, and the repository decides the global flag from a verified one.
      await authService.updateUserMfaSettings(
        req.authenticatedUserId,
        undefined, // mfaSecret
        undefined, // mfa_totp_enabled
        enabled, // mfaEmailEnabled
        undefined, // mfaRecoveryCodes
        undefined // mfaEnforced
      );
      const updated = await authService.getUser(req.authenticatedUserId);
      res.status(200).json({
        message: `Email MFA ${enabled ? 'enabled' : 'disabled'} successfully.`,
        mfaEmailEnabled: enabled,
        twoFactorEnabled: !!updated.two_factor_enabled,
      });
    } catch (error) {
      log(
        'error',

        `Error toggling email MFA for user ${req.authenticatedUserId}:`,
        error
      );
      next(error);
    }
  }
);
export default router;
