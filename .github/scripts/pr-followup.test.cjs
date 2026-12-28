const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { load } = require('js-yaml');
const followup = require('./pr-followup.cjs');
const policy = require('./pr-policy.cjs');

const workflow = load(
  readFileSync(resolve(__dirname, '../workflows/pr-followup.yml'), 'utf8'),
);

const NOW = Date.parse('2026-12-19T12:00:00Z');
const ago = (hours) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();
const HOUR = 60 * 60 * 1000;

function makePr(overrides = {}) {
  return {
    number: 42,
    node_id: 'PR_kwDOtest42',
    html_url: 'https://github.com/owner/repo/pull/42',
    state: 'open',
    draft: false,
    created_at: ago(30),
    updated_at: ago(2),
    title: 'fix: something',
    body: '## Description\n- [x] **[MANDATORY - ALL] Integrity & License**',
    user: { login: 'contributor', type: 'User' },
    author_association: 'CONTRIBUTOR',
    head: { sha: 'abc123', ref: 'fix/thing', repo: { full_name: 'contributor/repo' } },
    base: { ref: 'main', repo: { full_name: 'owner/repo' } },
    labels: [],
    ...overrides,
  };
}

function validationComment(actions, overrides = {}) {
  const lines = ['<!-- pr-validation-bot -->', '## PR Validation Results', ''];
  if (actions.length > 0) {
    lines.push(`### ❌ Required Actions (${actions.length})`, '');
    for (const action of actions) lines.push(`- ${action}`);
    lines.push('');
  } else {
    lines.push('### ✅ All checks passed. Thank you!', '');
  }
  lines.push('### ⚠️ Recommendations (1)', '', '- Link an issue', '');
  return {
    id: 10,
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body: lines.join('\n'),
    html_url: 'https://github.com/owner/repo/pull/42#issuecomment-10',
    created_at: ago(2),
    updated_at: ago(2),
    ...overrides,
  };
}

function failedRun(overrides = {}) {
  return {
    id: 1,
    workflow_id: 100,
    name: 'CI Tests',
    event: 'pull_request',
    status: 'completed',
    conclusion: 'failure',
    head_sha: 'abc123',
    html_url: 'https://github.com/owner/repo/actions/runs/1',
    created_at: ago(1.5),
    pull_requests: [{ number: 42 }],
    ...overrides,
  };
}

function thread(overrides = {}) {
  return {
    id: 'PRRT_1',
    isResolved: false,
    comments: {
      nodes: [{ author: { login: 'coderabbitai[bot]' }, createdAt: ago(1.5) }],
    },
    ...overrides,
  };
}

function makeGithub(state = {}) {
  const calls = {
    comments: [],
    drafts: [],
    pullsGet: [],
    statuses: [],
    labelsCreated: [],
    labelsAdded: [],
    labelsRemoved: [],
  };
  const pullsList = async () => ({});
  const filesList = async () => ({});
  const commentsList = async () => ({});
  const reviewsList = async () => ({});
  const reviewCommentsList = async () => ({});
  const github = {
    paginate: async (method, params) => {
      if (method === github.rest.pulls.list) return state.pulls || [];
      if (method === github.rest.issues.listComments) {
        return (state.comments && state.comments[params.issue_number]) || [];
      }
      if (method === github.rest.pulls.listReviews) {
        return (state.reviews && state.reviews[params.pull_number]) || [];
      }
      if (method === github.rest.pulls.listReviewComments) {
        return (state.reviewComments && state.reviewComments[params.pull_number]) || [];
      }
      if (method === github.rest.pulls.listFiles) {
        return state.files ? state.files[params.pull_number] || state.files : [];
      }
      if (method === github.rest.issues.listEventsForTimeline) {
        return (state.timeline && state.timeline[params.issue_number]) || [];
      }
      throw new Error(`Unexpected paginate call for ${method.name}`);
    },
    rest: {
      pulls: {
        list: pullsList,
        listFiles: filesList,
        listReviews: reviewsList,
        listReviewComments: reviewCommentsList,
        get: async ({ pull_number }) => {
          calls.pullsGet.push(pull_number);
          const base = (state.pulls || []).find((pr) => pr.number === pull_number);
          const refreshed = (state.refreshed && state.refreshed[pull_number]) || base;
          if (!refreshed) throw new Error(`PR #${pull_number} not found`);
          return { data: refreshed };
        },
      },
      issues: {
        listComments: commentsList,
        listEventsForTimeline: async () => ({}),
        createLabel: async (params) => {
          if (state.labelCreateError) throw state.labelCreateError;
          calls.labelsCreated.push(params.name);
          return { data: {} };
        },
        addLabels: async (params) => {
          if (state.labelError) throw state.labelError;
          calls.labelsAdded.push({ number: params.issue_number, labels: params.labels });
          return { data: {} };
        },
        removeLabel: async (params) => {
          if (state.labelError) throw state.labelError;
          calls.labelsRemoved.push({ number: params.issue_number, name: params.name });
          return { data: {} };
        },
        createComment: async (params) => {
          if (state.commentError) throw state.commentError;
          calls.comments.push(params);
          return { data: { id: 900 + calls.comments.length } };
        },
      },
      repos: {
        getCommit: async ({ ref }) => ({
          data: {
            commit: {
              committer: {
                date: (state.commitDates && state.commitDates[ref]) || ago(3),
              },
            },
          },
        }),
        getCombinedStatusForRef: async ({ ref }) => {
          const current =
            typeof state.currentStatuses === 'function'
              ? state.currentStatuses(ref)
              : state.currentStatuses || [];
          return { data: { statuses: current } };
        },
        createCommitStatus: async (params) => {
          calls.statuses.push(params);
          return { data: {} };
        },
      },
      actions: {
        listWorkflowRunsForRepo: async ({ head_sha, page = 1 }) => ({
          data: {
            workflow_runs:
              page === 1
                ? typeof state.runs === 'function'
                  ? state.runs(head_sha)
                  : state.runs || []
                : [],
          },
        }),
      },
    },
    graphql: async (query, variables) => {
      if (query.includes('convertPullRequestToDraft')) {
        calls.drafts.push(variables);
        return {
          convertPullRequestToDraft: {
            pullRequest: { id: variables.pullRequestId, isDraft: true },
          },
        };
      }
      if (query.includes('userContentEdits')) {
        const edits =
          (state.contentEdits && state.contentEdits[variables.number]) || [];
        return {
          repository: {
            pullRequest: { userContentEdits: { nodes: edits } },
          },
        };
      }
      if (query.includes('reviewThreads')) {
        const threads =
          typeof state.threads === 'function'
            ? state.threads(variables)
            : state.threads || [];
        return {
          repository: {
            pullRequest: {
              reviewThreads: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: threads,
              },
            },
          },
        };
      }
      throw new Error('Unexpected GraphQL query');
    },
  };
  return { github, calls };
}

function makeCore() {
  const info = [];
  const warnings = [];
  const failures = [];
  let summary = '';
  const core = {
    info: (message) => info.push(message),
    warning: (message) => warnings.push(message),
    setFailed: (message) => failures.push(message),
    summary: {
      addRaw(message) {
        summary += message;
        return this;
      },
      async write() {},
    },
  };
  return { core, info, warnings, failures, getSummary: () => summary };
}

async function run(state = {}, options = {}) {
  const { github, calls } = makeGithub(state);
  const coreState = makeCore();
  const results = await followup.runFollowup({
    github,
    context: { repo: { owner: 'owner', repo: 'repo' } },
    core: coreState.core,
    policy,
    now: NOW,
    ...options,
  });
  return { results, calls, ...coreState };
}

test('parseRequiredActions reads only the Required Actions bullets', () => {
  const actions = followup.parseRequiredActions(
    validationComment([
      '**[MANDATORY]** Check the "Integrity & License" checkbox.',
      '**[MANDATORY]** Start the PR title with a type prefix such as `feat:` or `fix:`.',
    ]).body,
  );
  assert.deepEqual(actions, [
    '**[MANDATORY]** Check the "Integrity & License" checkbox.',
    '**[MANDATORY]** Start the PR title with a type prefix such as `feat:` or `fix:`.',
  ]);
  assert.deepEqual(followup.parseRequiredActions(validationComment([]).body), []);
  assert.deepEqual(followup.parseRequiredActions('### ❌ Required Actions (1)\n\n- fake'), []);
});

