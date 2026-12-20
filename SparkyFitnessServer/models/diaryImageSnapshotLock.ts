import type { PoolClient } from 'pg';

/**
 * A food's or saved meal's pictures are copied onto every diary row logged from
 * it (`food_entries.images`, `food_entry_meals.images`). When the server saves
 * its own copy of a self-hosted recipe picture (#4031) it moves the diary rows
 * still holding the old value to that copy, but a diary write still in flight
 * would commit the old value after the move and keep depending on the
 * provider. The two therefore meet on one transaction-scoped advisory lock per
 * food or meal: a diary write holds it shared from before it reads the
 * pictures until it commits, and the save takes it exclusively before it
 * writes, so the save waits for writes already under way and later writes read
 * what the save stored.
 *
 * An advisory lock needs no privilege on the row. `SELECT ... FOR SHARE` would:
 * under RLS it also requires the row's UPDATE policy, so a food or meal someone
 * may only read (public, global or family-shared) would read as missing.
 */
type ImageSnapshotSource = 'food' | 'meal';

function lockKey(source: ImageSnapshotSource, id: string): string {
  return `${source}-images:${id}`;
}

/** Taken by a diary write, inside its transaction, before it reads the pictures. */
export async function holdImageSnapshotSource(
  client: PoolClient,
  source: ImageSnapshotSource,
  id: string
): Promise<void> {
  await client.query(
    'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))',
    [lockKey(source, id)]
  );
}

/** Taken by the picture save, inside its transaction, before it writes. */
export async function lockImageSnapshotSource(
  client: PoolClient,
  source: ImageSnapshotSource,
  id: string
): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    lockKey(source, id),
  ]);
}

/** A copied logged meal whose stored pictures may predate a picture save. */
export interface CopiedMealImages {
  id: string;
  mealTemplateId: string;
  /** The pictures the copy stored, as JSON. */
  images: string;
}

/**
 * For a copy that read a template's pictures in a SERIALIZABLE snapshot (the
 * reviewed family copy): its snapshot can predate a picture save it then
 * commits after, and no lock taken inside that transaction can make the read
 * newer. Run after its COMMIT, on a client in autocommit: under each
 * template's shared lock (so a save in progress finishes first, and a later
 * one sees these rows), a copied row still holding what it stored takes the
 * template's current pictures once the template holds no provider route path,
 * that is, once the save stored its own copy. Best effort; the caller logs a
 * failure.
 */
export async function refreshCopiedMealImages(
  client: PoolClient,
  rows: CopiedMealImages[]
): Promise<void> {
  if (rows.length === 0) return;
  await client.query('BEGIN');
  try {
    const templateIds = [...new Set(rows.map((row) => row.mealTemplateId))];
    for (const templateId of templateIds.sort()) {
      await holdImageSnapshotSource(client, 'meal', templateId);
    }
    await client.query(
      `UPDATE food_entry_meals fem
       SET images = m.images
       FROM unnest($1::uuid[], $2::jsonb[]) AS copied(id, images), meals m
       WHERE fem.id = copied.id
         AND fem.images = copied.images
         AND m.id = fem.meal_template_id
         AND m.images IS DISTINCT FROM copied.images
         AND CASE WHEN jsonb_typeof(m.images) = 'array' THEN NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(m.images) AS picture
           WHERE picture LIKE '/api/v2/food-provider-images/%'
         ) ELSE false END`,
      [rows.map((row) => row.id), rows.map((row) => row.images)]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}
