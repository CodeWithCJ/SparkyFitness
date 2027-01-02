import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import errorHandler from '../middleware/errorHandler.js';
import gymMachineRoutes from '../routes/v2/gymMachineRoutes.js';
import * as machineRepo from '../models/gymMachineRepository.js';
import checkPermissionMiddleware from '../middleware/checkPermissionMiddleware.js';
import * as imageUpload from '../middleware/imageUpload.js';

vi.mock('../models/gymMachineRepository.js', () => ({
  getGymMachines: vi.fn(),
  getGymMachineById: vi.fn(),
  createGymMachine: vi.fn(),
  updateGymMachine: vi.fn(),
  deleteGymMachine: vi.fn(),
  setGymMachineImage: vi.fn(),
}));

vi.mock('../middleware/imageUpload.js', () => ({
  uploadSingleImage: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
  stagedFilesFrom: vi.fn(() => []),
  finalizeUploadedImages: vi.fn(),
  cleanupStagedImages: vi.fn(),
  removeOrphanedImages: vi.fn(),
  removeEntityImageDir: vi.fn(),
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

  it('creates fixed weights with their weights and refuses them without', async () => {
    vi.mocked(machineRepo.createGymMachine).mockResolvedValue({
      id: MACHINE_ID,
    } as Machine);
    const body = { kind: 'fixed_weight', name: 'Kettlebells' };
    const refused = await request(app).post('/api/v2/gym-machines').send(body);
    expect(refused.status).toBe(400);
    expect(machineRepo.createGymMachine).not.toHaveBeenCalled();

    const weight_stack = {
      unit: 'kg',
      ranges: [{ from: 8, step: 4, to: 32 }],
      add_ons: [],
    };
    const created = await request(app)
      .post('/api/v2/gym-machines')
      .send({ ...body, weight_stack });
    expect(created.status).toBe(201);
    expect(machineRepo.createGymMachine).toHaveBeenCalledWith(
      'test-user-id',
      expect.objectContaining({ kind: 'fixed_weight', weight_stack }),
      'test-user-id'
    );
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

  it('accepts a weight stack and passes it on', async () => {
    vi.mocked(machineRepo.createGymMachine).mockResolvedValue({
      id: MACHINE_ID,
    } as Machine);
    const weight_stack = {
      unit: 'kg',
      ranges: [
        { from: 4, step: 4, to: 24 },
        { from: 29, step: 5, to: 109 },
      ],
      add_ons: [2.5],
    };
    const res = await request(app)
      .post('/api/v2/gym-machines')
      .send({ name: 'Lat pulldown', weight_stack });
    expect(res.statusCode).toBe(201);
    expect(machineRepo.createGymMachine).toHaveBeenCalledWith(
      'test-user-id',
      { name: 'Lat pulldown', weight_stack },
      'test-user-id'
    );
  });

  it('rejects a weight stack that cannot be right', async () => {
    const stack = (extra: Record<string, unknown>) => ({
      name: 'Lat pulldown',
      weight_stack: {
        unit: 'kg',
        ranges: [{ from: 5, step: 5, to: 100 }],
        add_ons: [],
        ...extra,
      },
    });
    const bad = [
      stack({ ranges: [] }),
      stack({ ranges: [{ from: 50, step: 5, to: 10 }] }),
      stack({ ranges: [{ from: 5, step: 0, to: 100 }] }),
      stack({ ranges: [{ from: 1, step: 0.1, to: 100 }] }),
      stack({ add_ons: [1, 2, 3, 4] }),
      stack({ unit: 'stones' }),
      stack({ ranges: [{ from: 4, step: 4, to: 99 }] }),
    ];
    for (const body of bad) {
      const res = await request(app).post('/api/v2/gym-machines').send(body);
      expect(res.statusCode).toBe(400);
    }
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

  describe('photo', () => {
    const NEW_PATH = `/uploads/gym_machines/${MACHINE_ID}/new.png`;
    const OLD_PATH = `/uploads/gym_machines/${MACHINE_ID}/old.png`;
    const stagedFile = {
      originalname: 'a.png',
      filename: 'new.png',
      path: '/x',
    };

    it('stores the uploaded photo and removes the one it replaces', async () => {
      vi.mocked(machineRepo.getGymMachineById).mockResolvedValue({
        id: MACHINE_ID,
      } as Machine);
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([stagedFile]);
      vi.mocked(imageUpload.finalizeUploadedImages).mockResolvedValue([
        NEW_PATH,
      ]);
      vi.mocked(machineRepo.setGymMachineImage).mockResolvedValue({
        machine: { id: MACHINE_ID, image_url: NEW_PATH } as Machine,
        previousImageUrl: OLD_PATH,
      });
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(200);
      expect(res.body.image_url).toBe(NEW_PATH);
      expect(imageUpload.finalizeUploadedImages).toHaveBeenCalledWith(
        [stagedFile],
        'gym_machines',
        MACHINE_ID
      );
      expect(machineRepo.setGymMachineImage).toHaveBeenCalledWith(
        'test-user-id',
        MACHINE_ID,
        NEW_PATH,
        'test-user-id'
      );
      expect(imageUpload.removeOrphanedImages).toHaveBeenCalledWith(
        [OLD_PATH],
        [NEW_PATH],
        { domain: 'gym_machines', entityId: MACHINE_ID }
      );
    });

    it('answers 400 when no image was sent', async () => {
      vi.mocked(machineRepo.getGymMachineById).mockResolvedValue({
        id: MACHINE_ID,
      } as Machine);
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([]);
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(400);
      expect(machineRepo.setGymMachineImage).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown machine and an id that is not a uuid', async () => {
      vi.mocked(machineRepo.getGymMachineById).mockResolvedValue(null);
      expect(
        (await request(app).post(`/api/v2/gym-machines/${MACHINE_ID}/image`))
          .statusCode
      ).toBe(404);
      expect(
        (await request(app).post('/api/v2/gym-machines/not-a-uuid/image'))
          .statusCode
      ).toBe(404);
      expect(imageUpload.finalizeUploadedImages).not.toHaveBeenCalled();
    });

    it('removes the new file again when the machine vanished meanwhile', async () => {
      vi.mocked(machineRepo.getGymMachineById).mockResolvedValue({
        id: MACHINE_ID,
      } as Machine);
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([stagedFile]);
      vi.mocked(imageUpload.finalizeUploadedImages).mockResolvedValue([
        NEW_PATH,
      ]);
      vi.mocked(machineRepo.setGymMachineImage).mockResolvedValue(null);
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(404);
      expect(imageUpload.removeEntityImageDir).toHaveBeenCalledWith(
        'gym_machines',
        MACHINE_ID
      );
    });

    it('keeps the new photo when removing the replaced file fails', async () => {
      vi.mocked(machineRepo.getGymMachineById).mockResolvedValue({
        id: MACHINE_ID,
      } as Machine);
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([stagedFile]);
      vi.mocked(imageUpload.finalizeUploadedImages).mockResolvedValue([
        NEW_PATH,
      ]);
      vi.mocked(machineRepo.setGymMachineImage).mockResolvedValue({
        machine: { id: MACHINE_ID, image_url: NEW_PATH } as Machine,
        previousImageUrl: OLD_PATH,
      });
      vi.mocked(imageUpload.removeOrphanedImages).mockRejectedValueOnce(
        new Error('no connection')
      );
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      // The photo is saved, so this is a success and its file stays.
      expect(res.statusCode).toBe(200);
      expect(res.body.image_url).toBe(NEW_PATH);
      expect(imageUpload.removeOrphanedImages).toHaveBeenCalledTimes(1);
      expect(imageUpload.removeOrphanedImages).toHaveBeenCalledWith(
        [OLD_PATH],
        [NEW_PATH],
        { domain: 'gym_machines', entityId: MACHINE_ID }
      );
    });

    it('removes the uploaded file when the photo could not be saved', async () => {
      vi.mocked(machineRepo.getGymMachineById).mockResolvedValue({
        id: MACHINE_ID,
      } as Machine);
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([stagedFile]);
      vi.mocked(imageUpload.finalizeUploadedImages).mockResolvedValue([
        NEW_PATH,
      ]);
      vi.mocked(machineRepo.setGymMachineImage).mockRejectedValueOnce(
        new Error('database down')
      );
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(500);
      expect(imageUpload.removeOrphanedImages).toHaveBeenCalledWith(
        [NEW_PATH],
        [],
        { domain: 'gym_machines', entityId: MACHINE_ID }
      );
    });

    it('keeps the uploaded file when the machine already points at it', async () => {
      // The database took the photo, but the answer never arrived.
      vi.mocked(machineRepo.getGymMachineById)
        .mockResolvedValueOnce({ id: MACHINE_ID } as Machine)
        .mockResolvedValueOnce({
          id: MACHINE_ID,
          image_url: NEW_PATH,
        } as Machine);
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([stagedFile]);
      vi.mocked(imageUpload.finalizeUploadedImages).mockResolvedValue([
        NEW_PATH,
      ]);
      vi.mocked(machineRepo.setGymMachineImage).mockRejectedValueOnce(
        new Error('connection closed')
      );
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(500);
      expect(imageUpload.removeOrphanedImages).not.toHaveBeenCalled();
    });

    it('keeps the uploaded file when it cannot be checked whether it is in use', async () => {
      vi.mocked(machineRepo.getGymMachineById)
        .mockResolvedValueOnce({ id: MACHINE_ID } as Machine)
        .mockRejectedValueOnce(new Error('database down'));
      vi.mocked(imageUpload.stagedFilesFrom).mockReturnValue([stagedFile]);
      vi.mocked(imageUpload.finalizeUploadedImages).mockResolvedValue([
        NEW_PATH,
      ]);
      vi.mocked(machineRepo.setGymMachineImage).mockRejectedValueOnce(
        new Error('database down')
      );
      const res = await request(app).post(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(500);
      expect(imageUpload.removeOrphanedImages).not.toHaveBeenCalled();
    });

    it('still answers when removing the old file fails after a delete of the photo', async () => {
      vi.mocked(machineRepo.setGymMachineImage).mockResolvedValue({
        machine: { id: MACHINE_ID, image_url: null } as Machine,
        previousImageUrl: OLD_PATH,
      });
      vi.mocked(imageUpload.removeOrphanedImages).mockRejectedValueOnce(
        new Error('no connection')
      );
      const res = await request(app).delete(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(200);
    });

    it('removes the photo and its file', async () => {
      vi.mocked(machineRepo.setGymMachineImage).mockResolvedValue({
        machine: { id: MACHINE_ID, image_url: null } as Machine,
        previousImageUrl: OLD_PATH,
      });
      const res = await request(app).delete(
        `/api/v2/gym-machines/${MACHINE_ID}/image`
      );
      expect(res.statusCode).toBe(200);
      expect(machineRepo.setGymMachineImage).toHaveBeenCalledWith(
        'test-user-id',
        MACHINE_ID,
        null,
        'test-user-id'
      );
      expect(imageUpload.removeOrphanedImages).toHaveBeenCalledWith(
        [OLD_PATH],
        [],
        { domain: 'gym_machines', entityId: MACHINE_ID }
      );
    });

    it('answers 404 when removing the photo of a missing machine', async () => {
      vi.mocked(machineRepo.setGymMachineImage).mockResolvedValue(null);
      expect(
        (await request(app).delete(`/api/v2/gym-machines/${MACHINE_ID}/image`))
          .statusCode
      ).toBe(404);
    });

    it('deletes the photo folder together with the machine', async () => {
      vi.mocked(machineRepo.deleteGymMachine).mockResolvedValue(true);
      await request(app).delete(`/api/v2/gym-machines/${MACHINE_ID}`);
      expect(imageUpload.removeEntityImageDir).toHaveBeenCalledWith(
        'gym_machines',
        MACHINE_ID
      );
    });
  });
});
