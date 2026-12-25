const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { load } = require('js-yaml');

const workflow = load(
  readFileSync(resolve(__dirname, '../workflows/pr-validation.yml'), 'utf8'),
);
const script = workflow.jobs.validate.steps.find(
  (step) => /^actions\/github-script@[a-f0-9]{40}$/.test(step.uses),
).with.script;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const validate = new AsyncFunction(
  'github',
  'context',
  'core',
  'require',
  'process',
  script,
);

const media = '![after](https://example.com/a.png)';
const proofLine = '- [x] **[MANDATORY] Validation proof**: screen recording';
const noVisibleLine =
  '- [x] **[ONLY if no proof] No user-visible change**: Refactor only. Reason: rename only, no behavior change';
const coreBody = [
  '## Description',
  'Fix a backend import that creates duplicate entries.',
  '- [x] Issue (bug fix)',
  '- [x] **[MANDATORY - ALL] Integrity & License**',
  '- [x] **No AI**: I wrote this change without AI tools.',
].join('\n');
const body = `${coreBody}\n${proofLine}\n${media}`;
const mobileLine =
  '- [x] **[MANDATORY for Mobile changes] Tested on device or emulator**: verified';
// Mobile PRs also need the device/emulator checkbox; other files do not.
const coreBodyFor = (file) =>
  file.startsWith('SparkyFitnessMobile/') ? `${coreBody}\n${mobileLine}` : coreBody;
const migration = (name, patch = '') => ({
  filename: `SparkyFitnessServer/db/migrations/${name}.sql`,
  status: 'added',
  patch,
});

/** Run the actual workflow script with mocked GitHub APIs. */
async function run(options = {}) {
  const writes = [];
  const errors = [];
  const failures = [];
  let summary = '';
  const write = (name) => async (params) => {
    writes.push({ name, params });
    return {};
  };
  const github = {
    rest: {
      pulls: {
        listFiles: 'listFiles',
        get: async () => ({
          data: {
            body: 'latestBody' in options ? options.latestBody : options.body ?? body,
          },
        }),
        update: write('updatePR'),
      },
      issues: {
        addLabels: write('addLabels'),
        removeLabel: write('removeLabel'),
        createLabel: write('createLabel'),
        updateLabel: write('updateLabel'),
        createComment: write('createComment'),
        updateComment: write('updateComment'),
        listComments: async () => ({ data: options.comments || [] }),
      },
    },
    paginate: async (method) => {
      if (method === github.rest.issues.listComments) return options.comments || [];
      return options.files || [{ filename: 'SparkyFitnessServer/models/exercise.ts' }];
    },
  };
  const context = {
    eventName: 'pull_request_target',
    repo: { owner: 'owner', repo: 'repo' },
    payload: {
      pull_request: {
        number: 12,
        title: options.title ?? 'fix: duplicate import',
        body: options.body ?? body,
        draft: options.draft ?? false,
        user: { type: 'User' },
        author_association: 'CONTRIBUTOR',
        head: { repo: { full_name: 'contributor/repo' }, ref: 'fix/import', sha: 'abc123' },
        base: { repo: { full_name: 'owner/repo' } },
      },
    },
  };
  const core = {
    error: (message) => errors.push(message),
    setFailed: (message) => failures.push(message),
    warning() {},
    notice() {},
    info() {},
    summary: {
      addRaw(message) {
        summary = message;
        return this;
      },
      async write() {},
    },
  };
  await validate(github, context, core, require, {
    env: { GITHUB_WORKSPACE: resolve(__dirname, '../..') },
  });
  return { writes, errors, failures, summary };
}

test('a complete PR passes', async () => {
  const result = await run();
  assert.deepEqual(result.failures, []);
  assert.match(result.summary, /All required checks passed/);
});

test('missing checklist items fail with clear messages', async () => {
  const result = await run({ body: '## Description\nFix the backend import.' });
  assert.equal(result.failures.length, 1);
  assert.match(result.summary, /Integrity & License/);
  assert.match(result.summary, /AI assistance/);
  assert.match(result.summary, /Validation proof/);
});

