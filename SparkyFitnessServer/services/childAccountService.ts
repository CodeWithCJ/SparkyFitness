import type { PoolClient } from 'pg';
import type {
  ChildAccountsResponse,
  ChildParent,
  CreateChildAccountRequest,
} from '@workspace/shared';
import {
  eighteenthBirthday,
  isDayString,
  isUnderEighteen,
  isValidTimeZone,
  localDateTimeToUtc,
  todayInZone,
} from '@workspace/shared';
import { auth } from '../auth.js';
import { log } from '../config/logging.js';
import {
  findIdentityByEmail,
  findIdentityById,
  withSystemClient,
  withSystemTransaction,
  type AccountIdentity,
} from '../models/accountRepository.js';
import globalSettingsRepository from '../models/globalSettingsRepository.js';
import rateLimitWindowRepository from '../models/rateLimitWindowRepository.js';
import userRepository from '../models/userRepository.js';
import { httpError } from '../utils/accountSecurity.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import { createAuthUser } from '../utils/createAuthUser.js';
import { recordAccountEvent } from './accountEventService.js';
import {
  refuseAdminEmail,
  requireEmailPasswordLogin,
} from './accountInviteService.js';
import { isSmtpConfigured } from './emailService.js';

export const MAX_PARENTS = 2;
const DOB_CORRECTION_DAYS = 7;

/** What a parent may do in the child's account. */
export const PARENT_PERMISSIONS = {
  can_manage_diary: true,
  can_manage_checkin: true,
  can_manage_medications: true,
  can_manage_symptoms: true,
  can_view_reports: true,
  can_view_food_library: true,
  can_view_exercise_library: true,
};

/** Libraries only, so the child can use family foods but not open the account. */
export const CHILD_PERMISSIONS = {
  can_view_food_library: true,
  can_view_exercise_library: true,
};

export async function childAccountsEnabled(): Promise<boolean> {
  const settings = await globalSettingsRepository.getGlobalSettings();
  return !!settings.enable_child_accounts;
}

async function requireChildAccountsEnabled(): Promise<void> {
  if (!(await childAccountsEnabled())) {
    throw httpError(403, 'Child accounts are turned off on this server.');
  }
}

async function requireAdultParent(
  parent: AccountIdentity | null,
  today: string
): Promise<AccountIdentity> {
  if (
    !parent ||
    parent.is_restricted_child ||
    (parent.date_of_birth && isUnderEighteen(parent.date_of_birth, today))
  ) {
    throw httpError(403, 'Only an adult account can be a parent.');
  }
  return parent;
}

/** The instant the arrangement ends: the start of the 18th birthday. */
function endOfChildhood(dateOfBirth: string, timezone: string): Date {
  return localDateTimeToUtc(
    `${eighteenthBirthday(dateOfBirth)}T00:00:00`,
    timezone
  );
}

function checkChildBirthDate(dateOfBirth: string, today: string): void {
  if (!isDayString(dateOfBirth) || dateOfBirth > today) {
    throw httpError(400, 'Enter a valid date of birth.');
  }
  if (!isUnderEighteen(dateOfBirth, today)) {
    throw httpError(400, 'A child account is for someone under 18.');
  }
}

/**
 * Writes the two access rows between a parent and a child. An ordinary share
 * the parent had already given the child is left as it is.
 */
async function linkFamilyAccess(
  client: PoolClient,
  childId: string,
  parentId: string,
  endsAt: Date,
  isActive: boolean
): Promise<void> {
  await client.query(
    `DELETE FROM family_access
      WHERE owner_user_id = $1 AND (family_user_id = $2
            OR LOWER(family_email) = (SELECT LOWER(email) FROM "user" WHERE id = $2))`,
    [childId, parentId]
  );
  const insert = async (
    owner: string,
    family: string,
    permissions: Record<string, boolean>
  ) => {
    await client.query(
      `INSERT INTO family_access
         (owner_user_id, family_user_id, family_email, access_permissions,
          access_end_date, is_active, status, is_parent_link)
       SELECT $1, $2, u.email, $3, $4, $5, 'active', true
         FROM "user" u WHERE u.id = $2`,
      [owner, family, permissions, endsAt, isActive]
    );
  };
  await insert(childId, parentId, PARENT_PERMISSIONS);
  const existing = await client.query(
    `SELECT 1 FROM family_access
      WHERE owner_user_id = $1 AND family_user_id = $2 AND is_active AND NOT is_parent_link`,
    [parentId, childId]
  );
  if (!existing.rowCount) {
    await insert(parentId, childId, CHILD_PERMISSIONS);
  }
}

