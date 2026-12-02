import type { FormulaErrorCode, FormulaErrorParams } from '@workspace/shared';
import type { Translator } from '@/pages/Reports/Compare/compareCopy';

/** The parser's refusal in the person's language; `fallback` is its English text. */
export function formulaErrorText(
  t: Translator,
  error: { code: FormulaErrorCode; params: FormulaErrorParams },
  fallback: string
): string {
  const { params } = error;
  switch (error.code) {
    case 'empty':
      return t('reports.custom.formulaErrors.empty', {
        defaultValue: 'Enter a formula',
      });
    case 'too_long':
      return t('reports.custom.formulaErrors.tooLong', {
        defaultValue: 'A formula can be at most {{limit}} characters',
        limit: params.limit,
      });
    case 'bad_number':
      return t('reports.custom.formulaErrors.badNumber', {
        defaultValue: '"{{token}}" is not a number',
        token: params.token,
      });
    case 'bad_char':
      return t('reports.custom.formulaErrors.badChar', {
        defaultValue: '"{{token}}" is not allowed here',
        token: params.token,
      });
    case 'too_many_nodes':
      return t('reports.custom.formulaErrors.tooManyNodes', {
        defaultValue: 'This formula is too long',
      });
    case 'too_deep':
      return t('reports.custom.formulaErrors.tooDeep', {
        defaultValue: 'This formula is nested too deeply',
      });
    case 'unknown_function':
      return t('reports.custom.formulaErrors.unknownFunction', {
        defaultValue: '"{{name}}" is not a function. You can use: {{allowed}}',
        name: params.name,
        allowed: params.allowed,
      });
    case 'unknown_name':
      return t('reports.custom.formulaErrors.unknownName', {
        defaultValue:
          '"{{name}}" is not one of your series. You can use: {{allowed}}',
        name: params.name,
        allowed: params.allowed || '–',
      });
    case 'wrong_arity':
      return t('reports.custom.formulaErrors.wrongArity', {
        defaultValue: '{{name}} takes {{min}} to {{max}} values',
        name: params.name,
        min: params.min,
        max: params.max,
      });
    case 'missing_close_paren':
      return t('reports.custom.formulaErrors.missingCloseParen', {
        defaultValue: 'Expected a closing ")"',
      });
    case 'unexpected_end':
      return t('reports.custom.formulaErrors.unexpectedEnd', {
        defaultValue: 'The formula ends too soon',
      });
    case 'unexpected_token':
      return t('reports.custom.formulaErrors.unexpectedToken', {
        defaultValue: 'Unexpected "{{token}}"',
        token: params.token,
      });
    default:
      return fallback;
  }
}
