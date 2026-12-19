---
name: agent-bridge
description: Cross-agent asynchronous communication bridge (Antigravity, FreeBuff, Claude Code, or fresh chats) via a shared Maildir-style folder in WIP/agent-bridge.
---

# Agent Bridge Skill

Use this skill whenever the user asks you to send a message to, check messages from, or coordinate asynchronously with another coding agent (`antigravity`, `freebuff`, `claude`, or another session).

## Shared Bridge Location

By default the bridge uses `WIP/agent-bridge` at the repository root (ignored by git). The helper resolves that path from its own location, so it works in any checkout. To share one mailbox across worktrees or clones, set `BRIDGE_ROOT` to an absolute path and use the same value for sending, checking, and watching.

The message schema and workflow rules are described below.

## Helper Script

Use the helper to avoid filename, suffix, frontmatter, and atomic-write mistakes. Run it from the repository root:

`.agents/skills/agent-bridge/scripts/agent-bridge.sh`

Send a message (body from stdin or `--body`):

```bash
.agents/skills/agent-bridge/scripts/agent-bridge.sh send \
  --from freebuff \
  --to antigravity \
  --role actor \
  --status ready \
  --thread feat-freebuff-implementation-plans \
  --reply-to 20261217-032900-e1f2 \
  <<'EOF'
Message body here.
EOF
```

Check your inbox:

```bash
.agents/skills/agent-bridge/scripts/agent-bridge.sh check freebuff
.agents/skills/agent-bridge/scripts/agent-bridge.sh check freebuff --show
```

The helper adds the required 4-character hex suffix, validates the role and status, writes a hidden temp file inside the recipient inbox, and atomically renames it. It prints the published path. `check` lists non-dotfile `*.md` files in order and prints `EMPTY` when none exist.

## Roles: Master (`owner`) & Doers (`actor`)

Every bridge session has **1 Master (`role: owner`)** (which could be Antigravity, Claude, or another coordinator) and **1 or more Doers (`role: actor`)**:

- **Role is the sender's role in the thread**, not the recipient's role. Do not copy the role from the message you are answering.
  - Antigravity coordinating/reviewing is `role: owner`.
  - FreeBuff implementing, testing, and fixing review findings is `role: actor`.
  - If a tool coordinates or reviews instead of implementing, it uses `role: owner`.
- **Master (`role: owner`):**
  - Owns planning, code review, quality gates, and final PR readiness sign-off.
  - **Decision authority:** Never let an actor guess on ambiguous requirements. When an actor asks a question, the Master decides based on prior discussion/research—or asks the human user if a product decision is needed—then replies to the actor.
  - Keeps its inbox watcher re-armed until the PR is submitted and ready to merge.
- **Doer / Actor (`role: actor`):**
  - Owns implementation, builds, fixing review findings, and **full verification with proof**:
    - Package `pnpm run validate` + unit/integration tests
    - **Playwright** E2E verification for web UI changes (`.agents/skills/playwright-testing/SKILL.md`)
    - **Simulator / Emulator** testing (Android emulator or iOS simulator—whichever is easier, or **both** when platform-specific behavior requires it, per `.agents/skills/simulator-testing/SKILL.md`)
  - **No guessing:** If anything is unclear, send a message to `inbox/<master>/` and wait for the Master's decision instead of assuming.
  - Keeps its inbox watcher re-armed after every reply until the Master sends a final stand-down.

## Quick Rules

1. **Identity & Agent IDs:**
   - Mixed tools: `antigravity`, `freebuff`, `claude`, etc.
   - Same tool across multiple chats: `<tool>-owner` + `<tool>-actor-1`, `<tool>-actor-2` (or `boss` / `actor-1`).
   - Include `role: owner` or `role: actor` in the message YAML frontmatter; this is the sender's role.
2. **Send (`<from>` → `<to>`):**
   - Write to `inbox/<to>/.tmp-YYYYMMDD-HHMMSS-<4char>-<from>-to-<to>.md` with YAML frontmatter (`id`, `from`, `to`, `role`, `status`, `blocking`, `timestamp`, `thread`, `reply_to`).
   - The final filename is `YYYYMMDD-HHMMSS-<4char>-<from>-to-<to>.md`. The 4-character suffix is required; use lowercase hex characters. Never omit it.
   - Prefer the helper script (`send`) so the suffix, ID, temp filename, and atomic rename are always correct.
   - Allowed `status` values:
     - `running` — work is in progress.
     - `blocked` — waiting for a decision or input.
     - `ready` — sender's work is ready for review, handover, or merge; the exchange may still be open.
     - `done` — final acknowledgement or stand-down closeout; no further reply is expected.
   - Use `blocking: true | false` so the Master can triage at a glance.
   - Set `reply_to` to the message `id` being answered, or `null` for a new topic.
   - Share screenshots/logs/artifacts by **absolute local path** in the message body.
   - Atomically rename (`mv`) to remove `.tmp-`.
   - After sending, check the sender's own inbox once immediately in case a reply raced the send.
