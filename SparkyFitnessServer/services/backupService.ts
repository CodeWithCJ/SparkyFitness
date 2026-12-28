import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import path from 'path';
import fs from 'fs';
import { promises } from 'fs';
import zlib from 'zlib';
import { pipeline } from 'stream/promises';
import { randomBytes } from 'crypto';
import { StringDecoder } from 'string_decoder';
import { log } from '../config/logging.js';
import backupSettingsRepository from '../models/backupSettingsRepository.js';
import pg from 'pg';
import { resetPool } from '../db/poolManager.js';
import type { PoolClient } from 'pg';
import { applyMigrations } from '../utils/dbMigrations.js';
import { applyRlsPolicies } from '../utils/applyRlsPolicies.js';
import { SCHEMA_INITIALIZATION_LOCK } from '../db/schemaLock.js';
import {
  liveDatabaseId,
  openOwnerClient,
  RESTORE_FENCE_MS,
  restoreInProgress,
  restoreLockKey,
  markRestoreRunning,
  outsideWriteRequest,
  restoreGenerationComment,
  unfinishedRestoreComment,
  unfinishedRestoreOf,
} from './restoreLock.js';
import { runOutsideAbortScope } from '../utils/abortScope.js';
import { UPLOAD_STAGING_DIR } from '../utils/uploadsPath.js';
import { describeError } from '../utils/errors.js';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fsp = { promises }.promises; // Use fsp for promise-based fs operations
// const { configureSessionMiddleware } = require('../SparkyFitnessServer'); // Removed to fix circular dependency
const BACKUP_DIR = process.env.SPARKY_FITNESS_CUSTOM_BACKUP_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_BACKUP_DIRECTORY)
  : process.env.BACKUP_DIR || path.join(__dirname, '../backup');

const UPLOADS_BASE_DIR = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY
  ? path.resolve(process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY)
  : path.join(__dirname, '../uploads');
// Ensure backup directory exists
async function ensureBackupDirectory() {
  try {
    await fsp.mkdir(BACKUP_DIR, { recursive: true });
    log('info', `Ensured backup directory exists: ${BACKUP_DIR}`);
  } catch (error) {
    log('error', `Failed to create backup directory ${BACKUP_DIR}:`, error);
    throw error;
  }
}
// Unfinished runs work under here; only a complete archive is renamed out.
const BACKUP_TEMP_DIR = path.join(BACKUP_DIR, '.tmp');
// Well past any real run, so only the leftovers of a killed process qualify.
const STALE_WORK_DIR_AGE_MS = 24 * 60 * 60 * 1000;
// Work directories of runs in this process that have not finished yet.
const activeWorkDirNames = new Set<string>();

const execFileAsync = promisify(execFile);
interface ExecuteCommandOptions {
  env?: NodeJS.ProcessEnv;
  /** Non-zero exit codes that still count as success (logged as a warning). */
  allowedExitCodes?: number[];
}
async function executeCommand(
  file: string,
  args: string[] = [],
  options: ExecuteCommandOptions = {}
) {
  const { allowedExitCodes = [], env } = options;
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      env: { ...process.env, ...(env || {}) },
    });
    if (stderr) {
      log('warn', `Command stderr: ${stderr}`);
    }
    log('info', `Command successful: ${file} ${args.join(' ')}`);
    log('debug', `Stdout: ${stdout}`);
    return stdout;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } catch (error: any) {
    if (
      typeof error.code === 'number' &&
      allowedExitCodes.includes(error.code)
    ) {
      log(
        'warn',
        `Command finished with exit code ${error.code}: ${file} ${args.join(' ')}\n${error.stderr || ''}`
      );
      return error.stdout as string;
    }
    log('error', `Command failed: ${file} ${args.join(' ')}`, error);
    // `||` not `??`: stderr can be an empty string; `??` would emit a blank detail.
    throw new Error(
      `Command failed: ${file} ${args.join(' ')}\n${error.stderr || error.message}`,
      { cause: error }
    );
  }
}
let gnuTar: Promise<boolean> | null = null;

/** Whether `tar` is GNU tar (the server image installs it; busybox and bsdtar lack its flags). */
function isGnuTar(): Promise<boolean> {
  gnuTar ??= execFileAsync('tar', ['--version']).then(
    ({ stdout }) => stdout.includes('GNU tar'),
    () => false
  );
  return gnuTar;
}

/**
 * Archives the uploads tree while the server keeps writing to it. Request
 * staging directories are skipped (their files are moved out or deleted within
 * the request). GNU tar exits 1 when a file changed or vanished while it was
 * read; the archive is still complete for everything else, so that counts as
 * success. Exit 2 (an unreadable file, no space) still fails the backup.
 */
async function archiveUploads(destination: string) {
  const gnu = await isGnuTar();
  await executeCommand(
    'tar',
    [
      '-czf',
      destination,
      ...(gnu
        ? [
            '--warning=no-file-changed',
            '--warning=no-file-removed',
            '--anchored',
          ]
        : []),
      `--exclude=./${UPLOAD_STAGING_DIR}`,
      '-C',
      UPLOADS_BASE_DIR,
      '.',
    ],
    { allowedExitCodes: gnu ? [1] : [] }
  );
}

function isNotFound(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

/**
 * Flushes a finished file to disk, so the rename never publishes a short one.
 * Opened read-write because Windows refuses to flush a read-only handle (EPERM);
 * the file is never written through it.
 */
async function syncFile(filePath: string) {
  const handle = await fsp.open(filePath, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Flushes a directory entry to disk, so a renamed archive survives a power
 * loss. Best effort: some platforms and network filesystems cannot sync a
 * directory.
 */
async function syncDirectory(dirPath: string) {
  try {
    const handle = await fsp.open(dirPath, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (error) {
    log('debug', `Could not sync directory ${dirPath}:`, error);
  }
}

async function dumpDatabase(destination: string) {
  const pgDumpArgs = [
    '-h',
    process.env.SPARKY_FITNESS_DB_HOST!,
    '-p',
    process.env.SPARKY_FITNESS_DB_PORT!,
    '-U',
    process.env.SPARKY_FITNESS_DB_USER!,
    '-d',
    process.env.SPARKY_FITNESS_DB_NAME!,
  ];
  const pgDump = spawn('pg_dump', pgDumpArgs, {
    env: {
      PGPASSWORD: process.env.SPARKY_FITNESS_DB_PASSWORD,
      ...process.env,
    },
  });
  // allSettled, not all: on a failure both the pipeline and pg_dump must have
  // stopped writing before the caller removes the work directory.
  const results = await Promise.allSettled([
    pipeline(
      pgDump.stdout,
      zlib.createGzip(),
      fs.createWriteStream(destination)
    ),
    new Promise<void>((resolve, reject) => {
      pgDump.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`pg_dump process exited with code ${code}`));
        }
      });
      pgDump.on('error', reject);
    }),
  ]);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

// Writing to a file leaves its directory's mtime alone, so a run another
// process still has going is recognised by its newest file instead.
async function lastWriteMs(entry: string) {
  const stats = await fsp.lstat(entry);
  if (!stats.isDirectory()) return stats.mtimeMs;
  let newest = stats.mtimeMs;
  for (const child of await fsp.readdir(entry)) {
    const childStats = await fsp.lstat(path.join(entry, child));
    newest = Math.max(newest, childStats.mtimeMs);
  }
  return newest;
}

// A killed process (SIGKILL, OOM, container stop) never reaches its own
// cleanup, so each run clears what earlier ones left behind. lstat keeps a
// symlink from being followed; rm on it removes the link, not its target.
// A run still in progress is skipped whatever its age, since a slow dump can
// outlast the cutoff.
async function sweepStaleWorkDirs() {
  let names: string[];
  try {
    // A .tmp that is itself a symlink would point the sweep at whatever it
    // targets, so only a real directory is swept.
    if (!(await fsp.lstat(BACKUP_TEMP_DIR)).isDirectory()) {
      log('warn', `${BACKUP_TEMP_DIR} is not a directory; skipping sweep.`);
      return;
    }
    names = await fsp.readdir(BACKUP_TEMP_DIR);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log('warn', `Could not list ${BACKUP_TEMP_DIR}:`, error);
    }
    return;
  }
  const cutoff = Date.now() - STALE_WORK_DIR_AGE_MS;
  for (const name of names) {
    if (activeWorkDirNames.has(name)) continue;
    const entry = path.join(BACKUP_TEMP_DIR, name);
    try {
      if ((await lastWriteMs(entry)) < cutoff) {
        await fsp.rm(entry, { recursive: true, force: true });
        log('info', `Removed stale backup work directory ${entry}`);
      }
    } catch (error) {
      log(
        'warn',
        `Could not remove stale backup work directory ${entry}:`,
        error
      );
    }
  }
}

