import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';

const env = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fsSync = require('fs') as typeof import('fs');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const osSync = require('os') as typeof import('os');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const pathSync = require('path') as typeof import('path');
  const root = fsSync.mkdtempSync(
    pathSync.join(osSync.tmpdir(), 'restore-cleanup-')
  );
  const uploads = pathSync.join(root, 'temp_uploads');
  const backups = pathSync.join(root, 'backup');
  const workspace = pathSync.join(backups, '.tmp');
  fsSync.mkdirSync(backups);
  process.env.SPARKY_FITNESS_CUSTOM_TEMP_DIRECTORY = uploads;
  return { root, uploads, backups, workspace };
});

const mocks = vi.hoisted(() => ({
  performRestore: vi.fn(),
}));

vi.mock('../services/backupService.js', () => ({
  performBackup: vi.fn(),
  performRestore: mocks.performRestore,
  RestoreInProgressError: class RestoreInProgressError extends Error {},
  BACKUP_DIR: env.backups,
  BACKUP_TEMP_DIR: env.workspace,
  BACKUP_FILE_PATTERN: /^sparkyfitness_full_backup_[\w.-]+\.tar\.gz$/,
  listBackups: vi.fn(),
}));
vi.mock('../services/backupScheduler.js', () => ({
  rescheduleBackups: vi.fn(),
}));
vi.mock('../models/backupSettingsRepository.js', () => ({ default: {} }));
vi.mock('../middleware/authMiddleware', () => ({
  authenticate: vi.fn((req: Request, res: Response, next: NextFunction) =>
    req.get('Test-Unauthenticated') ? res.sendStatus(401) : next()
  ),
  isAdmin: vi.fn((req: Request, res: Response, next: NextFunction) =>
    req.get('Test-Non-Admin') ? res.sendStatus(403) : next()
  ),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import backupRoutes from '../routes/backupRoutes.js';
import { RestoreInProgressError } from '../services/backupService.js';

const app = express();
app.use(express.json());
app.use('/admin/backup', backupRoutes);

const postRestore = () =>
  request(app)
    .post('/admin/backup/restore')
    .attach(
      'backupFile',
      Buffer.from('not really a backup'),
      'sparkyfitness_full_backup_x.tar.gz'
    );

// The archive the route hands to performRestore must exist while it runs.
const expectArchiveDuringRestore = () => {
  let seen: string | undefined;
  mocks.performRestore.mockImplementation(async (archivePath: string) => {
    seen = archivePath;
    expect(path.dirname(archivePath)).toBe(env.backups);
    expect(fs.existsSync(archivePath)).toBe(true);
    return { success: true };
  });
  return () => seen;
};

// The route replies before its finally block runs, so the removal lands just
// after the response.
const expectBackupFolder = (names: string[]) =>
  vi.waitFor(() => expect(fs.readdirSync(env.backups)).toEqual(names), {
    timeout: 1000,
  });

beforeEach(() => {
  vi.clearAllMocks();
  fs.rmSync(env.backups, { recursive: true, force: true });
  fs.mkdirSync(env.backups);
});

afterEach(() => vi.restoreAllMocks());

afterAll(() => {
  fs.rmSync(env.root, { recursive: true, force: true });
});

describe('POST /admin/backup/restore leaves no archive behind', () => {
  it('removes the uploaded archive from the backup folder after a restore', async () => {
    const archivePath = expectArchiveDuringRestore();

    const res = await postRestore();

    expect(res.statusCode).toBe(200);
    expect(archivePath()).toMatch(/restore_[\w-]+\.tar\.gz$/);
    await expectBackupFolder([]);
    expect(fs.readdirSync(env.uploads)).toEqual([]);
  });

  it('removes it when the restore reports failure', async () => {
    mocks.performRestore.mockResolvedValue({
      success: false,
      error: 'pg_restore failed',
    });

    const res = await postRestore();

    expect(res.statusCode).toBe(500);
    expect(mocks.performRestore).toHaveBeenCalledOnce();
    await expectBackupFolder([]);
  });

  it('removes it when the restore throws', async () => {
    mocks.performRestore.mockRejectedValue(new Error('tar exited 2'));

    const res = await postRestore();

    expect(res.statusCode).toBe(500);
    await expectBackupFolder([]);
  });

  it('leaves real backups in the folder alone', async () => {
    const kept = path.join(
      env.backups,
      'sparkyfitness_full_backup_2026-10-15_00-00-00.tar.gz'
    );
    fs.writeFileSync(kept, 'a real backup');
    mocks.performRestore.mockResolvedValue({ success: true });

    await postRestore().expect(200);

    await expectBackupFolder([path.basename(kept)]);
  });
});

describe('POST /admin/backup/restore while another restore runs', () => {
  it('answers 409 and removes the archive', async () => {
    mocks.performRestore.mockRejectedValue(
      new RestoreInProgressError('Another restore is already running.')
    );

    const res = await postRestore();

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      message: 'Another restore is already running.',
    });
    await expectBackupFolder([]);
  });
});

describe('POST /admin/backup/restore-existing', () => {
  const fileName = 'sparkyfitness_full_backup_manual-copy.tar.gz';
  const storedPath = path.join(env.backups, fileName);
  const contents = 'stored backup contents';
  const restoreStored = (name = fileName) =>
    request(app)
      .post('/admin/backup/restore-existing')
      .send({ fileName: name });

  const expectCleanWorkspace = () =>
    vi.waitFor(() => expect(fs.readdirSync(env.workspace)).toEqual([]), {
      timeout: 1000,
    });

  it('restores the selected archive without removing the original', async () => {
    fs.writeFileSync(storedPath, contents);
    mocks.performRestore.mockImplementation(async (archivePath: string) => {
      expect(archivePath).not.toBe(storedPath);
      expect(fs.readFileSync(archivePath, 'utf8')).toBe(contents);
      return { success: true };
    });

    await restoreStored().expect(200);

    expect(mocks.performRestore).toHaveBeenCalledOnce();
    expect(fs.readFileSync(storedPath, 'utf8')).toBe(contents);
    await expectCleanWorkspace();
  });

  it('reads the pinned archive if retention unlinks the original during restore', async () => {
    fs.writeFileSync(storedPath, contents);
    mocks.performRestore.mockImplementation(async (archivePath: string) => {
      fs.unlinkSync(storedPath);
      expect(fs.readFileSync(archivePath, 'utf8')).toBe(contents);
      return { success: true };
    });

    await restoreStored().expect(200);

    await expectCleanWorkspace();
  });

  it('copies into the restore workspace when the filesystem disallows hard links', async () => {
    fs.writeFileSync(storedPath, contents);
    vi.spyOn(fs.promises, 'link').mockRejectedValueOnce(
      Object.assign(new Error('link unavailable'), { code: 'EPERM' })
    );
    mocks.performRestore.mockImplementation(async (archivePath: string) => {
      expect(fs.readFileSync(archivePath, 'utf8')).toBe(contents);
      expect(fs.statSync(archivePath).ino).not.toBe(
        fs.statSync(storedPath).ino
      );
      return { success: true };
    });

    await restoreStored().expect(200);

    expect(fs.readFileSync(storedPath, 'utf8')).toBe(contents);
    await expectCleanWorkspace();
  });

  it('answers 404 and cleans up if retention removes the archive before it is pinned', async () => {
    fs.writeFileSync(storedPath, contents);
    const link = fs.promises.link;
    vi.spyOn(fs.promises, 'link').mockImplementationOnce(async (src, dest) => {
      fs.unlinkSync(storedPath);
      return link(src, dest);
    });

    await restoreStored().expect(404, { message: 'Backup file not found.' });

    expect(mocks.performRestore).not.toHaveBeenCalled();
    await expectCleanWorkspace();
  });

  it('rejects an invalid name or a request without a JSON body', async () => {
    await restoreStored('other-file.tar.gz').expect(400);
    await request(app)
      .post('/admin/backup/restore-existing')
      .type('form')
      .send({ fileName })
      .expect(400);

    expect(mocks.performRestore).not.toHaveBeenCalled();
  });

  it('rejects missing or non-regular archives', async () => {
    await restoreStored().expect(404);
    fs.mkdirSync(storedPath);
    await restoreStored().expect(404);
    fs.rmdirSync(storedPath);
    const otherFile = path.join(env.root, 'outside-backup-folder.tar.gz');
    fs.writeFileSync(otherFile, contents);
    fs.symlinkSync(otherFile, storedPath);
    await restoreStored().expect(404);

    expect(mocks.performRestore).not.toHaveBeenCalled();
  });

  it('requires authentication and admin access', async () => {
    fs.writeFileSync(storedPath, contents);
    await restoreStored().set('Test-Unauthenticated', '1').expect(401);
    await restoreStored().set('Test-Non-Admin', '1').expect(403);

    expect(mocks.performRestore).not.toHaveBeenCalled();
  });

  it('does not use a symlink as the temporary backup directory', async () => {
    fs.writeFileSync(storedPath, contents);
    const otherDirectory = path.join(env.root, 'other-directory');
    fs.mkdirSync(otherDirectory);
    // 'junction' is ignored off Windows, where a plain directory symlink
    // needs elevated rights.
    fs.symlinkSync(otherDirectory, env.workspace, 'junction');

    await restoreStored().expect(500);

    expect(mocks.performRestore).not.toHaveBeenCalled();
    expect(fs.readdirSync(otherDirectory)).toEqual([]);
  });

  it('preserves the stored archive and cleans up after a failed or conflicting restore', async () => {
    fs.writeFileSync(storedPath, contents);
    mocks.performRestore
      .mockResolvedValueOnce({ success: false, error: 'Invalid archive' })
      .mockRejectedValueOnce(
        new RestoreInProgressError('Restore in progress.')
      );

    await restoreStored().expect(500, {
      message: 'Restore failed.',
      error: 'Invalid archive',
    });
    await restoreStored().expect(409, { message: 'Restore in progress.' });

    expect(fs.readFileSync(storedPath, 'utf8')).toBe(contents);
    await expectCleanWorkspace();
  });
});