test('findValidationComment picks the latest bot comment with the marker', () => {
  const old = validationComment(['old'], { id: 1, updated_at: ago(5) });
  const fresh = validationComment(['fresh'], { id: 2, updated_at: ago(2) });
  const human = {
    id: 3,
    user: { login: 'someone', type: 'User' },
    body: '<!-- pr-validation-bot --> fake',
    updated_at: ago(1),
  };
  assert.equal(followup.findValidationComment([old, human, fresh]), fresh);
  assert.equal(followup.findValidationComment([human]), null);
});

test('computeLastActivityMs counts human activity and PR Checks updates, not bots', () => {
  const last = followup.computeLastActivityMs({
    createdAt: ago(10),
    commitDate: ago(5),
    comments: [
      { user: { login: 'contributor', type: 'User' }, created_at: ago(4) },
      { user: { login: 'coderabbitai[bot]', type: 'Bot' }, created_at: ago(0.2) },
    ],
    reviews: [
      { user: { login: 'reviewer', type: 'User' }, submitted_at: ago(3) },
      { user: { login: 'strix[bot]', type: 'Bot' }, submitted_at: ago(0.1) },
    ],
    reviewComments: [
      { user: { login: 'reviewer', type: 'User' }, created_at: ago(3.5) },
      { user: { login: 'coderabbitai[bot]', type: 'Bot' }, created_at: ago(0.05) },
    ],
    validationComment: { updated_at: ago(2) },
  });
  assert.equal(last, NOW - 2 * HOUR);

  const rerun = followup.computeLastActivityMs({
    createdAt: ago(10),
    commitDate: ago(5),
    workflowRuns: [{ created_at: ago(6), updated_at: ago(0.5) }],
  });
  assert.equal(rerun, NOW - 0.5 * HOUR);
});

test('editing a human comment or review comment counts as activity, bot edits do not', () => {
  const editedComment = followup.computeLastActivityMs({
    createdAt: ago(30),
    commitDate: ago(26),
    comments: [
      {
        user: { login: 'contributor', type: 'User' },
        created_at: ago(28),
        updated_at: ago(2),
      },
      {
        user: { login: 'coderabbitai[bot]', type: 'Bot' },
        created_at: ago(28),
        updated_at: ago(0.1),
      },
    ],
  });
  assert.equal(editedComment, NOW - 2 * HOUR);

  const editedReviewComment = followup.computeLastActivityMs({
    createdAt: ago(30),
    commitDate: ago(26),
    reviewComments: [
      {
        user: { login: 'reviewer', type: 'User' },
        created_at: ago(28),
        updated_at: ago(1.5),
      },
      {
        user: { login: 'strix[bot]', type: 'Bot' },
        created_at: ago(28),
        updated_at: ago(0.1),
      },
    ],
  });
  assert.equal(editedReviewComment, NOW - 1.5 * HOUR);
});

test('human PR edits from GraphQL content edits count as activity, bot edits do not', async () => {
  const last = followup.computeLastActivityMs({
    createdAt: ago(30),
    commitDate: ago(26),
    timelineEvents: [
      {
        event: 'labeled',
        actor: { login: 'github-actions[bot]', type: 'Bot' },
        created_at: ago(0.1),
      },
    ],
    contentEdits: [
      { editedAt: ago(2), editor: { __typename: 'User', login: 'contributor' } },
      { editedAt: ago(0.1), editor: { __typename: 'Bot', login: 'coderabbitai' } },
    ],
  });
  assert.equal(last, NOW - 2 * HOUR);

  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment(
    ['**[MANDATORY]** Check the box.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const state = (edits) => ({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    contentEdits: { 42: edits },
  });
  const humanEdit = await run(
    state([
      { editedAt: ago(2), editor: { __typename: 'User', login: 'contributor' } },
    ]),
  );
  assert.equal(humanEdit.calls.drafts.length, 0);
  assert.deepEqual(humanEdit.results.drafted, []);
  assert.equal(humanEdit.calls.comments.length, 1);

  const botEdit = await run(
    state([
      { editedAt: ago(2), editor: { __typename: 'Bot', login: 'coderabbitai' } },
    ]),
  );
  assert.equal(botEdit.calls.drafts.length, 1);
  assert.deepEqual(botEdit.results.drafted, ['#42']);
});

test('run names and required actions cannot inject markdown or mentions into bot comments', async () => {
  const pr = makePr();
  const validation = validationComment([
    '**[MANDATORY]** Remove `bad](https://evil.example)` and @maintainer',
  ]);
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    runs: [
      failedRun({
        name: 'CI ](https://evil.example) @maintainer &commat;user',
      }),
    ],
  });
  assert.equal(result.calls.comments.length, 1);
  const body = result.calls.comments[0].body;
  assert.ok(
    body.includes(
      '- **[MANDATORY]** Remove `bad](https:\u200b//evil.example)` and @\u200bmaintainer',
    ),
  );
  assert.ok(
    body.includes(
      '- [CI \\](https:\u200b//evil.example) @\u200bmaintainer &\u200bcommat;user (failure)]',
    ),
  );
  assert.ok(!body.includes('@maintainer'));
  assert.ok(!body.includes('[CI ](https://evil.example)'));
  assert.ok(!body.includes('&commat;'));
});

test('required actions keep file names inert inside code spans', async () => {
  const pr = makePr();
  const validation = validationComment([
    '**Remove changes to:** `SparkyFitnessFrontend/public/locales/fr/ www.example.org/verify &#64;user .json`',
  ]);
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
  });
  assert.equal(result.calls.comments.length, 1);
  const body = result.calls.comments[0].body;
  assert.ok(
    body.includes(
      '`SparkyFitnessFrontend/public/locales/fr/ www\u200b.example.org/verify &\u200b#64;user .json`',
    ),
  );
  assert.doesNotMatch(body, /www\.example\.org/);
  assert.ok(!body.includes('&#64;user'));
});

test('latestFailedWorkflowRuns keeps the latest run per workflow and PR only', () => {
  const runs = [
    failedRun({ id: 1, workflow_id: 10, created_at: ago(4), conclusion: 'failure' }),
    failedRun({ id: 2, workflow_id: 10, created_at: ago(1), conclusion: 'success' }),
    failedRun({
      id: 3,
      workflow_id: 20,
      name: 'Docs Test',
      created_at: ago(2),
      conclusion: 'timed_out',
    }),
    failedRun({
      id: 4,
      workflow_id: 30,
      name: 'Other PR',
      created_at: ago(1),
      pull_requests: [{ number: 99 }],
    }),
    failedRun({
      id: 5,
      workflow_id: 40,
      name: 'Another workflow',
      created_at: ago(1),
      conclusion: 'success',
    }),
  ];
  const failed = followup.latestFailedWorkflowRuns(runs, 42);
  assert.deepEqual(failed.map((run) => run.name), ['Docs Test']);
});

test('threadsNeedingAuthor ignores threads the author answered last or that are resolved', () => {
  const threads = [
    thread({ id: 'bot-open' }),
    thread({
      id: 'author-answered',
      comments: {
        nodes: [{ author: { login: 'Contributor' }, createdAt: ago(0.5) }],
      },
    }),
    thread({
      id: 'resolved',
      isResolved: true,
      comments: {
        nodes: [{ author: { login: 'coderabbitai[bot]' }, createdAt: ago(1) }],
      },
    }),
    thread({
      id: 'bot-replied-again',
      comments: {
        nodes: [{ author: { login: 'coderabbitai[bot]' }, createdAt: ago(0.2) }],
      },
    }),
  ];
  assert.deepEqual(
    followup.threadsNeedingAuthor(threads, 'contributor').map((t) => t.id),
    ['bot-open', 'bot-replied-again'],
  );
});

