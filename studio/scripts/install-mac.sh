#!/usr/bin/env bash
# Build the Studio as a macOS app and put it in /Applications, replacing the copy there.
#
# Why this exists (2026-11-29): `npm run tauri build` builds every bundle target in tauri.conf.json,
# DMG included, and the DMG step opens a Finder window asking to drag the app into /Applications.
# On a machine that only ever runs its own build that drag is pure friction, so this script builds
# the .app alone (`--bundles app`, no DMG, no window) and copies it into place.
#
# Decisions: tauri.conf.json keeps `targets: "all"`, because a release still wants the DMG; the
# choice lives here, in a script the owner runs, not in the shared config. A running Studio is
# quit first, because replacing a bundle under a running process leaves it on the old binary.
# Rejected: a symlink from /Applications into target/ — a `cargo clean` would break the installed app.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
app_name="open-ontologies-studio.app"
built="$here/src-tauri/target/release/bundle/macos/$app_name"
dest="/Applications/$app_name"

cd "$here"
npm run tauri build -- --bundles app

if [ ! -d "$built" ]; then
  echo "install-mac: build finished but $built does not exist" >&2
  exit 1
fi

if pgrep -f "$dest/Contents/MacOS/" >/dev/null; then
  echo "install-mac: quitting the running Studio"
  osascript -e 'quit app "open-ontologies-studio"' || pkill -f "$dest/Contents/MacOS/"
  sleep 2
fi

rm -rf "$dest"
cp -R "$built" "$dest"
echo "install-mac: installed $dest"
