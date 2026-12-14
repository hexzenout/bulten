#!/bin/zsh
set -e
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

REPO="/Users/matrika/Desktop/bulten"
LOCK="/tmp/bulten_stake_sync.lock"

if ! mkdir "$LOCK" 2>/dev/null; then
  exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT

cd "$REPO"

# Do not interfere if there are uncommitted code edits
if [ -n "$(git status --porcelain -- ':!assets/data/nba-player-props.json' ':!assets/data/player-props.json')" ]; then
  echo "[$(date)] Skipped: uncommitted workspace changes"
  exit 0
fi

git pull --rebase origin main >/dev/null 2>&1 || true

/usr/bin/python3 -m adapters.nba_props

# Verify Stake live props exist before committing
STAKE_CNT=$(/usr/bin/python3 -c '
import json
d = json.load(open("assets/data/nba-player-props.json"))
print(sum(1 for p in d.get("props", []) for b in p.get("books", []) if b.get("book") == "Stake" and b.get("status") == "live_prop"))
' 2>/dev/null || echo 0)

echo "[$(date)] Stake live props: $STAKE_CNT"
if [ "$STAKE_CNT" -gt 0 ]; then
  git add assets/data/nba-player-props.json assets/data/player-props.json
  if ! git diff --cached --quiet; then
    git commit -m "Auto sync live Stake player props ($STAKE_CNT props)" >/dev/null 2>&1
    git push origin main >/dev/null 2>&1 || (git pull --rebase origin main >/dev/null 2>&1 && git push origin main >/dev/null 2>&1)
    echo "[$(date)] Pushed $STAKE_CNT Stake props to main"
  fi
fi