test('an inactive PR with blockers gets one reminder that tags the author', async () => {
  const pr = makePr();
  const validation = validationComment([
    '**[MANDATORY]** Check the "Integrity & License" checkbox.',
  ]);
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    runs: [failedRun()],
    threads: [thread()],
  });

  assert.equal(result.calls.comments.length, 1);
  const comment = result.calls.comments[0];
  assert.equal(comment.issue_number, 42);
  assert.match(comment.body, /@contributor this PR has had no activity for 1 hour/);
  assert.match(comment.body, /Integrity & License/);
  assert.match(comment.body, /CI Tests \(failure\)/);
  assert.match(comment.body, /1 unresolved thread/);
  assert.match(comment.body, /24 hours/);
  assert.match(comment.body, /Ready for review/);
  assert.match(
    comment.body,
    new RegExp(followup.reminderMarker(followup.stateKey(pr, validation)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
  assert.equal(result.calls.drafts.length, 0);
  assert.deepEqual(result.results.reminders, ['#42']);
  assert.deepEqual(result.results.drafted, []);
  assert.deepEqual(result.failures, []);
  assert.match(result.getSummary(), /Reminders posted: \*\*1\*\* — #42/);
});

test('a reminder for the same PR state is not posted twice', async () => {
  const pr = makePr();
  const validation = validationComment([
    '**[MANDATORY]** Check the "Integrity & License" checkbox.',
  ]);
  const existingReminder = {
    id: 77,
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body: followup.reminderMarker(followup.stateKey(pr, validation)),
  };
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation, existingReminder] },
  });
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(result.results.reminders, []);
  assert.deepEqual(result.results.errors, []);
});

// A merge state of `null` makes the sweep re-read; tests do not wait for real.
const noWait = { sleep: async () => {} };
const conflictingPr = (overrides = {}) =>
  makePr({ mergeable: false, mergeable_state: 'dirty', ...overrides });

