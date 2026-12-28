#!/usr/bin/env bash
#
# Self-test entry for dsh-github-app. The harness itself lives in the
# repository's shared script so that it cannot drift between plugins:
#
#   scripts/dev.sh check                  headless host: assert the declared tools register
#   scripts/dev.sh check --with-installed also verify the installed copy's file set
#   scripts/dev.sh boot                   run an isolated `dsh web` for manual UI checks
#   scripts/dev.sh dump                   print the composed profile rows of this plugin
#   scripts/dev.sh clean                  stop isolated processes and delete .dev/
#
# The asserted tools are read from this package's `dsh.tools` declaration; the
# package name comes from package.json, so this file needs no edit when either
# changes.
set -euo pipefail

PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# pnpm may pass the script name as the first argument; drop exactly that one.
args=("$@")
first="${args[0]-}"
if [[ ${#args[@]} -gt 0 && ( "$first" == "dev:"* || "$first" == */dev.sh || "$first" == scripts/* ) ]]; then
  args=("${args[@]:1}")
fi

exec bash "$PLUGIN_DIR/../scripts/dev.sh" "$PLUGIN_DIR" ${args[@]+"${args[@]}"}
