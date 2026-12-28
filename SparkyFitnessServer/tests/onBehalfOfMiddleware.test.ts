import { describe, expect, it, vi } from 'vitest';
import onBehalfOfMiddleware from '../middleware/onBehalfOfMiddleware.js';

vi.mock('../utils/actForUser.js', () => ({
  canActForUser: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

describe('onBehalfOfMiddleware owner pinning', () => {
  it('pins an explicit self-owner header even when the active cookie is another profile', async () => {
    const req = {
      headers: { 'x-on-behalf-of-user-id': 'user-a' },
      authenticatedUserId: 'user-a',
      originalUserId: 'user-a',
      userId: 'user-b',
    };
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    const next = vi.fn();

    await onBehalfOfMiddleware(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.userId).toBe('user-a');
    expect(req.originalUserId).toBe('user-a');
    expect(res.status).not.toHaveBeenCalled();
  });
});