/** With email on, parent access waits until the child's address is verified. */
const linksActive = (childEmailVerified: boolean): boolean =>
  !isSmtpConfigured() || childEmailVerified;

export async function activateParentLinks(childUserId: string): Promise<void> {
  await withSystemClient((client) =>
    client.query(
      `UPDATE family_access SET is_active = true, updated_at = now()
        WHERE is_parent_link AND (owner_user_id = $1 OR family_user_id = $1)`,
      [childUserId]
    )
  );
}

export async function createChild(
  parentId: string,
  input: CreateChildAccountRequest
) {
  await requireChildAccountsEnabled();
  await requireEmailPasswordLogin();
  const email = input.email.trim().toLowerCase();
  refuseAdminEmail(email);
  const timezone =
    input.timezone && isValidTimeZone(input.timezone)
      ? input.timezone
      : await loadUserTimezone(parentId);
  const today = todayInZone(timezone);
  const parent = await requireAdultParent(
    await findIdentityById(parentId),
    today
  );
  checkChildBirthDate(input.date_of_birth, today);
  const attempts = await rateLimitWindowRepository.hit(
    `child-create|${parentId}`,
    60 * 60 * 1000
  );
  if (attempts.count > 10) {
    throw httpError(429, 'Too many attempts. Please try again later.');
  }
  if (await findIdentityByEmail(email)) {
    throw httpError(409, 'An account with this email already exists.');
  }

  const created = await createAuthUser({
    email,
    name: input.name,
    password: input.password,
    data: { emailVerified: false },
  });
  const childId = created.user.id;
  const endsAt = endOfChildhood(input.date_of_birth, timezone);
  try {
    await withSystemTransaction(async (client) => {
      await client.query(
        `INSERT INTO child_accounts (child_user_id, ends_at, dob_editable_until, created_by)
         VALUES ($1, $2, now() + make_interval(days => $3), $4)`,
        [childId, endsAt, DOB_CORRECTION_DAYS, parentId]
      );
      await client.query(
        `INSERT INTO child_account_parents
           (child_user_id, parent_user_id, parent_email, status, accepted_at)
         VALUES ($1, $2, $3, 'active', now())`,
        [childId, parentId, parent.email.toLowerCase()]
      );
      await client.query(
        'UPDATE profiles SET date_of_birth = $2, full_name = $3, updated_at = now() WHERE id = $1',
        [childId, input.date_of_birth, input.name]
      );
      const features: Record<string, boolean> = {};
      if (!input.enable_fasting) features.fasting = false;
      if (input.enable_ai_coaches) features.aiCoaches = true;
      await client.query(
        `INSERT INTO user_preferences (user_id, timezone, feature_choices, created_at, updated_at)
         VALUES ($1, $2, $3, now(), now())
         ON CONFLICT (user_id) DO UPDATE
            SET timezone = EXCLUDED.timezone, feature_choices = EXCLUDED.feature_choices`,
        [childId, timezone, { web: features, mobile: features }]
      );
      await linkFamilyAccess(
        client,
        childId,
        parentId,
        endsAt,
        linksActive(false)
      );
    });
  } catch (error) {
    await userRepository.deleteUser(childId);
    throw error;
  }
  await recordAccountEvent(childId, parentId, 'parent_action', {
    action: 'account_created',
  });
  const verificationRequired = isSmtpConfigured();
  if (verificationRequired) {
    try {
      await auth.api.sendVerificationEmail({ body: { email } });
    } catch (error: unknown) {
      log('error', 'Could not send the verification email:', error);
    }
  }
  return { child_user_id: childId, verificationRequired };
}

/** Locks the child row so two requests cannot both take the last parent place. */
async function insertPendingParent(
  client: PoolClient,
  childId: string,
  parentEmail: string,
  parentUserId: string | null
): Promise<void> {
  await client.query(
    'SELECT 1 FROM child_accounts WHERE child_user_id = $1 FOR UPDATE',
    [childId]
  );
  const { rows } = await client.query<{ parent_email: string }>(
    'SELECT LOWER(parent_email) AS parent_email FROM child_account_parents WHERE child_user_id = $1',
    [childId]
  );
  if (rows.some((row) => row.parent_email === parentEmail)) {
    throw httpError(409, 'This parent has already been added.');
  }
  if (rows.length >= MAX_PARENTS) {
    throw httpError(409, 'A child account can have up to two parents.');
  }
  await client.query(
    `INSERT INTO child_account_parents (child_user_id, parent_user_id, parent_email)
     VALUES ($1, $2, $3)`,
    [childId, parentUserId, parentEmail]
  );
}

