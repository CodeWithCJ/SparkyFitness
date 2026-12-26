import { z } from 'zod';

export const ACCOUNT_PASSWORD_MIN_LENGTH = 8;
export const ACCOUNT_PASSWORD_MAX_LENGTH = 72;
export const RECOVERY_WAIT_DAYS = [3, 7, 14] as const;
export const DEFAULT_RECOVERY_WAIT_DAYS = 7;
export const ACCOUNT_INVITE_DAYS = 7;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const name = z.string().trim().min(1).max(100);
const password = z
  .string()
  .min(ACCOUNT_PASSWORD_MIN_LENGTH)
  .max(ACCOUNT_PASSWORD_MAX_LENGTH);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const createAccountInviteRequestSchema = z.object({
  email,
  currentPassword: z.string().optional(),
});

export const accountInviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  email_sent: z.boolean(),
  created_at: z.string(),
  expires_at: z.string(),
});

export const createAccountInviteResponseSchema = z.object({
  invite: accountInviteSchema,
  /** Only when the server could not email it. */
  link: z.string().nullable(),
});

export const acceptAccountInviteRequestSchema = z.object({
  token: z.string().min(20).max(200),
  name,
  password,
});

export const createChildAccountRequestSchema = z.object({
  name,
  email,
  password,
  date_of_birth: day,
  timezone: z.string().max(100).optional(),
  enable_fasting: z.boolean().default(false),
  enable_ai_coaches: z.boolean().default(false),
});

export const accountEmailRequestSchema = z.object({ email });

export const updateChildDateOfBirthRequestSchema = z.object({
  date_of_birth: day,
});

export const setChildPasswordRequestSchema = z.object({
  password,
  currentPassword: z.string().optional(),
});

export const childShareSchema = z.object({
  id: z.string(),
  email: z.string(),
  full_name: z.string().nullable(),
  access_permissions: z.record(z.string(), z.boolean()),
  access_end_date: z.string().nullable(),
  is_active: z.boolean(),
  status: z.string(),
});

export const childParentSchema = z.object({
  id: z.string(),
  email: z.string(),
  full_name: z.string().nullable(),
  status: z.enum(['pending', 'accepted', 'active']),
});

export const childAccountSchema = z.object({
  child_user_id: z.string(),
  full_name: z.string().nullable(),
  email: z.string(),
  date_of_birth: z.string().nullable(),
  ends_at: z.string(),
  dob_editable_until: z.string(),
  parents: z.array(childParentSchema),
  shares: z.array(childShareSchema),
});

export const childAccountsResponseSchema = z.object({
  enabled: z.boolean(),
  /** The signed-in account is itself a child account. */
  isChild: z.boolean(),
  /** Whether this account may ask someone to be its parent. */
  canRequestParent: z.boolean(),
  /** The signed-in account's own parents and pending parent requests. */
  myParents: z.array(childParentSchema),
  children: z.array(childAccountSchema),
});

export const accountRequestsResponseSchema = z.object({
  shares: z.array(
    z.object({
      id: z.string(),
      from_name: z.string().nullable(),
      from_email: z.string(),
      access_permissions: z.record(z.string(), z.boolean()),
      access_end_date: z.string().nullable(),
    })
  ),
  parentRequests: z.array(
    z.object({
      id: z.string(),
      child_name: z.string().nullable(),
      child_email: z.string(),
    })
  ),
  recoveryContactRequests: z.array(
    z.object({
      user_id: z.string(),
      name: z.string().nullable(),
      email: z.string(),
      wait_days: z.number(),
    })
  ),
  /** Resets someone started on this account that can still be cancelled. */
  recoveryRequests: z.array(
    z.object({
      id: z.string(),
      contact_name: z.string().nullable(),
      contact_email: z.string(),
      available_at: z.string(),
    })
  ),
});

export const generateRecoveryCodesRequestSchema = z.object({
  currentPassword: z.string().optional(),
});

const recoveryWaitDays = z.union([z.literal(3), z.literal(7), z.literal(14)]);

export const addRecoveryContactRequestSchema = z.object({
  email,
  wait_days: recoveryWaitDays,
  currentPassword: z.string().optional(),
});

export const updateRecoveryContactRequestSchema = z.object({
  wait_days: recoveryWaitDays,
  currentPassword: z.string().optional(),
});

export const recoveryStatusResponseSchema = z.object({
  codesRemaining: z.number(),
  contacts: z.array(
    z.object({
      id: z.string(),
      email: z.string(),
      wait_days: z.number(),
      status: z.enum(['pending', 'accepted', 'active']),
    })
  ),
  /** People who chose the signed-in account as their trusted contact. */
  trustedBy: z.array(
    z.object({
      user_id: z.string(),
      name: z.string().nullable(),
      email: z.string(),
      wait_days: z.number(),
      request: z
        .object({ id: z.string(), available_at: z.string() })
        .nullable(),
    })
  ),
});

export const recoverWithCodeRequestSchema = z.object({
  email,
  code: z.string().trim().min(8).max(40),
});

export const accountHistoryResponseSchema = z.object({
  events: z.array(
    z.object({
      id: z.string(),
      event_type: z.string(),
      actor_name: z.string().nullable(),
      actor_email: z.string().nullable(),
      details: z.record(z.string(), z.unknown()),
      created_at: z.string(),
    })
  ),
});

export type AccountInvite = z.infer<typeof accountInviteSchema>;
export type CreateAccountInviteRequest = z.input<
  typeof createAccountInviteRequestSchema
>;
export type CreateAccountInviteResponse = z.infer<
  typeof createAccountInviteResponseSchema
>;
export type AcceptAccountInviteRequest = z.input<
  typeof acceptAccountInviteRequestSchema
>;
export type CreateChildAccountRequest = z.input<
  typeof createChildAccountRequestSchema
>;
export type ChildAccount = z.infer<typeof childAccountSchema>;
export type ChildParent = z.infer<typeof childParentSchema>;
export type ChildShare = z.infer<typeof childShareSchema>;
export type ChildAccountsResponse = z.infer<typeof childAccountsResponseSchema>;
export type AccountRequestsResponse = z.infer<
  typeof accountRequestsResponseSchema
>;
export type RecoveryStatusResponse = z.infer<
  typeof recoveryStatusResponseSchema
>;
export type AccountHistoryResponse = z.infer<
  typeof accountHistoryResponseSchema
>;
