import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import {
  addDays,
  compareDays,
  JOURNAL_MAX_RANGE_DAYS,
  type CreateJournalEntryRequest,
  type JournalEntriesListResponse,
  type JournalEntriesQuery,
  type JournalEntryResponse,
  type JournalPhotoResponse,
  type JournalStatsResponse,
  type UpdateJournalEntryRequest,
} from '@workspace/shared';
import journalRepository from '../models/journalRepository.js';
import { log } from '../config/logging.js';
import {
  resolveUploadPath,
  resolveUploadPathWithinRoot,
} from '../utils/uploadsPath.js';

function badRequest(message: string): Error {
  return Object.assign(new Error(message), { status: 400 });
}

function isContentCheckError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23514'
  );
}

async function safeUnlink(absolutePath: string): Promise<void> {
  try {
    await fs.promises.unlink(absolutePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log('warn', `Failed to remove journal photo file ${absolutePath}`, err);
    }
  }
}

async function removeStoredPhoto(storedPath: string): Promise<void> {
  const absolute = resolveUploadPathWithinRoot(storedPath);
  if (!absolute) {
    log(
      'warn',
      `Refused to delete journal photo path outside uploads root: ${storedPath}`
    );
    return;
  }
  await safeUnlink(absolute);
}

async function getJournalEntries(
  userId: string,
  authenticatedUserId: string | undefined,
  filters: Partial<JournalEntriesQuery> = {}
): Promise<JournalEntriesListResponse> {
  const { startDate, endDate } = filters;
  if (!startDate || !endDate) {
    throw badRequest('startDate and endDate are required.');
  }
  if (compareDays(startDate, endDate) > 0) {
    throw badRequest('startDate must be on or before endDate.');
  }
  if (
    compareDays(addDays(startDate, JOURNAL_MAX_RANGE_DAYS - 1), endDate) < 0
  ) {
    throw badRequest(
      `Date range cannot exceed ${JOURNAL_MAX_RANGE_DAYS} days.`
    );
  }
  return journalRepository.listJournalEntries(userId, authenticatedUserId, {
    ...filters,
    startDate,
    endDate,
  });
}

/** A repeated offline create answers with the note it made the first time. */
async function findReplayedJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  clientId: string
): Promise<JournalEntryResponse | null> {
  return journalRepository.findJournalEntryByClientId(
    userId,
    authenticatedUserId,
    clientId
  );
}

async function createJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  input: CreateJournalEntryRequest
): Promise<JournalEntryResponse> {
  try {
    return await journalRepository.createJournalEntry(
      userId,
      authenticatedUserId,
      input
    );
  } catch (error) {
    if (isContentCheckError(error)) {
      throw badRequest('Add a title or some text.');
    }
    throw error;
  }
}

async function updateJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string,
  patch: UpdateJournalEntryRequest
): Promise<JournalEntryResponse | null> {
  if (patch.title === '' && patch.entry_text === '') {
    throw badRequest('Add a title or some text.');
  }
  try {
    const { entry, removedFilePaths } =
      await journalRepository.updateJournalEntry(
        userId,
        authenticatedUserId,
        id,
        patch
      );
    await Promise.all(removedFilePaths.map(removeStoredPhoto));
    return entry;
  } catch (error) {
    if (isContentCheckError(error)) {
      throw badRequest('Add a title or some text.');
    }
    throw error;
  }
}

async function deleteJournalEntry(
  userId: string,
  authenticatedUserId: string | undefined,
  id: string
): Promise<boolean> {
  const { deleted, filePaths } = await journalRepository.deleteJournalEntry(
    userId,
    authenticatedUserId,
    id
  );
  if (deleted) {
    await Promise.all(filePaths.map(removeStoredPhoto));
  }
  return deleted;
}

async function uploadJournalPhoto(
  userId: string,
  authenticatedUserId: string | undefined,
  extension: string,
  buffer: Buffer,
  width: number | null,
  height: number | null,
  caption: string | null
): Promise<JournalPhotoResponse> {
  const fileName = `${randomUUID()}.${extension}`;
  const relativePath = path.join('uploads', 'journal', userId, fileName);
  const finalPath = resolveUploadPath(relativePath);
  await fs.promises.mkdir(path.dirname(finalPath), { recursive: true });
  await fs.promises.writeFile(finalPath, buffer);
  try {
    return await journalRepository.createJournalPhoto(
      userId,
      authenticatedUserId,
      relativePath,
      width,
      height,
      caption
    );
  } catch (error) {
    await safeUnlink(finalPath);
    throw error;
  }
}

async function getJournalPhotoFile(
  userId: string,
  photoId: string,
  authenticatedUserId: string = userId
): Promise<string | null> {
  const row = await journalRepository.getJournalPhoto(
    userId,
    authenticatedUserId,
    photoId
  );
  if (!row?.file_path) return null;
  const ownerId = String(row.user_id);
  if (ownerId !== userId || ownerId !== authenticatedUserId) {
    log(
      'warn',
      `Refused journal photo ${photoId} to user ${authenticatedUserId}: journal is owner-only.`
    );
    return null;
  }
  const absolute = resolveUploadPathWithinRoot(row.file_path);
  if (!absolute) {
    log(
      'warn',
      `Rejected journal photo path outside uploads root: ${row.file_path}`
    );
    return null;
  }
  try {
    await fs.promises.access(absolute);
  } catch {
    return null;
  }
  return absolute;
}

async function deleteJournalPhoto(
  userId: string,
  authenticatedUserId: string | undefined,
  photoId: string
): Promise<boolean> {
  const storedPath = await journalRepository.deleteJournalPhoto(
    userId,
    authenticatedUserId,
    photoId
  );
  if (!storedPath) return false;
  await removeStoredPhoto(storedPath);
  return true;
}

async function getJournalPrompts(
  userId: string,
  authenticatedUserId: string | undefined
): Promise<string[] | null> {
  if (authenticatedUserId && authenticatedUserId !== userId) return null;
  return journalRepository.getJournalPrompts(userId);
}

async function updateJournalPrompts(
  userId: string,
  prompts: string[] | null
): Promise<string[] | null> {
  return journalRepository.setJournalPrompts(userId, prompts);
}

async function getJournalStats(
  userId: string,
  authenticatedUserId: string | undefined,
  today: string
): Promise<JournalStatsResponse> {
  return journalRepository.getJournalStats(userId, authenticatedUserId, today);
}

export default {
  getJournalEntries,
  findReplayedJournalEntry,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
  uploadJournalPhoto,
  getJournalPhotoFile,
  deleteJournalPhoto,
  getJournalPrompts,
  updateJournalPrompts,
  getJournalStats,
};

export {
  getJournalEntries,
  createJournalEntry,
  updateJournalEntry,
  deleteJournalEntry,
  uploadJournalPhoto,
  getJournalPhotoFile,
  deleteJournalPhoto,
  getJournalPrompts,
  updateJournalPrompts,
  getJournalStats,
};
