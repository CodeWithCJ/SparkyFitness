declare global {
  namespace Express {
    interface Request {
      /** The RLS context user ID (equals activeUserId). Set by authMiddleware. */
      userId: string;
      /** The authenticated (logged-in) user's ID. Set by authMiddleware. */
      authenticatedUserId: string;
      /** Same as authenticatedUserId at assignment time. Set by authMiddleware. */
      originalUserId: string;
      /** The active user ID (may differ from authenticatedUserId when context-switching). */
      activeUserId: string;
      /** Full Better Auth user object (includes role, email, etc.). */
      user: Record<string, unknown>;
      /** True when the request is authenticated by a read-only API key. Set by authMiddleware. */
      apiKeyReadOnly?: boolean;
      /** True when the request is authenticated by an API key of any scope. Set by authMiddleware. */
      viaApiKey?: boolean;
      /** When the session signed in. Set by authMiddleware. */
      sessionCreatedAt?: Date;
      /** True when a Better Auth administrator is acting through impersonation. */
      isImpersonatedSession?: boolean;
      /** Actual expiry during fresh credential inspection. Null for permanent keys. */
      credentialExpiresAt?: Date | null;
      /**
       * The "Enforce MFA" state for this request: `required` is false while the
       * switch is off and for the demo account; an impersonation session is
       * judged by the admin who started it. Set by
       * authMiddleware.
       */
      mfaState?: { required: boolean; enrolled: boolean };
      /** OAuth challenge to emit if all /mcp authentication methods fail. */
      mcpOAuthChallenge?: string;
      /** True when an OAuth access token authenticated this /mcp request. */
      mcpOAuth?: boolean;
    }
  }
}

export {};