test('a PR with merge conflicts gets one notice tagging the author without waiting for idle time', async () => {
  const pr = makePr({ updated_at: ago(0.1) });
  const result = await run(
    { pulls: [pr], refreshed: { 42: conflictingPr({ updated_at: ago(0.1) }) } },
    { now: NOW },
  );
  assert.equal(result.calls.comments.length, 1);
  const { body, issue_number: issueNumber } = result.calls.comments[0];
  assert.equal(issueNumber, 42);
  assert.match(body, /@contributor this PR has merge conflicts with `main`/);
  assert.match(body, /update your branch/);
  assert.ok(body.includes(followup.conflictMarker('abc123')));
  assert.deepEqual(result.results.conflicts, ['#42']);
  assert.deepEqual(result.results.reminders, []);
  assert.deepEqual(result.results.errors, []);
  assert.match(result.getSummary(), /Merge conflict notices posted: \*\*1\*\* — #42/);
});

test('the merge conflict notice is not repeated for the same head commit but is for a new one', async () => {
  const existing = {
    id: 78,
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body: followup.conflictMarker('abc123'),
  };
  const same = await run({
    pulls: [makePr()],
    refreshed: { 42: conflictingPr() },
    comments: { 42: [existing] },
  });
  assert.equal(same.calls.comments.length, 0);
  assert.deepEqual(same.results.conflicts, []);

  const newHead = { ...makePr().head, sha: 'def456' };
  const pushed = await run({
    pulls: [makePr({ head: newHead })],
    refreshed: { 42: conflictingPr({ head: newHead }) },
    comments: { 42: [existing] },
  });
  assert.equal(pushed.calls.comments.length, 1);
  assert.ok(pushed.calls.comments[0].body.includes(followup.conflictMarker('def456')));
});

test('a PR whose merge state is unknown or clean gets no conflict notice', async () => {
  const unknown = await run(
    {
      pulls: [makePr()],
      refreshed: { 42: makePr({ mergeable: null, mergeable_state: 'unknown' }) },
    },
    noWait,
  );
  assert.equal(unknown.calls.comments.length, 0);
  const clean = await run({
    pulls: [makePr()],
    refreshed: { 42: makePr({ mergeable: true, mergeable_state: 'clean' }) },
  });
  assert.equal(clean.calls.comments.length, 0);
  assert.equal(followup.isConflicting({ mergeable: null }), false);
  assert.equal(followup.isConflicting({ mergeable_state: 'dirty' }), true);
});

test('draft, owner and bot PRs get no conflict notice', async () => {
  const result = await run({
    pulls: [
      makePr({ number: 50, draft: true }),
      makePr({ number: 51, user: { login: 'owner', type: 'User' } }),
      makePr({ number: 52, user: { login: 'dependabot[bot]', type: 'Bot' } }),
    ],
    refreshed: {
      50: conflictingPr({ number: 50, draft: true }),
      51: conflictingPr({ number: 51 }),
      52: conflictingPr({ number: 52 }),
    },
  });
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(result.results.conflicts, []);
});

test('a PR drafted or closed since the sweep listed it gets no conflict notice', async () => {
  for (const change of [{ draft: true }, { state: 'closed' }]) {
    const result = await run({
      pulls: [makePr()],
      refreshed: { 42: conflictingPr(change) },
    });
    assert.equal(result.calls.comments.length, 0);
    assert.deepEqual(result.results.conflicts, []);
    assert.deepEqual(result.results.errors, []);
  }
});

test('dry run reports a merge conflict notice without posting it', async () => {
  const result = await run(
    { pulls: [makePr()], refreshed: { 42: conflictingPr() } },
    { dryRun: true },
  );
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(result.results.conflicts, ['#42 (dry run)']);
});

test('merge conflicts turn PR Readiness red, alone or with other blockers', async () => {
  assert.deepEqual(followup.readinessStatus({ conflicting: true }), {
    state: 'failure',
    description: 'Not ready: merge conflicts with the base branch',
  });
  const alone = await run({
    pulls: [makePr()],
    refreshed: { 42: conflictingPr() },
    comments: { 42: [validationComment([])] },
  });
  const status = alone.calls.statuses.find((s) => s.context === 'PR Readiness #42');
  assert.equal(status.state, 'failure');
  assert.match(status.description, /merge conflicts/);

  const withThread = await run({
    pulls: [makePr()],
    refreshed: { 42: conflictingPr() },
    comments: { 42: [validationComment([])] },
    threads: [thread()],
  });
  const combined = withThread.calls.statuses.find((s) => s.context === 'PR Readiness #42');
  assert.match(combined.description, /^Not ready: merge conflicts with the base branch; 1 unresolved thread/);
});

test('the conflict reason survives the status description limit with many other blockers', () => {
  const runs = ['CI Tests', 'PR Validation Tests', 'Build docs to test they work'].map(
    (name) => ({ name }),
  );
  const status = followup.readinessStatus({
    conflicting: true,
    requiredActions: ['one action'],
    ciFailed: runs,
    threads: [{}],
  });
  assert.equal(status.state, 'failure');
  assert.ok(status.description.length <= 140);
  assert.match(status.description, /^Not ready: merge conflicts with the base branch; /);
});

test('a PR whose head changed since the sweep listed it is skipped until the next sweep', async () => {
  const result = await run({
    pulls: [makePr()],
    refreshed: { 42: conflictingPr({ head: { ...makePr().head, sha: 'newhead' } }) },
    comments: { 42: [validationComment([])] },
  });
  assert.equal(result.calls.comments.length, 0);
  assert.equal(result.calls.statuses.length, 0);
  assert.deepEqual(result.results.conflicts, []);
  assert.deepEqual(result.results.errors, []);
});

test('a drafted, unknown or clean merge state does not turn PR Readiness red for conflicts', async () => {
  for (const refreshed of [
    conflictingPr({ draft: true }),
    makePr({ mergeable: null, mergeable_state: 'unknown' }),
    makePr({ mergeable: true, mergeable_state: 'clean' }),
  ]) {
    const result = await run(
      {
        pulls: [makePr()],
        refreshed: { 42: refreshed },
        comments: { 42: [validationComment([])] },
      },
      noWait,
    );
    const status = result.calls.statuses.find((s) => s.context === 'PR Readiness #42');
    assert.doesNotMatch(status.description, /merge conflicts/);
  }
});

test('an unknown merge state is pending, never PASS, and clears an earlier PASS', async () => {
  assert.deepEqual(followup.readinessStatus({ mergeUnknown: true }), {
    state: 'pending',
    description: 'Waiting: merge state not computed yet',
  });
  // Real blockers still win over an unknown merge state.
  assert.equal(
    followup.readinessStatus({ mergeUnknown: true, threads: [{}] }).state,
    'failure',
  );

  const unknown = makePr({ mergeable: null, mergeable_state: 'unknown' });
  const result = await run(
    {
      pulls: [makePr({ labels: [labelNamed('PASS')] })],
      refreshed: { 42: unknown },
      comments: { 42: [validationComment([])] },
    },
    noWait,
  );
  const status = result.calls.statuses.find((s) => s.context === 'PR Readiness #42');
  assert.equal(status.state, 'pending');
  assert.match(status.description, /merge state not computed yet/);
  assert.deepEqual(result.calls.labelsAdded, []);
  assert.deepEqual(result.calls.labelsRemoved, [{ number: 42, name: 'PASS' }]);
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(result.results.errors, []);
  // One read plus two re-reads, then it gives up until the next sweep.
  assert.equal(result.calls.pullsGet.filter((n) => n === 42).length, 3);
});

test('a failed re-read keeps the unknown state, so the PR is not shown as ready', async () => {
  let reads = 0;
  const { github, calls } = makeGithub({
    pulls: [makePr({ labels: [labelNamed('PASS')] })],
    comments: { 42: [validationComment([])] },
  });
  github.rest.pulls.get = async () => {
    if (++reads === 1) return { data: makePr({ mergeable: null, mergeable_state: 'unknown' }) };
    throw new Error('rate limited');
  };
  const coreState = makeCore();
  const results = await followup.runFollowup({
    github,
    context: { repo: { owner: 'owner', repo: 'repo' } },
    core: coreState.core,
    policy,
    now: NOW,
    sleep: async () => {},
  });
  assert.match(results.errors[0], /merge state: rate limited/);
  const status = calls.statuses.find((s) => s.context === 'PR Readiness #42');
  assert.equal(status.state, 'pending');
  assert.match(status.description, /merge state not computed yet/);
  assert.deepEqual(calls.labelsAdded, []);
  assert.deepEqual(calls.labelsRemoved, [{ number: 42, name: 'PASS' }]);
});

test('a merge state that becomes known on a re-read is used', async () => {
  let reads = 0;
  const { github, calls } = makeGithub({
    pulls: [makePr()],
    comments: { 42: [validationComment([])] },
  });
  github.rest.pulls.get = async () => ({
    data:
      ++reads === 1
        ? makePr({ mergeable: null, mergeable_state: 'unknown' })
        : conflictingPr(),
  });
  const waits = [];
  const coreState = makeCore();
  await followup.runFollowup({
    github,
    context: { repo: { owner: 'owner', repo: 'repo' } },
    core: coreState.core,
    policy,
    now: NOW,
    sleep: async (ms) => waits.push(ms),
  });
  assert.equal(reads, 2);
  assert.deepEqual(waits, [2000]);
  const status = calls.statuses.find((s) => s.context === 'PR Readiness #42');
  assert.equal(status.state, 'failure');
  assert.match(status.description, /merge conflicts/);
  assert.deepEqual(calls.labelsAdded, [{ number: 42, labels: ['FAIL'] }]);
  assert.equal(calls.comments.length, 1);
});

test('an unreadable merge state is reported without stopping PR Readiness or the notice step', async () => {
  const { github, calls } = makeGithub({
    pulls: [makePr()],
    comments: { 42: [validationComment([])] },
  });
  github.rest.pulls.get = async () => {
    throw new Error('rate limited');
  };
  const coreState = makeCore();
  const results = await followup.runFollowup({
    github,
    context: { repo: { owner: 'owner', repo: 'repo' } },
    core: coreState.core,
    policy,
    now: NOW,
  });
  assert.match(results.errors[0], /merge state: rate limited/);
  assert.ok(calls.statuses.some((s) => s.context === 'PR Readiness #42'));
  assert.equal(calls.comments.length, 0);
});

const labelNamed = (name) => ({ name });
const cleanState = (overrides = {}) => ({
  pulls: [makePr()],
  comments: { 42: [validationComment([])] },
  ...overrides,
});

test('a PR with open blockers gets the FAIL label and a clean PR gets PASS', async () => {
  const red = await run(cleanState({ threads: [thread()] }));
  assert.deepEqual(red.calls.labelsCreated, ['FAIL']);
  assert.deepEqual(red.calls.labelsAdded, [{ number: 42, labels: ['FAIL'] }]);
  assert.deepEqual(red.results.labels, ['#42 (FAIL)']);
  assert.match(red.getSummary(), /PASS\/FAIL labels updated: \*\*1\*\* — #42 \(FAIL\)/);

  const green = await run(cleanState());
  assert.deepEqual(green.calls.labelsAdded, [{ number: 42, labels: ['PASS'] }]);
  assert.deepEqual(green.calls.labelsRemoved, []);
});

test('a PR whose result changes swaps the label and a pending PR clears it', async () => {
  const swapped = await run(
    cleanState({ pulls: [makePr({ labels: [labelNamed('FAIL'), labelNamed('bug')] })] }),
  );
  assert.deepEqual(swapped.calls.labelsAdded, [{ number: 42, labels: ['PASS'] }]);
  assert.deepEqual(swapped.calls.labelsRemoved, [{ number: 42, name: 'FAIL' }]);

  // No PR Checks comment yet: readiness is pending, so neither label applies.
  const pending = await run({
    pulls: [makePr({ labels: [labelNamed('PASS'), labelNamed('bug')] })],
  });
  assert.deepEqual(pending.calls.labelsAdded, []);
  assert.deepEqual(pending.calls.labelsRemoved, [{ number: 42, name: 'PASS' }]);
});

test('labels are not rewritten when the PR already carries the right one', async () => {
  const result = await run(
    cleanState({ pulls: [makePr({ labels: [labelNamed('PASS')] })] }),
  );
  assert.deepEqual(result.calls.labelsAdded, []);
  assert.deepEqual(result.calls.labelsRemoved, []);
  assert.deepEqual(result.calls.labelsCreated, []);
  assert.deepEqual(result.results.labels, []);
});

test('bot and automation PRs are always PASS and drafts lose their label', async () => {
  const sameRepo = { full_name: 'owner/repo' };
  const result = await run({
    pulls: [
      makePr({
        number: 5,
        user: { login: 'dependabot[bot]', type: 'Bot' },
        head: { sha: 'sha5', ref: 'dependabot/x', repo: sameRepo },
      }),
      makePr({
        number: 6,
        user: { login: 'ci-bot', type: 'User' },
        head: { sha: 'sha6', ref: 'ci/schema-backup-sync', repo: sameRepo },
        labels: [labelNamed('FAIL')],
      }),
      makePr({ number: 7, draft: true, head: { sha: 'sha7' }, labels: [labelNamed('PASS')] }),
      makePr({ number: 8, author_association: 'OWNER', head: { sha: 'sha8' } }),
    ],
    commentError: null,
  });
  assert.deepEqual(result.calls.labelsAdded, [
    { number: 5, labels: ['PASS'] },
    { number: 6, labels: ['PASS'] },
  ]);
  assert.deepEqual(result.calls.labelsRemoved, [
    { number: 6, name: 'FAIL' },
    { number: 7, name: 'PASS' },
  ]);
});

test('the owner PR gets the status and label but no reminder, notice or draft', async () => {
  const owned = (overrides = {}) =>
    makePr({
      author_association: 'OWNER',
      user: { login: 'owner', type: 'User' },
      updated_at: ago(30),
      ...overrides,
    });
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(29), created_at: ago(30) },
  );
  const red = await run({
    pulls: [owned()],
    refreshed: { 42: conflictingPr({ author_association: 'OWNER', user: { login: 'owner', type: 'User' } }) },
    comments: { 42: [validation] },
    commitDates: { abc123: ago(30) },
    threads: [thread()],
  });
  const status = red.calls.statuses.find((s) => s.context === 'PR Readiness #42');
  assert.equal(status.state, 'failure');
  assert.match(status.description, /merge conflicts/);
  assert.deepEqual(red.calls.labelsAdded, [{ number: 42, labels: ['FAIL'] }]);
  assert.equal(red.calls.comments.length, 0);
  assert.equal(red.calls.drafts.length, 0);
  assert.deepEqual(red.results.reminders, []);
  assert.deepEqual(red.results.conflicts, []);
  assert.deepEqual(red.results.drafted, []);

  const green = await run({
    pulls: [owned()],
    comments: { 42: [validationComment([])] },
  });
  assert.deepEqual(green.calls.labelsAdded, [{ number: 42, labels: ['PASS'] }]);
});

