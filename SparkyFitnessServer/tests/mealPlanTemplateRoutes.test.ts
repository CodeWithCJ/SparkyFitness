import { vi, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supe... Remove this comment to see the full error message
import request from 'supertest';
import mealPlanTemplateService from '../services/mealPlanTemplateService.js';
import mealPlanTemplateRoutes from '../routes/mealPlanTemplateRoutes.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'user-123';
    next();
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/mealPlanTemplateService.js', () => ({
  default: {
    createMealPlanTemplate: vi.fn(),
    updateMealPlanTemplate: vi.fn(),
  },
}));

const app = express();
app.use(express.json());
app.use('/meal-plan-templates', mealPlanTemplateRoutes);
app.use(errorHandler);

const send = (method: 'post' | 'put', body: Record<string, unknown>) =>
  method === 'post'
    ? request(app).post('/meal-plan-templates').send(body)
    : request(app).put('/meal-plan-templates/plan-1').send(body);

describe('meal plan template routes: plan dates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(mealPlanTemplateService.createMealPlanTemplate).mockResolvedValue(
      { id: 'plan-1' }
    );
    vi.mocked(mealPlanTemplateService.updateMealPlanTemplate).mockResolvedValue(
      { id: 'plan-1' }
    );
  });

  it.each(['post', 'put'] as const)(
    '%s rejects an end_date before start_date',
    async (method) => {
      const res = await send(method, {
        plan_name: 'Plan',
        start_date: '2026-12-10',
        end_date: '2026-12-09',
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('end_date must not be before start_date');
      expect(
        mealPlanTemplateService.createMealPlanTemplate
      ).not.toHaveBeenCalled();
      expect(
        mealPlanTemplateService.updateMealPlanTemplate
      ).not.toHaveBeenCalled();
    }
  );

  it.each([['2026-02-31'], ['tomorrow'], [''], [20261210]])(
    'rejects a malformed end_date (%p)',
    async (end_date) => {
      const res = await send('post', {
        plan_name: 'Plan',
        start_date: '2026-12-10',
        end_date,
      });
      expect(res.status).toBe(400);
      expect(
        mealPlanTemplateService.createMealPlanTemplate
      ).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['a far end_date', { start_date: '2026-12-10', end_date: '2099-12-31' }],
    ['no end_date', { start_date: '2026-12-10', end_date: null }],
    ['no dates', {}],
  ])('accepts %s and passes the body through', async (_label, dates) => {
    const body = { plan_name: 'Plan', assignments: [], ...dates };
    const res = await send('post', body);
    expect(res.status).toBe(201);
    expect(mealPlanTemplateService.createMealPlanTemplate).toHaveBeenCalledWith(
      'user-123',
      body
    );
  });
});
