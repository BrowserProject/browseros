#!/usr/bin/env bash
set -euo pipefail
# Source and packaged engine must be from one upstream run. Safe to repeat: a complete installation
# is kept, a failed run leaves the last one in place.
commit=172edb012af90c357481b64ff97a2f57cebf90e6
artifact=16699543869
digest=193fa1c03805d11f63a1380f72481c6658e84107ba107e9b7c440ec26b23c64f
packaged=9a70e77f82a7
cd "$(dirname "$0")/.."
root=$PWD
# Stands in front of the script of the engine. Browsers keep the files of a version for good: the result is a new one.
safari=apps/browser-lite/engine/safari.js
engine=$({ echo "$packaged"; cat "$safari"; } | sha256sum | cut -c1-12)
release="$engine $commit $(cat tools/browser-lite.sh apps/browser-lite/vendor.mjs | sha256sum | cut -c1-12)"
mkdir -p .vendor
if [ "$(cat .vendor/browser/release 2>/dev/null)" = "$release" ] && [ -d .vendor/source ]; then
 echo "Browser Lite $engine ist bereits installiert."
 exit
fi
valid() { [ -f "$1" ] && echo "$digest  $1" | sha256sum --check --status; }
if ! valid .vendor/dist.zip; then
 # GitHub artifacts expire: LITE_DIST names a saved archive
 if [ -n "${LITE_DIST:-}" ]; then
  cp "$LITE_DIST" .vendor/dist.zip.tmp
 else
  gh api "repos/BrowserProject/browser-lite/actions/artifacts/$artifact/zip" > .vendor/dist.zip.tmp
 fi
 valid .vendor/dist.zip.tmp || { echo "Prüfsumme des Engine-Archivs stimmt nicht." >&2; exit 1; }
 mv .vendor/dist.zip.tmp .vendor/dist.zip
fi
stage=$(mktemp -d .vendor/build-XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
source=$root/$stage/source
browser=$root/$stage/browser
mkdir -p "$source" "$browser"
unzip -oq .vendor/dist.zip "engine/$packaged/*" -d "$stage"
mv "$stage/engine/$packaged" "$browser/engine"
test -s "$browser/engine/THIRD_PARTY_NOTICES.txt"
if [ -n "${LITE_REPO:-}" ]; then
 git -C "$LITE_REPO" archive "$commit" | tar -xf - -C "$source"
else
 curl -fsSL "https://codeload.github.com/BrowserProject/browser-lite/tar.gz/$commit" | tar -xz --strip-components=1 -C "$source"
fi
(cd "$source" && npm ci --ignore-scripts && npm run build)
# One minified module instead of some eighty requests. Worker and worklet stay files next to it.
cp apps/browser-lite/vendor.mjs "$source/vendor.mjs"
(cd "$source" && node vendor.mjs "$browser/lib" && node tools/optimize-assets.mjs "$browser/lib")
mkdir "$stage/script"
cat "$safari" "$browser/engine/engine.js" > "$stage/script/engine.js"
(cd "$source" && node tools/optimize-assets.mjs "$root/$stage/script")
mv "$stage/script/"* "$browser/engine/"
cp "$source/packages/core/dist/sw/"*.js "$browser/"
cp "$source/LICENSE" "$browser/LICENSE.txt"
# Only the relay and the static files are needed to run
(cd "$source" && npm prune --omit=dev --ignore-scripts)
# Open tabs still load parts of the engine they started with, and returning visitors get deltas.
old=$(cut -d' ' -f1 .vendor/browser/release 2>/dev/null || true)
if [ -n "$old" ] && [ "$old" != "$engine" ]; then
 mkdir "$browser/engine-old"
 cp -R .vendor/browser/engine "$browser/engine-old/$old"
 find "$browser/engine-old/$old" -name '*.dcz' -delete
 node "$source/tools/engine-deltas.mjs" "$browser/engine" "$browser/engine-old/$old"
elif [ -n "$old" ] && [ -d .vendor/browser/engine-old ]; then
 cp -R .vendor/browser/engine-old "$browser/"
 (cd .vendor/browser/engine && find . -name '*.dcz' -exec cp --parents {} "$browser/engine/" \;)
fi
echo "$release" > "$browser/release"
for p in source browser; do
 if [ -d ".vendor/$p" ]; then mv ".vendor/$p" "$stage/old-$p"; fi
 mv "$stage/$p" .vendor/
done
echo "Browser Lite $engine installiert. Den Server neu starten."
