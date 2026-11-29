#!/usr/bin/env bash
# Run a command whenever a git repository's working tree changes. Usage:
#   watch-and-run.sh [--interval SECONDS] <repo> -- <command> [args...]
#
# Why this exists (2026-11-29, step 5 of the owner's five): the Studio should show a research
# project live, but the engine only learns of a change when someone reloads the graph. Paired with
# research_graph.py (check, then view) this reloads the engine whenever the project changes, and
# the Studio, which now watches the engine's counts, redraws on its own.
#
# Decisions: polling, not filesystem events — `fswatch` is not installed everywhere and a project
# of this size is read in milliseconds. The change signature is HEAD plus the path, mtime (to the
# sub-second) and size of every modified or untracked file git reports, so a commit, an edit, a new
# file and a second edit to an already-modified file all count, and ignored files (caches, build
# output) do not. stat's errors are dropped on purpose: a file deleted between git listing it and
# stat reading it is itself a change, and git's next listing reports it.
# A failing command is reported on stderr with its exit code and the watch goes on: one bad save
# must not end the live view, and the next change runs it again. The command also runs once at
# start, so the engine matches the project from the first second.
# Rejected: a watcher inside research_graph.py — that script ships by pinned release, and this
# loop is about the Studio, not the method.
set -euo pipefail

interval=3
if [ "${1:-}" = "--interval" ]; then interval=$2; shift 2; fi
repo=${1:?usage: watch-and-run.sh [--interval S] <repo> -- <command...>}
shift
[ "${1:-}" = "--" ] || { echo "watch-and-run: expected -- before the command" >&2; exit 2; }
shift
[ $# -gt 0 ] || { echo "watch-and-run: no command given" >&2; exit 2; }
git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || { echo "watch-and-run: $repo is not a git repository" >&2; exit 2; }

signature() {
  {
    git -C "$repo" rev-parse HEAD
    git -C "$repo" ls-files -m -o --exclude-standard -z \
      | (cd "$repo" && xargs -0 stat -f '%N %Fm %z' 2>/dev/null || true)
  } | shasum | cut -d' ' -f1
}

run() {
  local rc=0
  "$@" || rc=$?
  if [ $rc -ne 0 ]; then
    echo "$(date '+%H:%M:%S') watch-and-run: command failed with exit $rc; watching on" >&2
  else
    echo "$(date '+%H:%M:%S') watch-and-run: ran after a change in $repo"
  fi
}

last=$(signature)
run "$@"
while sleep "$interval"; do
  now=$(signature)
  if [ "$now" != "$last" ]; then
    last=$now
    run "$@"
  fi
done
