import { auth } from '../auth.js';
import { dbContextStorage } from '../db/poolManager.js';
import { runWithSignupAllowed } from './signupBypass.js';

interface NewAuthUser {
  email: string;
  name: string;
  password: string;
  data: { emailVerified: boolean };
}

/**
 * Better Auth's server-side create, for accounts the server decided to make.
 * The call enforces no password length, so callers validate it first. Typed
 * here because the conditional plugin list in auth.ts hides the admin plugin's
 * methods from TypeScript.
 */
export function createAuthUser(
  user: NewAuthUser
): Promise<{ user: { id: string } }> {
  const api = auth.api as unknown as {
    createUser: (input: {
      body: NewAuthUser;
    }) => Promise<{ user: { id: string } }>;
  };
  // Outside the caller's database context: the sign-up hooks write the new
  // account's own rows, which a parent's context is refused.
  return dbContextStorage.exit(() =>
    runWithSignupAllowed(() => api.createUser({ body: user }))
  );
}
