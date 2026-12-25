import { getClient } from '../db/poolManager.js';
import type { DatabaseClient } from '../db/clientScope.js';

// Only the library item's owner sees the family list in a deletion preview.
// Read it through the same RLS-scoped client as the owner's other references.
export async function getDeletionImpactFamilyUsers(
  client: DatabaseClient,
  userId: string,
  ownerId: string | null | undefined
): Promise<string[]> {
  if (ownerId !== userId) return [];
  const { rows } = await client.query<{ family_user_id: string }>(
    `SELECT family_user_id FROM family_access
     WHERE owner_user_id = $1
       AND is_active = TRUE
       AND (access_end_date IS NULL OR access_end_date > NOW())
       AND (access_permissions->>'can_manage_diary')::boolean = TRUE`,
    [userId]
  );
  return rows.map((row) => row.family_user_id);
}

async function checkFamilyAccessPermission(
  familyUserId: string,
  ownerUserId: string,
  requiredPermissions: string | string[]
) {
  const client = await getClient(familyUserId); // User-specific operation
  try {
    // Ensure requiredPermissions is an array
    const permissionsArray = Array.isArray(requiredPermissions)
      ? requiredPermissions
      : [requiredPermissions];
    // Construct the WHERE clause for permissions dynamically
    const permissionChecks = permissionsArray
      .map((_, index) => `(access_permissions->>$${3 + index})::boolean = TRUE`)
      .join(' OR ');
    const result = await client.query(
      `SELECT 1
       FROM family_access
       WHERE family_user_id = $1
         AND owner_user_id = $2
         AND is_active = TRUE
         AND (access_end_date IS NULL OR access_end_date > NOW())
         AND (${permissionChecks})`,
      [familyUserId, ownerUserId, ...permissionsArray]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
async function checkCopyPermissions(familyUserId: string, ownerUserId: string) {
  const client = await getClient(familyUserId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT 1
       FROM family_access
       WHERE family_user_id = $1
         AND owner_user_id = $2
         AND is_active = TRUE
         AND (access_end_date IS NULL OR access_end_date > NOW())
         AND (
           (access_permissions->>'can_manage_diary')::boolean = TRUE
           AND
           ((access_permissions->>'can_view_food_library')::boolean = TRUE OR (access_permissions->>'food_list')::boolean = TRUE)
         )`,
      [familyUserId, ownerUserId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFamilyAccessEntriesByOwner(ownerUserId: string) {
  const client = await getClient(ownerUserId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT fa.id, fa.owner_user_id, fa.family_user_id, fa.family_email, fa.access_permissions,
              fa.access_start_date, fa.access_end_date, fa.is_active, fa.status,
              p_owner.full_name AS owner_full_name, p_family.full_name AS family_full_name
       FROM family_access fa
       LEFT JOIN profiles p_owner ON fa.owner_user_id = p_owner.id
       LEFT JOIN public."user" u ON u.id = fa.owner_user_id
       LEFT JOIN profiles p_family ON fa.family_user_id = p_family.id
       WHERE fa.owner_user_id = $1
       ORDER BY fa.created_at DESC`,
      [ownerUserId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFamilyAccessEntriesByUserId(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT fa.id, fa.owner_user_id, fa.family_user_id, fa.family_email, fa.access_permissions,
              fa.access_start_date, fa.access_end_date, fa.is_active, fa.status,
              p_owner.full_name AS owner_full_name, p_family.full_name AS family_full_name,
              u.email as owner_email
       FROM family_access fa
       LEFT JOIN profiles p_owner ON fa.owner_user_id = p_owner.id
       LEFT JOIN public."user" u ON u.id = fa.owner_user_id
       LEFT JOIN profiles p_family ON fa.family_user_id = p_family.id
       WHERE fa.owner_user_id = $1 OR fa.family_user_id = $1
       ORDER BY fa.created_at DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function createFamilyAccessEntry(
  ownerUserId: string,
  familyUserId: string,
  familyEmail: string,
  accessPermissions: Permissions,
  accessEndDate: string | null,
  status: string
) {
  const client = await getClient(ownerUserId); // User-specific operation
  try {
    const result = await client.query(
      `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions, access_end_date, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6, 'pending'), now(), now()) RETURNING *`,
      [
        ownerUserId,
        familyUserId,
        familyEmail,
        accessPermissions,
        accessEndDate,
        status,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function updateFamilyAccessEntry(
  id: string,
  ownerUserId: string,
  accessPermissions: Permissions,
  accessEndDate: string | null,
  isActive: boolean,
  status: string
) {
  const client = await getClient(ownerUserId); // User-specific operation
  try {
    const result = await client.query(
      `UPDATE family_access SET
        access_permissions = COALESCE($1, access_permissions),
        access_end_date = COALESCE($2, access_end_date),
        is_active = COALESCE($3, is_active),
        status = COALESCE($4, status),
        updated_at = now()
      WHERE id = $5 AND owner_user_id = $6
      RETURNING *`,
      [accessPermissions, accessEndDate, isActive, status, id, ownerUserId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteFamilyAccessEntry(id: string, ownerUserId: string) {
  const client = await getClient(ownerUserId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM family_access WHERE id = $1 AND owner_user_id = $2 RETURNING id',
      [id, ownerUserId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
export { checkFamilyAccessPermission };
export { checkCopyPermissions };
export { getFamilyAccessEntriesByOwner };
export { getFamilyAccessEntriesByUserId };
export { createFamilyAccessEntry };
export { updateFamilyAccessEntry };
export { deleteFamilyAccessEntry };
export default {
  checkFamilyAccessPermission,
  checkCopyPermissions,
  getFamilyAccessEntriesByOwner,
  getFamilyAccessEntriesByUserId,
  createFamilyAccessEntry,
  updateFamilyAccessEntry,
  deleteFamilyAccessEntry,
};
