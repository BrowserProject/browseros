#!/usr/bin/env bash
set -euo pipefail
# Source and packaged engine must be from one upstream run.
commit=1f3dd65fb06c4d928b5a1077959c29a02a4bc2e1
artifact=16619321552
digest=6252e5320b2b5233f865afbac661463fdf78014f7e18f16643a2d07893fbf0d6
mkdir -p .vendor
if [ ! -f .vendor/dist.zip ]; then
 gh api "repos/BrowserProject/browser-lite/actions/artifacts/$artifact/zip" > .vendor/dist.zip.tmp
 mv .vendor/dist.zip.tmp .vendor/dist.zip
fi
echo "$digest  .vendor/dist.zip" | sha256sum --check
stage=$(mktemp -d .vendor/build-XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/source" "$stage/browser"
unzip -oq .vendor/dist.zip 'engine/*' -d "$stage"
mv "$stage/engine/e8e995f48701" "$stage/browser/engine"
test -s "$stage/browser/engine/THIRD_PARTY_NOTICES.txt"
if [ -n "${LITE_REPO:-}" ]; then
 git -C "$LITE_REPO" archive "$commit" | tar -xf - -C "$stage/source"
else
 curl -fsSL "https://codeload.github.com/BrowserProject/browser-lite/tar.gz/$commit" | tar -xz --strip-components=1 -C "$stage/source"
fi
(cd "$stage/source"; npm ci --ignore-scripts; npm run build)
for p in core transport-wisp; do cp -R "$stage/source/packages/$p/dist" "$stage/browser/$p"; done
cp "$stage/browser/core/sw/"*.js "$stage/browser/"
cp "$stage/source/LICENSE" "$stage/browser/LICENSE.txt"
for p in source browser; do
 if [ -d ".vendor/$p" ]; then mv ".vendor/$p" "$stage/old-$p"; fi
 mv "$stage/$p" .vendor/
done
