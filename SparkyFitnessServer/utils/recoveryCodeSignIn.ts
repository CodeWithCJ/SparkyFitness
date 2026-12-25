import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import type { AuthContext } from 'better-auth';
import { symmetricEncrypt } from 'better-auth/crypto';
import { log } from '../config/logging.js';
import {
  hasUnusedRecoveryCode,
  spendRecoveryCode,
} from '../models/recoveryCodeRepository.js';
import { recordAccountEvent } from '../services/accountEventService.js';

const PATH = '/two-factor/verify-backup-code';

/**
 * Replaces the codes Better Auth holds for the two-factor step. It makes none of
 * its own (`customBackupCodesGenerate` in auth.ts); codes made before that stay
 * usable until this empties them.
 */
export async function setTwoFactorBackupCodes(
  context: Pick<AuthContext, 'adapter' | 'secretConfig'>,
  userId: string,
  codes: string[]
): Promise<void> {
  await context.adapter.updateMany({
    model: 'twoFactor',
    where: [{ field: 'userId', value: userId }],
    update: {
      backupCodes: await symmetricEncrypt({
        key: context.secretConfig,
        data: JSON.stringify(codes),
      }),
    },
  });
}

/**
 * Lets a recovery code through the two-factor step: the matching code is handed
 * to Better Auth just before it checks, so its lockout, attempt limit and
 * session handling stay as they are.
 */
export const acceptRecoveryCodeAtSignIn = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== PATH) return;
  const code: unknown = ctx.body?.code;
  if (typeof code !== 'string') return;
  let userId = (await getSessionFromCtx(ctx))?.user.id;
  if (!userId) {
    // Signing in: the password step left a signed two-factor cookie.
    const cookie = ctx.context.createAuthCookie('two_factor');
    const challenge = await ctx.getSignedCookie(
      cookie.name,
      ctx.context.secret
    );
    if (!challenge) return;
    const verification =
      await ctx.context.internalAdapter.findVerificationValue(challenge);
    if (!verification || verification.expiresAt.getTime() <= Date.now()) return;
    userId = verification.value;
  }
  if (await hasUnusedRecoveryCode(userId, code)) {
    await setTwoFactorBackupCodes(ctx.context, userId, [code]);
  }
});

/** After a successful check, marks the recovery code as used. */
export async function spendRecoveryCodeAfterSignIn(
  path: string,
  userId: string | undefined,
  code: unknown,
  returned: unknown
): Promise<void> {
  if (path !== PATH || !userId || returned instanceof Error) return;
  if (typeof code !== 'string') return;
  try {
    if (await spendRecoveryCode(userId, code)) {
      await recordAccountEvent(userId, userId, 'recovery', {
        action: 'code_used',
      });
    }
  } catch (error: unknown) {
    log('error', 'Could not mark a recovery code as used:', error);
  }
}
