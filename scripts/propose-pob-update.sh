#!/usr/bin/env bash
# Commits a re-pinned PoB lock to its own branch and opens or updates the pull request.
# Used by .github/workflows/pob-upstream-sync.yml.
#
# Usage: propose-pob-update.sh <folder with resources/pob-fallback.lock.json and the report files>
# Environment: BASE_BRANCH, REPORT_OUTCOME, GH_TOKEN
set -euo pipefail

INPUT=$1
LOCK=resources/pob-fallback.lock.json
REPORT="$INPUT/pob-runtime-report.md"

VERSION=$(jq -r .version "$INPUT/$LOCK")
[[ "$VERSION" =~ ^[0-9A-Za-z.-]+$ ]] || { echo "::error::Unexpected version in the lock"; exit 1; }
BRANCH="chore/pob-runtime-v${VERSION}"
STATUS=$(jq -r '.summaryStatus // "broken"' "$INPUT/pob-runtime-report.json" 2>/dev/null || echo broken)
if [ ! -f "$REPORT" ]; then
  printf '## PathOfBuilding-PoE2 v%s runtime check: **broken**\n\nThe report script failed; see the workflow log.\n' "$VERSION" > "$REPORT"
fi

BOT_EMAIL="41898282+github-actions[bot]@users.noreply.github.com"
git config user.name "github-actions[bot]"
git config user.email "$BOT_EMAIL"

REMOTE_SHA=$(git ls-remote origin "refs/heads/$BRANCH" | cut -f1)
PEOPLE=""
if [ -n "$REMOTE_SHA" ]; then
  git fetch --quiet origin "$REMOTE_SHA"
  PEOPLE=$(git log --format=%ae "origin/$BASE_BRANCH..$REMOTE_SHA" | grep -vxF "$BOT_EMAIL" || true)
fi

PR_EXISTS=false
[ "$(gh pr list --head "$BRANCH" --state open --json number --jq length)" = "0" ] || PR_EXISTS=true

# The report describes the base branch, so it is out of date once someone has pushed a fix.
if [ -n "$PEOPLE" ] && [ "$PR_EXISTS" = "true" ]; then
  echo "$BRANCH has commits from people; leaving the branch and its pull request alone."
  exit 0
fi

if [ -n "$PEOPLE" ]; then
  echo "$BRANCH has commits from people; keeping them."
elif [ -n "$REMOTE_SHA" ] && git show "$REMOTE_SHA:$LOCK" | cmp -s - "$INPUT/$LOCK"; then
  echo "$BRANCH already pins this lock."
else
  git checkout -q -B "$BRANCH"
  cp "$INPUT/$LOCK" "$LOCK"
  git add "$LOCK"
  git commit -q -m "chore(pob): pin bundled PathOfBuilding-PoE2 runtime v${VERSION}"
  git push --force-with-lease="$BRANCH:$REMOTE_SHA" origin "$BRANCH"
fi

TITLE="chore(pob): pin bundled PathOfBuilding-PoE2 runtime v${VERSION} (${STATUS})"
LABEL="pob-upkeep:needs-agent"
NEEDS_AGENT=false
if [ "$REPORT_OUTCOME" != "success" ] || [ "$STATUS" != "ok" ]; then
  NEEDS_AGENT=true
  gh label create "$LABEL" --color D93F0B \
    --description "PoB runtime/artwork drift: follow docs/guide/pob-upkeep.md" --force
fi

if [ "$PR_EXISTS" = "true" ]; then
  gh pr edit "$BRANCH" --title "$TITLE" --body-file "$REPORT"
  if [ "$NEEDS_AGENT" = "true" ]; then
    gh pr edit "$BRANCH" --add-label "$LABEL"
  else
    gh pr edit "$BRANCH" --remove-label "$LABEL" || true
  fi
else
  set -- --base "$BASE_BRANCH" --head "$BRANCH" --title "$TITLE" --body-file "$REPORT"
  if [ "$NEEDS_AGENT" = "true" ]; then set -- "$@" --label "$LABEL"; fi
  gh pr create "$@"
fi
