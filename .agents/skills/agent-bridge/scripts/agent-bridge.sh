#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../../.." && pwd)"
BRIDGE_ROOT="${BRIDGE_ROOT:-${REPO_ROOT}/WIP/agent-bridge}"
SCRIPT_NAME="$(basename "$0")"

die() {
  printf 'error: %s\n' "$*" >&2
  exit 2
}

usage() {
  cat <<'EOF'
Usage:
  agent-bridge.sh send --from <id> --to <id> --role <owner|actor> \
    --status <running|blocked|ready|done> --thread <thread> \
    [--reply-to <id|null>] [--blocking true|false] [--body <text>]

    Read the body from --body, or from stdin when --body is not given.
    Example:
      agent-bridge.sh send --from freebuff --to antigravity --role actor \
        --status ready --thread feat-example --reply-to 20261217-032900-e1f2 \
        <<< "Message body."

  agent-bridge.sh check <agent-id> [--show]

    List non-dotfile *.md messages in inbox/<agent-id>/ in order.
    Prints EMPTY when the inbox has no messages. Add --show to print contents.
EOF
}

is_valid_token() {
  [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]]
}

cmd_send() {
  local from="" to="" role="" status="" thread="" reply_to="null" blocking="false"
  local body="" body_set=0

  while [[ $# -gt 0 ]]; do
    case "$1" in
      --from) [[ $# -ge 2 ]] || die "--from needs a value"; from="$2"; shift 2 ;;
      --to) [[ $# -ge 2 ]] || die "--to needs a value"; to="$2"; shift 2 ;;
      --role) [[ $# -ge 2 ]] || die "--role needs a value"; role="$2"; shift 2 ;;
      --status) [[ $# -ge 2 ]] || die "--status needs a value"; status="$2"; shift 2 ;;
      --thread) [[ $# -ge 2 ]] || die "--thread needs a value"; thread="$2"; shift 2 ;;
      --reply-to) [[ $# -ge 2 ]] || die "--reply-to needs a value"; reply_to="$2"; shift 2 ;;
      --blocking) [[ $# -ge 2 ]] || die "--blocking needs a value"; blocking="$2"; shift 2 ;;
      --body) [[ $# -ge 2 ]] || die "--body needs a value"; body="$2"; body_set=1; shift 2 ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown send option: $1" ;;
    esac
  done

  [[ -n "$from" ]] || die "--from is required"
  [[ -n "$to" ]] || die "--to is required"
  [[ -n "$role" ]] || die "--role is required"
  [[ -n "$status" ]] || die "--status is required"
  [[ -n "$thread" ]] || die "--thread is required"

  is_valid_token "$from" || die "invalid --from: $from"
  is_valid_token "$to" || die "invalid --to: $to"
  [[ "$to" != ".*" ]] || die "--to must not start with a dot"
  is_valid_token "$thread" || die "invalid --thread: $thread"
  if [[ "$reply_to" != "null" ]]; then
    is_valid_token "$reply_to" || die "invalid --reply-to: $reply_to"
  fi

  case "$role" in
    owner|actor) ;;
    *) die "invalid --role: $role (use owner or actor)" ;;
  esac

  case "$status" in
    running|blocked|ready|done) ;;
    *) die "invalid --status: $status (use running, blocked, ready, or done)" ;;
  esac

  case "$blocking" in
    true|false) ;;
    *) die "invalid --blocking: $blocking (use true or false)" ;;
  esac

  if [[ "$body_set" -eq 0 ]]; then
    if [[ ! -t 0 ]]; then
      body="$(cat)"
    else
      die "provide the message body with --body or stdin"
    fi
  fi
  [[ -n "${body//[[:space:]]/}" ]] || die "message body is empty"

  local stamp date_part time_part suffix id timestamp
  stamp="$(date +%Y%m%d-%H%M%S)"
  date_part="${stamp%%-*}"
  time_part="${stamp#*-}"
  if command -v openssl >/dev/null 2>&1; then
    suffix="$(openssl rand -hex 2)"
  else
    suffix="$(od -An -N2 -tx1 /dev/urandom | tr -d ' \n')"
  fi
  suffix="$(printf '%s' "$suffix" | tr '[:upper:]' '[:lower:]')"
  [[ "$suffix" =~ ^[0-9a-f]{4}$ ]] || die "could not generate a 4-character hex suffix"
  id="${stamp}-${suffix}"
  timestamp="$(date +%Y-%m-%dT%H:%M:%S%z | sed 's/\(..\)$/:\1/')"

  local inbox target tmp
  inbox="${BRIDGE_ROOT}/inbox/${to}"
  mkdir -p "$inbox"
  target="${inbox}/${id}-${from}-to-${to}.md"
  [[ ! -e "$target" ]] || die "message already exists: $target"
  tmp="$(mktemp "${inbox}/.tmp-XXXXXX")"

  cleanup() {
    rm -f "$tmp"
  }
  trap cleanup EXIT

  {
    printf -- '---\n'
    printf 'id: %s\n' "$id"
    printf 'from: %s\n' "$from"
    printf 'to: %s\n' "$to"
    printf 'role: %s\n' "$role"
    printf 'status: %s\n' "$status"
    printf 'blocking: %s\n' "$blocking"
    printf 'timestamp: %s\n' "$timestamp"
    printf 'thread: %s\n' "$thread"
    printf 'reply_to: %s\n' "$reply_to"
    printf -- '---\n\n'
    printf '%s\n' "$body"
  } > "$tmp"

  if ! ln "$tmp" "$target" 2>/dev/null; then
    [[ -e "$target" ]] && die "message already exists: $target"
    die "could not publish message: $target"
  fi
  rm -f "$tmp"
  trap - EXIT
  printf '%s\n' "$target"
}

cmd_check() {
  [[ $# -ge 1 ]] || die "check needs an agent id"
  local agent="$1"
  shift
  local show=0
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --show) show=1; shift ;;
      -h|--help) usage; exit 0 ;;
      *) die "unknown check option: $1" ;;
    esac
  done
  is_valid_token "$agent" || die "invalid agent id: $agent"

  local inbox
  inbox="${BRIDGE_ROOT}/inbox/${agent}"
  if [[ ! -d "$inbox" ]]; then
    mkdir -p "$inbox" 2>/dev/null || die "could not access inbox: $inbox"
    printf 'EMPTY\n'
    return 0
  fi

  local listing found=0 file
  listing="$(find "$inbox" -maxdepth 1 -type f -name '*.md' ! -name '.*' | sort)" || die "could not list inbox: $inbox"
  while IFS= read -r file; do
    [[ -n "$file" ]] || continue
    found=1
    printf '%s\n' "$file"
    if [[ "$show" -eq 1 ]]; then
      printf '%s\n' '---'
      cat "$file"
      printf '\n%s\n' '---'
    fi
  done <<< "$listing"

  if [[ "$found" -eq 0 ]]; then
    printf 'EMPTY\n'
  fi
}

main() {
  [[ $# -ge 1 ]] || { usage >&2; exit 2; }
  local cmd="$1"
  shift
  case "$cmd" in
    send) cmd_send "$@" ;;
    check) cmd_check "$@" ;;
    -h|--help) usage ;;
    *) die "unknown command: $cmd (use send or check)" ;;
  esac
}

main "$@"
