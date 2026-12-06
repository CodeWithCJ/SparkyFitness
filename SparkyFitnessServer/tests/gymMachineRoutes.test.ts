import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import errorHandler from '../middleware/errorHandler.js';
import gymMachineRoutes from '../routes/v2/gymMachineRoutes.js';
import * as machineRepo from '../models/gymMachineRepository.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';

vi.mock('../models/gymMachineRepository.js', () => ({
  getGymMachines: vi.fn(),
  getGymMachineById: vi.fn(),
  createGymMachine: vi.fn(),
  updateGymMachine: vi.fn(),
  deleteGymMachine: vi.fn(),
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    next();
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        _req: express.Request,
        _res: express.Response,
        next: express.NextFunction
      ) =>
        next()
  ),
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const app = express();
app.use(express.json());
app.use('/api/v2/gym-machines', gymMachineRoutes);
app.use(errorHandler);

const MACHINE_ID = uuidv4();
// The router installs its permission guard on import; keep the record before
// beforeEach clears the mocks.
const permissionGuardCalls = vi
  .mocked(checkPermissionMiddleware)
  .mock.calls.slice();

type Machine = Awaited<ReturnType<typeof machineRepo.createGymMachine>>;

describe('Gym machine routes (v2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is guarded by the diary permission', () => {
    expect(permissionGuardCalls).toContainEqual(['diary']);
  });

  it('lists machines', async () => {
    vi.mocked(machineRepo.getGymMachines).mockResolvedValue([]);
    const res = await request(app).get('/api/v2/gym-machines');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
    expect(machineRepo.getGymMachines).toHaveBeenCalledWith(
      'test-user-id',
      'test-user-id'
    );
  });

  it('creates a machine and stores blank optional text as null', async () => {
    vi.mocked(machineRepo.createGymMachine).mockResolvedValue({
      id: MACHINE_ID,
    } as Machine);
    const res = await request(app).post('/api/v2/gym-machines').send({
      name: '  Chest press ',
      label: 'R04',
      brand: '',
      notes: 'Seat 4',
    });
    expect(res.statusCode).toBe(201);
    expect(machineRepo.createGymMachine).toHaveBeenCalledWith(
      'test-user-id',
      { name: 'Chest press', label: 'R04', brand: null, notes: 'Seat 4' },
      'test-user-id'
    );
  });

  it('rejects a machine without a name or with a too long label', async () => {
    const noName = await request(app)
      .post('/api/v2/gym-machines')
      .send({ label: 'R04' });
    expect(noName.statusCode).toBe(400);
    const longLabel = await request(app)
      .post('/api/v2/gym-machines')
      .send({ name: 'Chest press', label: 'x'.repeat(31) });
    expect(longLabel.statusCode).toBe(400);
    const longNotes = await request(app)
      .post('/api/v2/gym-machines')
      .send({ name: 'Chest press', notes: 'x'.repeat(1001) });
    expect(longNotes.statusCode).toBe(400);
    expect(machineRepo.createGymMachine).not.toHaveBeenCalled();
  });

  it('returns 404 for a missing machine and for an id that is not a uuid', async () => {
    vi.mocked(machineRepo.getGymMachineById).mockResolvedValue(null);
    const missing = await request(app).get(
      `/api/v2/gym-machines/${MACHINE_ID}`
    );
    expect(missing.statusCode).toBe(404);
    const notUuid = await request(app).get('/api/v2/gym-machines/not-a-uuid');
    expect(notUuid.statusCode).toBe(404);
    expect(machineRepo.getGymMachineById).toHaveBeenCalledTimes(1);
  });

  it('updates only the fields sent', async () => {
    vi.mocked(machineRepo.updateGymMachine).mockResolvedValue({
      id: MACHINE_ID,
    } as Machine);
    const res = await request(app)
      .put(`/api/v2/gym-machines/${MACHINE_ID}`)
      .send({ notes: 'Seat 5' });
    expect(res.statusCode).toBe(200);
    expect(machineRepo.updateGymMachine).toHaveBeenCalledWith(
      'test-user-id',
      MACHINE_ID,
      { notes: 'Seat 5' },
      'test-user-id'
    );
  });

  it('rejects an explicitly null name before calling the repository', async () => {
    const res = await request(app)
      .put(`/api/v2/gym-machines/${MACHINE_ID}`)
      .send({ name: null });
    expect(res.statusCode).toBe(400);
    expect(machineRepo.updateGymMachine).not.toHaveBeenCalled();
  });

  it('deletes a machine and 404s when it is gone', async () => {
    vi.mocked(machineRepo.deleteGymMachine).mockResolvedValueOnce(true);
    expect(
      (await request(app).delete(`/api/v2/gym-machines/${MACHINE_ID}`))
        .statusCode
    ).toBe(200);
    vi.mocked(machineRepo.deleteGymMachine).mockResolvedValueOnce(false);
    expect(
      (await request(app).delete(`/api/v2/gym-machines/${MACHINE_ID}`))
        .statusCode
    ).toBe(404);
  });
});
