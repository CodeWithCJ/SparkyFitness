import express from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import { log } from '../config/logging.js';
import {
  performBackup,
  performRestore,
  RestoreInProgressError,
  BACKUP_DIR,
  BACKUP_FILE_PATTERN,
  BACKUP_TEMP_DIR,
  listBackups,
} from '../services/backupService.js';
import { rescheduleBackups } from '../services/backupScheduler.js';
import { authenticate, isAdmin } from '../middleware/authMiddleware.js';
import backupSettingsRepository from '../models/backupSettingsRepository.js';

const backupSettingsBodySchema = z.object({
  backupEnabled: z.boolean(),
  backupDays: z.array(
    z.enum([
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ])
  ),
  backupTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  retentionDays: z.number().int().positive(),
});

const backupFileNameSchema = z.string().regex(BACKUP_FILE_PATTERN);
const storedBackupSchema = z.object({ fileName: backupFileNameSchema });
// @ts-expect-error TS(7016): Could not find a declaration file for module 'mult... Remove this comment to see the full error message
import multer from 'multer';
import path from 'path';
import { constants, createWriteStream, promises } from 'fs';
import { randomUUID } from 'crypto';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const router = express.Router();
const fs = { promises }.promises;
// Temporary directory for uploaded backup files. Resolved from an env var so
// the path can live on writable storage (the application directory may be
// read-only, e.g. when installed into the Nix store).
const TEMP_UPLOAD_DIR = process.env.SPARKY_FITNESS_CUSTOM_TEMP_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_TEMP_DIRECTORY)
  : path.join(__dirname, '../temp_uploads/');
// Configure multer for file uploads (for restore)
const upload = multer({
  dest: TEMP_UPLOAD_DIR,
  limits: { fileSize: 1024 * 1024 * 500 }, // 500 MB limit, adjust as needed
});
// Ensure temporary upload directory exists
async function ensureTempUploadDirectory() {
  const tempUploadDir = TEMP_UPLOAD_DIR;
  try {
    await fs.mkdir(tempUploadDir, { recursive: true });
    log('info', `Ensured temporary upload directory exists: ${tempUploadDir}`);
  } catch (error) {
    log(
      'error',
      `Failed to create temporary upload directory ${tempUploadDir}:`,
      error
    );
    throw error;
  }
}
ensureTempUploadDirectory(); // Call once on startup

async function restoreArchive(backupPath: string, res: Response) {
  try {
    const result = await performRestore(backupPath);
    if (result.success) {
      return res
        .status(200)
        .json({ message: 'Restore completed successfully.' });
    }
    return res
      .status(500)
      .json({ message: 'Restore failed.', error: result.error });
  } catch (error) {
    return respondToRestoreError(error, res);
  }
}

function respondToRestoreError(error: unknown, res: Response) {
  if (error instanceof RestoreInProgressError) {
    return res.status(409).json({ message: error.message });
  }
  log('error', 'Error during restore:', error);
  return res.status(500).json({
    message: 'Internal server error during restore.',
    error: error instanceof Error ? error.message : undefined,
  });
}

const hardLinkUnavailable = new Set([
  'EACCES',
  'EMLINK',
  'ENOTSUP',
  'EOPNOTSUPP',
  'EPERM',
  'EXDEV',
]);

async function stageStoredBackup(backupPath: string, restorePath: string) {
  try {
    // Pin the archive without copying it so overlapping retention cannot
    // remove it while the restore reads it.
    await fs.link(backupPath, restorePath);
    // lstat checks the pinned entry without following symlinks.
    return (await fs.lstat(restorePath)).isFile();
  } catch (error) {
    if (!hardLinkUnavailable.has((error as NodeJS.ErrnoException).code ?? '')) {
      throw error;
    }
  }

  // Some filesystems or owners disallow hard links. Opening the source pins
  // it for the duration of the copy even if retention removes its name.
  const archive = await fs.open(
    backupPath,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    if (!(await archive.stat()).isFile()) return false;
    await pipeline(
      archive.createReadStream({ autoClose: false }),
      createWriteStream(restorePath, { flags: 'wx' })
    );
    return true;
  } finally {
    await archive.close();
  }
}

