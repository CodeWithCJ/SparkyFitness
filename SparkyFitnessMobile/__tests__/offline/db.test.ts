import * as SQLite from 'expo-sqlite';
import { getOfflineDb } from '../../src/offline/db';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));
jest.mock('../../src/offline/schema', () => ({ migrateOfflineDb: jest.fn() }));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));

/** Refuses a second writer at once, as SQLite does across connections. */
function lockingDatabase() {
  let writing = false;
  const write = async <T>(work: () => Promise<T>): Promise<T> => {
    if (writing) throw new Error('database is locked');
    writing = true;
    try {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return await work();
    } finally {
      writing = false;
    }
  };
  const txn = { runAsync: async () => ({ changes: 1 }) };
  return {
    execAsync: async () => {},
    runAsync: () => write(async () => ({ changes: 1 })),
    withExclusiveTransactionAsync: (task: (t: typeof txn) => Promise<void>) =>
      write(() => task(txn)),
  };
}

it('makes writes made at the same time take turns', async () => {
  jest
    .mocked(SQLite.openDatabaseAsync)
    .mockResolvedValue(lockingDatabase() as unknown as SQLite.SQLiteDatabase);
  const db = await getOfflineDb();
  const save = () => db.transaction((tx) => tx.run('INSERT'));

  await expect(
    Promise.all([save(), db.run('UPDATE'), save()])
  ).resolves.toHaveLength(3);
});
