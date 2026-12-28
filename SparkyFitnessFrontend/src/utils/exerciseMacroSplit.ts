/** The typed split as numbers; an empty field is not a number. */
export const parseExerciseMacroSplit = (inputs: string[]): number[] =>
  inputs.map((input) => (input.trim() === '' ? Number.NaN : Number(input)));
