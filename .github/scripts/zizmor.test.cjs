const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const { load } = require('js-yaml');

const workflow = load(
  readFileSync(join(__dirname, '../workflows/zizmor.yml'), 'utf8'),
);
const { steps } = workflow.jobs.audit;
const scan = steps.find((step) => step.shell === 'python').run;
const file = '.github/workflows/example.yml';
const clean = `name: Example
on: push
permissions: {}
concurrency: example
jobs:
  example:
    name: Example
    runs-on: ubuntu-latest
    steps:
      - run: echo example
`;

test('Zizmor checks all PR bases and drafts without secrets or write access', () => {
  assert.deepEqual(workflow.on, {
    pull_request: {
      types: ['opened', 'synchronize', 'reopened', 'ready_for_review'],
      paths: [
        '.github/workflows/*.yml',
        '.github/workflows/*.yaml',
        '.github/actions/**',
        '**/action.yml',
        '**/action.yaml',
        '**/zizmor.yml',
        '**/zizmor.yaml',
        '.github/scripts/zizmor.test.cjs',
      ],
    },
  });
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.equal(workflow.jobs.audit.if, undefined);
  assert.equal(workflow.jobs.audit.permissions, undefined);
  assert.doesNotMatch(
    JSON.stringify(workflow),
    /secrets\.|pull_request_target/,
  );
  assert.match(steps[0].uses, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.equal(steps[0].with['persist-credentials'], false);
  assert.equal(steps[0].with['fetch-depth'], 2);
  for (const step of steps) assert.equal(step.if, undefined);
});

// Run the workflow scanner against two temporary Git trees. No remote,
// event credentials or commits are required.
function compare(t, before, after) {
  const root = mkdtempSync(join(tmpdir(), 'zizmor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'source');
  mkdirSync(cwd);
  // A hook can export its own index or worktree. Keep fixture writes isolated.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
  const git = (...args) =>
    execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  function tree(files) {
    git('rm', '-qrf', '--ignore-unmatch', '.');
    for (const [path, contents] of Object.entries(files)) {
      const target = join(cwd, path);
      mkdirSync(dirname(target), { recursive: true });
      if (contents === null) symlinkSync('/dev/null', target);
      else writeFileSync(target, contents);
    }
    git('add', '-f', '.');
    return git('write-tree');
  }
  const base = tree(before);
  const candidate = tree(after);
  const refs = (code) =>
    code.replaceAll('HEAD^1', base).replaceAll('HEAD', candidate);
  const result = spawnSync('python3', ['-c', refs(scan)], {
    cwd: root,
    env,
    encoding: 'utf8',
  });
  return { status: result.status, log: result.stdout + result.stderr };
}

test('scan clean edits, policy changes and deletions', (t) => {
  for (const change of [
    { [file]: '# moved lines\n' + clean },
    { [file]: clean, '.github/zizmor.yml': 'invalid config' },
    { [file]: clean, '.github/actions/tool/run.sh': 'exit 1' },
    {},
  ]) {
    const result = compare(t, { [file]: clean }, change);
    assert.equal(result.status, 0, result.log);
  }
});

test('a removed warning cannot offset a different unpinned step at the same location', (t) => {
  const step = (ref) => clean.replace('run: echo example', 'uses: ' + ref);
  const before = { [file]: step('actions/github-script@v7') };
  const result = compare(t, before, {
    [file]: step('actions/setup-node@v4 # zizmor: ignore[unpinned-uses]'),
  });
  assert.equal(result.status, 1, result.log);
  assert.match(
    result.log,
    /file=\.github\/workflows\/example.yml,line=10,.*unpinned-uses/,
  );
  const unchanged = compare(t, before, { [file]: '\n' + before[file] });
  assert.equal(unchanged.status, 0, unchanged.log);
});

// This pinned action triggers superfluous-actions in both kinds of step list.
const flagged =
  'uses: peter-evans/create-pull-request@c5a7806660adbe173f04e3e038b0ccdcd758773c';
const workflowStep = clean.replace('run: echo example', flagged);
const compositeStep = `name: Example
description: Test
runs:
  using: composite
  steps:
    - ${flagged}
`;

for (const [path, definition, indent] of [
  [file, workflowStep, '      '],
  ['nested/action.yml', compositeStep, '    '],
]) {
  test(`inserting a step in ${path} preserves existing findings and counts duplicates`, (t) => {
    const before = { [path]: definition };
    const shifted = definition.replace(
      flagged,
      `shell: bash\n${indent}  run: echo before\n${indent}- ${flagged}`,
    );
    const moved = compare(t, before, { [path]: shifted });
    assert.equal(moved.status, 0, moved.log);

    const duplicate = compare(t, before, {
      [path]: shifted + `${indent}- ${flagged}\n`,
    });
    assert.equal(duplicate.status, 1, duplicate.log);
    assert.equal(
      duplicate.log.match(/Zizmor::superfluous-actions /g)?.length,
      1,
      duplicate.log,
    );

    const changed = compare(t, before, {
      [path]: definition.replace(
        flagged,
        'uses: peter-evans/create-pull-request@v7',
      ),
    });
    assert.equal(changed.status, 1, changed.log);
    assert.match(changed.log, /Zizmor::superfluous-actions /);
  });
}

test('moving a finding to a different job still fails', (t) => {
  const result = compare(
    t,
    { [file]: workflowStep },
    {
      [file]: workflowStep.replace('  example:', '  another:'),
    },
  );
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /Zizmor::superfluous-actions /);
});

test('renamed workflows and nested composite actions cannot evade the scan', (t) => {
  const bad = clean.replace('run: echo example', 'uses: actions/setup-node@v4');
  const result = compare(
    t,
    { [file]: bad },
    { '.github/workflows/other.yaml': bad },
  );
  assert.equal(result.status, 1, result.log);
  assert.match(result.log, /other.yaml.*unpinned-uses/);
  for (const action of ['action.yml', 'nested/path/action.yaml']) {
    const composite =
      'name: Example\ndescription: Test\nruns:\n  using: composite\n  steps:\n    - uses: actions/setup-node@v4\n';
    const scan = compare(t, {}, { [action]: composite });
    assert.equal(scan.status, 1, scan.log);
    assert.match(scan.log, /unpinned-uses/);
  }
});

test('annotation paths escape only GitHub runner property delimiters', (t) => {
  const path = '.github/workflows/build+test (é)%0A,:\r\n.yml';
  const bad = clean.replace('run: echo example', 'uses: actions/setup-node@v4');
  const result = compare(t, {}, { [path]: bad });
  assert.equal(result.status, 1, result.log);
  assert.ok(
    result.log.includes(
      '::error file=.github/workflows/build+test (é)%250A%2C%3A%0D%0A.yml,line=10,',
    ),
    result.log,
  );
});

test('reject symlinks and invalid YAML without printing untrusted commands', (t) => {
  for (const value of [null, 'name: [\n::notice::untrusted']) {
    const result = compare(t, {}, { [file]: value });
    assert.equal(result.status, 1, result.log);
    assert.doesNotMatch(result.log, /::notice::/);
  }
});