test('a dry run reports label changes without writing them', async () => {
  const result = await run(cleanState({ threads: [thread()] }), { dryRun: true });
  assert.deepEqual(result.calls.labelsAdded, []);
  assert.deepEqual(result.calls.labelsCreated, []);
  assert.deepEqual(result.results.labels, ['#42 (FAIL, dry run)']);
});

test('a label failure is reported without stopping PR Readiness', async () => {
  const result = await run(
    cleanState({ threads: [thread()], labelError: new Error('label denied') }),
  );
  assert.equal(result.results.errors.length, 1);
  assert.match(result.results.errors[0], /label: label denied/);
  assert.ok(result.calls.statuses.some((s) => s.context === 'PR Readiness #42'));
});

test('a PR converted to draft loses its result label', async () => {
  const pr = makePr({ updated_at: ago(26), labels: [labelNamed('FAIL')] });
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    threads: [thread()],
  });
  assert.equal(result.calls.drafts.length, 1);
  // Both are cleared outright, since the sweep may have just added one.
  assert.deepEqual(
    result.calls.labelsRemoved.map((l) => l.name).sort(),
    ['FAIL', 'PASS'],
  );
  assert.deepEqual(result.calls.labelsAdded, []);
});

test('resultLabelFor maps readiness states to labels', () => {
  assert.equal(followup.resultLabelFor('success'), 'PASS');
  assert.equal(followup.resultLabelFor('failure'), 'FAIL');
  assert.equal(followup.resultLabelFor('pending'), null);
});

test('a failed merge conflict notice is reported without stopping the sweep', async () => {
  const result = await run({
    pulls: [makePr()],
    refreshed: { 42: conflictingPr() },
    commentError: new Error('comment denied'),
  });
  assert.equal(result.results.errors.length, 1);
  assert.match(result.results.errors[0], /merge conflict notice: comment denied/);
});

test('an inactive PR with blockers is converted to draft after 24 hours', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    threads: [thread()],
  });

  assert.deepEqual(result.calls.drafts, [{ pullRequestId: 'PR_kwDOtest42' }]);
  assert.equal(result.calls.statuses[0].state, 'failure');
  assert.equal(result.calls.comments.length, 1);
  const comment = result.calls.comments[0];
  assert.match(comment.body, /<!-- pr-hygiene-draft key=[0-9a-f]{16} -->/);
  assert.match(comment.body, /@contributor this PR was converted to \*\*draft\*\*/);
  assert.match(comment.body, /no activity for 24 hours/);
  assert.match(comment.body, /How to resubmit/);
  assert.match(comment.body, /Ready for review/);
  assert.match(comment.body, /7 days/);
  assert.match(comment.body, /1 unresolved thread/);
  assert.deepEqual(result.results.drafted, ['#42']);
  assert.deepEqual(result.results.errors, []);
});

test('a PR missing the mandatory license acknowledgment is not converted to draft', async () => {
  const pr = makePr({
    updated_at: ago(26),
    body: '## Description\nNo checkbox here.',
  });
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    threads: [thread()],
  });
  assert.equal(result.calls.drafts.length, 0);
  assert.deepEqual(result.results.drafted, []);
  assert.equal(result.calls.comments.length, 1);
  assert.match(result.calls.comments[0].body, /@contributor this PR has had no activity/);
});

test('a PR that changed just before draft conversion is skipped', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    refreshed: { 42: { ...pr, draft: true } },
  });
  assert.equal(result.calls.drafts.length, 0);
  assert.equal(result.calls.comments.length, 0);
});

test('a recent PR update skips draft conversion', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    refreshed: { 42: { ...pr, updated_at: ago(0.1) } },
  });
  assert.equal(result.calls.drafts.length, 0);
  assert.equal(result.calls.comments.length, 0);
});

test('blockers cleared before draft conversion are skipped', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment([], {
    updated_at: ago(25),
    created_at: ago(30),
  });
  let threadReads = 0;
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    threads: () => (++threadReads === 1 ? [thread()] : []),
  });
  assert.equal(result.calls.drafts.length, 0);
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(
    result.calls.statuses.map((status) => status.state),
    ['failure', 'success'],
  );
});

test('blockers cleared before draft conversion also move the label to PASS', async () => {
  const pr = makePr({ updated_at: ago(26), labels: [labelNamed('FAIL')] });
  const validation = validationComment([], {
    updated_at: ago(25),
    created_at: ago(30),
  });
  let threadReads = 0;
  const result = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    commitDates: { abc123: ago(26) },
    threads: () => (++threadReads === 1 ? [thread()] : []),
  });
  assert.equal(result.calls.drafts.length, 0);
  assert.deepEqual(result.calls.labelsAdded, [{ number: 42, labels: ['PASS'] }]);
  assert.deepEqual(result.calls.labelsRemoved, [{ number: 42, name: 'FAIL' }]);
});

test('recent human activity pauses the reminder and draft steps', async () => {
  const pr = makePr();
  const validation = validationComment(
    ['**[MANDATORY]** Check the "Integrity & License" checkbox.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr],
    comments: {
      42: [
        validation,
        {
          id: 50,
          user: { login: 'contributor', type: 'User' },
          created_at: ago(0.25),
        },
      ],
    },
    commitDates: { abc123: ago(26) },
  });
  assert.equal(result.calls.comments.length, 0);
  assert.equal(result.calls.drafts.length, 0);
  assert.deepEqual(result.results.reminders, []);
  assert.deepEqual(result.results.drafted, []);
});

test('draft, owner, bot, automation, and blocked-free PRs are skipped; member and collaborator PRs are tracked', async () => {
  const validation = validationComment([
    '**[MANDATORY]** Check the "Integrity & License" checkbox.',
  ]);
  const state = {
    pulls: [
      makePr({ number: 1, draft: true, head: { sha: 'sha1' } }),
      makePr({ number: 2, author_association: 'OWNER', head: { sha: 'sha2' } }),
      makePr({ number: 3, author_association: 'MEMBER', head: { sha: 'sha3' } }),
      makePr({ number: 4, author_association: 'COLLABORATOR', head: { sha: 'sha4' } }),
      makePr({
        number: 5,
        user: { login: 'dependabot[bot]', type: 'Bot' },
        head: { sha: 'sha5' },
      }),
      makePr({
        number: 6,
        user: { login: 'ci-bot', type: 'User' },
        head: {
          sha: 'sha6',
          ref: 'ci/schema-backup-sync',
          repo: { full_name: 'owner/repo' },
        },
      }),
      makePr({
        number: 7,
        user: { login: 'contributor2', type: 'User' },
        head: { sha: 'sha7' },
      }),
    ],
    comments: {
      1: [validation],
      3: [validationComment([])],
      4: [validationComment([])],
      7: [validationComment([])],
    },
    threads: [],
    runs: [],
  };

  const result = await run(state);
  assert.equal(result.calls.comments.length, 0);
  assert.equal(result.calls.drafts.length, 0);
  assert.equal(result.results.skipped.length, 3);
  assert.deepEqual(result.results.reminders, []);
  // PRs #2 (OWNER, status only), #3 (MEMBER), #4 (COLLABORATOR) and #7 (CONTRIBUTOR)
  // get a status; draft, bot and automation PRs get none.
  assert.deepEqual(
    result.calls.statuses.map((status) => status.sha),
    ['sha2', 'sha3', 'sha4', 'sha7'],
  );
});

test('an unresolved thread answered by the author last is not a blocker', async () => {
  const pr = makePr();
  const result = await run({
    pulls: [pr],
    comments: { 42: [validationComment([])] },
    threads: [
      thread({
        comments: {
          nodes: [{ author: { login: 'contributor' }, createdAt: ago(3) }],
        },
      }),
    ],
  });
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(result.results.reminders, []);
});