/**
 * @swagger
 * tags:
 *   name: System & Admin
 *   description: System configuration, administrative tasks, backups, and audits.
 */
/**
 * @swagger
 * /admin/backup/manual:
 *   post:
 *     summary: Trigger a manual backup
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Backup completed successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 path:
 *                   type: string
 *                 fileName:
 *                   type: string
 *       500:
 *         description: Server error during backup.
 */
router.post('/manual', authenticate, isAdmin, async (req, res) => {
  log('info', 'Manual backup initiated by admin.');
  try {
    const result = await performBackup(true); // Pass true for manual backup
    if (result.success) {
      res.status(200).json({
        message: result.message || 'Backup completed successfully.',
        path: result.path,
        fileName: result.fileName,
      });
    } else {
      const errorMessage = result.error || 'Unknown backup error.';
      res.status(500).json({ message: 'Backup failed.', error: errorMessage });
    }
  } catch (error) {
    log('error', 'Error during manual backup:', error);
    const errorMessage = error
      ? // @ts-expect-error TS(2571): Object is of type 'unknown'.
        error.message || error
      : 'Unknown internal server error.';
    res.status(500).json({
      message: 'Internal server error during backup.',
      error: errorMessage,
    });
  }
});
/**
 * @swagger
 * /admin/backup/restore:
 *   post:
 *     summary: Upload and restore a backup
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               backupFile:
 *                 type: string
 *                 format: binary
 *                 description: The backup file to upload.
 *     responses:
 *       200:
 *         description: Restore completed successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *       400:
 *         description: No backup file uploaded.
 *       409:
 *         description: Another restore is already running.
 *       500:
 *         description: Server error during restore.
 *       503:
 *         description: Another restore is already running (refused before the upload, with Retry-After); the restore was not started.
 */
router.post(
  '/restore',
  authenticate,
  isAdmin,
  upload.single('backupFile'),
  async (req, res) => {
    log('info', 'Restore initiated by admin.');
    // @ts-expect-error TS(2339): Property 'file' does not exist on type 'Request<{}... Remove this comment to see the full error message
    if (!req.file) {
      return res.status(400).json({ message: 'No backup file uploaded.' });
    }
    // @ts-expect-error TS(2339): Property 'file' does not exist on type 'Request<{}... Remove this comment to see the full error message
    const uploadedFilePath = req.file.path;
    // @ts-expect-error TS(2339): Property 'file' does not exist on type 'Request<{}... Remove this comment to see the full error message
    const originalFileName = req.file.originalname;
    // Never derive the on-disk path from the uploaded filename. A server-generated
    // name keeps shell metacharacters and `..` traversal sequences out of the path
    // entirely; tar reads the archive by content, so the name does not matter.
    const safeFileName = `restore_${randomUUID()}.tar.gz`;
    log(
      'info',
      `Uploaded backup file: ${originalFileName} -> ${safeFileName} at ${uploadedFilePath}`
    );
    // Assigned before the copy so a partial copy is removed as well.
    let finalBackupPath: string | undefined;
    try {
      // Move the uploaded file to the designated backup directory for processing
      finalBackupPath = path.join(BACKUP_DIR, safeFileName);
      await fs.copyFile(uploadedFilePath, finalBackupPath);
      await fs.unlink(uploadedFilePath);
      log('info', `Moved uploaded file to: ${finalBackupPath}`);
      await restoreArchive(finalBackupPath, res);
    } catch (error) {
      respondToRestoreError(error, res);
    } finally {
      // Clean up the uploaded file from temp_uploads if it still exists there
      try {
        await fs.unlink(uploadedFilePath);
        log('info', `Cleaned up temporary uploaded file: ${uploadedFilePath}`);
      } catch (cleanupError) {
        log(
          'warn',
          `Failed to clean up temporary uploaded file ${uploadedFilePath}:`,
          cleanupError
        );
      }
      if (finalBackupPath) {
        try {
          await fs.rm(finalBackupPath, { force: true });
        } catch (cleanupError) {
          log(
            'warn',
            `Failed to remove restore archive ${finalBackupPath}:`,
            cleanupError
          );
        }
      }
    }
  }
);

