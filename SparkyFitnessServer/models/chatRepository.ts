import {
  getClient,
  getSystemClient,
  signedInUserIdOr,
} from '../db/poolManager.js';
import {
  withClient,
  withTransaction,
  type TransactionClient,
} from '../db/clientScope.js';
import {
  runReadOnlyWithDeadline,
  type QueryDeadlineOptions,
} from '../db/queryDeadline.js';
import { encrypt, decrypt, ENCRYPTION_KEY } from '../security/encryption.js';
import { log } from '../config/logging.js';
import {
  AiServiceSettings,
  SparkyChatHistory,
  SparkyChatHistoryMutator,
  SPARKY_CHAT_TITLE_MAX_LENGTH,
  type SparkyChatSummary,
} from '@workspace/shared';

async function upsertAiServiceSetting(
  settingData: Partial<AiServiceSettings> & { api_key?: string | null }
) {
  const client = await getClient(settingData.user_id); // User-specific operation
  try {
    let encryptedApiKey = settingData.encrypted_api_key || null;
    let apiKeyIv = settingData.api_key_iv || null;
    let apiKeyTag = settingData.api_key_tag || null;
    if (settingData.api_key) {
      const { encryptedText, iv, tag } = await encrypt(
        settingData.api_key,
        ENCRYPTION_KEY
      );
      encryptedApiKey = encryptedText;
      apiKeyIv = iv;
      apiKeyTag = tag;
    }
    if (settingData.id) {
      // Update existing service
      const result = await client.query(
        `UPDATE ai_service_settings SET
          service_name = COALESCE($1, service_name), service_type = COALESCE($2, service_type), custom_url = $3,
          system_prompt = $4, is_active = $5, model_name = $6,
          encrypted_api_key = COALESCE($7, encrypted_api_key),
          api_key_iv = COALESCE($8, api_key_iv),
          api_key_tag = COALESCE($9, api_key_tag),
          chat_tool_profile = COALESCE($10, chat_tool_profile),
          reasoning_effort = COALESCE($11, reasoning_effort),
          supports_audio_input = COALESCE($12, supports_audio_input),
          request_timeout_seconds = CASE WHEN $13::boolean THEN $14 ELSE request_timeout_seconds END,
          updated_at = now()
        WHERE id = $15 RETURNING *`,
        [
          settingData.service_name,
          settingData.service_type,
          settingData.custom_url,
          settingData.system_prompt,
          settingData.is_active,
          settingData.model_name,
          encryptedApiKey,
          apiKeyIv,
          apiKeyTag,
          settingData.chat_tool_profile ?? null,
          settingData.reasoning_effort ?? null,
          settingData.supports_audio_input,
          settingData.request_timeout_seconds !== undefined,
          settingData.request_timeout_seconds ?? null,
          settingData.id,
        ]
      );
      return result.rows[0];
    } else {
      // Insert new service
      const result = await client.query(
        `INSERT INTO ai_service_settings (
          user_id, service_name, service_type, custom_url, system_prompt,
          is_active, model_name, encrypted_api_key, api_key_iv, api_key_tag,
          chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now(), now()) RETURNING *`,
        [
          settingData.user_id,
          settingData.service_name,
          settingData.service_type,
          settingData.custom_url,
          settingData.system_prompt,
          settingData.is_active,
          settingData.model_name,
          encryptedApiKey,
          apiKeyIv,
          apiKeyTag,
          settingData.chat_tool_profile ?? 'full',
          settingData.reasoning_effort ?? 'medium',
          settingData.supports_audio_input ?? false,
          settingData.request_timeout_seconds ?? null,
        ]
      );
      return result.rows[0];
    }
  } finally {
    client.release();
  }
}
async function getAiServiceSettingForBackend(
  id: string,
  userId: string,
  options?: QueryDeadlineOptions
) {
  const client = await getClient(userId); // User-specific operation
  return runReadOnlyWithDeadline(client, options, async (query) => {
    // Try to get setting (can be user-specific or global)
    const result = await query(
      'SELECT * FROM ai_service_settings WHERE id = $1 AND is_active = TRUE',
      [id]
    );
    const setting = result.rows[0];
    if (!setting) return null;
    let decryptedApiKey = null;
    if (
      setting.encrypted_api_key &&
      setting.api_key_iv &&
      setting.api_key_tag
    ) {
      try {
        decryptedApiKey = await decrypt(
          setting.encrypted_api_key,
          setting.api_key_iv,
          setting.api_key_tag,
          ENCRYPTION_KEY
        );
      } catch (e) {
        log('error', 'Error decrypting API key for AI service setting:', id, e);
      }
    }
    const source = setting.is_public ? 'global' : 'user';
    log(
      'debug',
      `Retrieved AI service setting ${id} (source: ${source}) for user ${userId}`
    );
    return { ...setting, api_key: decryptedApiKey, source };
  });
}
// Decrypt-and-return a single setting WITHOUT the `is_active = TRUE` filter that
// getAiServiceSettingForBackend applies — the connection test must work for an
// inactive service too. The user-scoped client preserves RLS: a user reads only
// their own private rows plus `is_public` global rows, so this serves both the
// per-user and admin/global test contexts without leaking other users' keys.
async function getDecryptedAiServiceSettingById(
  id: string,
  userId: string
): Promise<
  | (Pick<
      AiServiceSettings,
      | 'service_type'
      | 'custom_url'
      | 'model_name'
      | 'reasoning_effort'
      | 'request_timeout_seconds'
      | 'is_public'
    > & { api_key: string | null })
  | null