test('a later successful workflow run clears an earlier failure on the same head', async () => {
  const pr = makePr();
  const result = await run({
    pulls: [pr],
    comments: { 42: [validationComment([])] },
    runs: [
      failedRun({ id: 1, conclusion: 'failure', created_at: ago(3) }),
      failedRun({ id: 2, conclusion: 'success', created_at: ago(2) }),
    ],
  });
  assert.equal(result.calls.comments.length, 0);
  assert.deepEqual(result.results.reminders, []);
});

test('PR Readiness is green for a clean PR and is not rewritten when unchanged', async () => {
  const pr = makePr();
  const result = await run({
    pulls: [pr],
    comments: { 42: [validationComment([])] },
    files: [{ filename: 'README.md' }],
  });
  assert.equal(result.calls.statuses.length, 1);
  const status = result.calls.statuses[0];
  assert.equal(status.sha, 'abc123');
  assert.equal(status.context, 'PR Readiness #42');
  assert.equal(status.state, 'success');
  assert.equal(status.description, 'Ready for review');
  assert.equal(status.target_url, pr.html_url);
  assert.deepEqual(result.results.readiness, ['#42 (success)']);

  const unchanged = await run({
    pulls: [pr],
    comments: { 42: [validationComment([])] },
    currentStatuses: [
      {
        context: 'PR Readiness #42',
        state: 'success',
        description: 'Ready for review',
      },
    ],
  });
  assert.equal(unchanged.calls.statuses.length, 0);
  assert.deepEqual(unchanged.results.readiness, []);
});

test('PR Readiness contexts are scoped per PR when two PRs share a head SHA', async () => {
  const prA = makePr({ number: 42, head: { sha: 'same123' } });
  const prB = makePr({
    number: 43,
    head: { sha: 'same123' },
    html_url: 'https://github.com/owner/repo/pull/43',
  });
  const result = await run({
    pulls: [prA, prB],
    comments: { 42: [validationComment([])], 43: [validationComment([])] },
    files: [{ filename: 'README.md' }],
  });
  assert.deepEqual(
    result.calls.statuses.map((status) => status.context).sort(),
    ['PR Readiness #42', 'PR Readiness #43'],
  );
});

test('PR Readiness ignores CI runs from before a ready_for_review resubmission', async () => {
  const pr = makePr();
  const validation = validationComment([]);
  const resubmitted = {
    42: [
      {
        event: 'ready_for_review',
        created_at: ago(2),
        actor: { login: 'contributor', type: 'User' },
      },
    ],
  };
  const oldRun = failedRun({
    id: 1,
    workflow_id: 100,
    conclusion: 'success',
    created_at: ago(5),
  });
  const pending = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    runs: [oldRun],
    files: [{ filename: 'SparkyFitnessFrontend/src/a.tsx' }],
    timeline: resubmitted,
  });
  assert.equal(pending.calls.statuses.length, 1);
  assert.equal(pending.calls.statuses[0].state, 'pending');
  assert.equal(pending.calls.statuses[0].description, 'Waiting: CI has not started');

  const freshRun = failedRun({
    id: 2,
    workflow_id: 100,
    conclusion: 'success',
    created_at: ago(1),
  });
  const ready = await run({
    pulls: [pr],
    comments: { 42: [validation] },
    runs: [oldRun, freshRun],
    files: [{ filename: 'SparkyFitnessFrontend/src/a.tsx' }],
    timeline: resubmitted,
  });
  assert.equal(ready.calls.statuses.length, 1);
  assert.equal(ready.calls.statuses[0].state, 'success');
});

test('PR Readiness is red for validation errors, failed CI and unresolved threads', async () => {
  const result = await run({
    pulls: [makePr()],
    comments: { 42: [validationComment(['**[MANDATORY]** Check the box.'])] },
    runs: [failedRun()],
    threads: [thread()],
  });
  assert.equal(result.calls.statuses.length, 1);
  const status = result.calls.statuses[0];
  assert.equal(status.state, 'failure');
  assert.match(status.description, /^Not ready: PR Checks failed \(1 required action\)/);
  assert.match(status.description, /CI failed \(CI Tests\)/);
  assert.match(status.description, /1 unresolved thread/);
  assert.ok(status.description.length <= 140);
});

test('PR Readiness waits while CI runs or PR Checks has not commented', async () => {
  const running = await run({
    pulls: [makePr()],
    comments: { 42: [validationComment([])] },
    runs: [
      failedRun({
        status: 'in_progress',
        conclusion: null,
        created_at: ago(0.2),
      }),
    ],
  });
  assert.equal(running.calls.statuses.length, 1);
  assert.equal(running.calls.statuses[0].state, 'pending');
  assert.match(running.calls.statuses[0].description, /CI running \(CI Tests\)/);

  const noComment = await run({
    pulls: [makePr()],
    comments: { 42: [] },
  });
  assert.equal(noComment.calls.statuses.length, 1);
  assert.equal(noComment.calls.statuses[0].state, 'pending');
  assert.equal(noComment.calls.statuses[0].description, 'Waiting: PR Checks pending');
});

test('PR Readiness clears to green after threads resolve and CI passes', async () => {
  const result = await run({
    pulls: [makePr()],
    comments: { 42: [validationComment([])] },
    runs: [failedRun({ conclusion: 'success' })],
    threads: [thread({ isResolved: true })],
    currentStatuses: [
      {
        context: 'PR Readiness #42',
        state: 'failure',
        description: 'Not ready: 1 unresolved thread',
      },
    ],
  });
  assert.equal(result.calls.statuses.length, 1);
  assert.equal(result.calls.statuses[0].state, 'success');
  assert.equal(result.calls.statuses[0].description, 'Ready for review');
});

test('PR Readiness waits when expected CI has not started and when PR Checks is stale', async () => {
  const notStarted = await run({
    pulls: [makePr()],
    comments: { 42: [validationComment([])] },
    files: [{ filename: 'SparkyFitnessFrontend/src/a.tsx' }],
  });
  assert.equal(notStarted.calls.statuses.length, 1);
  assert.equal(notStarted.calls.statuses[0].state, 'pending');
  assert.equal(notStarted.calls.statuses[0].description, 'Waiting: CI has not started');

  const stale = validationComment(['**[MANDATORY]** Check the box.']);
  stale.body += '\n<!-- pr-validation-sha deadbeef -->';
  const staleResult = await run({
    pulls: [makePr()],
    comments: { 42: [stale] },
    runs: [failedRun({ conclusion: 'success' })],
  });
  assert.equal(staleResult.calls.statuses.length, 1);
  assert.equal(staleResult.calls.statuses[0].state, 'pending');
  assert.equal(staleResult.calls.statuses[0].description, 'Waiting: PR Checks pending');
  assert.equal(staleResult.calls.comments.length, 0);
});

test('cancelled and approval-waiting CI runs are classified consistently', () => {
  const cancelled = [failedRun({ conclusion: 'cancelled' })];
  assert.deepEqual(
    followup.latestFailedWorkflowRuns(cancelled, 42).map((run) => run.name),
    ['CI Tests'],
  );
  assert.deepEqual(
    followup.workflowReadiness(cancelled, 42).failed.map((run) => run.name),
    ['CI Tests'],
  );
  const waiting = [failedRun({ status: 'completed', conclusion: 'action_required' })];
  assert.deepEqual(
    followup.workflowReadiness(waiting, 42).pending.map((run) => run.name),
    ['CI Tests'],
  );
  assert.deepEqual(followup.latestFailedWorkflowRuns(waiting, 42), []);
});

test('PR Readiness keeps its description within the GitHub limit', () => {
  const longName = 'Very long workflow name '.repeat(10).trim();
  const status = followup.readinessStatus({
    ciFailed: [{ name: longName }],
    threads: [{}],
  });
  assert.equal(status.state, 'failure');
  assert.ok(status.description.length <= 140);
  assert.match(status.description, /\.\.\.$/);
});

