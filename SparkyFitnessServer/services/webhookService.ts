import crypto from 'crypto';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import {
  assertOutboundUrlShapeAndLiteralAllowed,
  createGuardedFetch,
  OutboundUrlBlockedError,
  PUBLIC_ONLY_AI_NETWORK_POLICY,
} from '../utils/outboundUrlPolicy.js';
import {
  isUserOriginatedSource,
  type CreateWebhookInput,
  type UpdateWebhookInput,
  type UserWebhooks,
  type WebhookEventType,
} from '@workspace/shared';

export type WebhookSource = 'web' | 'mobile' | 'chat' | 'mcp';

const guardedWebhookFetch = createGuardedFetch(PUBLIC_ONLY_AI_NETWORK_POLICY);

/**
 * Validates that a webhook URL uses http(s) and targets a public network address.
 */
export function validateWebhookUrl(rawUrl: string): string {
  try {
    const parsed = assertOutboundUrlShapeAndLiteralAllowed(
      rawUrl,
      PUBLIC_ONLY_AI_NETWORK_POLICY
    );
    return parsed.toString();
  } catch (err) {
    if (err instanceof OutboundUrlBlockedError) {
      throw new Error(
        'Webhook URL cannot target private, loopback, or internal network addresses.',
        { cause: err }
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid Webhook URL: ${msg}`, { cause: err });
  }
}

export function signWebhookPayload(
  payloadJson: string,
  secret: string
): string {
  return `sha256=${crypto
    .createHmac('sha256', secret)
    .update(payloadJson)
    .digest('hex')}`;
}

function sanitizeWebhookRow(row: UserWebhooks): Omit<UserWebhooks, 'secret'> & {
  has_secret: boolean;
} {
  const { secret, ...rest } = row;
  return {
    ...rest,
    has_secret: Boolean(secret && secret.length > 0),
  };
}

export async function listUserWebhooks(userId: string) {
  const client = await getClient(userId);
  try {
    const res = await client.query(
      'SELECT * FROM public.user_webhooks WHERE user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    return (res.rows as UserWebhooks[]).map(sanitizeWebhookRow);
  } finally {
    client.release();
  }
}

export async function createUserWebhook(
  userId: string,
  input: CreateWebhookInput
) {
  const url = validateWebhookUrl(input.url);
  const client = await getClient(userId);
  try {
    const res = await client.query(
      `INSERT INTO public.user_webhooks (user_id, name, url, secret, events, enabled)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        userId,
        input.name.trim(),
        url,
        input.secret ?? null,
        input.events,
        input.enabled ?? true,
      ]
    );
    return sanitizeWebhookRow(res.rows[0] as UserWebhooks);
  } finally {
    client.release();
  }
}

export async function updateUserWebhook(
  userId: string,
  id: string,
  input: UpdateWebhookInput
) {
  const url = input.url !== undefined ? validateWebhookUrl(input.url) : null;
  const client = await getClient(userId);
  try {
    const res = await client.query(
      `UPDATE public.user_webhooks
       SET name = COALESCE($1, name),
           url = COALESCE($2, url),
           secret = CASE WHEN $3::boolean THEN $4 ELSE secret END,
           events = COALESCE($5, events),
           enabled = COALESCE($6, enabled),
           updated_at = now()
       WHERE id = $7 AND user_id = $8
       RETURNING *`,
      [
        input.name?.trim() ?? null,
        url,
        input.secret !== undefined,
        input.secret ?? null,
        input.events ?? null,
        input.enabled ?? null,
        id,
        userId,
      ]
    );
    return res.rows[0] ? sanitizeWebhookRow(res.rows[0] as UserWebhooks) : null;
  } finally {
    client.release();
  }
}

export async function deleteUserWebhook(
  userId: string,
  id: string
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    const res = await client.query(
      'DELETE FROM public.user_webhooks WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    return (res.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

async function deliverWebhook(
  webhook: UserWebhooks,
  event: string,
  data: Record<string, unknown>,
  source: WebhookSource
): Promise<{ ok: boolean; status: number | null; error: string | null }> {
  const envelope = JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
    user_id: webhook.user_id,
    source,
    data,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'SparkyFitness-Webhooks/1.0',
    'X-SparkyFitness-Event': event,
  };
  if (webhook.secret) {
    headers['X-SparkyFitness-Signature'] = signWebhookPayload(
      envelope,
      webhook.secret
    );
  }

  let status: number | null = null;
  let error: string | null = null;
  let ok = false;

  try {
    const response = await guardedWebhookFetch(webhook.url, {
      method: 'POST',
      headers,
      body: envelope,
      signal: AbortSignal.timeout(5000),
    });
    status = response.status;
    ok = response.ok;
    if (!response.ok) {
      error = `HTTP ${response.status}`;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  try {
    const client = await getSystemClient();
    try {
      await client.query(
        `UPDATE public.user_webhooks
         SET last_triggered_at = now(), last_status = $1, last_error = $2
         WHERE id = $3`,
        [status, error, webhook.id]
      );
    } finally {
      client.release();
    }
  } catch (dbErr) {
    log('warn', 'Failed to record webhook delivery status:', dbErr);
  }

  return { ok, status, error };
}

export async function sendTestWebhook(
  userId: string,
  id: string
): Promise<{
  ok: boolean;
  status: number | null;
  error: string | null;
} | null> {
  const client = await getClient(userId);
  let webhook: UserWebhooks | undefined;
  try {
    const res = await client.query(
      'SELECT * FROM public.user_webhooks WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    webhook = res.rows[0] as UserWebhooks | undefined;
  } finally {
    client.release();
  }
  if (!webhook) return null;
  return deliverWebhook(
    webhook,
    'webhook.test',
    { message: 'Test event from SparkyFitness' },
    'web'
  );
}

export function isUserInitiatedWebhookSource(source: unknown): boolean {
  if (typeof source !== 'string' || !source.trim()) return true;
  return isUserOriginatedSource(source);
}

/**
 * Resolves the webhook envelope `interface` value from an explicit caller
 * interface or the entry's source tag, keeping it separate from sync source.
 */
export function resolveWebhookInterface(
  source?: unknown,
  explicitInterface?: WebhookSource
): WebhookSource {
  if (explicitInterface) return explicitInterface;
  if (typeof source === 'string' && source.trim().toLowerCase() === 'sparky') {
    return 'chat';
  }
  return 'web';
}

/**
 * Fires matching enabled webhooks asynchronously for user-initiated events (#2737).
 * Never throws or blocks the caller's request.
 */
export function emitWebhookEvent(
  userId: string,
  event: WebhookEventType,
  data: Record<string, unknown>,
  source: WebhookSource = 'web'
): void {
  void (async () => {
    try {
      let webhooks: UserWebhooks[] = [];
      const client = await getSystemClient();
      try {
        const res = await client.query(
          `SELECT * FROM public.user_webhooks
           WHERE user_id = $1 AND enabled = true AND $2 = ANY(events)`,
          [userId, event]
        );
        webhooks = res.rows as UserWebhooks[];
      } finally {
        client.release();
      }
      if (webhooks.length === 0) return;
      await Promise.allSettled(
        webhooks.map((wh) => deliverWebhook(wh, event, data, source))
      );
    } catch (err) {
      log('warn', `Failed to emit webhook ${event} for user ${userId}:`, err);
    }
  })();
}
