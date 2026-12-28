/** Something a formula can name. */
export interface FormulaField {
  /** The word typed in a formula. */
  name: string;
  /** What it is, in the person's language. */
  label: string;
  /** The heading it sits under in the metric list, or that it is a series of this report. */
  group: string;
}

const MAX_SUGGESTIONS = 8;

/** Where the name running through the caret ends, so completing inside a word replaces all of it. */
export function wordEnd(value: string, caret: number): number {
  return caret + (/^[a-z0-9_]*/i.exec(value.slice(caret))?.[0].length ?? 0);
}

/** The name being typed just before the caret, and where it starts. */
export function wordAt(
  value: string,
  caret: number
): { word: string; start: number } {
  const word = /[a-z_][a-z0-9_]*$/i.exec(value.slice(0, caret))?.[0] ?? '';
  return { word, start: caret - word.length };
}

/** Fields matching what is typed: names starting with it first, then any match in name or label. */
export function matchingFormulaFields(
  fields: readonly FormulaField[],
  word: string
): FormulaField[] {
  const query = word.toLowerCase();
  if (!query) return [];
  const starts: FormulaField[] = [];
  const contains: FormulaField[] = [];
  for (const field of fields) {
    if (field.name.startsWith(query)) starts.push(field);
    else if (
      field.name.includes(query) ||
      field.label.toLowerCase().includes(query)
    )
      contains.push(field);
  }
  const found = [...starts, ...contains].slice(0, MAX_SUGGESTIONS);
  // Nothing left to suggest once the one match is already typed out.
  return found.length === 1 && found[0]!.name === query ? [] : found;
}
