import type { TransactionClient } from '../db/clientScope.js';

/**
 * Work a caller adds to the transaction that writes a diary entry, on that
 * transaction's own client. A hook that throws rolls the entry back. Never
 * take another connection inside one.
 */
export interface DiaryWriteHooks {
  /** Right after BEGIN, before anything is written. */
  beforeInsert?: (client: TransactionClient) => Promise<void>;
  /** After the entry (and its components) are written, before COMMIT. */
  afterInsert?: (client: TransactionClient, entryId: string) => Promise<void>;
}
