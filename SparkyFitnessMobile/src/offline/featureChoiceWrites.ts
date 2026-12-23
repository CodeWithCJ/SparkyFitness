/** Counts saved feature choices, so an older read does not overwrite one. */
let writes = 0;

export function noteFeatureChoiceWrite(): void {
  writes += 1;
}

export function featureChoiceWrites(): number {
  return writes;
}