test('PR events label and comment on complete PRs', async () => {
  const result = await run();
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.writes.find((w) => w.name === 'addLabels').params, {
    owner: 'owner',
    repo: 'repo',
    issue_number: 12,
    labels: ['bug', 'backend'],
  });
  assert.equal(
    result.writes.find((w) => w.name === 'removeLabel').params.name,
    'integrity-license-pending',
  );
  const comment = result.writes.find((w) => w.name === 'createComment').params;
  assert.equal(comment.issue_number, 12);
  assert.equal(
    comment.body,
    `<!-- pr-validation-bot -->\n<!-- pr-validation-sha abc123 -->\n${result.summary}`,
  );
  assert.match(comment.body, /\/bot-full/);
  assert.match(comment.body, /PR Readiness/);
});

test('a deleted template is restored with both proof options and the license countdown', async () => {
  const result = await run({ body: '## Description\nFix the backend import.' });
  assert.equal(result.failures.length, 1);
  const restored = result.writes.find((w) => w.name === 'updatePR').params;
  assert.equal(restored.pull_number, 12);
  assert.match(restored.body, /Fix the backend import\./);
  assert.match(restored.body, /- \[ \] \*\*\[MANDATORY - ALL\] Integrity & License/);
  assert.match(restored.body, /- \[ \] \*\*\[MANDATORY\] Validation proof\*\*/);
  assert.match(restored.body, /- \[ \] \*\*\[ONLY if no proof\] No user-visible change\*\*/);
  assert.match(restored.body, /Validation proof, No user-visible change/);
  assert.ok(result.writes.some((w) => w.name === 'createLabel'));
  assert.deepEqual(
    result.writes.filter((w) => w.name === 'addLabels')[1].params.labels,
    ['integrity-license-pending'],
  );
  assert.match(
    result.writes.find((w) => w.name === 'createComment').params.body,
    /Required Actions/,
  );
});

test('an existing PR with a proof box is not given the no-visible-change box', async () => {
  const result = await run({
    files: [{ filename: 'SparkyFitnessFrontend/src/a.tsx' }],
  });
  assert.deepEqual(result.failures, []);
  const restored = result.writes.find((w) => w.name === 'updatePR')?.params.body || '';
  assert.doesNotMatch(restored, /No user-visible change/);
});

test('PRs update the existing validation comment when checks fail', async () => {
  const result = await run({
    body: `${coreBody}\n${proofLine}`,
    comments: [
      {
        id: 99,
        user: { type: 'Bot' },
        body: '<!-- pr-validation-bot --> old result',
      },
    ],
  });
  assert.equal(result.failures.length, 1);
  const comment = result.writes.find((w) => w.name === 'updateComment').params;
  assert.equal(comment.comment_id, 99);
  assert.match(comment.body, /no images or videos/);
  assert.ok(!result.writes.some((w) => w.name === 'createComment'));
});

test('a description edited during validation is not overwritten by the restore write', async () => {
  const result = await run({
    body: '## Description\nFix the backend import.',
    latestBody:
      '## Description\nFix the backend import.\n\n![after](https://example.com/a.png)',
  });
  assert.ok(!result.writes.some((w) => w.name === 'updatePR'));
});

test('a PR touching two SQL migrations fails with a clear message', async () => {
  const result = await run({
    files: [migration('20261101000000_a'), migration('20261101000100_b')],
  });
  assert.equal(result.failures.length, 1);
  assert.match(result.summary, /Only one SQL migration per PR is allowed/);
  assert.match(result.summary, /20261101000000_a\.sql/);
  assert.match(result.summary, /20261101000100_b\.sql/);
});

