import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import en from '../../../public/locales/en/translation.json';

/**
 * At runtime the English text comes from en/translation.json, not from the
 * defaultValue written next to the key, so a call that passes `{ unit }` while
 * the English text says `{{weightUnit}}` shows the raw placeholder to everyone.
 * Component tests mock `t` with the defaultValue and cannot see that; the
 * Medications report title and several toasts shipped that way. This reads
 * every t('literal', ...) call in src and checks it passes each value its
 * English text names.
 *
 * Calls whose options the parser cannot read (a variable, a spread) are left
 * out rather than guessed.
 */
const SRC = path.join(__dirname, '..', '..');
const PLACEHOLDER = /{{-?\s*([\w.]+)\s*(?:,[^}]*)?}}/g;
const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other'];

type Json = string | { [key: string]: Json };

function englishText(key: string): string | undefined {
  let node: Json | undefined = en as Json;
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

function englishVariants(key: string): string[] {
  return [key, ...PLURAL_SUFFIXES.map((suffix) => `${key}_${suffix}`)]
    .map(englishText)
    .filter((text): text is string => text !== undefined);
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'tests') sourceFiles(full, out);
    } else if (
      /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

const literalText = (node: ts.Node | undefined): string | undefined =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text
    : undefined;

// A `${...}` template is only ever a ready-made default text: it passes no
// values, whatever it interpolates in JavaScript.
const isDefaultText = (node: ts.Node) =>
  literalText(node) !== undefined || ts.isTemplateExpression(node);

const placeholdersIn = (texts: string[]) =>
  new Set(
    texts.flatMap((text) =>
      [...text.matchAll(PLACEHOLDER)].map((m) => m[1] as string)
    )
  );

interface Problem {
  at: string;
  key: string;
  missing: string[];
  passed: string[];
}

function scan() {
  let checked = 0;
  const problems: Problem[] = [];

  for (const file of sourceFiles(SRC)) {
    const source = ts.createSourceFile(
      file,
      fs.readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const isT =
          (ts.isIdentifier(callee) && callee.text === 't') ||
          (ts.isPropertyAccessExpression(callee) && callee.name.text === 't');
        const key = isT ? literalText(node.arguments[0]) : undefined;
        const rest = node.arguments.slice(1);
        const readable = rest.every(
          (arg) =>
            isDefaultText(arg) ||
            (ts.isObjectLiteralExpression(arg) &&
              arg.properties.every((p) => !ts.isSpreadAssignment(p)))
        );

        if (key && readable) {
          const passed = new Set<string>();
          const defaults: string[] = [];
          const second = literalText(rest[0]);
          if (second !== undefined) defaults.push(second);
          for (const arg of rest) {
            if (!ts.isObjectLiteralExpression(arg)) continue;
            for (const prop of arg.properties) {
              if (
                prop.name &&
                (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))
              ) {
                passed.add(prop.name.text);
                const value = ts.isPropertyAssignment(prop)
                  ? literalText(prop.initializer)
                  : undefined;
                if (prop.name.text === 'defaultValue' && value !== undefined) {
                  defaults.push(value);
                }
              }
            }
          }
          // The English text wins whenever the key exists; a key missing from
          // it shows the default written in the code.
          const variants = englishVariants(key);
          const needed = placeholdersIn(
            variants.length > 0 ? variants : defaults
          );
          if (needed.size === 0 && variants.length === 0) {
            ts.forEachChild(node, visit);
            return;
          }
          checked += 1;
          const missing = [...needed].filter(
            (name) => !passed.has(name.split('.')[0] as string)
          );
          if (missing.length > 0) {
            const { line } = source.getLineAndCharacterOfPosition(
              node.getStart()
            );
            problems.push({
              at: `${path.relative(SRC, file)}:${line + 1}`,
              key,
              missing,
              passed: [...passed].filter((name) => name !== 'defaultValue'),
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return { checked, problems };
}

describe('English placeholders in t() calls', () => {
  const { checked, problems } = scan();

  it('reads the calls (guards against the scan silently matching nothing)', () => {
    expect(checked).toBeGreaterThan(1000);
  });

  it('passes every value the English text names', () => {
    expect(problems).toEqual([]);
  });
});
