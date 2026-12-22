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
      /** True when the request was authenticated with an API key (x-api-key or Bearer). Set by authMiddleware. */
      viaApiKey?: boolean;
      /** OAuth challenge to emit if all /mcp authentication methods fail. */
      mcpOAuthChallenge?: string;
    }
  }
}

export {};
