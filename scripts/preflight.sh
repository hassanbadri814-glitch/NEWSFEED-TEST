#!/usr/bin/env bash
# No deployment, no paid AI calls, no APK build. Run from any directory.
set -euo pipefail
cd "$(dirname "$0")/.."
node -e 'if (+process.versions.node.split(".")[0] < 22) { console.error("Node 22+ required"); process.exit(1) }'
python3 --version
echo "=== WAR DESK commit ==="
git rev-parse HEAD
phase="${1:-all}"
case "$phase" in all|web|backend|stage) ;; *) echo "Usage: bash scripts/preflight.sh [all|web|backend|stage]" >&2; exit 2 ;; esac
if [[ "$phase" == all || "$phase" == web ]]; then
  echo "=== JavaScript tests ==="
  node --test tests/*.test.cjs
fi
if [[ "$phase" == all || "$phase" == backend ]]; then
  echo "=== News backend (locked dependencies required) ==="
if [[ ! -d news-backend/node_modules ]]; then
  echo "Install the backend dependencies first: (cd news-backend && npm ci)" >&2
  exit 1
fi
(cd news-backend && npm test)
fi
if [[ "$phase" == all || "$phase" == stage ]]; then
echo "=== Android web staging (no APK build) ==="
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
python3 android/stage_web_assets.py . "$stage/wardesk"
python3 - "$stage/wardesk" <<'PY'
import re,sys
from pathlib import Path
stage=Path(sys.argv[1])
verify=Path("android/verify_apk.py").read_text(encoding="utf-8")
required=re.search(r"required = \{(.*?)\}",verify,re.S)
if not required:
    raise SystemExit("Required APK asset list not found")
for name in re.findall(r'"([^"]+)"',required.group(1)):
    if not (stage/name).is_file():
        raise SystemExit("Missing staged asset: "+name)
print("Staged web assets:",sum(p.is_file() for p in stage.rglob("*")))
PY
fi
echo "PREFLIGHT $phase PASSED (not APK/device/live AI validation)"