async function requireActiveParent(childId: string, parentId: string) {
  const child = await withSystemClient(async (client) => {
    const { rows } = await client.query<{
      ends_at: Date;
      dob_editable_until: Date;
    }>(
      `SELECT c.ends_at, c.dob_editable_until FROM child_accounts c
         JOIN child_account_parents p ON p.child_user_id = c.child_user_id
        WHERE c.child_user_id = $1 AND p.parent_user_id = $2
          AND p.status = 'active' AND c.ends_at > now()`,
      [childId, parentId]
    );
    return rows[0];
  });
  if (!child) throw httpError(404, 'Child account not found.');
  return child;
}

/** A parent invites the second parent. */
export async function addParent(
  parentId: string,
  childId: string,
  email: string
): Promise<void> {
  await requireChildAccountsEnabled();
  await requireActiveParent(childId, parentId);
  const target = await findIdentityByEmail(email);
  if (target?.id === childId) {
    throw httpError(400, 'A child cannot be their own parent.');
  }
  await withSystemTransaction((client) =>
    insertPendingParent(client, childId, email, target?.id ?? null)
  );
  await recordAccountEvent(childId, parentId, 'parent_action', {
    action: 'parent_invited',
    email,
  });
}

/**
 * An existing account under 18 asks someone to be its parent. Starting it from
 * the child's own session is what makes it consent.
 */
export async function requestParent(
  childId: string,
  email: string
): Promise<void> {
  await requireChildAccountsEnabled();
  const child = await findIdentityById(childId);
  if (!child) throw httpError(404, 'Account not found.');
  if (child.role === 'admin') {
    throw httpError(400, 'An admin account cannot be a child account.');
  }
  if (!child.date_of_birth) {
    throw httpError(400, 'Add your date of birth to your profile first.');
  }
  const timezone = await loadUserTimezone(childId);
  checkChildBirthDate(child.date_of_birth, todayInZone(timezone));
  if (email === child.email.toLowerCase()) {
    throw httpError(400, 'You cannot be your own parent.');
  }
  const target = await findIdentityByEmail(email);
  const endsAt = endOfChildhood(child.date_of_birth, timezone);
  await withSystemTransaction(async (client) => {
    await client.query(
      `INSERT INTO child_accounts (child_user_id, ends_at, dob_editable_until, created_by)
       VALUES ($1, $2, now() + make_interval(days => $3), $1)
       ON CONFLICT (child_user_id) DO NOTHING`,
      [childId, endsAt, DOB_CORRECTION_DAYS]
    );
    await insertPendingParent(client, childId, email, target?.id ?? null);
  });
}

/** Someone without a verified address only matches requests made for their id. */
const MY_PARENT_REQUEST = `p.status = 'pending'
  AND (p.parent_user_id = me.id
       OR (p.parent_user_id IS NULL AND me.email_verified
           AND LOWER(p.parent_email) = LOWER(me.email)))`;

export async function listParentRequests(userId: string) {
  return withSystemClient(async (client) => {
    const { rows } = await client.query<{
      id: string;
      child_name: string | null;
      child_email: string;
    }>(
      `SELECT p.id, pr.full_name AS child_name, u.email AS child_email
         FROM child_account_parents p
         JOIN child_accounts c ON c.child_user_id = p.child_user_id AND c.ends_at > now()
         JOIN "user" u ON u.id = p.child_user_id
         LEFT JOIN profiles pr ON pr.id = p.child_user_id
         JOIN "user" me ON me.id = $1
        WHERE ${MY_PARENT_REQUEST}`,
      [userId]
    );
    return rows;
  });
}