/**
 * Writes one full backup archive. Every piece is written under
 * BACKUP_DIR/.tmp/<run>/ and the finished archive is renamed into BACKUP_DIR
 * last, so a run that dies leaves nothing the listing, download or retention
 * would treat as a backup. A failed run removes its own work directory; one
 * killed outright leaves it under .tmp, where nothing reads it.
 */
async function performBackup(isManual = false) {
  return backUp(isManual, false);
}

/**
 * `forOwnRestore`: the backup a restore in place takes of the live data
 * before replacing it. That restore holds the lock and has fenced writes, so
 * the checks for a running restore would refuse it.
 */
async function backUp(isManual: boolean, forOwnRestore: boolean) {
  await ensureBackupDirectory();
  const settings = await backupSettingsRepository.getBackupSettings();
  if (!isManual && !settings.backup_enabled) {
    log('info', 'Automated backup is disabled. Skipping backup.');
    return { success: true, message: 'Automated backup is disabled.' };
  }
  if (!forOwnRestore && (await restoreInProgress())) {
    log('warn', 'A backup is being restored; this backup was skipped.');
    return {
      success: false,
      error: 'A backup is being restored; try again once it has finished.',
    };
  }
  const startedOn = liveDatabaseId();
  await sweepStaleWorkDirs();
  const startedAt = new Date();
  const timestamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const dbBackupFileName = `sparkyfitness_db_backup_${timestamp}.sql.gz`;
  const uploadsBackupFileName = `sparkyfitness_uploads_backup_${timestamp}.tar.gz`;
  const fullBackupFileName = `sparkyfitness_full_backup_${timestamp}.tar.gz`;
  const workDirName = `${timestamp}-${randomBytes(4).toString('hex')}`;
  const workDir = path.join(BACKUP_TEMP_DIR, workDirName);
  const fullBackupPath = path.join(BACKUP_DIR, fullBackupFileName);
  activeWorkDirNames.add(workDirName);
  try {
    await fsp.mkdir(workDir, { recursive: true });
    log('info', 'Starting database backup...');
    const dbBackupPath = path.join(workDir, dbBackupFileName);
    await dumpDatabase(dbBackupPath);
    log('info', `Database backup created: ${dbBackupPath}`);
    log('info', 'Starting uploads folder backup...');
    const uploadsBackupPath = path.join(workDir, uploadsBackupFileName);
    await archiveUploads(uploadsBackupPath);
    log('info', `Uploads folder backup created: ${uploadsBackupPath}`);
    log('info', 'Combining backups into a single archive...');
    const workArchivePath = path.join(workDir, fullBackupFileName);
    await executeCommand('tar', [
      '-czf',
      workArchivePath,
      '-C',
      workDir,
      dbBackupFileName,
      uploadsBackupFileName,
    ]);
    await syncFile(workArchivePath);
    // A restore meanwhile would leave this archive with the old database and
    // the restored uploads.
    if (
      (!forOwnRestore && (await restoreInProgress())) ||
      liveDatabaseId() !== startedOn
    ) {
      throw new Error(
        'A backup was restored while this backup ran, so it was discarded.'
      );
    }
    await fsp.rename(workArchivePath, fullBackupPath);
    await syncDirectory(BACKUP_DIR);
    log('info', `Combined backup created: ${fullBackupPath}`);
    await backupSettingsRepository.updateLastBackupStatus(
      'success',
      new Date()
    );
    return {
      success: true,
      message: 'Backup completed successfully.',
      path: fullBackupPath,
      fileName: fullBackupFileName,
    };
  } catch (error) {
    log('error', 'Backup failed:', error);
    await backupSettingsRepository.updateLastBackupStatus('failed', new Date());
    return { success: false, error: describeError(error) };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch((error) => {
      log('warn', `Could not remove backup work directory ${workDir}:`, error);
    });
    activeWorkDirNames.delete(workDirName);
  }
}
// Restricts any filename reaching the filesystem to the backup naming shape,
// blocking path traversal (`..`, `/`) from the URL param in the download route.
const BACKUP_FILE_PATTERN = /^sparkyfitness_full_backup_[\w.-]+\.tar\.gz$/;
// Parses the timestamp out of the filename rather than trusting mtime, which
// resets if a backup is copied or moved elsewhere.
const BACKUP_TIMESTAMP_PATTERN =
  /^sparkyfitness_full_backup_(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.tar\.gz$/;

function parseBackupDate(fileName: string): Date | null {
  const match = fileName.match(BACKUP_TIMESTAMP_PATTERN);
  if (!match) {
    return null;
  }
  const [, year, month, day, hour, minute, second, ms] = match;
  const date = new Date(
    `${year}-${month}-${day}T${hour}:${minute}:${second}.${ms}Z`
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

interface BackupFileStats {
  fileName: string;
  size: number;
  createdAt: Date;
  completedAt: Date;
}

async function listBackups(backupDir: string): Promise<BackupFileStats[]> {
  let files: string[];
  try {
    files = await fsp.readdir(backupDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const backupFiles = files.filter((file) => BACKUP_FILE_PATTERN.test(file));

  const backupFilesWithStats = (
    await Promise.all(
      backupFiles.map(async (file) => {
        const filePath = path.join(backupDir, file);
        let stats;
        try {
          stats = await fsp.stat(filePath);
        } catch (error) {
          // Deleted since the readdir (a retention run alongside this one).
          if (isNotFound(error)) return null;
          throw error;
        }
        const createdAt = parseBackupDate(file) ?? stats.mtime;
        // The archive's mtime is the moment its last byte was written, i.e. when
        // the backup run finished.
        return {
          fileName: file,
          size: stats.size,
          createdAt,
          completedAt: stats.mtime,
        };
      })
    )
  ).filter((backup): backup is BackupFileStats => backup !== null);

  backupFilesWithStats.sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
  );
  return backupFilesWithStats;
}

async function applyRetentionPolicy() {
  const settings = await backupSettingsRepository.getBackupSettings();
  const retentionDays = settings.retention_days;
  if (retentionDays <= 0) {
    log(
      'info',
      'Retention policy disabled or invalid days specified in settings.'
    );
    return;
  }
  log(
    'info',
    `Applying retention policy: keeping backups for ${retentionDays} days.`
  );
  const now = new Date();
  // Only finished archives match the pattern; runs in progress live in .tmp.
  // A file that vanished meanwhile was removed by a retention run alongside.
  const files = await fsp.readdir(BACKUP_DIR);
  for (const file of files) {
    if (BACKUP_FILE_PATTERN.test(file)) {
      const filePath = path.join(BACKUP_DIR, file);
      try {
        const stats = await fsp.stat(filePath);
        const fileAgeMs = now.getTime() - stats.mtime.getTime();
        const fileAgeDays = fileAgeMs / (1000 * 60 * 60 * 24);
        if (fileAgeDays > retentionDays) {
          log(
            'info',
            `Deleting old backup file: ${file} (age: ${fileAgeDays.toFixed(2)} days)`
          );
          await fsp.unlink(filePath);
        }
      } catch (error) {
        if (!isNotFound(error)) throw error;
      }
    }
  }
  log('info', 'Retention policy applied successfully.');
}
class RestoreInProgressError extends Error {}

// PostgreSQL silently truncates longer names, which could land on another
// database's name.
const MAX_DATABASE_NAME_BYTES = 63;

function databaseName(dbName: string, suffix: string): string {
  const name = `${dbName}_${suffix}`;
  if (Buffer.byteLength(name) > MAX_DATABASE_NAME_BYTES) {
    throw new Error(
      `Database name ${dbName} is too long to restore beside: ${name} exceeds ${MAX_DATABASE_NAME_BYTES} bytes.`
    );
  }
  return name;
}

/**
 * e.g. 20261031_201500 (UTC): digits only, so the kept database's name needs
 * no quoting when an operator drops or renames it.
 */
const restoreStamp = () =>
  new Date()
    .toISOString()
    .replace(/\.\d+Z$/, '')
    .replace(/[-:]/g, '')
    .replace('T', '_');

/**
 * Why this restore cannot swap a restored copy in, or null when it can. The
 * swap creates a database, which takes CREATEDB, and ends every session on
 * the live one, which takes the right to signal each role connected there
 * (pg_signal_backend, or membership in the role; neither reaches a
 * superuser's sessions). Checked before anything is loaded; a restore that
 * cannot swap restores in place instead.
 */
async function whySwapIsNotPossible(
  client: pg.Client,
  dbName: string
): Promise<string | null> {
  const owner = process.env.SPARKY_FITNESS_DB_USER;
  const { rows: self } = await client.query<{
    superuser: boolean;
    createdb: boolean;
  }>(
    `SELECT rolsuper AS superuser, rolcreatedb AS createdb
       FROM pg_roles WHERE rolname = current_user`
  );
  if (self[0]?.superuser) return null;
  if (!self[0]?.createdb) {
    return `the database user ${owner} has no CREATEDB`;
  }
  const { rows } = await client.query<{ role: string; superuser: boolean }>(
    `SELECT role, r.rolsuper AS superuser FROM (
       SELECT usename::text AS role FROM pg_stat_activity
        WHERE datname = $1 AND usename IS NOT NULL
       UNION SELECT $2::text WHERE $2::text IS NOT NULL
     ) roles
     JOIN pg_roles r ON r.rolname = role
     WHERE r.rolsuper
        OR (NOT pg_has_role(current_user, 'pg_signal_backend', 'USAGE')
            AND NOT pg_has_role(current_user, role, 'USAGE'))`,
    [dbName, process.env.SPARKY_FITNESS_APP_DB_USER ?? null]
  );
  const superusers = rows.filter((r) => r.superuser).map((r) => r.role);
  if (superusers.length > 0) {
    return `superuser ${superusers.join(', ')} has a session open on ${dbName}, which ${owner} cannot end`;
  }
  if (rows.length > 0) {
    return `${owner} cannot end sessions of ${rows.map((r) => r.role).join(', ')} (no pg_signal_backend)`;
  }
  return null;
}

/**
 * A query for what keeps a restore in place from running, if anything (run
 * up front, and again in the load's transaction). It starts with
 * DROP OWNED BY the owner, which drops what the owner owns here, so anything
 * another role owns would stay and clash with the backup's copy (objects of
 * extensions are left out: the backup only recreates an extension that is
 * missing). DROP OWNED also revokes what the owner was granted on shared
 * objects (other databases, tablespaces, server settings), which a restore of
 * this database must not touch, but only grants it could revoke itself: those
 * whose grantor is a role it acts as. Others' grants (a superuser's are
 * recorded as the object owner's) stay, with a warning. Run on the live
 * database.
 */
async function inPlaceBlockersQuery(client: pg.Client): Promise<string> {
  const {
    rows: [{ server_version_num: version }],
  } = await client.query<{ server_version_num: string }>(
    'SHOW server_version_num'
  );
  // Grants on settings (GRANT SET ON PARAMETER) came with PostgreSQL 15.
  const parameterGrants =
    Number(version) >= 150000
      ? `UNION
       SELECT 'privileges on parameter ' || p.parname
         FROM pg_parameter_acl p, aclexplode(p.paracl) a
        WHERE a.grantee = (SELECT oid FROM me)
          AND pg_has_role((SELECT oid FROM me), a.grantor, 'USAGE')`
      : '';
  return `WITH me AS (SELECT oid FROM pg_roles WHERE rolname = current_user),
     user_schemas AS (
       SELECT oid, nspname, nspowner FROM pg_namespace
        WHERE nspname NOT IN ('pg_catalog', 'information_schema')
          AND nspname NOT LIKE 'pg\\_toast%' AND nspname NOT LIKE 'pg\\_temp%'
     ),
     owned AS (
       SELECT 'schema ' || nspname AS name, nspowner AS owner,
              'pg_namespace'::regclass AS classid, oid AS objid
         FROM user_schemas WHERE nspname <> 'public'
       UNION ALL
       SELECT 'relation ' || s.nspname || '.' || c.relname, c.relowner,
              'pg_class'::regclass, c.oid
         FROM pg_class c JOIN user_schemas s ON s.oid = c.relnamespace
        WHERE c.relkind NOT IN ('i', 'I', 't')
       UNION ALL
       SELECT 'function ' || s.nspname || '.' || p.proname, p.proowner,
              'pg_proc'::regclass, p.oid
         FROM pg_proc p JOIN user_schemas s ON s.oid = p.pronamespace
       UNION ALL
       SELECT 'type ' || s.nspname || '.' || t.typname, t.typowner,
              'pg_type'::regclass, t.oid
         FROM pg_type t JOIN user_schemas s ON s.oid = t.typnamespace
        WHERE t.typtype IN ('e', 'd', 'r')
           OR (t.typtype = 'c'
               AND (SELECT relkind FROM pg_class WHERE oid = t.typrelid) = 'c')
       UNION ALL
       SELECT 'collation ' || s.nspname || '.' || c.collname, c.collowner,
              'pg_collation'::regclass, c.oid
         FROM pg_collation c JOIN user_schemas s ON s.oid = c.collnamespace
     ),
     -- Every other kind (operators, text search objects, conversions,
     -- foreign servers...) through the owner dependencies PostgreSQL records
     -- for any role but the bootstrap superuser.
     recorded AS (
       SELECT pg_describe_object(d.classid, d.objid, d.objsubid) AS name,
              d.refobjid AS owner, d.classid, d.objid
         FROM pg_shdepend d
        WHERE d.dbid = (SELECT oid FROM pg_database
                         WHERE datname = current_database())
          AND d.deptype = 'o' AND d.refclassid = 'pg_authid'::regclass
          AND d.classid NOT IN ('pg_namespace'::regclass, 'pg_class'::regclass,
                                'pg_proc'::regclass, 'pg_type'::regclass,
                                'pg_collation'::regclass)
     ),
     clashing AS (
       SELECT name || ' (owned by ' || pg_get_userbyid(owner) || ')' AS name
         FROM (SELECT name, owner, classid, objid FROM owned
               UNION ALL
               SELECT name, owner, classid, objid FROM recorded) candidates
        WHERE owner <> (SELECT oid FROM me)
          AND NOT EXISTS (
            SELECT 1 FROM pg_depend d
             WHERE d.classid = candidates.classid AND d.objid = candidates.objid
               AND d.deptype = 'e')
     ),
     granted_elsewhere AS (
       SELECT 'privileges on database ' || d.datname AS name
         FROM pg_database d, aclexplode(d.datacl) a
        WHERE a.grantee = (SELECT oid FROM me) AND d.datdba <> (SELECT oid FROM me)
          AND pg_has_role((SELECT oid FROM me), a.grantor, 'USAGE')
       UNION
       SELECT 'privileges on tablespace ' || t.spcname
         FROM pg_tablespace t, aclexplode(t.spcacl) a
        WHERE a.grantee = (SELECT oid FROM me) AND t.spcowner <> (SELECT oid FROM me)
          AND pg_has_role((SELECT oid FROM me), a.grantor, 'USAGE')
       ${parameterGrants}
     )
     SELECT name FROM (
       SELECT name FROM clashing UNION ALL SELECT name FROM granted_elsewhere
     ) blockers
     ORDER BY name
     LIMIT 6`;
}

/**
 * Statements an older install's backup can hold that only a superuser (or an
 * extension's owner) may run, and that a restore does without: the database
 * it loads into already has its own public schema, pg_stat_statements only
 * collects query statistics, and CREATE EXTENSION gives an extension the
 * comment the dump repeats. A restore in place keeps extensions a superuser
 * installed, whose comments the owner may not set.
 */
const SUPERUSER_ONLY_STATEMENTS = [
  /^COMMENT ON SCHEMA public IS /,
  /^CREATE EXTENSION IF NOT EXISTS pg_stat_statements /,
  /^COMMENT ON EXTENSION /,
];

/** "Name" or name, as PostgreSQL resolves it. */
function roleName(identifier: string): string {
  const name = identifier.trim();
  return name.startsWith('"')
    ? name.slice(1, -1).replaceAll('""', '"')
    : name.toLowerCase();
}

/** The roles a GRANT, REVOKE or ALTER DEFAULT PRIVILEGES line names. */
function rolesNamed(line: string): { actors: string[]; grantees: string[] } {
  const role = '("(?:[^"]|"")+"|[^\\s,;]+)';
  const actors = [
    line.match(new RegExp(`\\bFOR ROLE ${role}`)),
    line.match(new RegExp(`\\sGRANTED BY ${role};$`)),
  ].flatMap((match) => (match ? [roleName(match[1]!)] : []));
  const granteeList = line.match(
    /^.*\s(?:TO|FROM)\s+(.+?)(?:\s+WITH GRANT OPTION)?(?:\s+GRANTED BY\s+.+)?;$/
  );
  const grantees = (granteeList?.[1]?.split(',') ?? [])
    .map(roleName)
    .filter((name) => name !== 'public');
  return { actors, grantees };
}

/** Role names on this install, and those the restoring user can act as. */
interface InstallRoles {
  existing: ReadonlySet<string>;
  actAs: ReadonlySet<string>;
}

/** pg_dump's own \restrict and \unrestrict lines (the CR is kept by the line split). */
const RESTRICT_LINE =
  /^\\(?:restrict [A-Za-z0-9]+\r?|unrestrict(?:\s[^\n]*)?)$/;

/**
 * Drops the statements of a plain dump this install cannot run, never
 * touching COPY data: ownership (every object stays with the owner running
 * the restore, as pg_dump --no-owner would leave it), grants and revokes
 * naming a role that does not exist here (a backup from an install with other
 * role names; the migrations run afterwards grant the app role) or acting for
 * a role the restoring user cannot act as (a backup taken as postgres,
 * restored by an owner that is not a superuser), and the superuser-only
 * statements above. The old restore ran on past their errors.
 */
function skipStatementsThisInstallCannotRun(roles: InstallRoles) {
  const unrunnable = (line: string) => {
    const { actors, grantees } = rolesNamed(line);
    return (
      actors.some((role) => !roles.actAs.has(role)) ||
      grantees.some((role) => !roles.existing.has(role))
    );
  };
  const skipped = (line: string) =>
    /^ALTER .* OWNER TO /.test(line) ||
    SUPERUSER_ONLY_STATEMENTS.some((pattern) => pattern.test(line)) ||
    (/^(?:GRANT|REVOKE|ALTER DEFAULT PRIVILEGES) /.test(line) &&
      unrunnable(line));
  return async function* (source: AsyncIterable<Buffer>) {
    const decoder = new StringDecoder('utf8');
    let partial = '';
    let inCopy = false;
    const keep = (line: string) => {
      if (inCopy) {
        if (line === '\\.') inCopy = false;
        return true;
      }
      if (line.startsWith('COPY ') && line.endsWith(' FROM stdin;')) {
        inCopy = true;
      }
      // Newer pg_dump versions write their own \restrict and \unrestrict
      // lines; psql refuses a second \restrict, and the restore sets its own.
      if (RESTRICT_LINE.test(line)) return false;
      return !skipped(line);
    };
    for await (const chunk of source) {
      const lines = (partial + decoder.write(chunk)).split('\n');
      partial = lines.pop()!;
      const kept = lines.filter(keep);
      if (kept.length > 0) yield kept.join('\n') + '\n';
    }
    const last = partial + decoder.end();
    if (last && keep(last)) yield last;
  };
}

/**
 * A restore in place: the dump loads as one transaction between `before` and
 * `after`, so a failure anywhere rolls it all back.
 */
interface InPlaceLoad {
  before: string;
  after: string;
  /** The database comment `after` sets, which tells that it committed. */
  comment: string;
  /** psql's application_name, which finds its session on the server. */
  session: string;
}

/**
 * The first release of each PostgreSQL major version whose psql both knows
 * \restrict (CVE-2025-8714) and has the fix for CVE-2026-18408, a flaw in
 * \unrestrict that let a dump get around restricted mode. Older clients are
 * refused: they either stop with "invalid command" or can be got around.
 */
const RESTRICT_MIN_MINOR: Readonly<Record<number, number>> = {
  14: 24,
  15: 19,
  16: 15,
  17: 11,
  18: 5,
};

/** Whether this `psql --version` text names a client that restricts a load safely. Unreadable text counts as yes: psql then decides. */
function psqlKnowsRestrict(versionText: string): boolean {
  const match = versionText
    .replace(/^psql \(PostgreSQL\)\s*/, '')
    .match(/(\d+)(?:\.(\d+))?/);
  if (!match) return true;
  const major = Number(match[1]);
  const minor = Number(match[2] ?? 0);
  if (major > 18) return true;
  const minimum = RESTRICT_MIN_MINOR[major];
  return minimum !== undefined && minor >= minimum;
}

/** Fails before anything is loaded or created when psql is too old to restrict the load. */
async function assertPsqlCanRestrict() {
  let versionText: string;
  try {
    versionText = (await execFileAsync('psql', ['--version'])).stdout;
  } catch {
    return; // not found or not runnable: the load itself will say so
  }
  if (!psqlKnowsRestrict(versionText)) {
    throw new Error(
      `The PostgreSQL client tools on this server (${versionText.trim()}) are too old to restore a backup safely. Update them to 14.24, 15.19, 16.15, 17.11, 18.5 or newer, then restore again. Nothing was changed.`
    );
  }
}

/**
 * Walks an extracted archive without following links and refuses anything but
 * regular files and folders: a symbolic link, socket, FIFO or device, or a file
 * with other hard links. Uploads are served from disk, so a link inside them
 * could expose files outside the uploads folder. The error names the entry,
 * relative to the folder, so it can be fixed before a new backup.
 */
async function assertOnlyFilesAndDirectories(root: string) {
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = await fsp.lstat(full);
      const relative = path.relative(root, full);
      if (stat.isDirectory()) {
        pending.push(full);
      } else if (!stat.isFile()) {
        const kind = stat.isSymbolicLink() ? 'symbolic link' : 'special file';
        throw new Error(
          `The backup contains a ${kind} ("${relative}"), which a restore does not accept. Remove it from the uploads folder, take a new backup, and restore that one. Nothing was changed.`
        );
      } else if (stat.nlink > 1) {
        throw new Error(
          `The backup contains a file with more than one hard link ("${relative}"), which a restore does not accept. Replace it with a copy, take a new backup, and restore that one. Nothing was changed.`
        );
      }
    }
  }
}

/** A value for a libpq connection string, quoted. */
function conninfoValue(value: string): string {
  return `'${value.replace(/[\\']/g, (c) => `\\${c}`)}'`;
}

async function loadDump(
  dumpPath: string,
  database: string,
  roles: InstallRoles,
  inPlace?: InPlaceLoad
) {
  const restrictKey = randomBytes(32).toString('hex');
  const psql = spawn(
    'psql',
    [
      '-h',
      process.env.SPARKY_FITNESS_DB_HOST!,
      '-p',
      process.env.SPARKY_FITNESS_DB_PORT!,
      '-U',
      process.env.SPARKY_FITNESS_DB_USER!,
      '-d',
      // In place, the connection string names the session too: it outranks
      // PGAPPNAME and a service file, so the session is found by that name.
      inPlace
        ? `dbname=${conninfoValue(database)} application_name=${conninfoValue(inPlace.session)}`
        : database,
      // Without it psql skips a failing statement and exits 0, and a partly
      // loaded copy would replace the live database.
      '-v',
      'ON_ERROR_STOP=1',
      // Never read a .psqlrc found on this machine.
      '-X',
    ],
    {
      env: {
        PGPASSWORD: process.env.SPARKY_FITNESS_DB_PASSWORD,
        ...process.env,
      },
      stdio: ['pipe', 'ignore', 'pipe'],
    }
  );
  // Logged as before, and the last of it kept for the error.
  let errorOutput = '';
  psql.stderr.on('data', (chunk: Buffer) => {
    process.stderr.write(chunk);
    errorOutput = (errorOutput + chunk.toString()).slice(-2000);
  });
  const exited = new Promise<void>((resolve, reject) => {
    psql.on('close', (code) => {
      const reason = errorOutput.match(/ERROR:\s+(.*)/)?.[1];
      return code === 0
        ? resolve()
        : reject(
            new Error(
              `psql process exited with code ${code}${reason ? `: ${reason}` : ''}`
            )
          );
    });
    psql.on('error', reject);
  });
  // In place, the load is one transaction that commits only once the whole
  // dump came through: a dump that is cut short or fails to decompress ends
  // psql's input without the COMMIT, and the server rolls it back. psql's
  // --single-transaction would commit at the end of input either way.
  const loaded = pipeline(
    fs.createReadStream(dumpPath),
    zlib.createGunzip(),
    skipStatementsThisInstallCannotRun(roles),
    async function* (source: AsyncIterable<string>) {
      // Restricted mode: from here psql refuses every backslash command (the
      // ones that run programs on this server included, even in the middle of
      // a line), so the dump can only run SQL and COPY data. A new key for
      // each load, never logged, and no \unrestrict, so the rest of the input
      // stays restricted. This is not a way to restore an untrusted backup: a
      // dump is still SQL run as the database owner.
      yield `\\restrict ${restrictKey}\n`;
      if (inPlace) yield `BEGIN;\n${inPlace.before}`;
      yield* source;
      if (inPlace) yield `${inPlace.after}COMMIT;\n`;
    },
    psql.stdin
  );
  // Wait for psql in every case, so nothing goes on while it still runs.
  const [load, exit] = await Promise.allSettled([loaded, exited]);
  // psql failing comes first: once it stopped, writing the rest of the dump
  // fails too (EPIPE), which would hide psql's error.
  if (exit.status === 'rejected') throw exit.reason;
  if (load.status === 'rejected') throw load.reason;
}

/**
 * Brings the restored copy to this version's schema and policies the way a
 * boot does, so a backup from an older release serves at once, and so a
 * migration that fails on it fails before the swap.
 */
async function upgradeRestoredDatabase(database: string) {
  const client = await openOwnerClient(database);
  try {
    // In place this is the live database, which a starting instance may be
    // upgrading too; its lock is freed when the client ends.
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [
      SCHEMA_INITIALIZATION_LOCK,
    ]);
    // Both only query through the client they are given.
    await applyMigrations(client as unknown as PoolClient);
    await applyRlsPolicies(client as unknown as PoolClient);
  } finally {
    await client.end().catch(() => {});
  }
}

const SESSION_END_TIMEOUT_MS = 15_000;

/**
 * Swaps the restored database in under the live name and keeps the live one
 * as `retired`. New sessions are refused first and the live ones ended, since
 * a database with sessions cannot be renamed; both renames then commit
 * together, so the live name is never missing and a failure leaves it as it
 * was.
 */
async function swapDatabases(
  client: pg.Client,
  dbName: string,
  restoredDb: string,
  retiredDb: string
) {
  const live = client.escapeIdentifier(dbName);
  await client.query(`ALTER DATABASE ${live} WITH ALLOW_CONNECTIONS false`);
  try {
    const deadline = Date.now() + SESSION_END_TIMEOUT_MS;
    for (;;) {
      const { rows } = await client.query<{ sessions: number }>(
        // Autovacuum workers have no role, and only a superuser may end them
        // before PostgreSQL 18; the rename below stops them itself.
        `SELECT count(pg_terminate_backend(pid))::int AS sessions
           FROM pg_stat_activity WHERE datname = $1 AND usename IS NOT NULL`,
        [dbName]
      );
      if (rows[0]!.sessions === 0) break;
      if (Date.now() > deadline) {
        throw new Error(
          `${rows[0]!.sessions} sessions on ${dbName} did not end within ${SESSION_END_TIMEOUT_MS / 1000} s.`
        );
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    await client.query('BEGIN');
    try {
      await client.query(
        `ALTER DATABASE ${live} RENAME TO ${client.escapeIdentifier(retiredDb)}`
      );
      await client.query(
        `ALTER DATABASE ${client.escapeIdentifier(restoredDb)} RENAME TO ${live}`
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
  } catch (error) {
    await client
      .query(`ALTER DATABASE ${live} WITH ALLOW_CONNECTIONS true`)
      .catch((reopenError) =>
        log('error', `Failed to reopen ${dbName} to connections:`, reopenError)
      );
    throw error;
  }
}

// Restore staging lives under the request staging directory: the same
// filesystem as the uploads, so the swap is a rename, and skipped by backups.
const UPLOADS_STAGING_PREFIX = 'restore-';
const uploadsStagingRoot = () =>
  path.join(UPLOADS_BASE_DIR, UPLOAD_STAGING_DIR);

/**
 * Drops the staging databases of restores whose process died during the load.
 * None can be in use: each belongs to a restore that held the lock this one
 * now holds.
 */
async function dropStaleStagingDatabases(client: pg.Client, dbName: string) {
  const prefix = `${dbName}_restore_`;
  const { rows } = await client.query<{ datname: string }>(
    `SELECT datname FROM pg_database
      WHERE left(datname, length($1)) = $1
        AND substr(datname, length($1) + 1) ~ '^[0-9a-f]{12}$'`,
    [prefix]
  );
  for (const { datname } of rows) {
    log('warn', `Dropping ${datname}, left by an interrupted restore.`);
    await client.query(
      `DROP DATABASE IF EXISTS ${client.escapeIdentifier(datname)} WITH (FORCE)`
    );
  }
}

async function removeStaleUploadStaging() {
  let entries: string[];
  try {
    entries = await fsp.readdir(uploadsStagingRoot());
  } catch (error) {
    if (isNotFound(error)) return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.startsWith(UPLOADS_STAGING_PREFIX)) {
      await fsp.rm(path.join(uploadsStagingRoot(), entry), {
        recursive: true,
        force: true,
      });
    }
  }
}

// Left in the staged folder once the current uploads are set aside, so a move
// taken up again (finishInterruptedRestore) does not set restored entries
// aside as well.
const OLD_UPLOADS_SET_ASIDE = '.sparkyfitness-old-uploads-set-aside';

/**
 * Moves the current uploads into `retired` and the restored ones into place,
 * entry by entry, leaving request staging alone. `holding` is asked before
 * each entry: once the restore lock is lost another restore may be moving
 * the same folders, so the move stops where it is, and can be taken up again
 * with the same folders.
 */
async function swapUploads(
  staged: string,
  retired: string,
  holding: () => Promise<boolean>
) {
  await fsp.mkdir(retired, { recursive: true });
  const underLock = async () => {
    if (!(await holding())) {
      throw new Error(
        'the connection holding the restore lock was lost during the move'
      );
    }
  };
  const retire = async (entry: string) => {
    await underLock();
    return fsp.rename(
      path.join(UPLOADS_BASE_DIR, entry),
      path.join(retired, `${entry}-${randomBytes(4).toString('hex')}`)
    );
  };
  const setAside = path.join(staged, OLD_UPLOADS_SET_ASIDE);
  if (!(await pathExists(setAside))) {
    for (const entry of await fsp.readdir(UPLOADS_BASE_DIR)) {
      if (entry !== UPLOAD_STAGING_DIR) await retire(entry);
    }
    await fsp.writeFile(setAside, '');
  }
  for (const entry of await fsp.readdir(staged)) {
    // A request staging directory in the archive is never restored.
    if (entry === UPLOAD_STAGING_DIR || entry === OLD_UPLOADS_SET_ASIDE) {
      continue;
    }
    const target = path.join(UPLOADS_BASE_DIR, entry);
    await underLock();
    try {
      await fsp.rename(path.join(staged, entry), target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST' && code !== 'ENOTEMPTY') throw error;
      await retire(entry);
      await fsp.rename(path.join(staged, entry), target);
    }
  }
  // Away from its name in one step first: a removal cut short could leave the
  // folder without its marker, and a move taken up then would set the
  // restored entries aside. A later restore clears what is left of it.
  const done = path.join(
    path.dirname(staged),
    `${UPLOADS_STAGING_PREFIX}done-${randomBytes(6).toString('hex')}`
  );
  await fsp.rename(staged, done);
  // The move is done by now; what is left is only the empty folder.
  await fsp
    .rm(done, { recursive: true, force: true })
    .catch((error: unknown) =>
      log('warn', `Could not remove ${done}; a later restore does:`, error)
    );
}

async function pathExists(file: string): Promise<boolean> {
  return fsp.access(file).then(
    () => true,
    (error: unknown) => {
      if (isNotFound(error)) return false;
      throw error;
    }
  );
}

let finishing: Promise<void> | undefined;

/**
 * Finishes a restore whose data is in but whose uploads or upgrade are not,
 * as its comment marks it (restoreLock.unfinishedRestoreComment), because
 * its lock was lost or a step after the commit failed. Under the restore
 * lock, so never beside a restore or another instance finishing it: moves the
 * restored uploads in if they still wait, upgrades the data, then clears the
 * mark, which lets writes, jobs and backups go on again. Does nothing while a
 * restore holds the lock or when nothing is unfinished.
 */
function finishInterruptedRestore(): Promise<void> {
  finishing ??= finishUnderLock().finally(() => {
    finishing = undefined;
  });
  return finishing;
}

async function finishUnderLock() {
  const dbName = process.env.SPARKY_FITNESS_DB_NAME!;
  const client = await openOwnerClient();
  try {
    const { rows: lock } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [restoreLockKey(dbName)]
    );
    if (!lock[0]?.locked) return;
    const { rows } = await client.query<{ comment: string | null }>(
      `SELECT shobj_description(oid, 'pg_database') AS comment
         FROM pg_database WHERE datname = $1`,
      [dbName]
    );
    const unfinished = unfinishedRestoreOf(rows[0]?.comment);
    if (!unfinished) return;
    log('warn', `Finishing the restore of ${dbName} that was left unfinished.`);
    const staged = path.join(uploadsStagingRoot(), unfinished.stagedUploads);
    // The folder goes only once the move is done, so while it is there the
    // move runs, or goes on where it stopped; even empty, as from a backup
    // without uploads, the current ones still have to be set aside.
    if (await pathExists(staged)) {
      const retired = path.join(
        uploadsStagingRoot(),
        unfinished.stagedUploads.replace(/^restored-/, 'pre-restore-')
      );
      await swapUploads(staged, retired, () => stillHolds(client));
      log(
        'info',
        `Uploads replaced; the previous ones are kept in ${retired}.`
      );
    }
    await upgradeRestoredDatabase(dbName);
    await client.query(
      `COMMENT ON DATABASE ${client.escapeIdentifier(dbName)} IS ${client.escapeLiteral(restoreGenerationComment(unfinished.generation))}`
    );
    log('info', `Finished the restore of ${dbName}.`);
  } finally {
    // Ending the session frees the lock if it was taken.
    await client.end().catch(() => {});
  }
}

/**
 * Restores a combined backup while the server keeps serving reads:
 * - one restore at a time, under a session-level advisory lock in the
 *   maintenance database (freed if this process dies); while it is held every
 *   instance refuses writes (middleware/restoreWriteFence.ts), since anything
 *   written now would be replaced;
 * - the database loads into a new database and the uploads into a staging
 *   folder, and the copy is upgraded to this version; a failure up to here
 *   leaves the live data untouched;
 * - the restored database is swapped in by rename, the live one kept as
 *   `<db>_pre_restore_<stamp>` and the current uploads as
 *   `uploads/_staging/pre-restore-<stamp>`, for an operator to roll back to or
 *   delete.
 * A database user that cannot swap (no CREATEDB, or no right to end every
 * session on the live database) restores in place instead: the current data
 * is backed up as a regular backup, then the dump replaces it in one
 * transaction (DROP OWNED BY the owner, then the load), so a failure leaves it
 * as it was. Reads wait on the table locks while it loads, and it is upgraded
 * after the commit, as a boot does.
 * Throws RestoreInProgressError when another restore holds the lock.
 */
async function performRestore(backupFilePath: string) {
  log('info', `Starting restore process from ${backupFilePath}`);
  const dbName = process.env.SPARKY_FITNESS_DB_NAME!;
  const client = await openOwnerClient();
  try {
    const { rows } = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [restoreLockKey(dbName)]
    );
    if (!rows[0]!.locked) {
      throw new RestoreInProgressError(
        'Another restore is already running; try again once it has finished.'
      );
    }
    // Instances trust their last look at the lock for RESTORE_FENCE_MS.
    const fenced = Date.now() + 2 * RESTORE_FENCE_MS;
    return await restoreHoldingLock(client, backupFilePath, dbName, fenced);
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * How long a restore in place waits for the table locks DROP OWNED takes. A
 * request holding one longer (a long report, a transaction left open) stops
 * the restore, which then changes nothing.
 */
const IN_PLACE_LOCK_TIMEOUT = '15s';

/**
 * The statements around the dump of a restore in place. DROP OWNED clears
 * what the owner owns, so the dump loads as into an empty database; the
 * comment marks the database as restored, and the restore as unfinished, in
 * the same transaction (see restoreLock.liveDatabaseId and
 * restoreLock.unfinishedRestoreComment).
 */
function inPlaceStatements(
  client: pg.Client,
  dbName: string,
  blockersQuery: string,
  lockPid: number,
  comment: string
): InPlaceLoad {
  const lockKey = client.escapeLiteral(restoreLockKey(dbName));
  return {
    comment,
    session: `sparkyfitness-restore-${randomBytes(6).toString('hex')}`,
    // The owner's own sessions (and those of roles it inherits) are ended
    // first, as a swap ends them: a client held across the restore (an import
    // keeps one while it downloads) would otherwise write into the restored
    // data. Never a superuser's, since that error would abort the load, nor
    // another role's, even with pg_signal_backend; the pools refuse their
    // held clients' queries once the restore is in (db/poolManager.ts). The
    // session holding this restore's lock stays, for a database named
    // postgres.
    // The up-front check runs again right before DROP OWNED, as part of the
    // load: a grant made on another database since then would be revoked.
    before: `SET lock_timeout = '${IN_PLACE_LOCK_TIMEOUT}';
SELECT count(pg_terminate_backend(a.pid))
  FROM pg_stat_activity a JOIN pg_roles r ON r.oid = a.usesysid
 WHERE a.datname = current_database() AND a.pid <> pg_backend_pid()
   AND NOT r.rolsuper
   AND pg_has_role(current_user, r.oid, 'USAGE')
   AND NOT EXISTS (
     SELECT 1 FROM pg_locks l
      WHERE l.pid = a.pid AND l.locktype = 'advisory' AND l.objsubid = 1
        AND ((l.classid::bigint << 32) | l.objid::bigint)
            = hashtextextended(${lockKey}, 0));
DO $recheck$
DECLARE found text;
BEGIN
  SELECT string_agg(name, ', ') INTO found FROM (${blockersQuery}) blockers;
  IF found IS NOT NULL THEN
    RAISE EXCEPTION 'The restore stopped before changing anything: since it started, the database user was granted or given %', found;
  END IF;
END
$recheck$;
DROP OWNED BY CURRENT_USER;
`,
    // Right before the commit, as part of the load: once the session holding
    // the restore lock is gone another instance may start a restore.
    after: `
DO $lockcheck$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_locks l
     WHERE l.pid = ${lockPid} AND l.locktype = 'advisory' AND l.objsubid = 1
       AND l.granted
       AND ((l.classid::bigint << 32) | l.objid::bigint)
           = hashtextextended(${lockKey}, 0)) THEN
    RAISE EXCEPTION 'The connection holding the restore lock was lost, so the load was rolled back and nothing changed.';
  END IF;
END
$lockcheck$;
COMMENT ON DATABASE ${client.escapeIdentifier(dbName)} IS ${client.escapeLiteral(comment)};\n`,
  };
}

const LOAD_SESSION_END_WAIT_MS = 30_000;

/**
 * Whether the database has the comment, or undefined when it cannot tell.
 * Given the load's session, it first waits for that session to end.
 */
async function carriesComment(
  dbName: string,
  comment: string,
  session?: string
): Promise<boolean | undefined> {
  try {
    const db = await openOwnerClient(dbName);
    try {
      // psql can exit while the server still finishes a COMMIT it was sent,
      // so the comment tells only once the load's session is gone.
      const deadline = Date.now() + LOAD_SESSION_END_WAIT_MS;
      while (session) {
        const { rowCount } = await db.query(
          'SELECT 1 FROM pg_stat_activity WHERE application_name = $1',
          [session]
        );
        if (!rowCount) break;
        if (Date.now() > deadline) return undefined;
        await new Promise((r) => setTimeout(r, 100));
      }
      const { rows } = await db.query<{ comment: string | null }>(
        `SELECT shobj_description(oid, 'pg_database') AS comment
           FROM pg_database WHERE datname = current_database()`
      );
      return rows[0]?.comment === comment;
    } finally {
      await db.end().catch(() => {});
    }
  } catch (error) {
    log('error', 'Checking whether the restore committed failed:', error);
    return undefined;
  }
}

/** Refuses a restore in place that would leave or touch what it must not. */
async function assertCanRestoreInPlace(
  dbName: string,
  why: string
): Promise<string> {
  const live = await openOwnerClient(dbName);
  let query: string;
  let blockers: string[];
  try {
    query = await inPlaceBlockersQuery(live);
    const { rows } = await live.query<{ name: string }>(query);
    blockers = rows.map((row) => row.name);
  } finally {
    await live.end().catch(() => {});
  }
  if (blockers.length > 0) {
    throw new Error(
      `This restore has to replace the data in place (${why}), which drops everything the database user ${process.env.SPARKY_FITNESS_DB_USER} owns and revokes what it was granted elsewhere, but it found ${blockers.join(', ')}. Grant CREATEDB to the database user to restore beside the live database instead, or move those objects or grants. Nothing was changed.`
    );
  }
  return query;
}

async function installRoles(client: pg.Client): Promise<InstallRoles> {
  const { rows } = await client.query<{ rolname: string; act_as: boolean }>(
    `SELECT rolname, pg_has_role(current_user, oid, 'MEMBER') AS act_as
       FROM pg_roles`
  );
  return {
    existing: new Set(rows.map((row) => row.rolname)),
    actAs: new Set(rows.filter((row) => row.act_as).map((row) => row.rolname)),
  };
}

/** Whether the session holding the restore lock is still connected. */
async function stillHolds(client: pg.Client): Promise<boolean> {
  return client.query('SELECT 1').then(
    () => true,
    () => false
  );
}

// What every failure after the restored data went in tells the person.
const FINISHES_ON_ITS_OWN =
  'Changes stay refused until the restore is finished, which the server does on its own as soon as no other restore holds the lock.';

async function restoreHoldingLock(
  client: pg.Client,
  backupFilePath: string,
  dbName: string,
  fenced: number
) {
  let tempRestoreDir: string | undefined;
  let stagingDb: string | undefined;
  let uploadsStaging: string | undefined;
  let endRestoreMark: (() => void) | undefined;
  try {
    await fsp.access(backupFilePath, fsp.constants.R_OK);
    await assertPsqlCanRestrict();
    // Without CREATEDB, or without the right to end every session on the live
    // database, the backup replaces the data in place instead of loading
    // beside it.
    const inPlace = await whySwapIsNotPossible(client, dbName);
    const blockersQuery = inPlace
      ? await assertCanRestoreInPlace(dbName, inPlace)
      : undefined;
    await dropStaleStagingDatabases(client, dbName);
    tempRestoreDir = path.join(BACKUP_DIR, `restore_temp_${Date.now()}`);
    await fsp.mkdir(tempRestoreDir, { recursive: true });
    log('info', `Extracting combined backup archive: ${backupFilePath}`);
    await executeCommand('tar', [
      '-xzf',
      backupFilePath,
      '--no-same-owner',
      '--no-same-permissions',
      '-C',
      tempRestoreDir,
    ]);
    await assertOnlyFilesAndDirectories(tempRestoreDir);
    const extractedFiles = await fsp.readdir(tempRestoreDir);
    const dbDumpFile = extractedFiles.find(
      (f) => f.startsWith('sparkyfitness_db_backup_') && f.endsWith('.sql.gz')
    );
    const uploadsTarFile = extractedFiles.find(
      (f) =>
        f.startsWith('sparkyfitness_uploads_backup_') && f.endsWith('.tar.gz')
    );
    if (!dbDumpFile || !uploadsTarFile) {
      throw new Error(
        'Combined backup archive does not contain expected database dump or uploads tar file.'
      );
    }
    const dumpPath = path.join(tempRestoreDir, dbDumpFile);
    const roles = await installRoles(client);
    const stamp = restoreStamp();
    let retiredDb: string | undefined;
    if (!inPlace) {
      // A name no other database has: the staging database is dropped on
      // failure, so it must be one this restore created.
      stagingDb = databaseName(
        dbName,
        `restore_${randomBytes(6).toString('hex')}`
      );
      retiredDb = databaseName(dbName, `pre_restore_${stamp}`);
      await client.query(
        `CREATE DATABASE ${client.escapeIdentifier(stagingDb)}`
      );
      log('info', `Loading the backup into ${stagingDb}...`);
      await loadDump(dumpPath, stagingDb, roles);
      await upgradeRestoredDatabase(stagingDb);
    }
    await removeStaleUploadStaging();
    uploadsStaging = path.join(
      uploadsStagingRoot(),
      `${UPLOADS_STAGING_PREFIX}${randomBytes(6).toString('hex')}`
    );
    await fsp.mkdir(uploadsStaging, { recursive: true });
    await executeCommand('tar', [
      '-xzf',
      path.join(tempRestoreDir, uploadsTarFile),
      '--no-same-owner',
      '--no-same-permissions',
      '-C',
      uploadsStaging,
    ]);
    await assertOnlyFilesAndDirectories(uploadsStaging);
    const unfenced = fenced - Date.now();
    if (unfenced > 0) await new Promise((r) => setTimeout(r, unfenced));
    let safetyBackup: string | undefined;
    if (inPlace) {
      // In place there is no previous database to keep, so the current data
      // is backed up first, once writes have stopped. It is a regular backup:
      // listed, and restorable like any other.
      // Part of the restore, not of the request that started it: the pools
      // refuse a write request or a job a connection while the lock is held,
      // and the backup reads its settings through them.
      const backup = await outsideWriteRequest(() =>
        runOutsideAbortScope(() => backUp(true, true))
      );
      if (!backup.success || !backup.fileName) {
        throw new Error(
          `Backing up the current data before restoring in place failed, so nothing was changed: ${backup.error ?? 'no backup was written'}`
        );
      }
      safetyBackup = backup.fileName;
      log('info', `Backed up the current data as ${safetyBackup}.`);
    }
    // Out of the restore- prefix before the database is replaced: if this
    // process dies before the uploads are moved, a later restore's cleanup
    // must not delete the uploads of a database already restored.
    const promoted = path.join(uploadsStagingRoot(), `restored-${stamp}`);
    await fsp.rename(uploadsStaging, promoted);
    uploadsStaging = promoted;
    // The restored database carries this from its first moment live, so
    // every instance keeps writes, jobs and backups paused until the uploads
    // are in and the data is upgraded, even once the lock is gone.
    const generation = randomBytes(8).toString('hex');
    const committedComment = unfinishedRestoreComment(
      generation,
      path.basename(promoted)
    );
    endRestoreMark = markRestoreRunning();
    let upgradeError: unknown;
    if (inPlace) {
      log('warn', `Restoring the backup into ${dbName} in place...`);
      // One transaction: a failure rolls back to the data as it was.
      const {
        rows: [{ pid: lockPid }],
      } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const statements = inPlaceStatements(
        client,
        dbName,
        blockersQuery!,
        lockPid,
        committedComment
      );
      try {
        await loadDump(dumpPath, dbName, roles, statements);
      } catch (error) {
        // psql can fail after the server committed (the connection lost
        // before the acknowledgment), and then the uploads must follow.
        const committed = await carriesComment(
          dbName,
          statements.comment,
          statements.session
        );
        if (committed === false) throw error;
        if (committed === undefined) {
          const kept = uploadsStaging;
          uploadsStaging = undefined;
          throw new Error(
            `Loading the backup failed, and whether the database was replaced could not be checked. If the database comment reads "${statements.comment}", it was: the server then finishes the restore on its own. Otherwise it was not, and the restored uploads in ${kept} can be deleted. The data from before is in ${safetyBackup}.`,
            { cause: error }
          );
        }
        log('warn', 'psql failed after the load was committed:', error);
      }
      log(
        'info',
        `Database restored in place; the data from before is in ${safetyBackup}.`
      );
      // Without the lock another restore may already be loading: neither the
      // upgrade nor the uploads go on here, and whichever instance takes the
      // lock next finishes them, unless another restore replaced the data.
      if (!(await stillHolds(client))) {
        uploadsStaging = undefined;
        throw new Error(
          `The database was restored, but the connection holding the restore lock was lost, so it was not brought to this version and the uploads were not moved. ${FINISHES_ON_ITS_OWN}`
        );
      }
      // The data is replaced either way; a failed upgrade is retried by
      // finishInterruptedRestore, so the uploads still follow the database.
      await upgradeRestoredDatabase(dbName).catch((error: unknown) => {
        upgradeError = error;
        log('error', 'Upgrading the database restored in place failed:', error);
      });
    } else {
      // The unfinished mark goes live with the database.
      await client.query(
        `COMMENT ON DATABASE ${client.escapeIdentifier(stagingDb!)} IS ${client.escapeLiteral(committedComment)}`
      );
      log('warn', `Swapping the restored database in as ${dbName}...`);
      try {
        await swapDatabases(client, dbName, stagingDb!, retiredDb!);
      } catch (error) {
        // The renames can commit although the acknowledgment never came,
        // and then the uploads must follow.
        const swapped = await carriesComment(dbName, committedComment);
        if (swapped === false) throw error;
        if (swapped === undefined) {
          const kept = uploadsStaging;
          uploadsStaging = undefined;
          throw new Error(
            `Swapping in the restored database failed, and whether it was swapped in could not be checked. If the database comment reads "${committedComment}", it was: the server then finishes the restore on its own. Otherwise it was not, and the restored uploads in ${kept} can be deleted.`,
            { cause: error }
          );
        }
        log('warn', 'The swap failed after it was committed:', error);
      }
      stagingDb = undefined;
      log(
        'info',
        `Database replaced; the previous one is kept as ${retiredDb}.`
      );
    }
    const staged = uploadsStaging;
    // Past the database change, a failure leaves the staged uploads for
    // finishInterruptedRestore instead of removing them.
    uploadsStaging = undefined;
    const retiredUploads = path.join(
      uploadsStagingRoot(),
      `pre-restore-${stamp}`
    );
    try {
      // Clients this instance pooled were ended with the old database's
      // sessions, or (in place) still hold plans of the replaced tables.
      await resetPool();
    } catch (error) {
      throw new Error(
        `The database was restored, but resetting the connection pools failed, so the uploads were not moved. ${FINISHES_ON_ITS_OWN}`,
        { cause: error }
      );
    }
    // The restore lock is a session lock: once its connection is gone another
    // instance may start a restore, so the uploads move only under the lock.
    if (!(await stillHolds(client))) {
      throw new Error(
        `The database was restored, but the connection holding the restore lock was lost, so the uploads were not moved. ${FINISHES_ON_ITS_OWN}`
      );
    }
    try {
      await swapUploads(staged, retiredUploads, () => stillHolds(client));
    } catch (error) {
      throw new Error(
        `The database was restored, but moving the uploads failed (${describeError(error)}). The restored uploads are in ${staged}, the previous ones in ${retiredUploads}. ${FINISHES_ON_ITS_OWN}`,
        { cause: error }
      );
    }
    log(
      'info',
      `Uploads replaced; the previous ones are kept in ${retiredUploads}.`
    );
    if (upgradeError) {
      return {
        success: false,
        error: `The backup was restored, but bringing it to this version failed: ${describeError(upgradeError)}. Changes stay refused until it succeeds; the server tries again on its own and when it starts. The data from before the restore is in the backup ${safetyBackup}.`,
      };
    }
    await client
      .query(
        `COMMENT ON DATABASE ${client.escapeIdentifier(dbName)} IS ${client.escapeLiteral(restoreGenerationComment(generation))}`
      )
      .catch((error: unknown) =>
        log(
          'warn',
          'Could not clear the unfinished mark; the server clears it on its own:',
          error
        )
      );
    return { success: true };
  } catch (error) {
    log('error', 'Restore failed:', error);
    if (stagingDb) {
      const name = stagingDb;
      await client
        .query(
          `DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`
        )
        .catch((cleanupError) =>
          log('error', `Failed to drop staging database ${name}:`, cleanupError)
        );
    }
    if (uploadsStaging) {
      await fsp
        .rm(uploadsStaging, { recursive: true, force: true })
        .catch((cleanupError) =>
          log('error', `Failed to remove ${uploadsStaging}:`, cleanupError)
        );
    }
    return { success: false, error: describeError(error) };
  } finally {
    endRestoreMark?.();
    if (tempRestoreDir) {
      await fsp
        .rm(tempRestoreDir, { recursive: true, force: true })
        .catch((cleanupError) =>
          log('error', `Failed to remove ${tempRestoreDir}:`, cleanupError)
        );
    }
  }
}

export { performBackup, finishInterruptedRestore };
export { applyRetentionPolicy };
export {
  performRestore,
  RestoreInProgressError,
  skipStatementsThisInstallCannotRun,
};
export { ensureBackupDirectory };
export {
  assertOnlyFilesAndDirectories,
  loadDump,
  psqlKnowsRestrict,
  swapUploads,
};
export { executeCommand };
export { BACKUP_DIR };
export { UPLOADS_BASE_DIR };
export { BACKUP_FILE_PATTERN };
export { BACKUP_TEMP_DIR };
export { STALE_WORK_DIR_AGE_MS };
export { listBackups };
export type { BackupFileStats };
export default {
  performBackup,
  applyRetentionPolicy,
  performRestore,
  ensureBackupDirectory,
  executeCommand,
  BACKUP_DIR,
  UPLOADS_BASE_DIR,
  BACKUP_FILE_PATTERN,
  listBackups,
};