test('dry run reports actions without posting comments, statuses or converting PRs', async () => {
  const pr = makePr();
  const reminderState = {
    pulls: [pr],
    comments: { 42: [validationComment(['**[MANDATORY]** Check the box.'])] },
  };
  const reminder = await run(reminderState, { dryRun: true });
  assert.equal(reminder.calls.comments.length, 0);
  assert.equal(reminder.calls.drafts.length, 0);
  assert.equal(reminder.calls.statuses.length, 0);
  assert.ok(reminder.info.some((line) => /PR Readiness/.test(line)));
  assert.deepEqual(reminder.results.reminders, ['#42 (dry run)']);
  assert.match(reminder.getSummary(), /Dry run/);

  const draftState = {
    pulls: [makePr({ updated_at: ago(26) })],
    comments: {
      42: [
        validationComment(['**[MANDATORY]** Check the box.'], {
          updated_at: ago(25),
          created_at: ago(30),
        }),
      ],
    },
    commitDates: { abc123: ago(26) },
  };
  const draft = await run(draftState, { dryRun: true });
  assert.equal(draft.calls.comments.length, 0);
  assert.equal(draft.calls.drafts.length, 0);
  assert.equal(draft.calls.statuses.length, 0);
  assert.deepEqual(draft.results.drafted, ['#42 (dry run)']);
});

test('dry run applies the same draft eligibility checks as the live run', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment(['**[MANDATORY]** Check the box.'], {
    updated_at: ago(25),
    created_at: ago(30),
  });
  const recentlyUpdated = await run(
    {
      pulls: [pr],
      comments: { 42: [validation] },
      commitDates: { abc123: ago(26) },
      refreshed: { 42: { ...pr, updated_at: ago(0.1) } },
    },
    { dryRun: true },
  );
  assert.deepEqual(recentlyUpdated.results.drafted, []);
  assert.equal(recentlyUpdated.calls.drafts.length, 0);

  const alreadyDraft = await run(
    {
      pulls: [pr],
      comments: { 42: [validation] },
      commitDates: { abc123: ago(26) },
      refreshed: { 42: { ...pr, draft: true } },
    },
    { dryRun: true },
  );
  assert.deepEqual(alreadyDraft.results.drafted, []);
  assert.equal(alreadyDraft.calls.drafts.length, 0);
});

test('a failed draft notice is reported without stopping other PRs', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const validation = validationComment(
    ['**[MANDATORY]** Check the box.'],
    { updated_at: ago(25), created_at: ago(30) },
  );
  const result = await run({
    pulls: [pr, makePr({ number: 43, head: { ...makePr().head, sha: 'def456' } })],
    comments: {
      42: [validation],
      43: [validationComment(['**[MANDATORY]** Check the box.'])],
    },
    commitDates: { abc123: ago(26), def456: ago(26) },
    commentError: new Error('comment denied'),
  });
  assert.equal(result.calls.drafts.length, 1);
  assert.equal(result.calls.comments.length, 0);
  assert.equal(result.results.errors.length, 2);
  assert.equal(result.failures.length, 1);
});

test('path-filtered CI workflows restart on ready_for_review', () => {
  for (const file of [
    'docs-test.yml',
    'home-assistant.yml',
    'helm-tests.yml',
    'pr-validation-tests.yml',
    'zizmor.yml',
  ]) {
    const config = load(
      readFileSync(resolve(__dirname, '../workflows', file), 'utf8'),
    );
    assert.ok(config.on.pull_request.types.includes('ready_for_review'), file);
  }
});

test('the follow-up workflow runs every 15 minutes with pinned actions and dry-run dispatch', () => {
  // Off the top of the hour, where GitHub delays and drops scheduled runs.
  assert.equal(workflow.on.schedule[0].cron, '7,22,37,52 * * * *');
  assert.deepEqual(workflow.on.workflow_run.workflows, [
    'CI Tests',
    'PR Checks',
    'PR Review Activity',
    'GitHub Actions security',
  ]);
  assert.deepEqual(workflow.on.issue_comment.types, ['created']);
  // A merge can leave other open PRs conflicting; the push starts a full sweep.
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.deepEqual(workflow.on.workflow_run.types, ['completed']);
  assert.equal(workflow.on.workflow_dispatch.inputs.dry_run.type, 'boolean');
  assert.equal(workflow.on.workflow_dispatch.inputs.pr_number.type, 'string');
  const job = workflow.jobs.followup;
  assert.deepEqual(workflow.permissions, {});
  assert.equal(job.permissions.contents, 'read');
  assert.equal(job.permissions.actions, 'read');
  assert.equal(job.permissions['pull-requests'], 'write');
  assert.equal(job.permissions.issues, 'write');
  assert.equal(job.permissions.statuses, 'write');
  assert.equal(
    workflow.concurrency.group,
    "pr-followup-${{ github.event.inputs.pr_number || github.event.issue.number || github.event.workflow_run.head_sha || 'all' }}",
  );
  assert.match(job.if, /github\.repository == 'CodeWithCJ\/SparkyFitness'/);
  assert.match(
    job.if,
    /github\.ref_name == github\.event\.repository\.default_branch/,
  );
  assert.match(job.if, /github\.event\.workflow_run\.event == 'pull_request'/);
  assert.match(job.if, /github\.event\.workflow_run\.event == 'pull_request_target'/);
  assert.match(job.if, /github\.event\.workflow_run\.event == 'pull_request_review'/);
  assert.match(job.if, /github\.event\.workflow_run\.event == 'pull_request_review_comment'/);
  // Comments: only on open pull requests, and never the workflow's own comments.
  assert.match(job.if, /github\.event\.issue\.pull_request/);
  assert.match(job.if, /github\.event\.issue\.state == 'open'/);
  assert.match(job.if, /github\.event\.comment\.user\.login != 'github-actions\[bot\]'/);
  const checkout = job.steps.find((step) => step.uses.startsWith('actions/checkout@'));
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(checkout.with['sparse-checkout'], '.github/scripts');
  assert.equal(checkout.with.ref, '${{ github.sha }}');
  assert.equal(job.environment, 'pr-bot');
  const scriptStep = job.steps.find((step) => step.uses.startsWith('actions/github-script@'));
  assert.match(checkout.uses, /@[0-9a-f]{40}$/);
  assert.match(scriptStep.uses, /@[0-9a-f]{40}$/);
  assert.equal(scriptStep.env.DRAFT_TOKEN, '${{ secrets.PR_BOT_TOKEN }}');
  assert.match(scriptStep.with.script, /pr-followup\.cjs/);
  assert.match(scriptStep.with.script, /pr-policy\.cjs/);
  assert.match(scriptStep.with.script, /dryRun/);
  assert.match(scriptStep.with.script, /draftToken/);
  // The head SHA reaches the script through env only, never interpolated into it.
  assert.equal(scriptStep.env.RUN_HEAD_SHA, '${{ github.event.workflow_run.head_sha }}');
  assert.equal(scriptStep.env.COMMENT_PR_NUMBER, '${{ github.event.issue.number }}');
  assert.doesNotMatch(scriptStep.with.script, /\$\{\{/);
});

test('draft conversion uses draftToken via GraphQL when provided', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const requests = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          convertPullRequestToDraft: {
            pullRequest: { id: 'PR_kwDOtest42', isDraft: true },
          },
        },
      }),
    };
  };
  try {
    const { results, calls, failures } = await run(
      {
        pulls: [pr],
        commitDates: { abc123: ago(26) },
        threads: [thread()],
      },
      { draftToken: 'app-token-123' },
    );
    assert.deepEqual(failures, []);
    assert.deepEqual(results.drafted, ['#42']);
    assert.deepEqual(calls.drafts, []);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].init.headers.authorization, 'Bearer app-token-123');
    const body = JSON.parse(requests[0].init.body);
    assert.equal(body.variables.pullRequestId, 'PR_kwDOtest42');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('draft conversion fails when a 200 GraphQL response has an unreadable body', async () => {
  const pr = makePr({ updated_at: ago(26) });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError('Unexpected end of JSON input');
    },
  });
  try {
    const { results, failures } = await run(
      {
        pulls: [pr],
        commitDates: { abc123: ago(26) },
        threads: [thread()],
      },
      { draftToken: 'app-token-123' },
    );
    assert.deepEqual(results.drafted, []);
    assert.equal(failures.length, 1);
    assert.match(results.errors[0], /#42:/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('the workflow script reads dry_run and calls runFollowup', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const script = workflow.jobs.followup.steps.find((step) =>
    step.uses.startsWith('actions/github-script@'),
  ).with.script;
  const runScript = new AsyncFunction(
    'github',
    'context',
    'core',
    'require',
    'process',
    script,
  );
  const { core, getSummary, failures } = makeCore();
  const pullsList = async () => ({});
  const github = {
    rest: { pulls: { list: pullsList } },
    paginate: async () => [],
  };
  await runScript(
    github,
    {
      repo: { owner: 'owner', repo: 'repo' },
      payload: { inputs: { dry_run: 'true' } },
    },
    core,
    require,
    { env: { GITHUB_WORKSPACE: resolve(__dirname, '../..') } },
  );
  assert.deepEqual(failures, []);
  assert.match(getSummary(), /Dry run/);
});

