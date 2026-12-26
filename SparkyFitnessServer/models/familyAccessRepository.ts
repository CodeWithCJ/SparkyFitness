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
       AND access_permissions->'can_manage_diary' = 'true'::jsonb`,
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
async function getFamilyAccessEntriesByUserId(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT fa.id, fa.owner_user_id, fa.family_user_id, fa.family_email, fa.access_permissions,
              fa.access_start_date, fa.access_end_date, fa.is_active, fa.status,
              fa.is_parent_link,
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
export { checkFamilyAccessPermission };
export { checkCopyPermissions };
export { getFamilyAccessEntriesByUserId };
export default {
  checkFamilyAccessPermission,
  checkCopyPermissions,
  getFamilyAccessEntriesByUserId,
};