/**
 * @swagger
 * /admin/backup/restore-existing:
 *   post:
 *     summary: Restore a backup already stored on the server
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fileName]
 *             properties:
 *               fileName:
 *                 type: string
 *                 description: The backup file name, as returned by GET /admin/backup/list.
 *     responses:
 *       200:
 *         description: Restore completed successfully.
 *       400:
 *         description: Invalid backup file name.
 *       404:
 *         description: Backup file not found.
 *       409:
 *         description: Another restore is already running.
 *       500:
 *         description: Server error during restore.
 *       503:
 *         description: Another restore is already running, with Retry-After.
 */
router.post('/restore-existing', authenticate, isAdmin, async (req, res) => {
  const parsed = storedBackupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'Invalid backup file name.' });
  }

  const { fileName } = parsed.data;
  const backupPath = path.join(BACKUP_DIR, fileName);
  let workDir: string | undefined;
  try {
    if (!(await fs.lstat(backupPath)).isFile()) {
      return res.status(404).json({ message: 'Backup file not found.' });
    }
    await fs.mkdir(BACKUP_TEMP_DIR, { recursive: true });
    if (!(await fs.lstat(BACKUP_TEMP_DIR)).isDirectory()) {
      throw new Error('Backup temporary path must be a directory.');
    }
    workDir = await fs.mkdtemp(path.join(BACKUP_TEMP_DIR, 'restore-'));
    const restorePath = path.join(workDir, 'archive.tar.gz');
    if (!(await stageStoredBackup(backupPath, restorePath))) {
      return res.status(404).json({ message: 'Backup file not found.' });
    }
    log('info', `Stored backup restore initiated by admin: ${fileName}`);
    return await restoreArchive(restorePath, res);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ELOOP') {
      return res.status(404).json({ message: 'Backup file not found.' });
    }
    return respondToRestoreError(error, res);
  } finally {
    if (workDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch((error) => {
        log(
          'warn',
          `Failed to remove stored backup restore directory ${workDir}:`,
          error
        );
      });
    }
  }
});

/**
 * @swagger
 * components:
 *   schemas:
 *     BackupSettings:
 *       type: object
 *       properties:
 *         backupEnabled:
 *           type: boolean
 *         backupDays:
 *           type: array
 *           items:
 *             type: string
 *         backupTime:
 *           type: string
 *         retentionDays:
 *           type: integer
 *         lastBackupStatus:
 *           type: string
 *         lastBackupTimestamp:
 *           type: string
 *           format: date-time
 *         backupLocation:
 *           type: string
 */
/**
 * @swagger
 * /admin/backup/settings:
 *   get:
 *     summary: Get backup settings
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Backup settings retrieved successfully.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/BackupSettings'
 *       500:
 *         description: Server error.
 */
router.get('/settings', authenticate, isAdmin, async (req, res) => {
  try {
    const backupSettings = await backupSettingsRepository.getBackupSettings();
    res.status(200).json({
      backupEnabled: backupSettings.backup_enabled,
      backupDays: backupSettings.backup_days,
      backupTime: backupSettings.backup_time,
      retentionDays: backupSettings.retention_days,
      lastBackupStatus: backupSettings.last_backup_status,
      lastBackupTimestamp: backupSettings.last_backup_timestamp,
      backupLocation: BACKUP_DIR, // From backupService
    });
  } catch (error) {
    log('error', 'Error fetching backup settings:', error);
    res.status(500).json({
      message: 'Internal server error fetching backup settings.',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error: error.message,
    });
  }
});
/**
 * @swagger
 * /admin/backup/settings:
 *   post:
 *     summary: Update backup settings
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               backupEnabled:
 *                 type: boolean
 *               backupDays:
 *                 type: array
 *                 items:
 *                   type: string
 *               backupTime:
 *                 type: string
 *               retentionDays:
 *                 type: integer
 *     responses:
 *       200:
 *         description: Backup settings saved successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 settings:
 *                   $ref: '#/components/schemas/BackupSettings'
 *       500:
 *         description: Server error.
 */
