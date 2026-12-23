import { chatWriteModeSchema, type ChatWriteMode } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';

export async function getChatWriteMode(userId: string): Promise<ChatWriteMode> {
  const client = await getClient(userId, userId);
  try {
    const result = (await client.query(
      'SELECT chat_write_mode FROM user_preferences WHERE user_id = $1',
      [userId]
    )) as { rows: { chat_write_mode: string }[] };
    const row = result.rows[0];
    // No preferences row yet: the column's default.
    return row
      ? chatWriteModeSchema.parse(row.chat_write_mode)
      : 'ask_for_edit_delete';
  } finally {
    client.release();
  }
}

export async function saveChatWriteMode(
  userId: string,
  mode: ChatWriteMode
): Promise<void> {
  const client = await getClient(userId, userId);
  try {
    await client.query(
      `INSERT INTO user_preferences (user_id, chat_write_mode) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET chat_write_mode = $2, updated_at = now()`,
      [userId, mode]
    );
  } finally {
    client.release();
  }
}
