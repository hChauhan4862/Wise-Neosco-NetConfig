#!/usr/bin/env bash
# Cut a release: bump the version, test, commit, tag and push.
# The tag starts .github/workflows/release.yml, which builds the desktop apps
# for the platforms in the RELEASE_PLATFORMS repository variable
# (default: macos, windows, linux). GitHub Pages deploys the web app from every push to main.
#
#   scripts/release.sh 0.2.0
set -euo pipefail

VERSION="${1:-}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Usage: scripts/release.sh <major.minor.patch>" >&2
  exit 1
fi
cd "$(dirname "$0")/.."

if [[ -n "$(git status --porcelain)" ]]; then
  echo "The working tree has uncommitted changes. Commit or stash them first." >&2
  exit 1
fi
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$BRANCH" != "main" ]]; then
  echo "Release from main (current branch: $BRANCH)." >&2
  exit 1
fi
if git rev-parse "v$VERSION" >/dev/null 2>&1; then
  echo "Tag v$VERSION already exists." >&2
  exit 1
fi

git pull --ff-only
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
node scripts/set-version.mjs "$VERSION"
git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock
if ! git diff --cached --quiet; then
  git commit -m "Release v$VERSION"
fi
git tag -a "v$VERSION" -m "Wise Neosco NetConfig v$VERSION"
git push origin main "v$VERSION"
echo "Pushed v$VERSION. Follow the build: gh run watch \$(gh run list --workflow release.yml -L1 --json databaseId -q '.[0].databaseId')"