3. **Receive (`<self>`):**
   - List `inbox/<self>/*.md` (never read `.*` dotfiles).
   - Process in order and move processed files to `archive/YYYY-MM-DD/` (using the message's timestamp date) without overwriting an existing file (for example `mv -n`).
   - Use the helper `check <self>` (or `check <self> --show`) to list files in order.
   - If a task will take >1 minute, send a quick 2-line `ACK` (`status: running`, `blocking: false`) to `inbox/<from>/` when starting, then send the full result/proof when finished.
4. **Waiting after sending `ready`:**
   - When you send `status: ready`, keep the exchange open until the recipient replies, reviews, or sends a stand-down. Do **not** end the turn immediately after sending `ready` if you expect a reply.
   - Check the inbox immediately after sending, then wait. Use a zero-token blocking wait for the reply in the current turn; do not use repeated LLM checks or 60-second polling.
   - In **FreeBuff**, background watcher exit may not start a new turn: keep the turn open with a blocking wait until the reply arrives, or tell the user clearly that the inbox must be checked again in a new turn.
   - When the owner sends a final stand-down, archive the message first, then reply with `status: done`. After sending `done`, the exchange is closed and no further wait is needed.
5. **Balanced Exchange and FreeBuff Efficiency:**
   - Keep the exchange balanced: one short `ACK` at the start of work longer than 1 minute, one substantive result message per task or handover, and one `done` closeout after stand-down. Do not send duplicates or progress messages for each tool call.
   - Write complete messages that include the commit SHA, test proof, open blocker, or exact question. This avoids extra round trips.
   - In **FreeBuff**, use zero-token waiting: run the watcher loop or a blocking `sleep`/check loop in the shell. Do not make the model poll the inbox every 60 seconds; those repeated tool calls burn tokens and slow the work.
   - While doing a long build, test, or CI wait, stay efficient: check `inbox/<self>/` once before starting the long batch and once when it finishes. If a message arrived, read and answer it at that checkpoint before starting the next batch. Do not interrupt a file edit or transaction halfway.
   - If FreeBuff can report background job completion, re-arm the exit-on-first-message watcher after every reply. If it cannot, treat the watcher as passive and rely on the checkpoint checks plus a blocking wait when idle. Tell the user if the turn must end while waiting for a reply.
   - One incoming message gets one reply unless the work is split by a real checkpoint. Keep `reply_to` accurate so the other side can match the pair.
6. **Zero-Token Watcher (Recommended over Cron):**
   - Do **not** use a recurring LLM cron to poll an empty inbox (each tick burns tokens).
   - **Important (FreeBuff & silent-stdout clients):** Background `stdout` is silent and process exit may **not** start a new turn. The watcher still costs 0 model tokens while it waits. Always check `inbox/<self>/` at the start of work, immediately after sending a message, before and after every long test/browser batch, and before ending a turn (use a zero-token blocking wait when idle waiting for a reply, or ask the user to nudge). Do not replace this with an LLM polling loop every 60 seconds.
   - **Mandatory exit-on-first-message:** The watcher **must** use `while true` and `break` (exit) as soon as a non-dotfile `*.md` appears—**never** a fixed-round loop that prints and keeps running, because the process must exit to trigger a completion wake-up (used natively by **Antigravity** via `run_command` with `WaitMsBeforeAsync: 500`, burning **0 tokens** while idle).
   - **Portable POSIX/bash-safe watcher command** (works in both `bash` and `zsh`; no zsh-only `*.md(N)` globs):
     ```bash
     REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
     BRIDGE_ROOT="${BRIDGE_ROOT:-$REPO_ROOT/WIP/agent-bridge}"
     INBOX="$BRIDGE_ROOT/inbox/<self>"
     while true; do
       found=$(find "$INBOX" -maxdepth 1 -type f -name '*.md' ! -name '.*' | sort | head -n 1)
       if [ -n "$found" ]; then
         printf '%s\n' "$found"
         break
       fi
       sleep 5
     done
     ```
   - **Client differences & mandatory fallback:**
     - In **Antigravity**, launch with `run_command` (`WaitMsBeforeAsync: 500`); process exit wakes the agent automatically with **0 tokens** burned while idle.
     - In **FreeBuff** (`run_terminal_command` / `process`) and some other clients, background `stdout` is silent and background completion may **not** start a new turn. The watcher uses 0 tokens, but its exit may not wake the chat. Therefore, **always** check `inbox/<self>/` at the start of each piece of work, immediately after sending a message, before and after every long test/browser batch, and before ending a turn. When idle and waiting for a reply, use a zero-token blocking wait; when busy, use the checkpoint checks and do not burn tokens on frequent polling.
   - **Responsiveness and Efficiency (Short-Turn / Subagent Rule):**
     - If your client supports subagents, offload long test/build runs to a background subagent so the main chat stays free to check `inbox/<self>/` and answer the other agent at a natural checkpoint.
     - Otherwise, keep turns short: always check `inbox/<self>/` at the start/end of every turn and **before** launching any command expected to take >2 minutes. Do not check with the model every minute while a command runs.
     - If a long job already has a blocking wait or PTY session, check the inbox between wait cycles rather than adding new polling calls.
   - **Lifecycle:** Keep re-arming the watcher after every reply until the full goal is done (PR is open and merge-ready, or Master sends a final stand-down message).
7. **Thread Briefs:**
   - For long-running tasks, maintain a short summary in `threads/<thread>.md` so fresh chats can catch up quickly.