export async function answerParentRequest(
  userId: string,
  requestId: string,
  accept: boolean
): Promise<void> {
  const me = await findIdentityById(userId);
  if (accept) {
    await requireChildAccountsEnabled();
    await requireAdultParent(me, todayInZone(await loadUserTimezone(userId)));
  }
  const childId = await withSystemTransaction(async (client) => {
    const { rows } = await client.query<{
      child_user_id: string;
      ends_at: Date;
      email_verified: boolean;
      role: string | null;
    }>(
      `SELECT p.child_user_id, c.ends_at, u.email_verified, u.role
         FROM child_account_parents p
         JOIN child_accounts c ON c.child_user_id = p.child_user_id AND c.ends_at > now()
         JOIN "user" u ON u.id = p.child_user_id
         JOIN "user" me ON me.id = $2
        WHERE p.id = $1 AND ${MY_PARENT_REQUEST}
        FOR UPDATE OF p, c`,
      [requestId, userId]
    );
    const request = rows[0];
    if (!request) throw httpError(404, 'Request not found.');
    if (!accept) {
      await client.query('DELETE FROM child_account_parents WHERE id = $1', [
        requestId,
      ]);
      await dropChildWithoutParents(client, request.child_user_id);
      return request.child_user_id;
    }
    if (request.role === 'admin') {
      throw httpError(400, 'An admin account cannot be a child account.');
    }
    await client.query(
      `UPDATE child_account_parents
          SET status = 'active', parent_user_id = $2, accepted_at = now()
        WHERE id = $1`,
      [requestId, userId]
    );
    await linkFamilyAccess(
      client,
      request.child_user_id,
      userId,
      request.ends_at,
      linksActive(request.email_verified)
    );
    // The floor is kept by a trigger from now on; reset one already lowered.
    await client.query(
      "UPDATE user_preferences SET calorie_safety_floor_mode = 'standard' WHERE user_id = $1",
      [request.child_user_id]
    );
    return request.child_user_id;
  });
  await recordAccountEvent(childId, userId, 'parent_action', {
    action: accept ? 'parent_accepted' : 'parent_declined',
  });
}

async function dropChildWithoutParents(
  client: PoolClient,
  childId: string
): Promise<void> {
  await client.query(
    `DELETE FROM child_accounts c WHERE c.child_user_id = $1
       AND NOT EXISTS (SELECT 1 FROM child_account_parents p WHERE p.child_user_id = c.child_user_id)`,
    [childId]
  );
}

/** A parent leaves. When the last one goes it becomes an ordinary account. */
export async function leaveChild(
  parentId: string,
  childId: string
): Promise<void> {
  await withSystemTransaction(async (client) => {
    const { rowCount } = await client.query(
      'DELETE FROM child_account_parents WHERE child_user_id = $1 AND parent_user_id = $2',
      [childId, parentId]
    );
    if (!rowCount) throw httpError(404, 'Child account not found.');
    await client.query(
      `DELETE FROM family_access WHERE is_parent_link
         AND ((owner_user_id = $1 AND family_user_id = $2)
           OR (owner_user_id = $2 AND family_user_id = $1))`,
      [childId, parentId]
    );
    await client.query(
      `DELETE FROM child_accounts c WHERE c.child_user_id = $1
         AND NOT EXISTS (SELECT 1 FROM child_account_parents p
                          WHERE p.child_user_id = c.child_user_id AND p.status = 'active')`,
      [childId]
    );
  });
  await recordAccountEvent(childId, parentId, 'parent_action', {
    action: 'parent_left',
  });
}

/** The child withdraws a request nobody has accepted. */
export async function cancelParentRequest(
  childId: string,
  requestId: string
): Promise<void> {
  await withSystemTransaction(async (client) => {
    const { rowCount } = await client.query(
      `DELETE FROM child_account_parents
        WHERE id = $1 AND child_user_id = $2 AND status = 'pending'`,
      [requestId, childId]
    );
    if (!rowCount) throw httpError(404, 'Request not found.');
    await dropChildWithoutParents(client, childId);
  });
}

/**
 * Corrects a child's date of birth. Freely for the first week; after that it
 * may only bring the end of the arrangement closer.
 */
export async function updateChildDateOfBirth(
  parentId: string,
  childId: string,
  dateOfBirth: string
): Promise<void> {
  const child = await requireActiveParent(childId, parentId);
  const timezone = await loadUserTimezone(childId);
  const today = todayInZone(timezone);
  if (!isDayString(dateOfBirth) || dateOfBirth > today) {
    throw httpError(400, 'Enter a valid date of birth.');
  }
  const adultNow = !isUnderEighteen(dateOfBirth, today);
  const endsAt = adultNow ? new Date() : endOfChildhood(dateOfBirth, timezone);
  if (endsAt > child.ends_at && new Date() > child.dob_editable_until) {
    throw httpError(
      400,
      'After the first week a change cannot extend parent access.'
    );
  }
  await withSystemTransaction(async (client) => {
    await client.query(
      'UPDATE profiles SET date_of_birth = $2, updated_at = now() WHERE id = $1',
      [childId, dateOfBirth]
    );
    await client.query(
      'UPDATE child_accounts SET ends_at = $2 WHERE child_user_id = $1',
      [childId, endsAt]
    );
    await client.query(
      `UPDATE family_access SET access_end_date = $2, updated_at = now()
        WHERE is_parent_link AND (owner_user_id = $1 OR family_user_id = $1)`,
      [childId, endsAt]
    );
    await client.query(
      `UPDATE family_access SET access_end_date = $2, updated_at = now()
        WHERE owner_user_id = $1 AND NOT is_parent_link AND access_end_date > $2`,
      [childId, endsAt]
    );
  });
  await recordAccountEvent(childId, parentId, 'parent_action', {
    action: 'date_of_birth_changed',
  });
}

