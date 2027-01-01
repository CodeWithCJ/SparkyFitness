import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CatalogBulkImportStatus,
  CatalogStatusResponse,
} from '@workspace/shared';
import type { PoolClient } from 'pg';
import { getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { isShuttingDown, shutdownSignal } from '../utils/shutdownHooks.js';
import { isInternalError } from '../utils/errors.js';
import {
  beginBulkImport,
  bulkImportLockKey,
  failAbandonedBulkImports,
  readBulkImport,
} from './bulkImports.js';
import {
  countCatalogVersionItems,
  deleteCatalogSource,
  getCatalogSource,
  getCatalogSourceWithCount,
  insertCatalogItems,
  pruneCatalogVersions,
  publishStagedCatalogItems,
  upsertCatalogRelease,
} from '../models/foodCatalogRepository.js';
import type {
  CatalogItemInput,
  CatalogReleasePatch,
  FoodCatalogSourceRow,
} from '../models/foodCatalogRepository.js';

/**
 * The lifecycle every mass-imported food catalog shares (#3478): the admin
 * import job, its status, and the catalog delete. A source (BLS, Fineli)
 * only says how to read its archive; see openRelease.
 *
 * The catalog is instance-wide, so the advisory lock is scoped to
 * 'shared-catalog' per source and two admins cannot import concurrently. A
 * re-import switches the catalog to the new release in one final transaction:
 * the foods are first written under a staging key no source row points at
 * (invisible to searches), and the final transaction swaps them in, switches
 * the source row and records the import's completion together. A failed,
 * truncated or interrupted import, of a new or of an unchanged version label
 * alike, therefore leaves the live release as it was.
 */

/** One import per catalog, not per admin: the lock is scoped, not per user. */
const LOCK_SCOPE = 'shared-catalog';
/**
 * Release key the foods of a running import are staged under. No source row
 * has it as its version (a parsed version never starts like this), so staged
 * rows are invisible until the final transaction renames them to the release.
 */
const STAGING_PREFIX = 'staging: ';
function stagingKey(version: string): string {
  return `${STAGING_PREFIX}${version}`;
}
const BATCH_SIZE = 100;
/**
 * Deliberate pause after each inserted batch (ms). Yielding to the event loop
 * between batches lowers the allocation rate, so V8 grows its young
 * generation less (smaller RSS ballooning) and gets idle windows to collect
 * garbage. Costs a few seconds over the whole import.
 */
const IMPORT_PACE_MS = 50;

/** One release as a source read it from its archive. */
export interface CatalogRelease {
  version: string;
  languages: string[];
  nutrientDictionary: Record<
    string,
    { names: Record<string, string>; unit?: string }
  >;
  /** standard nutrient field -> source code */
  columnMapping: Record<string, string>;
  /** Credit for this release, stored with it. */
  attribution: string;
  /** One entry per food row of the archive; null for a row without a name. */
  foods: AsyncIterable<CatalogItemInput | null>;
}

export interface CatalogImportConfig {
  sourceKey: string;
  /** Name of the source row and of the global provider it may create. */
  displayName: string;
  /** Short name used in messages and logs. */
  label: string;
  license: string;
  noFoodsMessage: string;
  /**
   * Reads the staged archive. Throws with a message for the administrator
   * when it is not this source's release; extracted files may be written next
   * to the archive, whose directory is removed after the import.
   */
  openRelease: (zipFilePath: string) => Promise<CatalogRelease>;
  /**
   * Only for sources the server may download itself. `toFile` may write more
   * files next to the destination when a release is not a single file.
   */
  download?: {
    toFile: (
      url: string,
      destinationPath: string,
      signal?: AbortSignal
    ) => Promise<void>;
    redactUrl: (url: string) => string;
  };
}

export type CatalogArchiveSource = { zip: Buffer } | { url: string };

export interface CatalogImportOptions {
  /**
   * Internal cap on the parsed rows (tests use it). A truncated import never
   * goes live: the final release switch is skipped entirely, so the catalog
   * stays on its previous release (or empty). It is not part of the public
   * route contract — the admin routes never pass it.
   */
  maxFoods?: number;
}

export function createCatalogImporter(config: CatalogImportConfig) {
  const { displayName, label } = config;
  const SOURCE_KEY = config.sourceKey;
  const KIND = config.sourceKey;

  function idleStatus(userId: string): CatalogBulkImportStatus {
    return {
      userId,
      isRunning: false,
      status: 'idle',
      progress: 0,
      total: 0,
      processed: 0,
      imported: 0,
      updated: 0,
    };
  }

  async function getImportStatus(
    userId: string
  ): Promise<CatalogBulkImportStatus> {
    return (
      (await readBulkImport<CatalogBulkImportStatus>(KIND, userId, {
        lockScope: LOCK_SCOPE,
      })) ?? idleStatus(userId)
    );
  }

  type UpdateStatus = (
    patch: Partial<CatalogBulkImportStatus>
  ) => Promise<void>;

  interface ImportOutcome {
    foodCount: number;
    version: string;
  }

  async function executeImport(
    userId: string,
    zipFilePath: string,
    sourceUrl: string | null,
    options: CatalogImportOptions,
    updateStatus: UpdateStatus,
    client: PoolClient
  ): Promise<ImportOutcome> {
    const release = await config.openRelease(zipFilePath);
    const { version, languages, nutrientDictionary, columnMapping } = release;

    // The catalog row must exist before any item references it (FK).
    const existingSource = await getCatalogSource(client, SOURCE_KEY);
    if (!existingSource) {
      // No release is live until the final switch below.
      const initial: CatalogReleasePatch = {
        displayName,
        version: null,
        languages,
        nutrientDictionary,
        columnMapping,
        releaseMeta: {},
      };
      await upsertCatalogRelease(client, SOURCE_KEY, initial);
    }
    // Every food is written under a staging key that no source row points at,
    // so nothing of this import is searchable until the final switch, and the
    // live release (even one with the same version label) stays untouched while
    // it runs and after any failure. Clear leftovers of crashed or truncated
    // imports up front: only the live release is searchable, so every other row
    // is invisible and can go.
    const staging = stagingKey(version);
    const liveVersion = existingSource?.version ?? null;
    await pruneCatalogVersions(
      client,
      SOURCE_KEY,
      liveVersion ? [liveVersion] : []
    );
    // A re-import of the release that is live replaces foods rather than adds
    // them; only the progress counters need to know which are which.
    const replacesLiveRelease = liveVersion === version;

    const maxFoods =
      typeof options.maxFoods === 'number' && options.maxFoods > 0
        ? options.maxFoods
        : null;

    let processed = 0;
    let imported = 0;
    let updated = 0;
    // External ids this import has staged: a duplicated code in the file is
    // skipped (first occurrence wins).
    const seenExternalIds = new Set<string>();
    // Set when the row loop stops early at maxFoods: a truncated import never
    // goes live (the final release switch below is skipped entirely).
    let truncated = false;
    let batch: CatalogItemInput[] = [];

    const flushBatch = async (): Promise<void> => {
      if (batch.length === 0) return;
      if (isShuttingDown()) {
        throw new Error(`${label} import interrupted by server shutdown.`);
      }
      const items = batch;
      batch = [];
      // One INSERT is atomic on its own: a failure leaves no half batch.
      await insertCatalogItems(client, SOURCE_KEY, staging, items);
      const replaced = replacesLiveRelease
        ? await countCatalogVersionItems(
            client,
            SOURCE_KEY,
            version,
            items.map((item) => item.externalId)
          )
        : 0;
      updated += replaced;
      imported += items.length - replaced;
      // The row count of a streamed sheet is only known once the stream ends,
      // so total/progress stay 0 until the final save; the counters count up live.
      await updateStatus({ processed, imported, updated });
      if (IMPORT_PACE_MS > 0) {
        await new Promise((resolve) => setTimeout(resolve, IMPORT_PACE_MS));
      }
    };

    for await (const item of release.foods) {
      processed += 1;
      // A row the source could not use (no name) is counted and skipped. A
      // duplicated code within one file would collide with the primary key on
      // insert (insertCatalogItems appends as-is); the first occurrence wins.
      if (!item || seenExternalIds.has(item.externalId)) continue;
      batch.push(item);
      seenExternalIds.add(item.externalId);
      if (maxFoods !== null && processed >= maxFoods) {
        truncated = true;
        await flushBatch();
        break;
      }
      if (batch.length >= BATCH_SIZE) {
        await flushBatch();
      }
    }
    await flushBatch();

    if (imported + updated === 0) {
      throw new Error(config.noFoodsMessage);
    }

    const foodCount = imported + updated;

    // Final step: one transaction that makes the staged foods the live release
    // (replacing every previous row), switches the source row to the new
    // release with its metadata, and records the import as completed. The
    // completed status is part of the same commit, so an administrator never
    // sees a failure next to a catalog that did go live, and a poll that
    // observes the release also observes its outcome.
    // A truncated import (maxFoods) skips this entirely: its staged rows stay
    // invisible (pruned at the next import start) and the release switch never
    // happens, so a partial import never goes live. Only the first live release
    // enables the global provider row (a catalog source ships disabled — a file import has
    // nothing to search until data goes live); re-imports leave the admin's
    // provider toggle alone.
    if (!truncated) {
      const releaseMeta = {
        releaseId: randomUUID(),
        importedAt: new Date().toISOString(),
        foodCount,
        attribution: release.attribution,
        license: config.license,
        // Never the raw URL: a signed download URL carries its token in the
        // query, and this metadata is stored for every reader of the catalog.
        sourceUrl,
      };
      const sourceInput: CatalogReleasePatch = {
        displayName,
        version,
        languages,
        nutrientDictionary,
        columnMapping,
        releaseMeta,
      };
      await client.query('BEGIN');
      try {
        await upsertCatalogRelease(client, SOURCE_KEY, sourceInput);
        await publishStagedCatalogItems(client, SOURCE_KEY, staging, version);
        // The first live release switches the global provider on; a re-import
        // leaves an existing row (and the admin's toggle) alone but still makes
        // sure one exists, so a catalog whose provider row was removed or
        // retyped is searchable again after the next import.
        await ensureGlobalProvider(client, userId, { activate: !liveVersion });
        await updateStatus({
          isRunning: false,
          status: 'completed',
          progress: 100,
          total: processed,
          processed,
          imported,
          updated,
        });
        await client.query('COMMIT');
      } catch (error) {
        // A failed ROLLBACK must not mask the error that caused it.
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
    } else {
      await updateStatus({
        isRunning: false,
        status: 'completed',
        progress: 100,
        total: processed,
        processed,
        imported,
        updated,
      });
    }

    log(
      'info',
      truncated
        ? `[${label} Bulk Import] Truncated import (maxFoods): parsed ${foodCount} of ${processed} food rows of release ${version}; the live release was left untouched (user ${userId})`
        : `[${label} Bulk Import] Imported ${foodCount} of ${processed} food rows of release ${version} into the catalog (user ${userId}; ${imported} added, ${updated} updated)`
    );
    return { foodCount, version };
  }

  /**
   * Makes sure the source's global provider row exists, and with `activate` (the first
   * live release) turns it on. The row is the canonical global one
   * (`is_public`): a private row a user created for themselves is theirs and
   * stays as it is. Without `activate` an existing row is not touched at all.
   * If the seeded global card is gone (deleted, or changed to another provider
   * type, which search requires to be BLS), it is created again, active, for the
   * importing administrator, so an import never reports success while BLS is not
   * offered anywhere.
   *
   * That insert never takes over an existing row. When no global BLS row exists,
   * a row of the importing administrator that already carries this name is some
   * other provider (or a private one): making it public would show it to every
   * account. The import fails instead, rolling the release back, with a message
   * saying what to do.
   */
  async function ensureGlobalProvider(
    client: PoolClient,
    userId: string,
    options: { activate: boolean }
  ): Promise<void> {
    if (options.activate) {
      const updated = await client.query(
        `UPDATE public.external_data_providers
         SET is_active = TRUE, updated_at = now()
         WHERE provider_type = $1 AND is_public = TRUE`,
        [SOURCE_KEY]
      );
      if ((updated.rowCount ?? 0) > 0) return;
    } else {
      const existing = await client.query(
        `SELECT 1 FROM public.external_data_providers
         WHERE provider_type = $1 AND is_public = TRUE
         LIMIT 1`,
        [SOURCE_KEY]
      );
      if (existing.rows.length > 0) return;
    }
    // The shared row is created with this owner, and a row belongs to its owner
    // for as long as that account exists (deleting the account would take the
    // instance-wide provider with it), so the owner must be an administrator,
    // whatever the caller passed. The access rules say the same: only an admin
    // may create a public provider row.
    const owner = await client.query(
      `SELECT 1 FROM public."user"
       WHERE id = $1 AND role = 'admin'`,
      [userId]
    );
    if (owner.rows.length === 0) {
      throw new Error(
        `The global ${label} provider can only be created for an administrator account. Run the import from the administrator account itself.`
      );
    }
    const inserted = await client.query(
      `INSERT INTO public.external_data_providers
         (user_id, provider_name, provider_type, is_active, is_public,
          created_at, updated_at)
       VALUES ($1, $2, $3, TRUE, TRUE, now(), now())
       ON CONFLICT (user_id, provider_name) DO NOTHING`,
      [userId, displayName, SOURCE_KEY]
    );
    if ((inserted.rowCount ?? 0) === 0) {
      throw new Error(
        `The ${label} provider could not be enabled: a provider named "${displayName}" already exists for this administrator and is not the global ${label} provider. Rename or delete it, or add the global ${label} provider under Admin → Global Data Providers, then import again.`
      );
    }
  }

  /**
   * The error text persisted in the import status. The service's own errors
   * (invalid archive, shutdown) and app errors such as a URL the outbound
   * policy refuses keep their specific message; a database or system error
   * (utils/errors.ts isInternalError: a pg SQLSTATE error or a Node syscall
   * error) is reduced to a generic message — its details (SQL, constraint
   * names, hosts, paths) belong in the server log, not in a status every admin
   * reads. A plain string `code` is not enough to tell: the outbound URL policy
   * error carries one too.
   */
  function statusErrorMessage(error: unknown): string {
    if (isInternalError(error)) {
      log(
        'error',
        `[${label} Bulk Import] Import failed with a database or system error:`,
        error
      );
      return 'The import failed because of a database or system error; see the server log.';
    }
    return error instanceof Error ? error.message : String(error);
  }

  /**
   * Stages the source archive as a file in a fresh temporary directory and
   * returns its path. A URL download streams straight to disk; an uploaded
   * buffer is written out once — so neither is held in memory while the import
   * parses the file. The caller owns the returned directory and must remove it.
   */
  async function stageArchive(source: CatalogArchiveSource): Promise<{
    zipFilePath: string;
    sourceUrl: string | null;
    tempDir: string;
  }> {
    const tempDir = await fs.promises.mkdtemp(
      path.join(os.tmpdir(), `sparky-${SOURCE_KEY}-import-`)
    );
    try {
      const zipFilePath = path.join(tempDir, 'archive.zip');
      if ('zip' in source) {
        await fs.promises.writeFile(zipFilePath, source.zip);
        return { zipFilePath, sourceUrl: null, tempDir };
      }
      // The shutdown signal stops a slow download (up to two minutes) instead
      // of letting it outlive the shutdown deadline; the rejection runs the
      // cleanup below and the job is finished as failed.
      if (!config.download) {
        throw new Error(
          `The ${label} catalog can only be imported from a file.`
        );
      }
      await config.download.toFile(source.url, zipFilePath, shutdownSignal);
      return {
        zipFilePath,
        sourceUrl: config.download.redactUrl(source.url),
        tempDir,
      };
    } catch (error) {
      await fs.promises
        .rm(tempDir, { recursive: true, force: true })
        .catch(() => {});
      throw error;
    }
  }

  /**
   * Starts an import from an uploaded ZIP archive or a URL to download one.
   * Returns null while an import runs on any instance (the lock is shared
   * across admins); otherwise once the import is marked running, with its
   * outcome. The caller tracks the returned promise as background work.
   */
  async function startImport(
    userId: string,
    source: CatalogArchiveSource,
    options: CatalogImportOptions = {}
  ): Promise<{
    done: Promise<CatalogBulkImportStatus>;
    status: CatalogBulkImportStatus;
  } | null> {
    const status: CatalogBulkImportStatus = {
      ...idleStatus(userId),
      isRunning: true,
      status: 'running',
      lastRunAt: new Date().toISOString(),
    };
    const job = await beginBulkImport(KIND, userId, status, {
      lockScope: LOCK_SCOPE,
    });
    if (!job) return null;

    // What the caller is told about the run it was admitted to: a copy taken
    // now, because the job keeps updating its own status object, and the
    // shared status read could by then describe another run.
    const admitted: CatalogBulkImportStatus = { ...status };
    const done = (async () => {
      let tempDir: string | null = null;
      try {
        const staged = await stageArchive(source);
        tempDir = staged.tempDir;
        await executeImport(
          userId,
          staged.zipFilePath,
          staged.sourceUrl,
          options,
          (patch) => job.save(Object.assign(status, patch)),
          job.client
        );
      } catch (error) {
        Object.assign(status, {
          isRunning: false,
          status: 'failed',
          error: statusErrorMessage(error),
        });
        throw error;
      } finally {
        if (tempDir) {
          await fs.promises
            .rm(tempDir, { recursive: true, force: true })
            .catch((error) =>
              log(
                'error',
                `Could not remove the ${label} import temp directory:`,
                error
              )
            );
        }
        await job
          .finish(status)
          .catch((error) =>
            log('error', `Could not save the ${label} import status:`, error)
          );
      }
      return status;
    })();
    return { done, status: admitted };
  }

  /**
   * Runs `work` while holding the shared catalog lock an import holds, on a
   * system client; answers { busy: true } while an import (or another catalog
   * mutation) holds it. If the unlock fails the connection is destroyed rather
   * than returned to the pool, because a pooled connection would keep the
   * session lock and block every later import (same rule as beginBulkImport).
   */
  async function withCatalogLock<T>(
    userId: string | undefined,
    work: (client: PoolClient) => Promise<T>
  ): Promise<T | { busy: true }> {
    const client = await getSystemClient();
    const key = bulkImportLockKey(KIND, userId ?? '', LOCK_SCOPE);
    let destroy = false;
    try {
      let locked: boolean;
      try {
        const { rows }: { rows: { locked: boolean }[] } = await client.query(
          'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
          [key]
        );
        locked = rows[0]?.locked === true;
      } catch (error) {
        // The lock may or may not have been taken: never reuse this session.
        destroy = true;
        throw error;
      }
      if (!locked) {
        return { busy: true };
      }
      try {
        return await work(client);
      } finally {
        await client
          .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
          .catch(() => {
            destroy = true;
          });
      }
    } finally {
      client.release(destroy);
    }
  }

  /** Defensive read of one string field of release_meta (JSONB is typed unknown). */
  function readReleaseMetaString(
    releaseMeta: unknown,
    key: string
  ): string | undefined {
    if (typeof releaseMeta !== 'object' || releaseMeta === null)
      return undefined;
    const value = (releaseMeta as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  }

  /**
   * Identity of the live release as the status shows it and a delete names it:
   * the id stamped at publication (new for every import, also of an unchanged
   * version label). A catalog published before ids existed falls back to its
   * version and import time, which a replacement import changes as well.
   */
  function releaseIdOf(source: FoodCatalogSourceRow): string {
    return (
      readReleaseMetaString(source.release_meta, 'releaseId') ??
      `${source.version ?? ''}@${readReleaseMetaString(source.release_meta, 'importedAt') ?? ''}`
    );
  }

  /**
   * Deletes the catalog (source row; its items go with it via ON DELETE
   * CASCADE) and switches the global provider off, in ONE transaction: a failure
   * of either leaves both as they were, so it can never stay offered with no
   * catalog behind it. The catalog is instance-wide shared reference data, so no
   * per-user rows are involved.
   *
   * `releaseId` is the release the administrator confirmed (from the status).
   * It is compared under the shared catalog lock, so a confirmation that went
   * stale — another administrator imported a replacement meanwhile, or this
   * request is a retry after a lost answer — cannot delete the successor:
   * { changed: true } is answered instead and nothing is touched. It is not
   * needed while no release is live (nothing to mistake), and a catalog that is
   * already gone is answered as deleted, so a retry succeeds.
   *
   * Returns the food count of the release that was live, or { busy: true } while
   * an import holds the shared catalog lock — a delete must never race a running
   * import.
   */
  async function deleteCatalog(
    userId?: string,
    releaseId?: string
  ): Promise<{ deletedCount: number } | { busy: true } | { changed: true }> {
    return withCatalogLock(userId, async (client) => {
      // The lock is ours, so no import is alive: a record still marked running
      // belongs to one that died. Mark it, or it would read as running again
      // while this delete holds the lock.
      await failAbandonedBulkImports(client, KIND);
      const found = await getCatalogSourceWithCount(client, SOURCE_KEY);
      if (
        found?.source.version &&
        (releaseId === undefined || releaseIdOf(found.source) !== releaseId)
      ) {
        return { changed: true as const };
      }
      await client.query('BEGIN');
      try {
        if (found) await deleteCatalogSource(client, SOURCE_KEY);
        // The seeded global provider row lives in public.external_data_providers
        // and survives the catalog delete; deactivate it so it leaves the
        // search source dropdown until the next import (the first live release
        // re-activates it). Only the global row: private rows of users are
        // theirs. Also done when the source row is already gone, so a provider
        // left active without a catalog is still cleaned up.
        await client.query(
          `UPDATE public.external_data_providers
           SET is_active = FALSE, updated_at = now()
           WHERE provider_type = $1 AND is_public = TRUE`,
          [SOURCE_KEY]
        );
        await client.query('COMMIT');
      } catch (error) {
        // A failed ROLLBACK must not mask the error that caused it.
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      }
      return { deletedCount: found?.foodCount ?? 0 };
    });
  }

  /**
   * The status response of the source's admin routes: the import progress plus a
   * summary of the release currently held in the catalog (null when no release
   * is imported), matching shared catalogStatusResponseSchema.
   */
  async function getCatalogStatus(
    userId: string
  ): Promise<CatalogStatusResponse> {
    const importStatus = await getImportStatus(userId);
    const client = await getSystemClient();
    try {
      // One statement: the version, import time and count are one release.
      const found = await getCatalogSourceWithCount(client, SOURCE_KEY);
      const version = found?.source.version;
      if (!found || !version) {
        return { import: importStatus, catalog: null };
      }
      const { source, foodCount } = found;
      const importedAt = readReleaseMetaString(
        source.release_meta,
        'importedAt'
      );
      return {
        import: importStatus,
        catalog: {
          releaseId: releaseIdOf(source),
          version,
          foodCount,
          ...(importedAt ? { importedAt } : {}),
          displayName: source.display_name,
        },
      };
    } finally {
      client.release();
    }
  }

  return {
    getImportStatus,
    getCatalogStatus,
    startImport,
    deleteCatalog,
  };
}

export type CatalogImporter = ReturnType<typeof createCatalogImporter>;
