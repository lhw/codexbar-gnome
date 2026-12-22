#!/bin/bash
# UI smoke test.
#
# Loads the extension into a headless GNOME Shell against a fixture server, has
# a test-only companion extension print the popup menu's label tree to the shell
# log, then opens Preferences. That catches layout and null-property errors that
# unit tests cannot, and lets us check the exact strings the user sees.
#
# Everything runs in private XDG directories, so the user's installed extension,
# dconf settings and session are never touched.
#
# Usage: ./ui-test.sh [timeout-seconds]

set -u
cd "$(dirname "$0")"

SECS="${1:-75}"
UUID="$(python3 -c "import json;print(json.load(open('metadata.json'))['uuid'])")"
DUMPER_UUID="codexbar-dumper@test"

SCRATCH="$(mktemp -d "${TMPDIR:-/tmp}/codexbar-ui.XXXXXX")"
SHELL_LOG="$SCRATCH/shell.log"
BUS_LOG="$SCRATCH/bus.log"
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  rm -rf -- "$SCRATCH"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

mkdir -p "$SCRATCH"/{config,data,cache,state}
mkdir -m 700 "$SCRATCH/run"
export XDG_CONFIG_HOME="$SCRATCH/config" XDG_DATA_HOME="$SCRATCH/data" XDG_CACHE_HOME="$SCRATCH/cache"
export XDG_STATE_HOME="$SCRATCH/state" XDG_RUNTIME_DIR="$SCRATCH/run"
unset WAYLAND_DISPLAY DISPLAY

EXT_ROOT="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$EXT_ROOT/$UUID"
tar --exclude=.git --exclude=.venv --exclude='*.zip' --exclude=./test -cf - . | tar -C "$EXT_ROOT/$UUID" -xf -
cp -r test/dumper "$EXT_ROOT/$DUMPER_UUID"
glib-compile-schemas "$EXT_ROOT/$UUID/schemas/"

python3 test/fixture-server.py > "$SCRATCH/url" &
SERVER_PID=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$SCRATCH/url" ] && break; sleep 0.3; done
export CODEXBAR_TEST_SERVER="$(cat "$SCRATCH/url")"
export CODEXBAR_DUMP_TARGET="$UUID" SHELL_LOG UUID DUMPER_UUID
export GSETTINGS_SCHEMA_DIR="$EXT_ROOT/$UUID/schemas"

echo "Running $UUID in a headless shell (timeout ${SECS}s)..."
timeout "$SECS" dbus-run-session -- bash -c '
  ext() {
    gdbus call --session --dest org.gnome.Shell.Extensions --object-path /org/gnome/Shell/Extensions \
      --method "org.gnome.Shell.Extensions.$1" "${@:2}"
  }
  gsettings set org.gnome.shell.extensions.codexbar server-url "$CODEXBAR_TEST_SERVER"
  # The bus starts the extensions service, which needs the private display.
  dbus-update-activation-environment WAYLAND_DISPLAY=codexbar-ui GDK_BACKEND=wayland
  gnome-shell --headless --wayland --wayland-display codexbar-ui --virtual-monitor 1280x1024 >"$SHELL_LOG" 2>&1 &
  SHELL_PID=$!
  sleep 9
  # The dumper first, so its timer is running when the target finishes loading.
  ext EnableExtension "$DUMPER_UUID" >/dev/null
  ext EnableExtension "$UUID" >/dev/null
  sleep 18
  ext OpenExtensionPrefs "$UUID" "" "{}" >/dev/null
  sleep 6
  echo "ERRORS $(ext GetExtensionErrors "$UUID")"
  kill -TERM $SHELL_PID 2>/dev/null
  wait $SHELL_PID 2>/dev/null
' > "$BUS_LOG" 2>&1

echo "=== menu tree ==="
sed -n '/CODEXBAR-DUMP-START/,/CODEXBAR-DUMP-END/s/^.*CODEXBAR-DUMP //p' "$SHELL_LOG"

FAILED=0
require() {
  if ! grep -qF -- "$1" "$SHELL_LOG"; then
    echo "MISSING: $1" >&2
    FAILED=1
  fi
}
require "CODEXBAR-DUMP-END"
require "PROVIDER-ERROR-CHECKS-PASSED"
require "ABOUT-CHECKS-PASSED"
# One string per kind of server data, so a parser or renderer regression shows.
for text in "Large model only" "Monthly: " "Local cost estimate" "Local cost history" "Zen balance: " \
  "Provider spend history" "Codex web history" "No session found"; do
  require "$text"
done

echo "=== extension errors ==="
# A JS error in the shell process only appears in the shell log, and one in
# Preferences only in the bus log. Scan both, or a thrown exception reads as a
# clean run.
ERRORS="$(grep -hE "JS ERROR|Extension ($UUID|$DUMPER_UUID):|\[CodexBar\]|THREW" "$SHELL_LOG" "$BUS_LOG" \
  | grep -vF "org.freedesktop.login1" | head -20)" # absent in containers
if [ -n "$ERRORS" ] || ! grep -qF 'ERRORS (@as [],)' "$BUS_LOG"; then
  echo "$ERRORS"
  tail -20 "$BUS_LOG"
  FAILED=1
else
  echo "clean"
fi

[ "$FAILED" = 0 ] || { echo "UI checks failed" >&2; exit 1; }
echo "UI checks passed"
