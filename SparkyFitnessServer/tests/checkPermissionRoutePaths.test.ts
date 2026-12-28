import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';

vi.mock('../utils/permissionUtils.js', () => ({ canAccessUserData: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { canAccessUserData } from '../utils/permissionUtils.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';

const app = express();
app.use((req, _res, next) => {
  req.userId = 'owner';
  req.originalUserId = 'member';
  req.authenticatedUserId = 'member';
  next();
});
const router = express.Router();
router.use(checkPermissionMiddleware('checkin'));
router.use((_req, res) => {
  res.sendStatus(200);
});
app.use('/api/measurements', router);
app.use('/api/v2/measurements', router);
app.use('/api/mood', router);

beforeEach(() => {
  vi.mocked(canAccessUserData).mockReset().mockResolvedValue(true);
});

describe('checkin permission by route path', () => {
  it.each([
    ['get', '/api/measurements/check-in-photos', 'checkin'],
    ['get', '/api/measurements/Check-In-Photos', 'checkin'],
    ['get', '/API/MEASUREMENTS/CHECK-IN-PHOTOS/FILE/1', 'checkin'],
    ['get', '/api/measurements/check-in/2026-12-27', 'checkin_read'],
    ['get', '/api/measurements/check-in?x=/water-intake', 'checkin_read'],
    ['get', '/api/measurements/water-intake/2026-12-27', 'water'],
    ['head', '/api/measurements/water-intake/2026-12-27', 'water'],
    ['get', '/api/v2/measurements/Water-Intake/2026-12-27', 'water'],
    ['get', '/api/measurements/water-intake-range/a/b', 'water'],
    ['post', '/api/measurements/water-intake', 'diary'],
    ['delete', '/api/v2/measurements/water-intake/log/1', 'diary'],
    ['delete', '/api/mood/water-intake', 'checkin'],
    ['put', '/api/measurements/check-in/water-intake', 'checkin'],
  ] as const)('%s %s needs %s', async (method, url, permission) => {
    await request(app)[method](url).expect(200);
    expect(canAccessUserData).toHaveBeenCalledWith(
      'owner',
      permission,
      'member'
    );
  });
});
