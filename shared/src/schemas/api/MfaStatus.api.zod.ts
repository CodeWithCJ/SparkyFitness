import { z } from 'zod';

/**
 * Error code of the 403 an app route answers while "Enforce MFA for all
 * users" is on and the signed-in person has not set up a second factor.
 */
export const MFA_ENROLLMENT_REQUIRED_CODE = 'MFA_ENROLLMENT_REQUIRED';

/**
 * Error code of the 409 an admin gets for turning "Enforce MFA for all users"
 * on while they have no second factor of their own.
 */
export const MFA_REQUIRED_FOR_ADMIN_CODE = 'MFA_REQUIRED_FOR_ADMIN';

/**
 * `GET /api/identity/mfa-status`: whether the server requires two-step
 * sign-in, whether the signed-in person already has it, and whether email
 * codes can be offered (they need the server's email settings).
 */
export const mfaStatusResponseSchema = z.object({
  required: z.boolean(),
  enrolled: z.boolean(),
  emailCodesAvailable: z.boolean(),
});
export type MfaStatusResponse = z.infer<typeof mfaStatusResponseSchema>;
