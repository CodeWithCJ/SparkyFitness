import { z } from 'zod';

const libraryDeleteMode = z
  .enum(['hide', 'delete', 'delete_with_history'])
  .default('delete');
export type LibraryDeleteMode = z.infer<typeof libraryDeleteMode>;

/** Never let a retired delete flag fall through to a different operation. */
export function parseLibraryDeleteMode(
  query: Record<string, unknown>
): { mode: LibraryDeleteMode } | { error: string } {
  if (Object.hasOwn(query, 'forceDelete')) {
    return {
      error:
        'forceDelete is no longer supported. Use mode=delete to keep diary entries or mode=delete_with_history to remove them.',
    };
  }
  const result = libraryDeleteMode.safeParse(query.mode);
  return result.success
    ? { mode: result.data }
    : { error: 'mode must be one of: hide, delete, delete_with_history.' };
}