test('changed file names cannot break out of their code span', async () => {
  const result = await run({
    files: [migration('20261101000000_a`x'), migration('20261101000100_b')],
  });
  assert.match(result.summary, /Only one SQL migration per PR is allowed/);
  assert.match(
    result.summary,
    /`SparkyFitnessServer\/db\/migrations\/20261101000000_a'x\.sql`/,
  );
  assert.doesNotMatch(result.summary, /a`x/);
});

test('one migration passes, and a deleted migration does not count', async () => {
  const second = migration('20261101000100_b');
  const removed = { ...second, status: 'removed' };
  const result = await run({
    files: [migration('20261101000000_a'), removed],
  });
  assert.deepEqual(result.failures, []);
  assert.doesNotMatch(result.summary, /Only one SQL migration/);
});

test('a new table without rls_policies.sql warns but does not fail', async () => {
  const result = await run({
    files: [migration('20261101000000_a', '+CREATE TABLE IF NOT EXISTS foo (id int);')],
  });
  assert.deepEqual(result.failures, []);
  assert.match(result.summary, /rls_policies\.sql/);
});

test('AI assistance needs exactly one option', async () => {
  const none = body.replace('- [x] **No AI**', '- [ ] **No AI**');
  const missing = await run({ body: none });
  assert.match(missing.summary, /Pick one "AI assistance" option/);

  const two = await run({
    body: `${body}\n- [x] **AI, tested and partly understood**: x`,
  });
  assert.match(two.summary, /Pick only one "AI assistance" option/);
});

test('AI options that need extra review add a neutral label; others do not', async () => {
  const flagged = await run({
    body: body.replace(
      '- [x] **No AI**: I wrote this change without AI tools.',
      '- [x] **AI, tested and partly understood**: x',
    ),
  });
  assert.deepEqual(flagged.failures, []);
  assert.ok(
    flagged.writes
      .find((w) => w.name === 'addLabels')
      .params.labels.includes('needs-extra-review'),
  );

  const reviewed = await run({
    body: body.replace('- [x] **No AI**', '- [x] **AI, reviewed line by line**'),
  });
  assert.ok(
    !reviewed.writes
      .find((w) => w.name === 'addLabels')
      .params.labels.includes('needs-extra-review'),
  );
});

test('a deleted AI picker is restored as a block', async () => {
  const result = await run({
    body: body.replace('- [x] **No AI**: I wrote this change without AI tools.', ''),
  });
  const restored = result.writes.find((w) => w.name === 'updatePR').params;
  assert.match(restored.body, /- \[ \] \*\*No AI\*\*/);
  assert.match(restored.body, /- \[ \] \*\*AI, tested and partly understood\*\*/);
  assert.match(restored.body, /- \[ \] \*\*AI, tested only\*\*/);
});

test('deleting some AI options restores only the missing ones', async () => {
  const result = await run({
    files: [{ filename: 'docs/guide.md' }],
    body: [
      '## Description',
      'Fix a backend import that creates duplicate entries.',
      '- [x] Issue (bug fix)',
      '- [x] **[MANDATORY - ALL] Integrity & License**',
      '- [x] **No AI**: I wrote this change without AI tools.',
    ].join('\n'),
  });
  const restored = result.writes.find((w) => w.name === 'updatePR').params;
  assert.doesNotMatch(restored.body, /- \[ \] \*\*No AI\*\*/);
  assert.match(restored.body, /- \[ \] \*\*AI, reviewed line by line\*\*/);
  assert.match(restored.body, /- \[ \] \*\*AI, tested only\*\*/);
  assert.match(restored.body, /_Added back: PR Type, AI assistance\._/);
});

test('a deleted PR Type group is restored, keeping a ticked option as is', async () => {
  const result = await run({
    body: body.replace('- [x] Issue (bug fix)\n', ''),
  });
  const restored = result.writes.find((w) => w.name === 'updatePR').params;
  for (const type of ['Issue (bug fix)', 'New Feature', 'Refactor', 'Documentation']) {
    assert.ok(restored.body.includes(`- [ ] ${type}`), type);
  }
  assert.match(restored.body, /PR Type/);

  const complete = await run({
    body: `${body}\n- [ ] New Feature\n- [ ] Refactor\n- [ ] Documentation`,
  });
  assert.ok(
    !complete.writes.some(
      (w) => w.name === 'updatePR' && /PR Type \(pick/.test(w.params.body),
    ),
  );
});

test('a feat: title restores Alignment when deleted without failing validation', async () => {
  const result = await run({ title: 'feat: new thing' });
  assert.deepEqual(result.failures, []);
  const restored = result.writes.find((w) => w.name === 'updatePR').params;
  assert.match(restored.body, /- \[ \] \*\*\[MANDATORY for new feature\] Alignment/);
  assert.match(restored.body, /_Added back: Alignment, PR Type, AI assistance\._/);

  const unticked = await run({
    title: 'feat: new thing',
    body: `${body}\n- [ ] **[MANDATORY for new feature] Alignment**: ok`,
  });
  assert.deepEqual(unticked.failures, []);
});

test('a partial issue link is accepted as a linked issue', async () => {
  const linked = (line) => run({ body: `${body}\n${line}` });
  for (const line of ['Linked Issue: Part of #12', 'Linked Issue: Closes #12']) {
    assert.doesNotMatch((await linked(line)).summary, /link a related GitHub issue/);
  }
  assert.match((await linked('Linked Issue: Closes #')).summary, /link a related GitHub issue/);
});

test('breaking-change titles get their label and bare video URLs count as proof', async () => {
  const feat = await run({ title: 'feat!: drop old api' });
  assert.ok(
    feat.writes.find((w) => w.name === 'addLabels').params.labels.includes('enhancement'),
  );
  const video = await run({
    files: [{ filename: 'SparkyFitnessFrontend/src/a.tsx' }],
    body: `${coreBody}\n${proofLine}\nhttps://github.com/user-attachments/assets/0a1b2c3d-1111-2222-3333-444455556666`,
  });
  assert.deepEqual(video.failures, []);
  assert.doesNotMatch(video.summary, /no images or videos/);
});

