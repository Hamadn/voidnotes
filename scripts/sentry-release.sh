#!/bin/sh
# Create the Sentry release for the current build, associate commits, and
# upload sourcemaps. Run AFTER `pnpm build` (with SENTRY_DSN set so the DSN
# is baked in) and BEFORE packaging, so debug IDs injected by the upload
# land in the shipped bundle. Used by CI (dist job) and locally.
# Auth: stored `sentry` CLI login locally, SENTRY_AUTH_TOKEN in CI.
set -eu
cd "$(dirname "$0")/.."

org=${SENTRY_ORG:-hamad-vg}
project=${SENTRY_PROJECT:-voidnotes}
version=$(node -p "require('./package.json').version")
sha=$(git rev-parse --short HEAD)
release="voidnotes@${version}-${sha}"
target="$org/$release"
export SENTRY_ORG="$org" SENTRY_PROJECT="$project"

if ! git diff --quiet || ! git diff --cached --quiet; then
	echo "warning: working tree is dirty; release $release names HEAD, not your uncommitted changes" >&2
fi

echo "Sentry release: $target"
if ! sentry release view "$target" >/dev/null 2>&1; then
	sentry release create "$target" --project "$project"
fi
sentry release set-commits "$target" --local --initial-depth 50
sentry sourcemap upload out --release "$release"
sentry release finalize "$target"
echo "Sentry release finalized: $target"
