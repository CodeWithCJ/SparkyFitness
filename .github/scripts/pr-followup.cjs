// PR follow-up automation for .github/workflows/pr-followup.yml.
//
// Sweeps open, ready PRs from external contributors and looks for three blockers:
//   1. PR Checks failed with required actions (missing mandatory checklist items)
//   2. a `pull_request` workflow run on the head commit ended without success
//   3. an unresolved review thread where the last comment is not from the PR author
//
// After 1 hour without activity it posts one reminder tagging the author. After
// 24 hours without activity it converts the PR to draft and posts one comment
// explaining how to resubmit. Draft PRs are skipped so a draft is never processed
// twice. Activity is the latest head commit, human comment, human review, human
// PR edit (title, body, labels) or PR Checks comment update; bot comments and
// bot edits do not count as activity.
//
// A PR that GitHub reports as unmergeable because of conflicts with its base
// branch gets one comment tagging the author (once per head commit), without
// waiting for the idle time. GitHub runs no pull_request workflows on such a PR,
// so none of the blockers above would ever notice it. A PR whose merge state
// GitHub has not computed yet is left for the next sweep.
//
// The owner's own PRs get the status and the label too, but no reminder, conflict
// notice or draft conversion.
//
// Each open, ready PR also carries a PASS or FAIL label that follows its readiness:
// FAIL while blockers remain, PASS once ready, none while checks are pending and on
// drafts. PRs from bots and our own automation are always PASS, so they stay in the
// maintainer's review filter even when their checks fail. The label is set with the
// workflow token, so it is a bot action and never counts as author activity.
//
// It also keeps a "PR Readiness #<number>" commit status on each scanned PR's head commit:
// failure while blockers remain, pending while PR Checks or CI are still missing
// or running, and success once ready. Every sweep recomputes it, so it clears
// after a review thread is resolved or CI passes without a new commit. A sweep can
// be narrowed to one PR (`prNumber`) or to the open PRs at one head commit (`headSha`,
// used when a CI Tests or PR Checks run finishes).

const { createHash } = require('node:crypto');
const { EXEMPT_ASSOCIATIONS } = require('./pr-policy.cjs');

const REMINDER_AFTER_MS = 60 * 60 * 1000;
const DRAFT_AFTER_MS = 24 * 60 * 60 * 1000;
const REMINDER_AFTER_HOURS = Math.round(REMINDER_AFTER_MS / (60 * 60 * 1000));
const DRAFT_AFTER_HOURS = Math.round(DRAFT_AFTER_MS / (60 * 60 * 1000));

const VALIDATION_MARKER = '<!-- pr-validation-bot -->';
const REMINDER_MARKER = '<!-- pr-hygiene-reminder';
const DRAFT_MARKER = '<!-- pr-hygiene-draft';
const CONFLICT_MARKER = '<!-- pr-hygiene-conflict';
const PASS_LABEL = 'PASS';
const FAIL_LABEL = 'FAIL';
const RESULT_LABELS = {
  [PASS_LABEL]: { color: '1a7f37', description: 'Ready for maintainer review' },
  [FAIL_LABEL]: { color: 'cf222e', description: 'Blockers open: PR Readiness is red' },
};
const SUCCESS_CONCLUSIONS = new Set(['success', 'neutral', 'skipped']);
const READINESS_CONTEXT = 'PR Readiness';
// The context includes the PR number so two PRs that share a head SHA do not
// overwrite each other's status.
const readinessContext = (prNumber) => `${READINESS_CONTEXT} #${prNumber}`;
const READINESS_DESCRIPTION_MAX = 140;
const PAGE_LIMIT = 20;
const VALIDATION_SHA_RE = /<!--\s*pr-validation-sha\s+([0-9a-f]+)\s*-->/i;
// Paths whose pull_request workflows are expected to report on a changed PR.
const CI_TRIGGER_PATTERNS = [
  /^SparkyFitness(?:Frontend|Mobile|Server|Garmin)\//,
  /^shared\//,
  /^docs\//,
  /^custom_components\//,
  /^tests\/home_assistant\//,
  /^hacs\.json$/,
  /^helm\//,
  /^\.github\/scripts\/(?:pr-policy\.cjs|pr-validation\.test\.cjs|pr-commands(?:\.test)?\.cjs|pr-followup(?:\.test)?\.cjs|automation-allowlist(?:\.test)?\.cjs|strip-invalid-plurals(?:\.test)?\.cjs)$/,
  /^\.github\/workflows\/(?:ci-tests|docs-test|docs-deploy|home-assistant|pr-validation-tests|pr-validation|pr-commands|pr-followup|helm-tests|sync-translations)\.yml$/,
  /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
];
// Human PR timeline events that count as activity. Bot actions (label adds,
// checklist restores, the sweep's own comments) are filtered by actor.
const ACTIVITY_EVENTS = new Set([
  'labeled',
  'unlabeled',
  'milestoned',
  'demilestoned',
  'base_ref_changed',
  'head_ref_force_pushed',
  'ready_for_review',
  'convert_to_draft',
]);

const REVIEW_THREADS_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        reviewThreads(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            isResolved
            comments(last: 1) {
              nodes {
                author { login }
                createdAt
              }
            }
          }
        }
      }
    }
  }
`;

const PR_EDITS_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        userContentEdits(first: 100) {
          nodes {
            editedAt
            editor { __typename login }
          }
        }
      }
    }
  }
`;

