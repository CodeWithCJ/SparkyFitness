import fs from 'fs';
import path from 'path';
import ts from 'typescript';

/**
 * Every control a settings screen draws is either reachable from Settings search
 * (inside a `<SettingsTarget id>`) or says why not (`<NotSearchable reason>`).
 */

/** What counts as a control. A new kind of input belongs here. */
const CONTROLS = new Set([
  'SettingsRow',
  'ReorderSwitchRow',
  'CoachWriteModeRow',
  'Switch',
  'BottomSheetPicker',
  'SegmentedControl',
  'StepperInput',
  'FormInput',
  'EnergyFormInput',
  'TextInput',
  'ReminderTimeRows',
]);

const WRAPPERS = new Set(['SettingsTarget', 'NotSearchable']);

/** Sections a settings screen draws from `components/`. */
const SHARED_SECTIONS = [
  'AiServicesSection',
  'ChatWriteModeSettings',
  'GlucoseUnitSetting',
  'GuidedWorkoutSettingsSection',
  'NutriScoreSetting',
  'WeightTrendSmoothingSetting',
  'WorkoutRefuelFields',
];

const src = path.join(__dirname, '../../src');
const files = [
  ...fs
    .readdirSync(path.join(src, 'screens'))
    .filter((file) => /(Settings|WatchComplications)Screen\.tsx$/.test(file))
    // The main list only opens pages: checked separately below.
    .filter((file) => file !== 'SettingsScreen.tsx')
    .map((file) => path.join('screens', file)),
  ...SHARED_SECTIONS.map((name) => path.join('components', `${name}.tsx`)),
];

function uncovered(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(path.join(src, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const found: string[] = [];
  const visit = (node: ts.Node, wrapped: boolean) => {
    let inside = wrapped;
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : null;
    if (opening) {
      const tag = opening.tagName.getText(source);
      if (WRAPPERS.has(tag)) inside = true;
      else if (CONTROLS.has(tag) && !inside) {
        const { line } = source.getLineAndCharacterOfPosition(
          opening.getStart()
        );
        found.push(`${file}:${line + 1} ${tag}`);
        // Its accessories belong to the same setting.
        inside = true;
      }
    }
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  visit(source, false);
  return found;
}

describe('settings search coverage', () => {
  it('has no control that search cannot reach', () => {
    expect(files.flatMap(uncovered)).toEqual([]);
  });

  it('lists every page the main Settings screen opens', () => {
    const opened = [
      ...fs
        .readFileSync(path.join(src, 'screens/SettingsScreen.tsx'), 'utf8')
        .matchAll(/navigation\.navigate\('(\w+)'/g),
    ].map((match) => match[1]);
    const listed = new Set(
      [
        ...fs
          .readFileSync(
            path.join(src, 'settings/settingsSearchIndex.ts'),
            'utf8'
          )
          .matchAll(/route: '(\w+)'/g),
      ].map((match) => match[1])
    );
    expect(opened.filter((route) => !listed.has(route))).toEqual([]);
  });
});
