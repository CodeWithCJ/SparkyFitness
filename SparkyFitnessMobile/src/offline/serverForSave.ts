import { getActiveServerConfig, type ServerConfig } from '../services/storage';
import { accountGeneration } from './accountGeneration';

/**
 * The server a save's requests all go to, read once. A request given no config
 * looks up the active one itself, which by then can be another account's.
 */
export async function serverForSave(
  startedUnder: number,
  /** The one the screen was showing, when the caller has it. */
  onScreen?: ServerConfig
): Promise<ServerConfig> {
  const config = onScreen ?? (await getActiveServerConfig());
  if (accountGeneration() !== startedUnder) {
    throw new Error('The account changed. Nothing was saved.');
  }
  if (!config) throw new Error('Server configuration not found.');
  return config;
}