test('parsePrNumber and parseHeadSha accept only clean values', () => {
  assert.equal(followup.parsePrNumber('4326'), 4326);
  assert.equal(followup.parsePrNumber(' 42 '), 42);
  for (const bad of ['', '0', '-1', '12a', '1e3', '42; rm', null, undefined]) {
    assert.equal(followup.parsePrNumber(bad), null, String(bad));
  }
  const sha = 'a'.repeat(40);
  assert.equal(followup.parseHeadSha(sha), sha);
  assert.equal(followup.parseHeadSha(sha.toUpperCase()), sha);
  for (const bad of ['', 'abc123', `${sha}0`, `${'g'.repeat(40)}`, null]) {
    assert.equal(followup.parseHeadSha(bad), null, String(bad));
  }
});

test('a single-PR run reads only that PR and sets its PR Readiness', async () => {
  const target = makePr({ number: 42 });
  const other = makePr({ number: 43, head: { ...makePr().head, sha: 'def456' } });
  const { results, calls, getSummary } = await run(
    { pulls: [target, other], threads: [thread()] },
    { prNumber: 42 },
  );
  assert.equal(results.scanned, 1);
  assert.ok(calls.pullsGet.length > 0 && calls.pullsGet.every((number) => number === 42));
  assert.ok(calls.statuses.every((status) => status.context === 'PR Readiness #42'));
  assert.ok(calls.statuses.some((status) => status.state === 'failure'));
  assert.match(getSummary(), /Scope: PR #42/);
});

test('a single-PR run for a closed or missing PR does nothing', async () => {
  const closed = makePr({ number: 42, state: 'closed' });
  const { results, calls } = await run({ pulls: [closed] }, { prNumber: 42 });
  assert.equal(results.scanned, 0);
  assert.equal(calls.statuses.length, 0);
});

test('a finished CI run re-checks only the open PRs at its head commit', async () => {
  const sha = 'b'.repeat(40);
  const atHead = makePr({ number: 42, head: { ...makePr().head, sha } });
  const elsewhere = makePr({ number: 43, head: { ...makePr().head, sha: 'c'.repeat(40) } });
  const { results, calls, getSummary } = await run(
    { pulls: [atHead, elsewhere], threads: [thread()] },
    { headSha: sha },
  );
  assert.equal(results.scanned, 1);
  assert.ok(calls.statuses.length > 0);
  assert.ok(calls.statuses.every((status) => status.context === 'PR Readiness #42'));
  assert.match(getSummary(), /Scope: open PRs at bbbbbbb/);
});

test('the workflow script narrows the sweep from pr_number and the finished run', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const script = workflow.jobs.followup.steps.find((step) =>
    step.uses.startsWith('actions/github-script@'),
  ).with.script;
  const runScript = new AsyncFunction('github', 'context', 'core', 'require', 'process', script);
  const workspace = resolve(__dirname, '../..');

  const dispatch = makeCore();
  const gets = [];
  await runScript(
    {
      rest: {
        pulls: {
          list: async () => ({}),
          get: async ({ pull_number }) => {
            gets.push(pull_number);
            return { data: { number: pull_number, state: 'closed' } };
          },
        },
      },
      paginate: async () => [],
    },
    {
      eventName: 'workflow_dispatch',
      repo: { owner: 'owner', repo: 'repo' },
      payload: { inputs: { dry_run: 'true', pr_number: '4326' } },
    },
    dispatch.core,
    require,
    { env: { GITHUB_WORKSPACE: workspace } },
  );
  assert.deepEqual(gets, [4326]);
  assert.match(dispatch.getSummary(), /Scope: PR #4326/);

  const badInput = makeCore();
  await runScript(
    { rest: { pulls: { list: async () => ({}) } }, paginate: async () => [] },
    {
      eventName: 'workflow_dispatch',
      repo: { owner: 'owner', repo: 'repo' },
      payload: { inputs: { pr_number: 'abc' } },
    },
    badInput.core,
    require,
    { env: { GITHUB_WORKSPACE: workspace } },
  );
  assert.equal(badInput.failures.length, 1);

  const finished = makeCore();
  await runScript(
    { rest: { pulls: { list: async () => ({}) } }, paginate: async () => [] },
    { eventName: 'workflow_run', repo: { owner: 'owner', repo: 'repo' }, payload: {} },
    finished.core,
    require,
    { env: { GITHUB_WORKSPACE: workspace, RUN_HEAD_SHA: 'd'.repeat(40) } },
  );
  assert.match(finished.getSummary(), /Scope: open PRs at ddddddd/);

  const noSha = makeCore();
  await runScript(
    { rest: { pulls: { list: async () => ({}) } }, paginate: async () => [] },
    { eventName: 'workflow_run', repo: { owner: 'owner', repo: 'repo' }, payload: {} },
    noSha.core,
    require,
    { env: { GITHUB_WORKSPACE: workspace, RUN_HEAD_SHA: 'not-a-sha' } },
  );
  assert.equal(noSha.getSummary(), '');
  assert.deepEqual(noSha.failures, []);
});

test('the review relay has no permissions, checks out nothing and skips drafts', () => {
  const relay = load(
    readFileSync(resolve(__dirname, '../workflows/pr-review-activity.yml'), 'utf8'),
  );
  // pr-followup.yml listens for this workflow by name.
  assert.equal(relay.name, 'PR Review Activity');
  assert.deepEqual(relay.on.pull_request_review.types, ['submitted', 'dismissed']);
  assert.deepEqual(relay.on.pull_request_review_comment.types, ['created']);
  assert.deepEqual(Object.keys(relay.on), ['pull_request_review', 'pull_request_review_comment']);
  assert.deepEqual(relay.permissions, {});
  const job = relay.jobs.relay;
  assert.match(job.if, /github\.event\.pull_request\.draft == false/);
  for (const step of job.steps) {
    assert.equal(step.uses, undefined);
    assert.doesNotMatch(step.run, /\$\{\{/);
  }
});

test('the workflow script checks only the commented PR on issue_comment', async () => {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const script = workflow.jobs.followup.steps.find((step) =>
    step.uses.startsWith('actions/github-script@'),
  ).with.script;
  const runScript = new AsyncFunction('github', 'context', 'core', 'require', 'process', script);
  const workspace = resolve(__dirname, '../..');
  const gets = [];
  const github = {
    rest: {
      pulls: {
        list: async () => ({}),
        get: async ({ pull_number }) => {
          gets.push(pull_number);
          return { data: { number: pull_number, state: 'closed' } };
        },
      },
    },
    paginate: async () => {
      throw new Error('a comment run must not list every open PR');
    },
  };

  const comment = makeCore();
  await runScript(
    github,
    { eventName: 'issue_comment', repo: { owner: 'owner', repo: 'repo' }, payload: {} },
    comment.core,
    require,
    { env: { GITHUB_WORKSPACE: workspace, COMMENT_PR_NUMBER: '4326' } },
  );
  assert.deepEqual(gets, [4326]);
  assert.match(comment.getSummary(), /Scope: PR #4326/);

  const missing = makeCore();
  await runScript(
    github,
    { eventName: 'issue_comment', repo: { owner: 'owner', repo: 'repo' }, payload: {} },
    missing.core,
    require,
    { env: { GITHUB_WORKSPACE: workspace, COMMENT_PR_NUMBER: '' } },
  );
  assert.equal(missing.getSummary(), '');
  assert.deepEqual(missing.failures, []);
  assert.deepEqual(gets, [4326]);
});
