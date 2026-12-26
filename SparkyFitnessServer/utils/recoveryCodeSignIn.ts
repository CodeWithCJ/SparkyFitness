import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import type { AuthContext } from 'better-auth';
import { symmetricEncrypt } from 'better-auth/crypto';
import { spendRecoveryCode } from '../models/recoveryCodeRepository.js';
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
 *
 * The code is spent first, in one update, so two requests sent at once cannot
 * both use it. A check that then fails does not give it back: another request
 * may already have signed in with it.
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
  if (await spendRecoveryCode(userId, code)) {
    await setTwoFactorBackupCodes(ctx.context, userId, [code]);
    await recordAccountEvent(userId, userId, 'recovery', {
      action: 'code_used',
    });
  }
});
