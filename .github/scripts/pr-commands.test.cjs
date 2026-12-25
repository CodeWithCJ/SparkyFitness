const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { load } = require('js-yaml');
const commands = require('./pr-commands.cjs');

const workflow = load(
  readFileSync(resolve(__dirname, '../workflows/pr-commands.yml'), 'utf8'),
);

test('parseCommand accepts only the whole command', () => {
  assert.equal(commands.parseCommand('/bot'), '/bot');
  assert.equal(commands.parseCommand('  /BOT  '), '/bot');
  assert.equal(commands.parseCommand('/bot-full'), '/bot-full');
  assert.equal(commands.parseCommand('/bot-full review'), null);
  assert.equal(commands.parseCommand('please run /bot'), null);
  assert.equal(commands.parseCommand('```\n/bot\n```'), null);
  assert.equal(commands.parseCommand(''), null);
});

test('isMaintainer allows owner, member, collaborator and the repo owner only', () => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    assert.equal(
      commands.isMaintainer(
        { author_association: association, user: { type: 'User', login: 'alice' } },
        'maintainer',
      ),
      true,
      association,
    );
  }
  for (const association of ['CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'NONE']) {
    assert.equal(
      commands.isMaintainer(
        { author_association: association, user: { type: 'User', login: 'alice' } },
        'maintainer',
      ),
      false,
      association,
    );
  }
  assert.equal(
    commands.isMaintainer(
      { author_association: 'MEMBER', user: { type: 'Bot', login: 'github-actions[bot]' } },
      'maintainer',
    ),
    false,
  );
  assert.equal(
    commands.isMaintainer(
      { author_association: 'NONE', user: { type: 'User', login: 'Maintainer' } },
      'maintainer',
    ),
    true,
  );
});

test('/bot resumes CodeRabbit and restarts Strix', () => {
  assert.deepEqual(commands.commandComments('/bot'), [
    '@coderabbitai resume',
    '@strix',
  ]);
});

test('/bot-full requests a full CodeRabbit review and restarts Strix', () => {
  assert.deepEqual(commands.commandComments('/bot-full'), [
    '@coderabbitai full review',
    '@strix',
  ]);
});

test('the command workflow listens to open PR comments from people only', () => {
  assert.deepEqual(workflow.on.issue_comment.types, ['created']);
  const job = workflow.jobs.command;
  assert.match(job.if, /github\.event\.issue\.pull_request != null/);
  assert.match(job.if, /github\.event\.issue\.state == 'open'/);
  assert.match(job.if, /github\.event\.comment\.user\.type != 'Bot'/);
  assert.match(job.if, /endsWith\(github\.event\.comment\.user\.login, '\[bot\]'\)/);
  assert.match(job.if, /contains\(github\.event\.comment\.body, '\/bot'\)/);
  assert.match(
    job.if,
    /contains\(fromJSON\('\["OWNER","MEMBER","COLLABORATOR"\]'\), github\.event\.comment\.author_association\)/,
  );
  assert.match(
    job.if,
    /github\.event\.comment\.user\.login == github\.repository_owner/,
  );
  assert.equal(workflow.concurrency, undefined);
  assert.equal(job.concurrency.group, 'pr-commands-${{ github.event.issue.number }}');
  assert.equal(job.concurrency['cancel-in-progress'], false);
  assert.deepEqual(workflow.permissions, {});
  assert.equal(job.permissions.contents, 'read');
  assert.equal(job.permissions['pull-requests'], undefined);
  assert.equal(job.permissions.issues, 'write');
  assert.equal(job.environment, 'pr-bot');
  const scriptStep = job.steps.find((s) =>
    s.uses?.startsWith('actions/github-script@'),
  );
  assert.equal(
    scriptStep.with['github-token'],
    '${{ secrets.PR_BOT_TOKEN || github.token }}',
  );
});

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function getCommandScript() {
  const step = workflow.jobs.command.steps.find((s) =>
    s.uses?.startsWith('actions/github-script@'),
  );
  return step.with.script;
}

async function runCommand(overrides = {}) {
  const comments = [];
  const reactions = [];
  const warnings = [];
  const failures = [];
  let attempts = 0;
  const github = {
    rest: {
      issues: {
        createComment: async (params) => {
          const index = attempts++;
          if (overrides.commentErrorIndex === index) {
            throw new Error('comment denied');
          }
          comments.push(params);
          return {};
        },
      },
      reactions: {
        createForIssueComment: async (params) => {
          if (overrides.reactionError) throw overrides.reactionError;
          reactions.push(params);
          return {};
        },
      },
    },
  };
  const context = {
    repo: { owner: 'upstream', repo: 'SparkyFitness' },
    payload: {
      issue: { number: 42 },
      comment: {
        id: 700,
        body: overrides.body ?? '/bot',
        author_association: overrides.author_association ?? 'OWNER',
        user: {
          type: overrides.userType ?? 'User',
          login: overrides.login ?? 'maintainer',
        },
      },
    },
  };
  const core = {
    info() {},
    warning: (message) => warnings.push(message),
    setFailed: (message) => failures.push(message),
  };
  const fakeProcess = { env: { GITHUB_WORKSPACE: resolve(__dirname, '../..') } };
  const run = new AsyncFunction(
    'github',
    'context',
    'core',
    'require',
    'process',
    getCommandScript(),
  );
  await run(github, context, core, require, fakeProcess);
  return { comments, reactions, warnings, failures };
}

test('/bot workflow script posts all commands and adds a +1 reaction', async () => {
  const result = await runCommand({ body: '/bot' });
  assert.deepEqual(
    result.comments.map((c) => c.body),
    ['@coderabbitai resume', '@strix'],
  );
  assert.ok(
    result.comments.every(
      (c) => c.issue_number === 42 && c.owner === 'upstream' && c.repo === 'SparkyFitness',
    ),
  );
  assert.deepEqual(result.reactions, [
    { owner: 'upstream', repo: 'SparkyFitness', comment_id: 700, content: '+1' },
  ]);
  assert.deepEqual(result.warnings, []);
});

test('/bot-full workflow script posts the full review and Strix only', async () => {
  const result = await runCommand({ body: ' /BOT-FULL ' });
  assert.deepEqual(
    result.comments.map((c) => c.body),
    ['@coderabbitai full review', '@strix'],
  );
  assert.equal(result.reactions.length, 1);
});

test('the workflow script ignores non-maintainers, bots, and non-commands', async () => {
  const cases = [
    { body: '/bot', author_association: 'CONTRIBUTOR' },
    { body: '/bot', userType: 'Bot', login: 'github-actions[bot]' },
    { body: '/bot please', author_association: 'OWNER' },
    { body: 'hello' },
  ];
  for (const options of cases) {
    const result = await runCommand(options);
    assert.deepEqual(result.comments, [], JSON.stringify(options));
    assert.deepEqual(result.reactions, [], JSON.stringify(options));
  }
});

test('the workflow script still posts commands when the reaction fails', async () => {
  const result = await runCommand({ reactionError: new Error('reaction denied') });
  assert.equal(result.comments.length, 2);
  assert.equal(result.reactions.length, 0);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /reaction denied/);
  assert.deepEqual(result.failures, []);
});

test('the workflow script continues after one bot command fails and reports what is missing', async () => {
  const result = await runCommand({ body: '/bot', commentErrorIndex: 1 });
  assert.deepEqual(
    result.comments.map((c) => c.body),
    ['@coderabbitai resume'],
  );
  assert.equal(result.reactions.length, 1);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /Could not post "@strix"/);
  assert.equal(result.failures.length, 1);
  assert.match(result.failures[0], /missing: @strix/);
});