test('PR titles need a type prefix', async () => {
  const result = await run({ title: 'Update stuff' });
  assert.equal(result.failures.length, 1);
  assert.match(result.summary, /type prefix/);
  const scoped = await run({ title: 'fix(mobile): crash' });
  assert.deepEqual(scoped.failures, []);
});

test('validation proof must be backed by media for frontend and server changes', async () => {
  for (const file of [
    'SparkyFitnessFrontend/src/a.tsx',
    'SparkyFitnessServer/services/a.ts',
    'SparkyFitnessMobile/src/a.tsx',
    'shared/src/utils/a.ts',
  ]) {
    const bare = await run({
      files: [{ filename: file }],
      body: `${coreBodyFor(file)}\n${proofLine}`,
    });
    assert.equal(bare.failures.length, 1, file);
    assert.match(bare.summary, /no images or videos/, file);

    const ok = await run({
      files: [{ filename: file }],
      body: `${coreBodyFor(file)}\n${proofLine}\n${media}`,
    });
    assert.deepEqual(ok.failures, [], file);
  }
});

test('legacy proof boxes with media still pass', async () => {
  for (const label of [
    '[MANDATORY for UI changes] Validation proof',
    '[MANDATORY for UI changes] Screenshots',
  ]) {
    const result = await run({
      files: [{ filename: 'SparkyFitnessFrontend/src/a.tsx' }],
      body: `${coreBody}\n- [x] **${label}**: x\n${media}`,
    });
    assert.deepEqual(result.failures, [], label);
  }
});

test('the earlier No user-visible change label is still accepted', async () => {
  const result = await run({
    files: [{ filename: 'SparkyFitnessServer/services/a.ts' }],
    body: `${coreBody}\n- [x] **[MANDATORY if no proof] No user-visible change**: Refactor only. Reason: rename only, no behavior change`,
  });
  assert.deepEqual(result.failures, []);
});