> {
  const client = await getClient(userId); // User-specific operation (RLS-scoped)
  try {
    const result = await client.query(
      'SELECT * FROM ai_service_settings WHERE id = $1',
      [id]
    );
    const setting = result.rows[0];
    if (!setting) return null;
    let decryptedApiKey = null;
    if (
      setting.encrypted_api_key &&
      setting.api_key_iv &&
      setting.api_key_tag
    ) {
      try {
        decryptedApiKey = await decrypt(
          setting.encrypted_api_key,
          setting.api_key_iv,
          setting.api_key_tag,
          ENCRYPTION_KEY
        );
      } catch (e) {
        log('error', 'Error decrypting API key for AI service setting:', id, e);
      }
    }
    return {
      service_type: setting.service_type,
      api_key: decryptedApiKey,
      custom_url: setting.custom_url,
      model_name: setting.model_name,
      reasoning_effort: setting.reasoning_effort ?? 'medium',
      request_timeout_seconds: setting.request_timeout_seconds ?? null,
      is_public: setting.is_public,
    };
  } finally {
    client.release();
  }
}
async function getAiServiceSettingById(id: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name FROM ai_service_settings WHERE id = $1',
      [id]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function deleteAiServiceSetting(id: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM ai_service_settings WHERE id = $1 RETURNING id',
      [id]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// AI services and the choice between them belong to the signed-in person, so
// after a Profile Switcher switch these three resolve theirs, not the account's.
// The account's own are private to it (RLS), so asking for them would come back
// empty or fall through to the admin's global service.
async function getAiServiceSettingsByUserId(accountUserId: string) {
  const userId = signedInUserIdOr(accountUserId);
  const client = await getClient(userId); // User-specific operation
  try {
    // Get user-specific settings
    const userResult = await client.query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public, system_prompt, user_id, chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds FROM ai_service_settings WHERE is_public = FALSE AND user_id = $1 ORDER BY created_at DESC',
      [userId]
    );
    // Get global settings (admin-created, all authenticated users can read)
    const globalResult = await client.query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public, system_prompt, user_id, chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds FROM ai_service_settings WHERE is_public = TRUE ORDER BY created_at DESC',
      []
    );
    // Combine results: user settings first, then global settings
    const userSettings = userResult.rows.map((row: any) => ({
      ...row,
      is_public: false,
    }));
    const publicSettings = globalResult.rows.map((row: any) => ({
      ...row,
      is_public: true,
    }));
    return [...userSettings, ...publicSettings];
  } finally {
    client.release();
  }
}
async function getActiveAiServiceSetting(
  accountUserId: string,
  options?: QueryDeadlineOptions
) {
  const userId = signedInUserIdOr(accountUserId);
  const client = await getClient(userId); // User-specific operation
  return runReadOnlyWithDeadline(client, options, async (query) => {
    // Priority 0: check if user has active_ai_service_id in user_preferences
    const prefResult = await query(
      'SELECT active_ai_service_id FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    if (prefResult.rows.length > 0 && prefResult.rows[0].active_ai_service_id) {
      const activeId = prefResult.rows[0].active_ai_service_id;
      const settingResult = await query(
        `SELECT ai.id, ai.service_name, ai.service_type, ai.custom_url, ai.is_active, ai.model_name, ai.is_public, ai.system_prompt, ai.user_id, ai.chat_tool_profile, ai.reasoning_effort, ai.supports_audio_input, ai.request_timeout_seconds, u.name as creator_name
         FROM ai_service_settings ai
         LEFT JOIN public."user" u ON ai.user_id = u.id
         WHERE ai.id = $1 AND ai.is_active = TRUE`,
        [activeId]
      );
      if (settingResult.rows.length > 0) {
        const setting = settingResult.rows[0];
        const source = setting.is_public ? 'global' : 'user';
        log(
          'debug',
          `Using preferred AI service setting for user ${userId}: ${setting.id} (source: ${source})`
        );
        return { ...setting, source };
      }
    }

    // Priority 1: User-specific active setting
    const userResult = await query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public, system_prompt, user_id, chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds FROM ai_service_settings WHERE is_active = TRUE AND is_public = FALSE AND user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [userId]
    );
    if (userResult.rows.length > 0) {
      const setting = userResult.rows[0];
      log(
        'debug',
        `Using user-specific AI service setting fallback for user ${userId}: ${setting.id}`
      );
      return { ...setting, source: 'user' };
    }
    // Priority 2: Database global active setting
    const globalResult = await query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public, system_prompt, user_id, chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds FROM ai_service_settings WHERE is_active = TRUE AND is_public = TRUE ORDER BY created_at DESC LIMIT 1',
      []
    );
    if (globalResult.rows.length > 0) {
      const setting = globalResult.rows[0];
      log(
        'debug',
        `Using global database AI service setting fallback for user ${userId}: ${setting.id}`
      );
      return { ...setting, source: 'global' };
    }
    log('debug', `No active AI service setting found for user ${userId}`);
    return null;
  });
}
// Resolves the AI service to use for vision tasks (food-photo, label scan).
// The existing active/default service is the text default; vision falls back to
// it unless the user (or admin, for defaulted users) points vision elsewhere.
// See models/chatRepository getActiveAiServiceSetting for the text counterpart.
async function getActiveVisionAiServiceSetting(accountUserId: string) {
  const userId = signedInUserIdOr(accountUserId);
  let client = await getClient(userId); // User-specific operation
  let isHeld = true;
  try {
    // Read both pointers up front: step 1 needs the vision pointer, and step 3
    // compares active_ai_service_id against the resolved base to tell a
    // genuinely-defaulted user apart from one whose explicit text pick is live.
    const prefResult = await client.query(
      'SELECT active_ai_service_id, active_vision_ai_service_id FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    const prefs = prefResult.rows[0];

    // 1. Explicit per-user vision override (mirrors Priority-0 of the text
    //    resolver) — honored only while the pointed-to service is active.
    if (prefs && prefs.active_vision_ai_service_id) {
      const visionId = prefs.active_vision_ai_service_id;
      const settingResult = await client.query(
        `SELECT ai.id, ai.service_name, ai.service_type, ai.custom_url, ai.is_active, ai.model_name, ai.is_public, ai.system_prompt, ai.user_id, ai.chat_tool_profile, ai.reasoning_effort, ai.supports_audio_input, ai.request_timeout_seconds, u.name as creator_name
         FROM ai_service_settings ai
         LEFT JOIN public."user" u ON ai.user_id = u.id
         WHERE ai.id = $1 AND ai.is_active = TRUE`,
        [visionId]
      );
      if (settingResult.rows.length > 0) {
        const setting = settingResult.rows[0];
        const source = setting.is_public ? 'global' : 'user';
        log(
          'debug',
          `Using preferred vision AI service setting for user ${userId}: ${setting.id} (source: ${source})`
        );
        return { ...setting, source };
      }
    }

    // 2. No usable vision override → the text/default service is the baseline.
    //    It takes its own client, so this one goes back first: holding both
    //    could empty the pool with every request waiting for its second.
    client.release();
    isHeld = false;
    const base = await getActiveAiServiceSetting(userId);
    if (!base) return null;

    // 3. Apply the admin global vision default only to users effectively on the
    //    global default: the base resolved as a global service AND the user's
    //    explicit text pointer did not resolve to it. Keying off whether the
    //    pointer actually resolved (active_ai_service_id === base.id) — rather
    //    than merely whether it is set — means a user whose explicitly-chosen
    //    service was later deactivated (and who has fallen through to the global
    //    default) still gets the configured vision default, while a live explicit
    //    pick is never silently redirected. We read global_settings with the
    //    user-scoped client (the table has no RLS and grants SELECT to the app
    //    role) to avoid the system-client read in globalSettingsRepository that
    //    logs every field.
    if (base.source === 'global' && prefs?.active_ai_service_id !== base.id) {
      client = await getClient(userId);
      isHeld = true;
      const globalResult = await client.query(
        'SELECT default_vision_ai_service_id FROM global_settings WHERE id = 1',
        []
      );
      const defaultVisionId =
        globalResult.rows[0]?.default_vision_ai_service_id;
      if (defaultVisionId) {
        // Enforce is_public in the query so the repository upholds the
        // global-only invariant even though the admin UI only lists globals.
        const visionResult = await client.query(
          'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public, system_prompt, user_id FROM ai_service_settings WHERE id = $1 AND is_active = TRUE AND is_public = TRUE',
          [defaultVisionId]
        );
        if (visionResult.rows.length > 0) {
          const setting = visionResult.rows[0];
          log(
            'debug',
            `Using global vision AI service default for user ${userId}: ${setting.id}`
          );
          return { ...setting, source: 'global' };
        }
      }
    }

    // 4. Otherwise reuse the text service for vision.
    return base;
  } finally {
    if (isHeld) client.release();
  }
}
const deleteLockKey = (userId: string) => `delete-sparky-chats:${userId}`;
// Deletes of a person's chats go one at a time, or two that lock the same
// messages in a different order could wait for each other. Saving a new prompt
// shares this lock (claimChatTurnPrompt).
async function lockDeletes(db: TransactionClient, userId: string) {
  if (db.getTransactionStatus() !== 'T') {
    throw new Error('Chat delete locks require an active transaction');
  }
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    deleteLockKey(userId),
  ]);
}
// Leaves newer chats alone, like clearAllChatHistory.
async function clearOldChatHistory(userId: string) {
  return withTransaction({ targetUserId: userId }, async (db) => {
    await lockDeletes(db, userId);
    await db.query(
      `DELETE FROM sparky_chat_history
       WHERE created_at < NOW() - INTERVAL '7 days'
         AND chat_id IS NULL`
    );
    return true;
  });
}
// Chat history belongs to the signed-in person. A message sent after a Profile
// Switcher switch records the family member's account in
// metadata.account_user_id, so each account's conversation is restored and
// cleared on its own: tools follow the account, and a turn from one account
// must not reach the model as context in another.
const IN_ACCOUNT = "COALESCE(metadata->>'account_user_id', user_id::text) = $2";
// NULL is the original chat, so a caller that names no chat gets only that one.
const IN_CHAT = 'chat_id IS NOT DISTINCT FROM $3::uuid';