/** A parent sets a new password for their child and signs the child out. */
export async function setChildPassword(
  parentId: string,
  childId: string,
  password: string
): Promise<void> {
  await requireActiveParent(childId, parentId);
  const link = await withSystemClient(async (client) => {
    const { rowCount } = await client.query(
      `SELECT 1 FROM family_access
        WHERE is_parent_link AND is_active AND owner_user_id = $1 AND family_user_id = $2`,
      [childId, parentId]
    );
    return !!rowCount;
  });
  if (!link) {
    throw httpError(403, 'The child has not verified their email address yet.');
  }
  const context = await auth.$context;
  const hash = await context.password.hash(password);
  if (await context.internalAdapter.findCredentialAccount(childId)) {
    await context.internalAdapter.updatePassword(childId, hash);
  } else {
    await context.internalAdapter.createAccount({
      userId: childId,
      providerId: 'credential',
      accountId: childId,
      password: hash,
    });
  }
  await context.internalAdapter.deleteUserSessions(childId);
  await recordAccountEvent(childId, parentId, 'parent_action', {
    action: 'password_changed',
  });
}

const PARENTS_SQL = `
  SELECT p.id, p.parent_email AS email, pr.full_name, p.status
    FROM child_account_parents p
    LEFT JOIN profiles pr ON pr.id = p.parent_user_id AND p.status = 'active'
   WHERE p.child_user_id = $1
   ORDER BY p.created_at`;

export async function getChildAccounts(
  userId: string
): Promise<ChildAccountsResponse> {
  const me = await findIdentityById(userId);
  const enabled = await childAccountsEnabled();
  return withSystemClient(async (client) => {
    const mine = await client.query<ChildParent>(PARENTS_SQL, [userId]);
    const { rows } = await client.query<{
      child_user_id: string;
      full_name: string | null;
      email: string;
      date_of_birth: string | null;
      ends_at: Date;
      dob_editable_until: Date;
    }>(
      `SELECT c.child_user_id, pr.full_name, u.email, pr.date_of_birth,
              c.ends_at, c.dob_editable_until
         FROM child_account_parents p
         JOIN child_accounts c ON c.child_user_id = p.child_user_id AND c.ends_at > now()
         JOIN "user" u ON u.id = c.child_user_id
         LEFT JOIN profiles pr ON pr.id = c.child_user_id
        WHERE p.parent_user_id = $1 AND p.status = 'active'
        ORDER BY pr.full_name`,
      [userId]
    );
    const children = [];
    for (const child of rows) {
      const parents = await client.query<ChildParent>(PARENTS_SQL, [
        child.child_user_id,
      ]);
      const shares = await client.query<{
        id: string;
        email: string;
        full_name: string | null;
        access_permissions: Record<string, boolean>;
        access_end_date: Date | null;
        is_active: boolean;
        status: string;
      }>(
        `SELECT fa.id, fa.family_email AS email,
                CASE WHEN fa.status = 'pending' THEN NULL ELSE pr.full_name END AS full_name,
                fa.access_permissions, fa.access_end_date, fa.is_active, fa.status
           FROM family_access fa
           LEFT JOIN profiles pr ON pr.id = fa.family_user_id
          WHERE fa.owner_user_id = $1 AND NOT fa.is_parent_link
          ORDER BY fa.created_at`,
        [child.child_user_id]
      );
      children.push({
        ...child,
        ends_at: child.ends_at.toISOString(),
        dob_editable_until: child.dob_editable_until.toISOString(),
        parents: parents.rows,
        shares: shares.rows.map((share) => ({
          ...share,
          access_end_date: share.access_end_date?.toISOString() ?? null,
        })),
      });
    }
    return {
      enabled,
      isChild: !!me?.is_restricted_child,
      myParents: mine.rows,
      children,
    };
  });
}
