#!/usr/bin/env bash
# Sign and publish a 3keys release with the Defenwycke key.
# Usage: scripts/sign-release.sh            (uses the version in package.json)
# Builds both pages, checks they match what GitHub Pages serves, signs SHA256SUMS,
# tags v<version> and creates a GitHub release with the pages, SHA256SUMS and its signature.
set -euo pipefail
cd "$(dirname "$0")/.."

KEY=852C2B3190F5B928
# gpg asks for the key's passphrase on this terminal: it needs a real one (not Claude Code's "!" prompt).
if ! tty -s; then echo "Run this in a terminal window of your own: gpg needs it to ask for the key's passphrase." >&2; exit 1; fi
export GPG_TTY="$(tty)"
VER=$(node -p "require('./package.json').version")
TAG="v$VER"

[ -z "$(git status --porcelain)" ] || { echo "Working tree not clean: commit first."; exit 1; }
git fetch -q origin main
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || { echo "HEAD is not origin/main: push first."; exit 1; }
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then echo "$TAG already exists."; exit 1; fi

node build.mjs >/dev/null
( cd dist && sha256sum 3keys.html 3keys-online.html > SHA256SUMS )

# Reproducibility: GitHub built this same commit on its own machine. Its release-form hashes (published at
# /next/RELEASE-SHA256SUMS) must equal this build's. Once released, the site root serves exactly these files.
if ! curl -fsS https://defenwycke.github.io/3keys/next/RELEASE-SHA256SUMS | diff -q - dist/SHA256SUMS >/dev/null; then
  echo "GitHub's build of this commit differs from this one. Wait for the Pages deploy of this commit, then retry."
  exit 1
fi

gpg --yes -u "$KEY" --armor --detach-sign dist/SHA256SUMS   # asks for the key's passphrase
gpg --verify dist/SHA256SUMS.asc dist/SHA256SUMS

git tag -s "$TAG" -u "$KEY" -m "3keys $TAG"
git push -q origin "$TAG"
# Release notes: use docs/release-notes-<version>.md if present, else a short default.
NOTES_FILE="docs/release-notes-${TAG#v}.md"
if [ -f "$NOTES_FILE" ]; then
  NOTES_ARG=(--notes-file "$NOTES_FILE")
else
  NOTES_ARG=(--notes "3keys $TAG.

Verify: \`gpg --verify SHA256SUMS.asc SHA256SUMS\` (key $KEY, Defenwycke), then \`sha256sum -c SHA256SUMS\`.")
fi
gh release create "$TAG" --title "3keys $TAG" "${NOTES_ARG[@]}" \
  dist/3keys.html dist/3keys-online.html dist/SHA256SUMS dist/SHA256SUMS.asc
echo "Released $TAG"