// A coach's thread is the rows whose metadata.coach_id is that coach. The
// server sets the marker; the main Sparky thread (coachId null) leaves them
// out, so an older app that knows nothing about coaches never shows them.
// The ID is asked for in lower case, but older rows can hold it in capitals.
async function getChatHistoryByUserId(
  userId: string,
  accountUserId: string = userId,
  coachId: string | null = null,
  chatId: string | null = null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    // Fetch the 50 most recent messages (ORDER BY created_at DESC LIMIT 50)
    // and sort them chronologically (ORDER BY created_at ASC) in the outer query
    // so that the AI context and UI display them in the correct chronological order.
    const result = await client.query(
      `SELECT m.id, m.content, m.message_type, m.created_at, m.parts,
              CASE WHEN checkpoint.turn_id IS NULL THEN m.metadata
                   ELSE COALESCE(m.metadata, '{}'::jsonb) || jsonb_build_object('pendingTurnId', checkpoint.turn_id) END AS metadata
       FROM (
         SELECT * FROM sparky_chat_history WHERE user_id = $1 AND ${IN_ACCOUNT}
           AND ${IN_CHAT}
           AND metadata->>'turnHidden' IS DISTINCT FROM 'true'
           AND COALESCE(lower(metadata->>'coach_id'), '') = $4
         ORDER BY created_at DESC LIMIT 50
       ) m
       LEFT JOIN LATERAL (
         SELECT metadata->>'turnId' AS turn_id, metadata->>'turnState' AS state
         FROM sparky_chat_history
         WHERE user_id = $1 AND ${IN_ACCOUNT} AND ${IN_CHAT} AND message_type = 'user'
           AND metadata->>'continuationOf' = m.id::text
           AND metadata->>'continuationFrom' IS NOT DISTINCT FROM m.metadata->>'turnId'
         ORDER BY created_at DESC LIMIT 1
       ) checkpoint ON m.message_type = 'assistant'
                  AND checkpoint.state IS DISTINCT FROM 'complete'
                  AND checkpoint.state IS DISTINCT FROM 'cancelled'
       ORDER BY m.created_at ASC`,
      [userId, accountUserId, chatId, coachId ?? '']
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getChatHistoryEntryById(id: string, userId: string) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT * FROM sparky_chat_history WHERE id = $1',
      [id]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function getChatHistoryEntryOwnerId(id: string, userId: string) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT user_id FROM sparky_chat_history WHERE id = $1',
      [id]
    );
    return result.rows[0]?.user_id;
  } finally {
    client.release();
  }
}
async function updateChatHistoryEntry(
  id: string,
  userId: string,
  updateData: SparkyChatHistoryMutator
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `UPDATE sparky_chat_history SET
        content = COALESCE($1, content),
        message_type = COALESCE($2, message_type),
        metadata = COALESCE($3, metadata),
        session_id = COALESCE($4, session_id),
        message = COALESCE($5, message),
        response = COALESCE($6, response),
        parts = COALESCE($7, parts)
      WHERE id = $8
        -- Approval state is the server's record of what the person allowed,
        -- so an edit may neither change a row that holds it nor write it.
        AND NOT (COALESCE(parts, '[]'::jsonb) @? '$[*].approval')
        AND NOT (COALESCE($7::jsonb, '[]'::jsonb) @? '$[*].approval')
      RETURNING *`,
      [
        updateData.content,
        updateData.message_type,
        metadataParam(updateData.metadata),
        updateData.session_id,
        updateData.message,
        updateData.response,
        updateData.parts ? JSON.stringify(updateData.parts) : null,
        id,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// The server's own save of a reply continued after an approval. The public
// edit above refuses rows holding approval state, so this one is not exposed to
// any route.
async function saveApprovalContinuation(
  id: string,
  userId: string,
  update: { content: string; parts: unknown[]; metadata?: unknown }
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `UPDATE sparky_chat_history SET
        content = $1,
        parts = $2,
        metadata = COALESCE($3, metadata)
      WHERE id = $4
      RETURNING id`,
      [
        update.content,
        JSON.stringify(update.parts),
        metadataParam(update.metadata),
        id,
      ]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
async function deleteChatHistoryEntry(id: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM sparky_chat_history WHERE id = $1 AND user_id = $2 RETURNING id',
      [id, userId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// Whether messages may be filed under this chat: it is this person's, in this
// account, and not the original, whose messages keep chat_id NULL.
export async function isOwnChat(
  chatId: string,
  userId: string,
  accountUserId: string
): Promise<boolean> {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT 1 FROM sparky_chats
       WHERE id = $1 AND user_id = $2 AND account_user_id = $3 AND NOT is_original`,
      [chatId, userId, accountUserId]
    );
    return result.rows.length > 0;
  } finally {
    client.release();
  }
}
// A prompt whose turn can still save something. A stopped one saves what was
// written so far.
const UNFINISHED_PROMPT = `message_type = 'user' AND metadata->>'turnId' IS NOT NULL
  AND (metadata->>'turnState' IS NULL OR metadata->>'turnState' = 'cancelled')`;

// Taken before deleting `messages`. Waits for an answer being saved
// (completeChatTurn updates its prompt first), so it is deleted too. A later one
// finds its prompt gone. Every path locks the prompt first, or two of them could
// wait for each other.
export async function lockForDelete(
  db: TransactionClient,
  userId: string,
  accountUserId: string,
  chatId: string | null,
  messages = 'TRUE'
) {
  await lockDeletes(db, userId);
  await db.query(
    `SELECT 1 FROM sparky_chat_history
     WHERE user_id = $1 AND ${IN_ACCOUNT} AND ${IN_CHAT} AND ${messages}
       AND ${UNFINISHED_PROMPT}
     FOR UPDATE`,
    [userId, accountUserId, chatId]
  );
}

const accountLockKey = (accountUserId: string) =>
  `delete-sparky-account:${accountUserId}`;
// The same before deleting an account or all its data. Its chats go with it,
// those that other people had in it too.
export async function lockAccountChatsForDelete(
  db: TransactionClient,
  accountUserId: string
) {
  // Nobody may start a first chat in it once its people are listed
  // (createSparkyChat shares this lock).
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    accountLockKey(accountUserId),
  ]);
  // In one order, so two account deletions cannot wait for each other.
  const { rows: owners } = await db.query<{ user_id: string }>(
    `SELECT $1::uuid AS user_id
     UNION SELECT user_id FROM sparky_chats WHERE account_user_id = $1
     ORDER BY user_id`,
    [accountUserId]
  );
  for (const owner of owners) await lockDeletes(db, owner.user_id);
  await db.query(
    `SELECT 1 FROM sparky_chat_history
     WHERE (user_id = $1
            OR chat_id IN (SELECT id FROM sparky_chats WHERE account_user_id = $1))
       AND ${UNFINISHED_PROMPT}
     FOR UPDATE`,
    [accountUserId]
  );
}

// A Stop that came before its prompt (cancelChatTurn). It does not know its
// chat, so it looks like the original's, and must outlast a delayed prompt.
const EARLY_STOP = `message_type = 'user' AND content = '' AND parts = '[]'::jsonb
  AND metadata->>'turnState' = 'cancelled' AND metadata->>'turnHidden' = 'true'
  AND metadata->>'turnDeadline' IS NULL AND created_at > now() - interval '1 day'`;

// Deletes the original chat's messages, and the name it was given so what is
// written there next is titled afresh.
async function deleteOriginalChat(
  userId: string,
  accountUserId: string,
  messages: string
) {
  await withTransaction({ targetUserId: userId }, async (db) => {
    await lockForDelete(db, userId, accountUserId, null, messages);
    await db.query(
      `DELETE FROM sparky_chat_history
       WHERE user_id = $1 AND ${IN_ACCOUNT} AND ${IN_CHAT} AND ${messages}
         AND (${EARLY_STOP}) IS NOT TRUE`,
      [userId, accountUserId, null]
    );
    await db.query(
      `DELETE FROM sparky_chats
       WHERE user_id = $1 AND account_user_id = $2 AND is_original`,
      [userId, accountUserId]
    );
  });
}

// Clears the original chat and the coach threads. Apps that know nothing about
// chats call this, so it leaves the chats they cannot show.
async function clearAllChatHistory(
  userId: string,
  accountUserId: string = userId
) {
  await deleteOriginalChat(userId, accountUserId, 'TRUE');
  return true;
}

// Clears one coach's thread. Coaches speak only in the person's own account.
export async function clearCoachThread(
  userId: string,
  coachId: string
): Promise<void> {
  const thread = `user_id = $1 AND ${IN_ACCOUNT} AND lower(metadata->>'coach_id') = $3`;
  await withTransaction({ targetUserId: userId }, async (db) => {
    // Waits for an answer being saved, as lockForDelete does.
    await lockDeletes(db, userId);
    await db.query(
      `SELECT 1 FROM sparky_chat_history
       WHERE ${thread} AND ${UNFINISHED_PROMPT} FOR UPDATE`,
      [userId, userId, coachId]
    );
    await db.query(`DELETE FROM sparky_chat_history WHERE ${thread}`, [
      userId,
      userId,
      coachId,
    ]);
  });
}

// Leaves out hidden turns and coach threads, which are not chats.
const SHOWN_IN_CHAT = `metadata->>'turnHidden' IS DISTINCT FROM 'true'
  AND metadata->>'coach_id' IS NULL`;

// The person's chats in one account, last used first. Read from the messages,
// so a chat without any is left out.
export async function listSparkyChats(
  userId: string,
  accountUserId: string
): Promise<SparkyChatSummary[]> {
  return withClient({ targetUserId: userId }, async (db) => {
    const { rows } = await db.query<{
      id: string | null;
      title: string | null;
      last_message_at: Date;
    }>(
      `SELECT used.chat_id AS id, used.last_message_at,
              COALESCE(chat.title, LEFT(BTRIM(REGEXP_REPLACE(
                LEFT(REGEXP_REPLACE(opening.content, '^\\s+', ''), 500), '\\s+', ' ', 'g')), $3)) AS title
       FROM (
         SELECT chat_id, MAX(created_at) AS last_message_at
         FROM sparky_chat_history
         WHERE user_id = $1 AND ${IN_ACCOUNT} AND ${SHOWN_IN_CHAT}
         GROUP BY chat_id
       ) used
       LEFT JOIN (
         SELECT DISTINCT ON (chat_id) chat_id, content
         FROM sparky_chat_history
         WHERE user_id = $1 AND ${IN_ACCOUNT} AND ${SHOWN_IN_CHAT}
           AND message_type = 'user' AND content ~ '\\S'
           -- What a message without text is saved as.
           AND content NOT IN ('[Image message]', 'Message sent')
         ORDER BY chat_id, created_at
       ) opening ON opening.chat_id IS NOT DISTINCT FROM used.chat_id
       LEFT JOIN sparky_chats chat
         ON chat.user_id = $1 AND chat.account_user_id = $2::text::uuid
        AND (chat.id = used.chat_id OR (used.chat_id IS NULL AND chat.is_original))
       ORDER BY used.last_message_at DESC`,
      [userId, accountUserId, SPARKY_CHAT_TITLE_MAX_LENGTH]
    );
    return rows.map((row) => ({
      ...row,
      last_message_at: row.last_message_at.toISOString(),
    }));
  });
}

export async function createSparkyChat(
  userId: string,
  accountUserId: string
): Promise<string> {
  return withTransaction({ targetUserId: userId }, async (db) => {
    await db.query(
      'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))',
      [accountLockKey(accountUserId)]
    );
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO sparky_chats (user_id, account_user_id)
       VALUES ($1, $2) RETURNING id`,
      [userId, accountUserId]
    );
    return rows[0].id;
  });
}

// A null chatId is the original chat, which gets its row here. False when the
// chat is not this person's in this account.
export async function renameSparkyChat(
  userId: string,
  accountUserId: string,
  chatId: string | null,
  title: string
): Promise<boolean> {
  return withClient({ targetUserId: userId }, async (db) => {
    const result = chatId
      ? await db.query(
          `UPDATE sparky_chats SET title = $3, updated_at = now()
           WHERE user_id = $1 AND account_user_id = $2 AND id = $4 AND NOT is_original`,
          [userId, accountUserId, title, chatId]
        )
      : await db.query(
          `INSERT INTO sparky_chats (user_id, account_user_id, title, is_original)
           VALUES ($1, $2, $3, TRUE)
           ON CONFLICT (user_id, account_user_id) WHERE is_original
           DO UPDATE SET title = EXCLUDED.title, updated_at = now()`,
          [userId, accountUserId, title]
        );
    return result.rowCount === 1;
  });
}

// Deletes the chat with its messages. A null chatId is the original chat; coach
// threads stay. False when the chat is not this person's in this account.
export async function deleteSparkyChat(
  userId: string,
  accountUserId: string,
  chatId: string | null
): Promise<boolean> {
  if (!chatId) {
    await deleteOriginalChat(
      userId,
      accountUserId,
      "metadata->>'coach_id' IS NULL"
    );
    return true;
  }
  return withTransaction({ targetUserId: userId }, async (db) => {
    await lockForDelete(db, userId, accountUserId, chatId);
    // The messages go with it (ON DELETE CASCADE).
    const result = await db.query(
      `DELETE FROM sparky_chats
       WHERE user_id = $1 AND account_user_id = $2 AND id = $3 AND NOT is_original`,
      [userId, accountUserId, chatId]
    );
    return result.rowCount === 1;
  });
}
// Bound JSON-encoded, so PostgreSQL stores a string as a JSON string instead of
// parsing it into an object that could carry its own account_user_id.
function metadataParam(metadata: unknown): string | null {
  return metadata === undefined || metadata === null
    ? null
    : JSON.stringify(metadata);
}
async function saveChatHistory(
  historyData: Partial<SparkyChatHistory> & {
    messageType?: 'user' | 'assistant';
  }
) {
  const client = await getClient(historyData.user_id); // User-specific operation
  try {
    await client.query(
      `INSERT INTO sparky_chat_history (user_id, content, message_type, metadata, parts, id, chat_id, created_at)
       VALUES ($1, $2, $3, $4, $5, COALESCE($6::uuid, gen_random_uuid()), $7, now())`,
      [
        historyData.user_id,
        historyData.content,
        historyData.messageType,
        metadataParam(historyData.metadata),
        historyData.parts ? JSON.stringify(historyData.parts) : null,
        historyData.id ?? null,
        historyData.chat_id ?? null,
      ]
    );
    return true;
  } finally {
    client.release();
  }
}
// Chat history has no unique constraint on id. Serialize competing claims,
// including requests handled by separate server processes.
async function withTurnLock<T>(
  id: string,
  userId: string,
  action: (client: Awaited<ReturnType<typeof getClient>>) => Promise<T>
) {
  const client = await getClient(userId);
  let discard = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [id]
    );
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
export async function claimChatTurnPrompt(
  id: string,
  userId: string,
  content: string,
  parts: unknown[],
  metadata: object,
  chatId: string | null = null
) {
  return withTurnLock(id, userId, async (client) => {
    // Before waiting below: the delete may remove this claim, and a retried or
    // stopped prompt would then run again.
    const existing = await client.query(
      'SELECT 1 FROM sparky_chat_history WHERE id = $1 AND user_id = $2',
      [id, userId]
    );
    if (existing.rowCount) return false;
    // A delete that is running has already locked the prompts it found. One added
    // now could have its answer saved as the delete reaches it, and the two would
    // wait for each other.
    await client.query(
      'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))',
      [deleteLockKey(userId)]
    );
    const result = await client.query(
      `INSERT INTO sparky_chat_history (id, user_id, content, message_type, metadata, parts, chat_id, created_at)
       SELECT $1, $2, $3, 'user', CASE WHEN $4::jsonb ? 'continuationOf' THEN
         $4::jsonb || jsonb_build_object('continuationFrom', (
           SELECT metadata->>'turnId' FROM sparky_chat_history
           WHERE id = ($4::jsonb->>'continuationOf')::uuid AND user_id = $2
             AND message_type = 'assistant'
             AND metadata->>'account_user_id' IS NOT DISTINCT FROM ($4::jsonb->>'account_user_id')
           LIMIT 1
         )) ELSE $4::jsonb END, $5, $6::uuid, now()
       WHERE NOT EXISTS (SELECT 1 FROM sparky_chat_history WHERE id = $1 AND user_id = $2)`,
      [
        id,
        userId,
        content,
        JSON.stringify(metadata),
        JSON.stringify(parts),
        chatId,
      ]
    );
    return result.rowCount === 1;
  });
}

export async function cancelChatTurn(
  id: string,
  actor: string,
  account: string,
  turnId: string
) {
  await withTurnLock(id, actor, async (client) => {
    const result = await client.query(
      `UPDATE sparky_chat_history SET metadata = metadata || '{"turnState":"cancelled"}'::jsonb
       WHERE id = $1 AND user_id = $2 AND message_type = 'user'
         AND metadata->>'turnState' IS NULL RETURNING id`,
      [id, actor]
    );
    if (result.rowCount) return;
    // Stop may win the race with the original POST. Keep an invisible claim
    // so a delayed or retried POST can never start its producer.
    await client.query(
      `INSERT INTO sparky_chat_history (id, user_id, content, message_type, metadata, parts)
       SELECT $1, $2, '', 'user', $3, '[]'::jsonb
       WHERE NOT EXISTS (SELECT 1 FROM sparky_chat_history WHERE id = $1 AND user_id = $2)`,
      [
        id,
        actor,
        JSON.stringify({
          turnId,
          account_user_id: account,
          turnState: 'cancelled',
          turnHidden: true,
        }),
      ]
    );
  });
}

export async function markChatTurnFailed(
  id: string,
  actor: string,
  errorText: string
) {
  return withTurnLock(id, actor, async (client) => {
    // An acquired approval must publish its tool outcomes with the failure.
    const result = await client.query(
      `UPDATE sparky_chat_history SET metadata = metadata || jsonb_build_object('turnState','failed','turnError',$3::text)
       WHERE id = $1 AND user_id = $2 AND message_type = 'user' AND metadata->>'turnState' IS NULL
         AND metadata->>'approvalClaimed' IS DISTINCT FROM 'true'`,
      [id, actor, errorText]
    );
    return result.rowCount === 1;
  });
}

const APPROVAL_IN_TURN = `answer.message_type = 'assistant' AND answer.user_id = prompt.user_id
  AND answer.id::text = lower(prompt.metadata->>'continuationOf')
  AND answer.metadata->>'turnId' IS NOT DISTINCT FROM prompt.metadata->>'continuationFrom'
  AND answer.metadata->>'account_user_id' IS NOT DISTINCT FROM prompt.metadata->>'account_user_id'
  AND answer.chat_id IS NOT DISTINCT FROM prompt.chat_id
  AND answer.metadata->>'chat_conversation_id' IS NOT DISTINCT FROM prompt.metadata->>'chat_conversation_id'`;

export async function settleFailedApprovalTurn(
  id: string,
  actor: string,
  errorText: string,
  assistant: {
    id: string;
    parts: unknown[];
    /** Saved in place of `parts` when the turn was stopped. */
    stopped?: { content: string; parts: unknown[] };
  }
): Promise<'cancelled' | 'gone' | { error: string } | undefined> {
  return withTurnLock(id, actor, async (client) => {
    const {
      rows: [prompt],
    }: {
      rows: {
        state: string | null;
        error: string | null;
        claimed: boolean | null;
        expired: boolean | null;
      }[];
    } = await client.query(
      `SELECT metadata->>'turnState' AS state, metadata->>'turnError' AS error,
              metadata->>'approvalClaimed' = 'true' AS claimed,
              (metadata->>'turnDeadline')::bigint <= EXTRACT(EPOCH FROM clock_timestamp()) * 1000 AS expired
       FROM sparky_chat_history WHERE id=$1 AND user_id=$2 AND message_type='user'
         AND lower(metadata->>'continuationOf') = $3::uuid::text FOR UPDATE`,
      [id, actor, assistant.id]
    );
    if (!prompt) return undefined;
    if (prompt.state === 'complete') return 'gone';
    if (prompt.state === 'failed') return { error: prompt.error ?? errorText };
    if (!prompt.claimed) {
      if (prompt.state === 'cancelled') return 'cancelled';
      throw new Error('Approval was not claimed by this turn.');
    }
    const error = prompt.expired ? 'The chat request timed out.' : errorText;
    await client.query(
      `UPDATE sparky_chat_history SET metadata = (metadata - 'approvalClaimed') ||
         CASE WHEN metadata->>'turnState' = 'cancelled' THEN '{}'::jsonb
              ELSE jsonb_build_object('turnState','failed','turnError',$3::text) END
       WHERE id=$1 AND user_id=$2 AND message_type='user'`,
      [id, actor, error]
    );
    // The original reply, its metadata and its turn ID stay intact, including
    // after Stop wins while a tool is running. Stop adds what was written since.
    const stopped =
      prompt.state === 'cancelled' ? assistant.stopped : undefined;
    const saved = await client.query(
      `UPDATE sparky_chat_history answer SET parts=$4::jsonb, content=COALESCE(NULLIF($5, ''), answer.content)
       FROM sparky_chat_history prompt
       WHERE prompt.id=$1 AND prompt.user_id=$2 AND prompt.message_type='user'
         AND answer.id=$3 AND ${APPROVAL_IN_TURN}`,
      [
        id,
        actor,
        assistant.id,
        JSON.stringify(stopped?.parts ?? assistant.parts),
        stopped?.content ?? null,
      ]
    );
    if (saved.rowCount !== 1)
      throw new Error('Approval continuation disappeared.');
    return prompt.state === 'cancelled' ? 'cancelled' : { error };
  });
}

// Commit the terminal checkpoint and assistant row together. Cancellation or a
// deadline that won the race must prevent even a late provider completion.
export async function completeChatTurn(
  id: string,
  actor: string,
  answer: {
    id: string;
    content: string;
    parts: unknown[];
    metadata: object;
  },
  continuation: boolean
) {
  return withTurnLock(id, actor, async (client) => {
    const updated = await client.query(
      `UPDATE sparky_chat_history SET metadata = metadata || '{"turnState":"complete"}'::jsonb
       WHERE id = $1 AND user_id = $2 AND message_type = 'user' AND metadata->>'turnState' IS NULL
         AND (metadata->>'turnDeadline' IS NULL OR (metadata->>'turnDeadline')::bigint > EXTRACT(EPOCH FROM clock_timestamp()) * 1000)
       RETURNING chat_id`,
      [id, actor]
    );
    if (!updated.rowCount) return false;
    const args = [
      answer.id,
      actor,
      answer.content,
      JSON.stringify(answer.parts),
      JSON.stringify(answer.metadata),
    ];
    if (continuation) {
      const saved = await client.query(
        `UPDATE sparky_chat_history SET content=$3, parts=$4, metadata=$5
        WHERE id=$1 AND user_id=$2 AND message_type='assistant'`,
        args
      );
      if (!saved.rowCount)
        throw new Error('Approval continuation disappeared.');
    } else {
      await client.query(
        `INSERT INTO sparky_chat_history (id,user_id,content,parts,metadata,chat_id,message_type,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,'assistant',now())`,
        [...args, updated.rows[0].chat_id]
      );
    }
    return true;
  });
}

// Keeps what was written before Stop. The prompt stays cancelled.
export async function saveStoppedAnswer(
  id: string,
  actor: string,
  answer: {
    id: string;
    content: string;
    parts: unknown[];
    metadata: object;
  }
) {
  return withTurnLock(id, actor, async (client) => {
    // Locked first, as in completeChatTurn: a delete may be running. After one,
    // Stop leaves a hidden claim in place of the prompt, which gets no answer.
    const prompt = await client.query(
      `SELECT 1 FROM sparky_chat_history
       WHERE id = $1 AND user_id = $2 AND message_type = 'user'
         AND metadata->>'turnState' = 'cancelled'
         AND metadata->>'turnHidden' IS DISTINCT FROM 'true' FOR UPDATE`,
      [id, actor]
    );
    if (!prompt.rowCount) return false;
    // A tool can hold up the end of a stopped turn, and the next message may be
    // sent by then. This belongs before it.
    await client.query(
      `INSERT INTO sparky_chat_history (id,user_id,content,parts,metadata,chat_id,message_type,created_at)
       SELECT $3,$2,$4,$5,$6,chat_id,'assistant',created_at + interval '1 millisecond'
       FROM sparky_chat_history WHERE id = $1 AND user_id = $2`,
      [
        id,
        actor,
        answer.id,
        answer.content,
        JSON.stringify(answer.parts),
        JSON.stringify(answer.metadata),
      ]
    );
    return true;
  });
}

export async function getChatTurnStatus(
  id: string,
  userId: string,
  timeoutMs: number
): Promise<'pending' | 'gone' | 'cancelled' | { error: string } | undefined> {
  const client = await getClient(userId);
  try {
    const { rows } = await client.query(
      `SELECT prompt.metadata->>'turnState' AS state, prompt.metadata->>'turnError' AS error,
         COALESCE(to_timestamp((prompt.metadata->>'turnDeadline')::bigint / 1000.0),
                  prompt.created_at + $3::int * interval '1 millisecond') > clock_timestamp() AS active,
         EXISTS (
           SELECT 1 FROM sparky_chat_history answer
           WHERE answer.user_id = prompt.user_id AND answer.message_type = 'assistant'
             AND answer.metadata->>'account_user_id' IS NOT DISTINCT FROM prompt.metadata->>'account_user_id'
             AND answer.metadata->>'turnId' = prompt.metadata->>'turnId'
         ) AS answered
       FROM sparky_chat_history prompt WHERE prompt.id = $1 AND prompt.user_id = $2 AND prompt.message_type='user'`,
      [id, userId, timeoutMs]
    );
    const row = rows[0];
    if (!row) return undefined;
    if (row.state === 'failed') return { error: row.error };
    if (row.state === 'cancelled') return 'cancelled';
    if (row.state === 'complete' || row.answered) return 'gone';
    return row.active ? 'pending' : { error: 'The chat request timed out.' };
  } finally {
    client.release();
  }
}
async function cancelChatApprovals(
  userId: string,
  accountUserId: string,
  conversationId?: string,
  chatId?: string
) {
  const client = await getClient(userId);
  try {
    await client.query(
      `UPDATE sparky_chat_history SET parts = (
         SELECT jsonb_agg(CASE WHEN part->>'state' = 'approval-requested'
           THEN part || jsonb_build_object('state', 'output-denied', 'approval',
             (part->'approval') || '{"approved":false,"reason":"A new user message cancelled this call."}'::jsonb)
           ELSE part END ORDER BY ordinal)
         FROM jsonb_array_elements(parts) WITH ORDINALITY AS item(part, ordinal)
       ) WHERE user_id = $1 AND ${IN_ACCOUNT} AND ${IN_CHAT}
         AND metadata->>'chat_conversation_id' IS NOT DISTINCT FROM $4::text
         AND parts @> '[{"state":"approval-requested"}]'::jsonb`,
      [userId, accountUserId, chatId ?? null, conversationId ?? null]
    );
  } finally {
    client.release();
  }
}

async function claimChatApproval(
  id: string,
  userId: string,
  expectedParts: unknown[],
  parts: unknown[],
  turnRowId?: string
) {
  if (turnRowId) {
    return withTurnLock(turnRowId, userId, async (client) => {
      // The prompt before the answer, as in lockForDelete.
      await client.query(
        'SELECT 1 FROM sparky_chat_history WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [turnRowId, userId]
      );
      const result = await client.query(
        `WITH claimed AS (
           UPDATE sparky_chat_history answer SET parts=$4::jsonb
           FROM sparky_chat_history prompt
           WHERE prompt.id=$1 AND prompt.user_id=$2 AND prompt.message_type='user'
             AND prompt.metadata->>'turnState' IS NULL
             AND prompt.metadata->>'approvalClaimed' IS DISTINCT FROM 'true'
             AND (prompt.metadata->>'turnDeadline' IS NULL OR
                  (prompt.metadata->>'turnDeadline')::bigint > EXTRACT(EPOCH FROM clock_timestamp()) * 1000)
             AND answer.id=$3 AND answer.parts=$5::jsonb AND ${APPROVAL_IN_TURN}
           RETURNING answer.id
         )
         UPDATE sparky_chat_history SET metadata=metadata || '{"approvalClaimed":true}'::jsonb
         WHERE id=$1 AND user_id=$2 AND message_type='user' AND EXISTS (SELECT 1 FROM claimed)`,
        [
          turnRowId,
          userId,
          id,
          JSON.stringify(parts),
          JSON.stringify(expectedParts),
        ]
      );
      return result.rowCount === 1;
    });
  }
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `UPDATE sparky_chat_history SET parts = $1::jsonb
       WHERE id = $2 AND user_id = $3 AND message_type = 'assistant' AND parts = $4::jsonb
       RETURNING id`,
      [JSON.stringify(parts), id, userId, JSON.stringify(expectedParts)]
    );
    return result.rowCount === 1;
  } finally {
    client.release();
  }
}
async function upsertGlobalAiServiceSetting(
  settingData: Partial<AiServiceSettings> & { api_key?: string | null }
) {
  const client = await getSystemClient(); // Use system client for global operations
  try {
    let encryptedApiKey = settingData.encrypted_api_key || null;
    let apiKeyIv = settingData.api_key_iv || null;
    let apiKeyTag = settingData.api_key_tag || null;
    if (settingData.api_key) {
      const { encryptedText, iv, tag } = await encrypt(
        settingData.api_key,
        ENCRYPTION_KEY
      );
      encryptedApiKey = encryptedText;
      apiKeyIv = iv;
      apiKeyTag = tag;
    }
    if (settingData.id) {
      // Update existing global service
      const result = await client.query(
        `UPDATE ai_service_settings SET
          service_name = $1, service_type = $2, custom_url = $3,
          system_prompt = $4, is_active = $5, model_name = $6,
          encrypted_api_key = COALESCE($7, encrypted_api_key),
          api_key_iv = COALESCE($8, api_key_iv),
          api_key_tag = COALESCE($9, api_key_tag),
          chat_tool_profile = COALESCE($10, chat_tool_profile),
          reasoning_effort = COALESCE($11, reasoning_effort),
          supports_audio_input = COALESCE($12, supports_audio_input),
          request_timeout_seconds = CASE WHEN $13::boolean THEN $14 ELSE request_timeout_seconds END,
          updated_at = now()
        WHERE id = $15 AND is_public = TRUE RETURNING *`,
        [
          settingData.service_name,
          settingData.service_type,
          settingData.custom_url,
          settingData.system_prompt,
          settingData.is_active,
          settingData.model_name,
          encryptedApiKey,
          apiKeyIv,
          apiKeyTag,
          settingData.chat_tool_profile ?? null,
          settingData.reasoning_effort ?? null,
          settingData.supports_audio_input,
          settingData.request_timeout_seconds !== undefined,
          settingData.request_timeout_seconds ?? null,
          settingData.id,
        ]
      );
      return result.rows[0];
    } else {
      // Insert new global service
      const result = await client.query(
        `INSERT INTO ai_service_settings (
          user_id, is_public, service_name, service_type, custom_url, system_prompt,
          is_active, model_name, encrypted_api_key, api_key_iv, api_key_tag,
          chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds, created_at, updated_at
        ) VALUES (NULL, TRUE, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, now(), now()) RETURNING *`,
        [
          settingData.service_name,
          settingData.service_type,
          settingData.custom_url,
          settingData.system_prompt,
          settingData.is_active,
          settingData.model_name,
          encryptedApiKey,
          apiKeyIv,
          apiKeyTag,
          settingData.chat_tool_profile ?? 'full',
          settingData.reasoning_effort ?? 'medium',
          settingData.supports_audio_input ?? false,
          settingData.request_timeout_seconds ?? null,
        ]
      );
      return result.rows[0];
    }
  } finally {
    client.release();
  }
}
async function getGlobalAiServiceSettings() {
  const client = await getSystemClient(); // Use system client for global operations
  try {
    const result = await client.query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public, system_prompt, created_at, updated_at, chat_tool_profile, reasoning_effort, supports_audio_input, request_timeout_seconds FROM ai_service_settings WHERE is_public = TRUE ORDER BY created_at DESC',
      []
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getGlobalAiServiceSettingById(id: string) {
  const client = await getSystemClient(); // Use system client for global operations
  try {
    const result = await client.query(
      'SELECT id, service_name, service_type, custom_url, is_active, model_name, is_public FROM ai_service_settings WHERE id = $1 AND is_public = TRUE',
      [id]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function deleteGlobalAiServiceSetting(id: string) {
  const client = await getSystemClient(); // Use system client for global operations
  try {
    const result = await client.query(
      'DELETE FROM ai_service_settings WHERE id = $1 AND is_public = TRUE RETURNING id',
      [id]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
export { upsertAiServiceSetting };
export { getAiServiceSettingById };
export { getAiServiceSettingForBackend };
export { getDecryptedAiServiceSettingById };
export { deleteAiServiceSetting };
export { getAiServiceSettingsByUserId };
export { getActiveAiServiceSetting };
export { getActiveVisionAiServiceSetting };
export { clearOldChatHistory };
export { getChatHistoryByUserId };
export { getChatHistoryEntryById };
export { getChatHistoryEntryOwnerId };
export { updateChatHistoryEntry };
export { deleteChatHistoryEntry };
export { clearAllChatHistory };
export { saveChatHistory };
export { upsertGlobalAiServiceSetting };
export { getGlobalAiServiceSettings };
export { getGlobalAiServiceSettingById };
export { deleteGlobalAiServiceSetting };
export default {
  cancelChatApprovals,
  claimChatApproval,
  upsertAiServiceSetting,
  getAiServiceSettingById,
  getAiServiceSettingForBackend,
  getDecryptedAiServiceSettingById,
  deleteAiServiceSetting,
  getAiServiceSettingsByUserId,
  getActiveAiServiceSetting,
  getActiveVisionAiServiceSetting,
  clearOldChatHistory,
  getChatHistoryByUserId,
  getChatHistoryEntryById,
  getChatHistoryEntryOwnerId,
  updateChatHistoryEntry,
  saveApprovalContinuation,
  deleteChatHistoryEntry,
  clearAllChatHistory,
  saveChatHistory,
  upsertGlobalAiServiceSetting,
  getGlobalAiServiceSettings,
  getGlobalAiServiceSettingById,
  deleteGlobalAiServiceSetting,
};