router.post('/settings', authenticate, isAdmin, async (req, res) => {
  const parsed = backupSettingsBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      message: 'Invalid backup settings.',
      errors: parsed.error.flatten(),
    });
    return;
  }
  const { backupEnabled, backupDays, backupTime, retentionDays } = parsed.data;
  try {
    const updatedSettings = await backupSettingsRepository.updateBackupSettings(
      {
        backup_enabled: backupEnabled,
        backup_days: backupDays,
        backup_time: backupTime,
        retention_days: retentionDays,
      }
    );

    let schedulerFailed = false;
    try {
      await rescheduleBackups();
    } catch (schedErr) {
      log(
        'error',
        '[CRON] Settings saved but live reschedule failed:',
        schedErr
      );
      schedulerFailed = true;
    }

    res.status(200).json({
      message: 'Backup settings saved successfully.',
      settings: updatedSettings,
      ...(schedulerFailed ? { schedulerFailed: true } : {}),
    });
  } catch (error) {
    log('error', 'Error saving backup settings:', error);
    res.status(500).json({
      message: 'Internal server error saving backup settings.',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error: error.message,
    });
  }
});
/**
 * @swagger
 * /admin/backup/list:
 *   get:
 *     summary: List all available backup files
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Backup files listed successfully.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 backups:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       fileName:
 *                         type: string
 *                       size:
 *                         type: integer
 *                       createdAt:
 *                         type: string
 *                         format: date-time
 *                         description: When the backup run started.
 *                       completedAt:
 *                         type: string
 *                         format: date-time
 *                         description: When the backup run finished.
 *       500:
 *         description: Server error.
 */
router.get('/list', authenticate, isAdmin, async (req, res) => {
  try {
    const backupFiles = await listBackups(BACKUP_DIR);
    res.status(200).json({
      backups: backupFiles.map((backup) => ({
        fileName: backup.fileName,
        size: backup.size,
        createdAt: backup.createdAt.toISOString(),
        completedAt: backup.completedAt.toISOString(),
      })),
    });
  } catch (error) {
    log('error', 'Error listing backup files:', error);
    res.status(500).json({
      message: 'Internal server error listing backup files.',
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      error: error?.message,
    });
  }
});
/**
 * @swagger
 * /admin/backup/download/{fileName}:
 *   get:
 *     summary: Download a specific backup file
 *     tags: [System & Admin]
 *     security:
 *       - cookieAuth: []
 *     parameters:
 *       - in: path
 *         name: fileName
 *         required: true
 *         schema:
 *           type: string
 *         description: The backup file name, as returned by GET /admin/backup/list.
 *     responses:
 *       200:
 *         description: Backup file downloaded successfully.
 *         content:
 *           application/gzip:
 *             schema:
 *               type: string
 *               format: binary
 *       400:
 *         description: Invalid backup file name.
 *       404:
 *         description: Backup file not found.
 *       500:
 *         description: Server error.
 */
router.get('/download/:fileName', authenticate, isAdmin, async (req, res) => {
  const parsedFileName = backupFileNameSchema.safeParse(req.params.fileName);
  if (!parsedFileName.success) {
    return res.status(400).json({
      message: 'Invalid backup file name.',
      errors: parsedFileName.error.flatten(),
    });
  }
  const fileName = parsedFileName.data;

  const backupPath = path.join(BACKUP_DIR, fileName);

  try {
    log('info', `Download backup initiated by admin: ${fileName}`);
    await fs.access(backupPath, fs.constants.R_OK);
  } catch {
    return res.status(404).json({ message: 'Backup file not found.' });
  }

  res.download(backupPath, fileName, (err) => {
    if (err) {
      log('error', 'Error sending backup file:', err);
      if (!res.headersSent) {
        res.status(500).json({
          message: 'Error downloading backup file.',
          error: err.message,
        });
      }
    } else {
      log('info', `Backup file downloaded: ${fileName}`);
    }
  });
});
export default router;
