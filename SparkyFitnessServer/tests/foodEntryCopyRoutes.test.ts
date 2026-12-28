import { randomUUID } from 'node:crypto';
// @ts-expect-error TS(7016): This package does not include supertest types.
import request from 'supertest';
import { beforeEach, describe, it, vi } from 'vitest';
import { createTestApp, getSession } from './helpers/createTestApp.js';

vi.mock('../models/userRepository.js', () => ({
  default: { ensureUserInitialization: vi.fn() },
}));

const app = createTestApp();
const base = '/api/food-entries';

describe('same-diary copy routes', () => {
  beforeEach(() => {
    getSession.mockResolvedValue({
      user: { id: randomUUID(), lastLoginAt: new Date() },
    });
  });

  it.each(['copy', 'copy-yesterday', 'copy-all', 'copy-all-yesterday'])(
    'no longer handles POST /api/food-entries/%s',
    async (route) => {
      await request(app).post(`${base}/${route}`).send({}).expect(404);
    }
  );

  it('still advertises atomic copies to authenticated clients', async () => {
    await request(app)
      .get('/api/v2/meal-copies/capabilities')
      .expect(200, { atomic: true, entries: true });
  });

  it.each(['copy-from-user', 'copy-to-user'])(
    'still validates family copy requests at %s',
    async (route) => {
      await request(app).post(`${base}/${route}`).send({}).expect(400);
    }
  );
});
