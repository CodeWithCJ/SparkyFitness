import type { Control } from './AdditionEditor';

export function loadAdditionEditor<S>(controls: Control<S>[]) {
  return async () => {
    const editor: typeof import('./AdditionEditor') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
      require('./AdditionEditor');
    return { default: editor.default(controls) };
  };
}

export function loadAdditionPreview(
  card: Parameters<typeof import('./AdditionPreview').default>[0],
  tone: string
) {
  return async () => {
    const preview: typeof import('./AdditionPreview') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Defer UI loading in Metro and Jest.
      require('./AdditionPreview');
    return { default: preview.default(card, tone) };
  };
}
