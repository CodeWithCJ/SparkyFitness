import type { Request } from 'express';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import userRepository from '../models/userRepository.js';
import { verifyCurrentPassword } from '../services/authService.js';

/** How fresh a sign-in must be for an account that has no password. */
export const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

export function httpError(statusCode: number, message: string): Error {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Asks for proof that the person, not just their open session, is making a
 * sensitive change: the password, or for an account without one (single
 * sign-on) a sign-in from the last 15 minutes. Refusals are 403, never 401,
 * which the apps read as "signed out".
 */
export async function requireFreshProof(
  req: Request,
  currentPassword: unknown
): Promise<void> {
  if (req.viaApiKey) {
    throw httpError(403, 'This action cannot be done with an API key.');
  }
  const userId = req.authenticatedUserId;
  if (await userRepository.getCredentialPasswordHash(userId)) {
    try {
      await verifyCurrentPassword(userId, currentPassword);
    } catch (error: unknown) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 401) {
        throw httpError(403, 'Current password is incorrect.');
      }
      throw error;
    }
    // Only wrong guesses should count: a bulk action sends one right password
    // many times.
    await rateLimitWindowRepository.clear(`password-check|${userId}`);
    return;
  }
  const signedInAt = req.sessionCreatedAt?.getTime() ?? 0;
  if (Date.now() - signedInAt > RECENT_SIGN_IN_MS) {
    throw httpError(403, 'Sign out and sign in again to confirm this change.');
  }
}
