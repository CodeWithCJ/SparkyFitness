/** Counts saved feature choices, so an older read does not overwrite one. */
let writes = 0;

export function noteFeatureChoiceWrite(): void {
  writes += 1;
}

export function featureChoiceWrites(): number {
  return writes;
}

let tail: Promise<unknown> = Promise.resolve();

/** Runs writes of the saved feature choices one after another. */
export function inFeatureChoiceOrder<T>(write: () => Promise<T>): Promise<T> {
  const run = tail.then(write, write);
  tail = run.catch(() => {});
  return run;
}

/** Writes an answer read at `readUnder`, unless a change was saved since. */
export function writeUnlessChanged(
  readUnder: number,
  write: () => Promise<void>
): Promise<void> {
  return inFeatureChoiceOrder(async () => {
    if (writes === readUnder) await write();
  });
}