test('app changes need proof unless No user-visible change has a reason', async () => {
  for (const file of [
    'SparkyFitnessFrontend/src/a.tsx',
    'SparkyFitnessMobile/src/a.tsx',
    'SparkyFitnessServer/services/a.ts',
    'shared/src/utils/a.ts',
  ]) {
    const missing = await run({ files: [{ filename: file }], body: coreBodyFor(file) });
    assert.equal(missing.failures.length, 1, file);
    assert.match(missing.summary, /Tick "Validation proof"/, file);
  }

  const docsOnly = await run({
    files: [{ filename: 'docs/src/features/a.md' }],
    body: coreBody,
  });
  assert.deepEqual(docsOnly.failures, []);

  const noVisible = await run({
    files: [{ filename: 'SparkyFitnessServer/services/a.ts' }],
    body: `${coreBody}\n${noVisibleLine}`,
  });
  assert.deepEqual(noVisible.failures, []);

  const noReason = await run({
    files: [{ filename: 'SparkyFitnessServer/services/a.ts' }],
    body: `${coreBody}\n- [x] **[ONLY if no proof] No user-visible change**: Reason: `,
  });
  assert.equal(noReason.failures.length, 1);
  assert.match(noReason.summary, /did not give a reason/);

  const both = await run({
    files: [{ filename: 'SparkyFitnessServer/services/a.ts' }],
    body: `${coreBody}\n${proofLine}\n${media}\n${noVisibleLine}`,
  });
  assert.equal(both.failures.length, 1);
  assert.match(both.summary, /Tick only one/);
});

test('PR validation runs the Zizmor tests with the same verified install as the audit', () => {
  const validation = load(
    readFileSync(resolve(__dirname, '../workflows/pr-validation-tests.yml'), 'utf8'),
  );
  const audit = load(
    readFileSync(resolve(__dirname, '../workflows/zizmor.yml'), 'utf8'),
  );
  const suite = '.github/scripts/zizmor.test.cjs';
  for (const event of ['pull_request', 'push']) {
    assert.ok(validation.on[event].paths.includes(suite), event);
  }

  const steps = validation.jobs.test.steps;
  const install = steps.findIndex((step) => step.name === 'Install Zizmor');
  const tests = steps.findIndex(
    (step) => step.run?.startsWith('node --test ') && step.run.split(/\s+/).includes(suite),
  );
  assert.ok(install >= 0 && install < tests);
  assert.deepEqual(
    steps[install],
    audit.jobs.audit.steps.find((step) => step.name === 'Install Zizmor'),
  );
});

test('policy checkout uses the workflow commit on the base branch, never the PR head', () => {
  const checkout = workflow.jobs.validate.steps.find(
    (step) => /^actions\/checkout@[a-f0-9]{40}$/.test(step.uses),
  );
  assert.equal(checkout.with.ref, '${{ github.sha }}');
  assert.equal(checkout.with['persist-credentials'], false);
});

test('PR Checks runs on PR events only, with one concurrency group per PR', () => {
  assert.deepEqual(Object.keys(workflow.on), ['pull_request_target']);
  assert.equal(workflow.concurrency.group, 'pr-validation-${{ github.event.pull_request.number }}');
  assert.equal(workflow.concurrency['cancel-in-progress'], true);
});

test('the PR Checks comment exposes required actions to the follow-up workflow', async () => {
  const { parseRequiredActions } = require('./pr-followup.cjs');
  const result = await run({ body: '## Description\nFix the backend import.' });
  assert.equal(result.failures.length, 1);
  const comment = result.writes.find((w) => w.name === 'createComment').params.body;
  const actions = parseRequiredActions(comment);
  assert.ok(actions.length > 0);
  assert.ok(actions.some((action) => /Integrity & License/.test(action)));
});

test('the PR template uses the same checklist labels the workflow enforces', () => {
  const policy = require('./pr-policy.cjs');
  const template = readFileSync(resolve(__dirname, '../pull_request_template.md'), 'utf8');
  for (const label of [
    policy.LICENSE_ITEM,
    policy.PROOF_ITEM,
    policy.NO_VISIBLE_CHANGE_ITEM,
    '[MANDATORY for new feature] Alignment',
    '[MANDATORY for Mobile changes] Tested on device or emulator',
  ]) {
    assert.match(template, new RegExp(`- \\[ \\] \\*\\*${policy.escapeRegex(label)}\\*\\*`), label);
  }
  assert.doesNotMatch(template, /<details>/i);
});
