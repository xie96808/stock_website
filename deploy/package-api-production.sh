#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REVISION="${1:-${GITHUB_SHA:-$(git rev-parse HEAD)}}"
[[ "$REVISION" =~ ^[0-9a-f]{40}$ ]] || { echo "revision must be a 40-char git SHA" >&2; exit 2; }
BUILD_TIME="${BUILD_TIME:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
OUTPUT_DIR="${OUTPUT_DIR:-$ROOT_DIR/release/production}"
STAGING="$(mktemp -d)"
trap 'rm -rf "$STAGING"' EXIT

mkdir -p "$STAGING/bundle/server" "$STAGING/bundle/shared" "$OUTPUT_DIR"

[[ -d server && -f server/package.json && -d shared ]] || { echo "missing server/ or shared/" >&2; exit 1; }

tar -C server --exclude=node_modules --exclude=data --exclude=tests --exclude=.env -cf - . | tar -C "$STAGING/bundle/server" -xf -
find "$STAGING/bundle/server" -maxdepth 1 -type f -name '.env.*' ! -name '.env.example' -delete
[[ -f server/.env.example ]] && cp -a server/.env.example "$STAGING/bundle/server/.env.example"

# S1: ship prebuilt production node_modules so the server never runs npm ci
# (10-12: npm ci on the 1.6 GB ECS exhausted memory and hung the box).
# Must be built with the production Node major (see .nvmrc) on glibc <= target.
if [[ "${SKIP_NODE_MODULES:-0}" != "1" ]]; then
  WANT_MAJOR="$(cut -d. -f1 .nvmrc)"
  HAVE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  [[ "$WANT_MAJOR" == "$HAVE_MAJOR" ]] || { echo "node major $HAVE_MAJOR != .nvmrc $WANT_MAJOR; build with Node $WANT_MAJOR" >&2; exit 1; }
  cp -a server/package-lock.json "$STAGING/bundle/server/package-lock.json"
  (cd "$STAGING/bundle/server" && npm ci --omit=dev --no-audit --no-fund >/dev/null)
  node "$ROOT_DIR/deploy/check-native-bundle.mjs" write "$STAGING/bundle/server"
  mkdir -p "$STAGING/bundle/server/deploy"
  cp -a "$ROOT_DIR/deploy/check-native-bundle.mjs" "$STAGING/bundle/server/deploy/"
fi
tar -C shared -cf - . | tar -C "$STAGING/bundle/shared" -xf -

# 韭币局（分时） minute bars. The API working directory is /srv/stock-website/api,
# so this copy becomes /srv/stock-website/api/data/intraday (src/lib → ../../data/intraday).
# The static tree at /srv/stock-website/current is a separate deploy and is not on that path.
# server/data is gitignored and excluded from the tar above; copy the tracked repo files explicitly.
if [[ ! -f data/intraday/index.json || ! -s data/intraday/premarket.json || ! -d data/intraday/b ]]; then
  echo "missing data/intraday (need index.json, premarket.json and b/)" >&2
  exit 1
fi
mkdir -p "$STAGING/bundle/server/data/intraday"
cp -a data/intraday/. "$STAGING/bundle/server/data/intraday/"

# Memory plan P1: binary columnar twin of data/stocks_data.json, shipped with the
# API (outside the public web root). The API uses it only when its recorded sha256
# matches the JSON at STOCKGAME_DATASET_PATH; otherwise it parses the JSON as before.
if [[ -f data/stocks_data.json ]]; then
  node "$ROOT_DIR/deploy/emit-colpack.mjs" data/stocks_data.json --out "$STAGING/bundle/server/dataset/stocks_data.json.colpack"
fi
find "$STAGING/bundle" -name .DS_Store -delete

cat > "$STAGING/bundle/release.env" <<EOF
APP_GIT_SHA=$REVISION
APP_BUILD_TIME=$BUILD_TIME
APP_COMPONENT=api
EOF

ARCHIVE="$OUTPUT_DIR/stock-website-api-$REVISION.tar.gz"
COPYFILE_DISABLE=1 tar -C "$STAGING/bundle" -czf "$ARCHIVE" .
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$ARCHIVE" | awk '{print $1}' > "$ARCHIVE.sha256"
else
  shasum -a 256 "$ARCHIVE" | awk '{print $1}' > "$ARCHIVE.sha256"
fi
tar -tzf "$ARCHIVE" >/dev/null
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -x "$SCRIPT_DIR/verify-package-whitelist.sh" ]]; then
  "$SCRIPT_DIR/verify-package-whitelist.sh" "$ARCHIVE"
fi
printf '%s\n' "$ARCHIVE"
