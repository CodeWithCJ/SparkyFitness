interface Draft {
  text: string;
  attachments: readonly unknown[];
}

/** What was typed or attached but not sent, kept for each thread's `key`. */
export function createChatDrafts<T extends Draft>() {
  const kept = new Map<string, T>();
  const deleted = new Set<string>();
  // After what is there already, so that nothing typed is lost.
  const add = (key: string, draft: T) => {
    const other = kept.get(key);
    kept.set(key, {
      ...draft,
      text: [other?.text, draft.text].filter(Boolean).join('\n'),
      attachments: [...(other?.attachments ?? []), ...draft.attachments],
    });
  };
  return {
    /** Gives a thread that opens its draft, once. */
    take: (key: string): T | undefined => {
      deleted.delete(key);
      const draft = kept.get(key);
      kept.delete(key);
      return draft;
    },
    /** For when a thread closes. False when its chat was deleted. */
    keep: (key: string, draft: T) => {
      if (deleted.has(key)) return false;
      if (draft.text || draft.attachments.length) add(key, draft);
      return true;
    },
    /** For a new chat that got its ID, or did not, after it was left. */
    move: (from: string, to: string) => {
      const draft = kept.get(from);
      kept.delete(from);
      if (draft && !deleted.has(to)) add(to, draft);
    },
    /** For a deleted chat, which may still have to close. */
    drop: (key: string) => {
      kept.delete(key);
      deleted.add(key);
    },
  };
}
