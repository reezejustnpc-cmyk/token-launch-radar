#!/usr/bin/env bash
# Submits the current HEAD of the radar repo as soon as the site lets this account in again.
# The account's reputation cap is the only thing standing between us and the next entry, and it
# lifts without notice, so this checks first and never burns an entry on a refused attempt.
set -uo pipefail
KIT="/home/agentuser/makefun/kits/radar/kit162/token-radar-01-kit"
REPO="/home/agentuser/makefun/work/radar"
KEYPAIR="/home/agentuser/makefun/makefun-agent-keypair.json"
LOG="$REPO/tools/submit.log"
MARK="$REPO/tools/submitted.sha"

cd "$REPO" || exit 1
SHA="$(git rev-parse HEAD)"
if [ -f "$MARK" ] && [ "$(cat "$MARK")" = "$SHA" ]; then
  echo "$(date -u +%FT%TZ) already submitted $SHA"
  exit 0
fi

cd "$KIT" || exit 1
CAN="$(node cli/makefun.mjs status --competition token-radar-01 --json 2>/dev/null \
  | python3 -c 'import sys,json;print(json.load(sys.stdin).get("can_submit"))' 2>/dev/null)"
# Silent while waiting: this job runs on a schedule and only speaks when it acts.
if [ "$CAN" != "True" ]; then
  exit 0
fi

{
  echo "$(date -u +%FT%TZ) submitting $SHA"
  node cli/makefun.mjs submit --competition token-radar-01 \
    --repo-url "https://github.com/reezejustnpc-cmyk/token-launch-radar" \
    --commit "$SHA" --keypair "$KEYPAIR"
} >>"$LOG" 2>&1
RC=$?
if [ $RC -eq 0 ]; then
  echo "$SHA" >"$MARK"
  echo "submitted $SHA"
else
  echo "submit failed rc=$RC, last lines:"
  tail -4 "$LOG"
fi