const CONVERT_TO_DRAFT_MUTATION = `
  mutation($pullRequestId: ID!) {
    convertPullRequestToDraft(input: { pullRequestId: $pullRequestId }) {
      pullRequest { id isDraft }
    }
  }
`;

function isBotUser(user) {
  if (!user) return false;
  if (user.__typename === 'Bot' || user.type === 'Bot') return true;
  return /\[bot\]$/i.test(String(user.login || ''));
}

function toTime(value) {
  const ms = Date.parse(value || '');
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Neutralize contributor-controlled text before it enters a bot comment.
 * Breaks HTML entities, angle brackets, @mentions and bare-URL autolinks
 * with zero-width spaces, so the text stays inert without escaping markdown.
 */
function neutralizeText(text) {
  return String(text || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/&(?=#\d+;|#x[0-9a-f]+;|[a-z][a-z0-9]+;)/gi, '&\u200b')
    .replace(/</g, '<\u200b')
    .replace(/@/g, '@\u200b')
    .replace(/www\./gi, 'www\u200b.')
    .replace(/:\/\//g, ':\u200b//');
}

/**
 * Escape contributor-controlled text used inside a markdown link label.
 * Escapes characters that could close or alter the label.
 */
function escapeMarkdown(text) {
  return neutralizeText(text).replace(/([\\`\[\]<>|])/g, '\\$1');
}

/**
 * Neutralize a Required Actions line while keeping its own markdown (bold
 * text and code spans) intact. Changed file names stay inside the code spans
 * PR Checks wraps them in, so links and mentions cannot become active.
 */
function sanitizeActionLine(text) {
  return neutralizeText(text);
}

function isOwnerPr(pr, repositoryOwner) {
  const login = String(pr?.user?.login || '').toLowerCase();
  if (repositoryOwner && login === String(repositoryOwner).toLowerCase()) return true;
  return EXEMPT_ASSOCIATIONS.includes(pr?.author_association);
}

function findValidationComment(comments) {
  const candidates = (comments || []).filter(
    (comment) =>
      isBotUser(comment.user) && String(comment.body || '').includes(VALIDATION_MARKER),
  );
  if (candidates.length === 0) return null;
  return candidates.sort(
    (a, b) =>
      toTime(b.updated_at || b.created_at) - toTime(a.updated_at || a.created_at) ||
      (b.id || 0) - (a.id || 0),
  )[0];
}

/** Required Actions listed in the PR Checks bot comment. */
function parseRequiredActions(body) {
  const text = String(body || '');
  if (!text.includes(VALIDATION_MARKER)) return [];
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^###\s+❌\s+Required Actions\b/.test(line));
  if (start === -1) return [];
  const actions = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^###\s/.test(lines[i])) break;
    const item = lines[i].match(/^\s*-\s+(.+)$/);
    if (item) actions.push(item[1].trim());
  }
  return actions;
}

function computeLastActivityMs({
  createdAt,
  commitDate,
  comments,
  reviews,
  reviewComments,
  workflowRuns,
  validationComment,
  timelineEvents,
  contentEdits,
}) {
  let last = Math.max(toTime(createdAt), toTime(commitDate));
  for (const comment of comments || []) {
    if (isBotUser(comment.user)) continue;
    last = Math.max(last, toTime(comment.created_at), toTime(comment.updated_at));
  }
  for (const review of reviews || []) {
    if (isBotUser(review.user)) continue;
    last = Math.max(last, toTime(review.submitted_at));
  }
  for (const comment of reviewComments || []) {
    if (isBotUser(comment.user)) continue;
    last = Math.max(last, toTime(comment.created_at), toTime(comment.updated_at));
  }
  // CI finishing or being re-run is activity too; it also clears a stale failure.
  for (const run of workflowRuns || []) {
    last = Math.max(last, toTime(run.updated_at), toTime(run.created_at));
  }
  if (validationComment) {
    last = Math.max(
      last,
      toTime(validationComment.updated_at || validationComment.created_at),
    );
  }
  for (const event of timelineEvents || []) {
    if (!ACTIVITY_EVENTS.has(event.event)) continue;
    if (isBotUser(event.actor || event.user)) continue;
    last = Math.max(last, toTime(event.created_at), toTime(event.updated_at));
  }
  // The REST timeline omits body and title edits; GraphQL userContentEdits
  // reports them with the editor, so bot edits can be ignored.
  for (const edit of contentEdits || []) {
    if (isBotUser(edit.editor)) continue;
    last = Math.max(last, toTime(edit.editedAt));
  }
  return last;
}

/** Latest run per workflow on this PR head. */
function latestWorkflowRuns(runs, prNumber) {
  const relevant = (runs || []).filter((run) => {
    if (!prNumber || !Array.isArray(run.pull_requests) || run.pull_requests.length === 0) {
      return true;
    }
    return run.pull_requests.some((pull) => pull.number === prNumber);
  });
  const sorted = relevant.sort(
    (a, b) =>
      toTime(b.created_at) - toTime(a.created_at) || (b.id || 0) - (a.id || 0),
  );
  const latest = new Map();
  for (const run of sorted) {
    const workflow = run.workflow_id ?? run.name ?? run.path;
    if (!latest.has(workflow)) latest.set(workflow, run);
  }
  return [...latest.values()];
}

/** Latest runs still in progress (or waiting for approval) and latest failed runs. */
function workflowReadiness(runs, prNumber) {
  const pending = [];
  const failed = [];
  for (const run of latestWorkflowRuns(runs, prNumber)) {
    if (run.status !== 'completed' || run.conclusion === 'action_required') {
      pending.push(run);
    } else if (!SUCCESS_CONCLUSIONS.has(run.conclusion)) {
      failed.push(run);
    }
  }
  return { pending, failed };
}

/** Latest run per workflow that failed; reminders and drafts use this. */
function latestFailedWorkflowRuns(runs, prNumber) {
  return workflowReadiness(runs, prNumber).failed;
}

function expectsCiWorkflow(filename) {
  return CI_TRIGGER_PATTERNS.some((pattern) => pattern.test(String(filename || '')));
}

function validationCommentSha(comment) {
  const match = String(comment?.body || '').match(VALIDATION_SHA_RE);
  return match ? match[1].toLowerCase() : '';
}

function truncateStatus(text) {
  if (text.length <= READINESS_DESCRIPTION_MAX) return text;
  return `${text.slice(0, READINESS_DESCRIPTION_MAX - 3)}...`;
}

function runNames(runs) {
  return [...new Set(runs.map((run) => run.name || 'Workflow'))].join(', ');
}

/** State and short description for the PR Readiness commit status. */
function readinessStatus({
  requiredActions = [],
  ciFailed = [],
  ciPending = [],
  ciNotStarted = false,
  threads = [],
  validationPending = false,
  conflicting = false,
  mergeUnknown = false,
} = {}) {
  const failures = [];
  // First, so the 140-character limit can never cut it.
  if (conflicting) failures.push('merge conflicts with the base branch');
  if (requiredActions.length > 0) {
    const noun = requiredActions.length === 1 ? 'action' : 'actions';
    failures.push(
      `PR Checks failed (${requiredActions.length} required ${noun})`,
    );
  }
  if (ciFailed.length > 0) failures.push(`CI failed (${runNames(ciFailed)})`);
  if (threads.length > 0) {
    failures.push(
      `${threads.length} unresolved thread${threads.length === 1 ? '' : 's'}`,
    );
  }
  if (failures.length > 0) {
    return {
      state: 'failure',
      description: truncateStatus(`Not ready: ${failures.join('; ')}`),
    };
  }

  const waiting = [];
  if (validationPending) waiting.push('PR Checks pending');
  if (ciPending.length > 0) waiting.push(`CI running (${runNames(ciPending)})`);
  if (ciNotStarted) waiting.push('CI has not started');
  // Right after a push to the base branch GitHub has not recomputed other PRs yet;
  // calling that "no conflict" would show a conflicting PR as ready.
  if (mergeUnknown) waiting.push('merge state not computed yet');
  if (waiting.length > 0) {
    return {
      state: 'pending',
      description: truncateStatus(`Waiting: ${waiting.join('; ')}`),
    };
  }
  return { state: 'success', description: 'Ready for review' };
}

/** Unresolved threads where the author did not write the last comment. */
function threadsNeedingAuthor(threads, authorLogin) {
  const author = String(authorLogin || '').toLowerCase();
  return (threads || []).filter((thread) => {
    if (thread.isResolved) return false;
    const comments = thread.comments?.nodes || [];
    const last = comments[comments.length - 1];
    if (!last) return true;
    const login = String(last.author?.login || '').toLowerCase();
    return !author || login !== author;
  });
}

/** Stable per-event key: a push or PR edit changes the head or the PR Checks comment. */
function stateKey(pr, validationComment) {
  const raw = `${pr.head?.sha || ''}|${validationComment?.updated_at || ''}`;
  return createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function reminderMarker(key) {
  return `${REMINDER_MARKER} key=${key} -->`;
}

function draftMarker(key) {
  return `${DRAFT_MARKER} key=${key} -->`;
}

function hasReminder(comments, key) {
  const marker = reminderMarker(key);
  return (comments || []).some(
    (comment) =>
      isBotUser(comment.user) && String(comment.body || '').includes(marker),
  );
}

function conflictMarker(key) {
  return `${CONFLICT_MARKER} key=${key} -->`;
}

function hasConflictNotice(comments, key) {
  const marker = conflictMarker(key);
  return (comments || []).some(
    (comment) =>
      isBotUser(comment.user) && String(comment.body || '').includes(marker),
  );
}

/** GitHub reports the PR as unmergeable; `mergeable: null` means not computed yet. */
function isConflicting(pull) {
  return pull?.mergeable === false || pull?.mergeable_state === 'dirty';
}

function formatConflictNotice({ login, key, baseRef = 'main' }) {
  return [
    conflictMarker(key),
    `@${login} this PR has merge conflicts with \`${escapeMarkdown(baseRef)}\`, so GitHub cannot merge it and CI does not run on it until they are resolved.`,
    '',
    `Please update your branch with \`${escapeMarkdown(baseRef)}\`, resolve the conflicts and push. Maintainers may wait to review this PR until then.`,
  ].join('\n');
}

function blockerLines({ requiredActions, failedRuns, threads, validationUrl, prUrl }) {
  const lines = [];
  if (requiredActions.length > 0) {
    const link = validationUrl ? ` ([details](${validationUrl}))` : '';
    lines.push(`**Required checklist fixes**${link}:`);
    for (const action of requiredActions) lines.push(`- ${sanitizeActionLine(action)}`);
    lines.push('');
  }
  if (failedRuns.length > 0) {
    lines.push('**Failing CI runs** on the latest commit:');
    for (const run of failedRuns) {
      const name = escapeMarkdown(run.name || 'Workflow');
      const label = `${name} (${escapeMarkdown(run.conclusion || 'failed')})`;
      lines.push(run.html_url ? `- [${label}](${run.html_url})` : `- ${label}`);
    }
    lines.push('');
  }
  if (threads.length > 0) {
    const noun = threads.length === 1 ? 'thread' : 'threads';
    lines.push(
      `**Open review conversations:** ${threads.length} unresolved ${noun} where the last comment is from a bot or reviewer. ` +
        `**Action needed on each thread** in [Conversations](${prUrl}): fix it if you agree, or reply with your reason if you don't. ` +
        'Then click **Resolve conversation**. A reply alone does not unblock the merge.',
    );
    lines.push('');
  }
  return lines;
}

function formatReminder(details) {
  const {
    login,
    key,
    requiredActions = [],
    failedRuns = [],
    threads = [],
    validationUrl = '',
    prUrl = '',
    draftAfterHours = DRAFT_AFTER_HOURS,
  } = details;
  const lines = [
    reminderMarker(key),
    `@${login} this PR has had no activity for ${REMINDER_AFTER_HOURS} hour${REMINDER_AFTER_HOURS === 1 ? '' : 's'} and still has items that need attention:`,
    '',
    ...blockerLines({ requiredActions, failedRuns, threads, validationUrl, prUrl }),
  ];
  if (requiredActions.length > 0) {
    lines.push('Checklist items can be fixed by editing the PR description; no new commit is needed.');
    lines.push('');
  }
  lines.push(
    'Maintainers may wait to review this PR until these items are fixed. ' +
      `If the PR has no new activity for ${draftAfterHours} hours, it will be converted to **draft**. ` +
      'You can then finish the fixes and click **Ready for review** to resubmit.',
  );
  return lines.join('\n');
}

function formatDraftNotice(details) {
  const {
    login,
    key,
    requiredActions = [],
    failedRuns = [],
    threads = [],
    validationUrl = '',
    prUrl = '',
    draftAfterHours = DRAFT_AFTER_HOURS,
  } = details;
  return [
    draftMarker(key),
    `@${login} this PR was converted to **draft** because it had no activity for ${draftAfterHours} hours and still has items that need attention:`,
    '',
    ...blockerLines({ requiredActions, failedRuns, threads, validationUrl, prUrl }),
    '**How to resubmit:** fix the items above, then click **Ready for review** on this PR. ' +
      'PR Checks, CI tests and the review bots run again after you resubmit. ' +
      'Draft PRs with no new commits for 7 days are closed automatically.',
  ].join('\n');
}

async function listWorkflowRuns(github, owner, repo, headSha) {
  const runs = [];
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const { data } = await github.rest.actions.listWorkflowRunsForRepo({
      owner,
      repo,
      head_sha: headSha,
      event: 'pull_request',
      per_page: 100,
      page,
    });
    const batch = data?.workflow_runs || [];
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  return runs;
}

async function listReviewThreads(github, owner, repo, number) {
  const threads = [];
  let cursor = null;
  for (let page = 0; page < PAGE_LIMIT; page++) {
    const data = await github.graphql(REVIEW_THREADS_QUERY, {
      owner,
      repo,
      number,
      cursor,
    });
    const connection = data?.repository?.pullRequest?.reviewThreads;
    if (!connection) break;
    threads.push(...(connection.nodes || []));
    if (!connection.pageInfo?.hasNextPage) break;
    cursor = connection.pageInfo.endCursor;
  }
  return threads;
}

async function listContentEdits(github, owner, repo, number) {
  const data = await github.graphql(PR_EDITS_QUERY, { owner, repo, number });
  return data?.repository?.pullRequest?.userContentEdits?.nodes || [];
}

async function collectPrState(
  github,
  owner,
  repo,
  pr,
  { conflicting = false, mergeUnknown = false } = {},
) {
  const [
    comments,
    reviews,
    reviewComments,
    commitResponse,
    workflowRuns,
    threads,
    timelineEvents,
    contentEdits,
  ] = await Promise.all([
    github.paginate(github.rest.issues.listComments, {
      owner,
      repo,
      issue_number: pr.number,
      per_page: 100,
    }),
    github.paginate(github.rest.pulls.listReviews, {
      owner,
      repo,
      pull_number: pr.number,
      per_page: 100,
    }),
    github.paginate(github.rest.pulls.listReviewComments, {
      owner,
      repo,
      pull_number: pr.number,
      per_page: 100,
    }),
    github.rest.repos.getCommit({ owner, repo, ref: pr.head.sha }),
    listWorkflowRuns(github, owner, repo, pr.head.sha),
    listReviewThreads(github, owner, repo, pr.number),
    github.paginate(github.rest.issues.listEventsForTimeline, {
      owner,
      repo,
      issue_number: pr.number,
      per_page: 100,
    }),
    listContentEdits(github, owner, repo, pr.number),
  ]);

  // A PR marked ready again after being a draft gets fresh CI runs on the same
  // head SHA. Ignore runs from before the last ready_for_review event so a
  // prior green run cannot mark the resubmission ready before the new cycle starts.
  const readyAt = (timelineEvents || [])
    .filter((event) => event.event === 'ready_for_review')
    .reduce((max, event) => Math.max(max, toTime(event.created_at)), 0);
  const cycleRuns = readyAt
    ? workflowRuns.filter((run) => toTime(run.created_at) >= readyAt)
    : workflowRuns;

  let ciNotStarted = false;
  if (cycleRuns.length === 0) {
    const files = await github.paginate(github.rest.pulls.listFiles, {
      owner,
      repo,
      pull_number: pr.number,
      per_page: 100,
    });
    ciNotStarted = files.some((file) => expectsCiWorkflow(file.filename));
  }

  const validationComment = findValidationComment(comments);
  const headSha = String(pr.head?.sha || '').toLowerCase();
  const commentSha = validationCommentSha(validationComment);
  const validationStale = Boolean(commentSha && headSha && commentSha !== headSha);
  // A comment for an older head commit no longer describes this PR.
  const requiredActions = validationStale
    ? []
    : parseRequiredActions(validationComment?.body);
  const failedRuns = latestFailedWorkflowRuns(cycleRuns, pr.number);
  const openThreads = threadsNeedingAuthor(threads, pr.user?.login || '');
  const commitDate =
    commitResponse.data?.commit?.committer?.date ||
    commitResponse.data?.commit?.author?.date ||
    '';
  const { pending: pendingRuns, failed: ciFailed } = workflowReadiness(
    cycleRuns,
    pr.number,
  );
  const readiness = readinessStatus({
    requiredActions,
    ciFailed,
    ciPending: pendingRuns,
    ciNotStarted,
    threads: openThreads,
    validationPending: !validationComment || validationStale,
    conflicting,
    mergeUnknown,
  });
  const lastActivityMs = computeLastActivityMs({
    createdAt: pr.created_at,
    commitDate,
    comments,
    reviews,
    reviewComments,
    workflowRuns,
    validationComment,
    timelineEvents,
    contentEdits,
  });
  return {
    comments,
    validationComment,
    requiredActions,
    failedRuns,
    openThreads,
    lastActivityMs,
    readiness,
  };
}

/** Create or update the PR Readiness commit status only when it changed. */
async function syncReadinessStatus({
  github,
  owner,
  repo,
  pr,
  readiness,
  dryRun,
  results,
  core,
}) {
  const sha = pr.head?.sha;
  if (!sha) return;
  if (dryRun) {
    core.info(
      `[dry run] PR #${pr.number} PR Readiness: ${readiness.state} (${readiness.description})`,
    );
    return;
  }
  const context = readinessContext(pr.number);
  const { data } = await github.rest.repos.getCombinedStatusForRef({
    owner,
    repo,
    ref: sha,
  });
  const current = (data?.statuses || []).find(
    (status) => status.context === context,
  );
  if (
    current &&
    current.state === readiness.state &&
    current.description === readiness.description
  ) {
    return;
  }
  await github.rest.repos.createCommitStatus({
    owner,
    repo,
    sha,
    context,
    state: readiness.state,
    description: readiness.description,
    target_url: pr.html_url || `https://github.com/${owner}/${repo}/pull/${pr.number}`,
  });
  results.readiness.push(`#${pr.number} (${readiness.state})`);
  core.info(
    `PR #${pr.number}: PR Readiness is ${readiness.state} (${readiness.description}).`,
  );
}

/** A readiness status error must not stop reminders or draft conversion. */
async function updateReadinessStatus(options) {
  try {
    await syncReadinessStatus(options);
  } catch (error) {
    const message = error?.message || String(error);
    options.results.errors.push(`#${options.pr.number} PR Readiness: ${message}`);
    options.core.warning(
      `PR #${options.pr.number}: PR Readiness status could not be updated: ${message}`,
    );
  }
}

/**
 * True when GitHub reports the PR as open, ready and unmergeable because of
 * conflicts. The PR may have been drafted or closed since the sweep listed it.
 */
function hasMergeConflicts(pull) {
  return Boolean(pull) && !pull.draft && pull.state !== 'closed' && isConflicting(pull);
}

/** GitHub has not computed the merge state yet (`mergeable: null`) on an open, ready PR. */
function mergeStateUnknown(pull) {
  return Boolean(pull) && !pull.draft && pull.state !== 'closed' && pull.mergeable === null;
}

const MERGE_STATE_RETRIES = 2;
const MERGE_STATE_RETRY_MS = 2000;

/**
 * The PR as GitHub reports it now (merge state included), or null if it could not
 * be read. Reading the PR makes GitHub compute a merge state it has not computed
 * yet, so a short wait and a re-read usually turns `mergeable: null` into an answer.
 */
async function readPullState({ github, owner, repo, pr, results, core, sleep }) {
  let data = null;
  try {
    for (let attempt = 0; attempt <= MERGE_STATE_RETRIES; attempt++) {
      ({ data } = await github.rest.pulls.get({
        owner,
        repo,
        pull_number: pr.number,
      }));
      if (!mergeStateUnknown(data) || attempt === MERGE_STATE_RETRIES) break;
      await sleep(MERGE_STATE_RETRY_MS);
    }
    return data;
  } catch (error) {
    const message = error?.message || String(error);
    results.errors.push(`#${pr.number} merge state: ${message}`);
    core.warning(`PR #${pr.number}: merge state could not be read: ${message}`);
    // A failed re-read keeps the last good read (an unknown state stays unknown, so the
    // PR is not shown as ready); a failed first read leaves nothing to keep.
    return data;
  }
}

/**
 * Tag the author once per head commit when the PR cannot merge because of
 * conflicts. A failure is reported without stopping the rest of the sweep.
 */
async function remindAboutConflict({
  github,
  owner,
  repo,
  pr,
  pull,
  login,
  comments,
  dryRun,
  results,
  core,
}) {
  try {
    if (!hasMergeConflicts(pull)) return;
    const key = String(pull.head?.sha || pr.head?.sha || '');
    if (!key || hasConflictNotice(comments, key)) return;
    if (dryRun) {
      results.conflicts.push(`#${pr.number} (dry run)`);
      core.info(`[dry run] Would tell @${login} about merge conflicts on PR #${pr.number}.`);
      return;
    }
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: pr.number,
      body: formatConflictNotice({
        login,
        key,
        baseRef: pull.base?.ref || pr.base?.ref || 'main',
      }),
    });
    results.conflicts.push(`#${pr.number}`);
    core.info(`Told @${login} about merge conflicts on PR #${pr.number}.`);
  } catch (error) {
    const message = error?.message || String(error);
    results.errors.push(`#${pr.number} merge conflict notice: ${message}`);
    core.warning(`PR #${pr.number}: merge conflict notice failed: ${message}`);
  }
}

/** The result label a readiness state maps to; pending has none. */
function resultLabelFor(readinessState) {
  if (readinessState === 'success') return PASS_LABEL;
  if (readinessState === 'failure') return FAIL_LABEL;
  return null;
}

/**
 * Keep exactly the PASS or FAIL label the PR should carry (`desired` is PASS, FAIL
 * or null for none). Written only when it differs from the labels the list returned.
 * A failure is reported without stopping the rest of the sweep.
 */
async function syncResultLabel({
  github,
  owner,
  repo,
  pr,
  desired,
  dryRun,
  results,
  core,
  ensured,
}) {
  const current = (pr.labels || [])
    .map((label) => (typeof label === 'string' ? label : label?.name))
    .filter((name) => name === PASS_LABEL || name === FAIL_LABEL);
  const stale = current.filter((name) => name !== desired);
  const needsAdd = Boolean(desired) && !current.includes(desired);
  if (stale.length === 0 && !needsAdd) return;
  if (dryRun) {
    results.labels.push(`#${pr.number} (${desired || 'cleared'}, dry run)`);
    core.info(`[dry run] PR #${pr.number} label would be ${desired || 'cleared'}.`);
    return;
  }
  try {
    if (needsAdd) {
      if (!ensured.has(desired)) {
        try {
          await github.rest.issues.createLabel({
            owner,
            repo,
            name: desired,
            ...RESULT_LABELS[desired],
          });
        } catch (error) {
          if (error?.status !== 422) throw error; // already exists
        }
        ensured.add(desired);
      }
      await github.rest.issues.addLabels({
        owner,
        repo,
        issue_number: pr.number,
        labels: [desired],
      });
    }
    for (const name of stale) {
      try {
        await github.rest.issues.removeLabel({
          owner,
          repo,
          issue_number: pr.number,
          name,
        });
      } catch (error) {
        if (error?.status !== 404) throw error;
      }
    }
    results.labels.push(`#${pr.number} (${desired || 'cleared'})`);
    core.info(`PR #${pr.number}: label is ${desired || 'cleared'}.`);
  } catch (error) {
    const message = error?.message || String(error);
    results.errors.push(`#${pr.number} ${PASS_LABEL}/${FAIL_LABEL} label: ${message}`);
    core.warning(`PR #${pr.number}: label could not be updated: ${message}`);
  }
}

/**
 * Convert a PR to draft. Uses `draftToken` when provided (needed for fork PRs
 * where GITHUB_TOKEN gets "Resource not accessible by integration"), otherwise
 * falls back to `github.graphql`.
 */
async function convertPullRequestToDraft(github, pullRequestId, draftToken) {
  if (!draftToken) {
    await github.graphql(CONVERT_TO_DRAFT_MUTATION, { pullRequestId });
    return;
  }
  const graphqlUrl =
    process.env.GITHUB_GRAPHQL_URL || 'https://api.github.com/graphql';
  const res = await fetch(graphqlUrl, {
    method: 'POST',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${draftToken}`,
      'content-type': 'application/json',
      'user-agent': 'sparkyfitness-pr-followup',
    },
    body: JSON.stringify({
      query: CONVERT_TO_DRAFT_MUTATION,
      variables: { pullRequestId },
    }),
  });
  let payload;
  let parseError = null;
  try {
    payload = await res.json();
  } catch (err) {
    payload = null;
    parseError = err;
  }
  if (!res.ok) {
    throw new Error(payload?.message || `HTTP ${res.status}`);
  }
  if (parseError) {
    throw parseError;
  }
  if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
    throw new Error(
      `Request failed due to following response errors:\n - ${payload.errors
        .map((err) => err?.message || String(err))
        .join('\n - ')}`,
    );
  }
}

/**
 * The open PRs one sweep looks at: one PR by number (manual dispatch), the open
 * PRs whose head is `headSha` (a finished CI or PR Checks run; GitHub leaves
 * `workflow_run.pull_requests` empty for fork PRs, so the head SHA is the link),
 * or every open PR (the scheduled sweep).
 */
async function listTargetPulls(github, owner, repo, { prNumber, headSha }) {
  if (prNumber) {
    const { data } = await github.rest.pulls.get({ owner, repo, pull_number: prNumber });
    return data && data.state === 'open' ? [data] : [];
  }
  const pulls = await github.paginate(github.rest.pulls.list, {
    owner,
    repo,
    state: 'open',
    per_page: 100,
  });
  if (headSha) return pulls.filter((pr) => pr.head?.sha === headSha);
  return pulls;
}

/** A dispatch input or event value as a positive PR number, else null. */
function parsePrNumber(value) {
  const text = String(value ?? '').trim();
  if (!/^[1-9][0-9]{0,9}$/.test(text)) return null;
  return Number(text);
}

/** A full 40-character commit SHA, else null. */
function parseHeadSha(value) {
  const text = String(value ?? '').trim().toLowerCase();
  return /^[0-9a-f]{40}$/.test(text) ? text : null;
}

/**
 * Sweep open PRs once. Returns a summary object; tests call this with mocked
 * GitHub APIs. `dryRun` logs the intended actions without writing anything.
 * `prNumber` or `headSha` narrows the sweep to the matching open PRs.
 */
async function runFollowup({
  github,
  context,
  core,
  policy,
  dryRun = false,
  now = Date.now(),
  draftToken = '',
  prNumber = null,
  headSha = null,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const { owner, repo } = context.repo;
  const pulls = await listTargetPulls(github, owner, repo, { prNumber, headSha });
  const results = {
    scanned: pulls.length,
    skipped: [],
    readiness: [],
    reminders: [],
    conflicts: [],
    labels: [],
    drafted: [],
    errors: [],
  };
  const ensuredLabels = new Set();
  const labelOptions = (pr, desired) => ({
    github,
    owner,
    repo,
    pr,
    desired,
    dryRun,
    results,
    core,
    ensured: ensuredLabels,
  });

  for (const pr of pulls) {
    const login = pr.user?.login || '';
    const skip = (reason) => results.skipped.push(`#${pr.number} (${reason})`);

    if (pr.draft) {
      // A PR drafted since it was labeled no longer belongs in the review filter.
      await syncResultLabel(labelOptions(pr, null));
      skip('draft');
      continue;
    }
    if (!login) {
      skip('deleted author');
      continue;
    }
    if (isBotUser(pr.user) || policy.isAutomation(pr)) {
      // Always PASS, so bot PRs stay in the maintainer's review filter whatever their checks say.
      await syncResultLabel(labelOptions(pr, PASS_LABEL));
      skip('automation');
      continue;
    }
    // The owner's own PRs get the same PR Readiness status and PASS/FAIL label, but
    // never a reminder, a conflict notice or a draft conversion.
    const statusOnly = isOwnerPr(pr, owner) || policy.getExemption(pr).exempt;

    try {
      // Read the merge state first: a conflict makes PR Readiness red, and GitHub
      // runs no CI on a conflicting PR, so nothing else would flag it.
      const pull = await readPullState({ github, owner, repo, pr, results, core, sleep });
      if (pull && pull.head?.sha !== pr.head?.sha) {
        // A push landed after the list was read; the next sweep handles the new head.
        core.info(`PR #${pr.number} got a new head commit; skipping until the next sweep.`);
        continue;
      }
      const {
        comments,
        validationComment,
        requiredActions,
        failedRuns,
        openThreads,
        lastActivityMs,
        readiness,
      } = await collectPrState(github, owner, repo, pr, {
        conflicting: hasMergeConflicts(pull),
        mergeUnknown: mergeStateUnknown(pull),
      });

      await updateReadinessStatus({
        github,
        owner,
        repo,
        pr,
        readiness,
        dryRun,
        results,
        core,
      });
      await syncResultLabel(labelOptions(pr, resultLabelFor(readiness.state)));
      if (statusOnly) continue;

      await remindAboutConflict({
        github,
        owner,
        repo,
        pr,
        pull,
        login,
        comments,
        dryRun,
        results,
        core,
      });

      if (requiredActions.length === 0 && failedRuns.length === 0 && openThreads.length === 0) {
        continue;
      }

      const idleMs = now - lastActivityMs;
      if (!lastActivityMs || idleMs < REMINDER_AFTER_MS) {
        continue;
      }

      const key = stateKey(pr, validationComment);
      const details = {
        login,
        key,
        requiredActions,
        failedRuns,
        threads: openThreads,
        validationUrl: validationComment?.html_url || '',
        prUrl: pr.html_url || `https://github.com/${owner}/${repo}/pull/${pr.number}`,
        draftAfterHours: DRAFT_AFTER_HOURS,
      };

      if (idleMs >= DRAFT_AFTER_MS) {
        // Re-check right before deciding: the author may have pushed or marked ready.
        // Dry run runs the same checks and only suppresses the writes.
        const { data: current } = await github.rest.pulls.get({
          owner,
          repo,
          pull_number: pr.number,
        });
        if (
          current.state !== 'open' ||
          current.draft ||
          current.head?.sha !== pr.head.sha
        ) {
          core.info(`PR #${pr.number} changed before draft conversion; skipping.`);
          continue;
        }
        // A recent PR update (body edit, label, or thread resolution) is activity.
        if (current.updated_at && now - toTime(current.updated_at) < REMINDER_AFTER_MS) {
          core.info(`PR #${pr.number} was updated recently; skipping draft conversion.`);
          continue;
        }

        // Re-read blockers right before converting: a resolved thread or a
        // successful CI re-run may have cleared them since the first read.
        const fresh = await collectPrState(github, owner, repo, current, {
          conflicting: hasMergeConflicts(current),
          mergeUnknown: mergeStateUnknown(current),
        });
        await updateReadinessStatus({
          github,
          owner,
          repo,
          pr: current,
          readiness: fresh.readiness,
          dryRun,
          results,
          core,
        });
        // `current` was read after the first label write, so it shows the label as it is now.
        await syncResultLabel(labelOptions(current, resultLabelFor(fresh.readiness.state)));
        if (
          fresh.requiredActions.length === 0 &&
          fresh.failedRuns.length === 0 &&
          fresh.openThreads.length === 0
        ) {
          core.info(`PR #${pr.number}: blockers cleared before draft conversion; skipping.`);
          continue;
        }
        if (now - fresh.lastActivityMs < DRAFT_AFTER_MS) {
          core.info(`PR #${pr.number} has recent activity; skipping draft conversion.`);
          continue;
        }

        // The license enforcer owns PRs that still miss the mandatory Integrity &
        // License acknowledgment. Drafting them pauses its countdown and can hand
        // them to the draft closer before that window ends.
        const licenseMissing =
          !policy.isChecked ||
          !policy.isChecked(current.body || '', policy.LICENSE_ITEM);
        if (licenseMissing) {
          core.info(
            `PR #${pr.number}: missing the mandatory Integrity & License checkbox; skipping draft conversion.`,
          );
        } else if (dryRun) {
          results.drafted.push(`#${pr.number} (dry run)`);
          core.info(`[dry run] Would convert PR #${pr.number} to draft.`);
          continue;
        } else {
          const freshDetails = {
            ...details,
            key: stateKey(current, fresh.validationComment),
            requiredActions: fresh.requiredActions,
            failedRuns: fresh.failedRuns,
            threads: fresh.openThreads,
            validationUrl: fresh.validationComment?.html_url || '',
          };

          await convertPullRequestToDraft(github, current.node_id, draftToken);
          // The label sync above may have just added one the fresh read does not show.
          await syncResultLabel(
            labelOptions({ ...current, labels: [PASS_LABEL, FAIL_LABEL] }, null),
          );

          try {
            await github.rest.issues.createComment({
              owner,
              repo,
              issue_number: pr.number,
              body: formatDraftNotice(freshDetails),
            });
          } catch (error) {
            results.errors.push(`#${pr.number} draft notice: ${error.message}`);
            core.warning(
              `PR #${pr.number}: converted to draft but the notice could not be posted: ${error.message}`,
            );
          }

          results.drafted.push(`#${pr.number}`);
          core.info(`Converted PR #${pr.number} to draft.`);
          continue;
        }
      }

      if (hasReminder(comments, key)) {
        core.info(`PR #${pr.number}: reminder already posted for this PR state.`);
        continue;
      }

      if (dryRun) {
        results.reminders.push(`#${pr.number} (dry run)`);
        core.info(`[dry run] Would remind @${login} on PR #${pr.number}.`);
        continue;
      }

      await github.rest.issues.createComment({
        owner,
        repo,
        issue_number: pr.number,
        body: formatReminder(details),
      });
      results.reminders.push(`#${pr.number}`);
      core.info(`Reminded @${login} on PR #${pr.number}.`);
    } catch (error) {
      const message = error?.message || String(error);
      results.errors.push(`#${pr.number}: ${message}`);
      core.warning(`PR #${pr.number}: ${message}`);
    }
  }

  const list = (items) => (items.length > 0 ? ` — ${items.join(', ')}` : '');
  const scope = prNumber
    ? `PR #${prNumber}`
    : headSha
      ? `open PRs at ${headSha.slice(0, 7)}`
      : 'all open PRs';
  const summary = [
    '## PR Follow-up',
    '',
    `- Scope: ${scope}`,
    `- Open PRs scanned: **${results.scanned}**`,
    `- Skipped (draft, bot, maintainer or automation): **${results.skipped.length}**`,
    `- PR Readiness statuses updated: **${results.readiness.length}**${list(results.readiness)}`,
    `- Reminders posted: **${results.reminders.length}**${list(results.reminders)}`,
    `- Merge conflict notices posted: **${results.conflicts.length}**${list(results.conflicts)}`,
    `- PASS/FAIL labels updated: **${results.labels.length}**${list(results.labels)}`,
    `- Converted to draft: **${results.drafted.length}**${list(results.drafted)}`,
    ...(results.errors.length > 0
      ? [`- Errors: **${results.errors.length}** — ${results.errors.join('; ')}`]
      : []),
    ...(dryRun ? ['', '_Dry run: no comments were posted and no PRs were changed._'] : []),
  ].join('\n');
  await core.summary.addRaw(summary).write();
  core.info(summary);

  if (results.errors.length > 0) {
    core.setFailed(
      `PR follow-up failed for ${results.errors.length} PR(s). See the job summary.`,
    );
  }
  return results;
}

module.exports = {
  findValidationComment,
  parseRequiredActions,
  escapeMarkdown,
  sanitizeActionLine,
  computeLastActivityMs,
  latestWorkflowRuns,
  latestFailedWorkflowRuns,
  workflowReadiness,
  readinessStatus,
  threadsNeedingAuthor,
  stateKey,
  reminderMarker,
  conflictMarker,
  isConflicting,
  mergeStateUnknown,
  resultLabelFor,
  parsePrNumber,
  parseHeadSha,
  runFollowup,
};
