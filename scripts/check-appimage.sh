#!/usr/bin/env bash
# Starts the AppImage the way OpenAEC Linux does (README, OpenAEC-Blueprint#61) and checks that it works there: extracted,
# without FUSE, graphics card, X server, session bus, system tray, notifications or keyring, under a small Wayland compositor.
#
# Usage: scripts/check-appimage.sh APPIMAGE OUTPUT-FOLDER   needs Docker; everything runs in a Debian container
#        scripts/check-appimage.sh --excluded               the libraries that may not be in the AppImage, for the build
#
# In the output folder: a screenshot of each start, the logs, and memory.txt with the line for the release notes.
# tests/appimage-check.test.ts runs this script with a made-up AppImage.
set -euo pipefail

# The display libraries of the computer itself: an older copy in the AppImage clashes with a newer Mesa and leaves the
# window empty (EGL_BAD_PARAMETER, openaec/GIDS.md).
excluded='libwayland-client.so*;libwayland-cursor.so*;libwayland-egl.so*;libwayland-server.so*;libxkbcommon.so*;libxcb-randr.so*;libxcb-render.so*;libxcb-shm.so*;libXau.so*;libXdmcp.so*'
# Fixed, so a release does not change by itself. To renew: the first line of `docker buildx imagetools inspect
# debian:13-slim` with "Digest:" (the digest of the whole tag, not that of one platform).
image=debian:13-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
packages='labwc grim libgtk-3-0t64 libegl1 libgl1 libgles2 libgbm1 libgl1-mesa-dri fonts-dejavu-core'
wait_seconds=${CHECK_WAIT:-90}   # for the window to be drawn, in software on a shared computer
rest_seconds=${CHECK_REST:-10}   # before the memory is measured
stop_seconds=${CHECK_STOP:-15}
compositor=${CHECK_COMPOSITOR:-labwc}
screenshot=${CHECK_SCREENSHOT:-grim}

# An image of 640 × 400 in one colour that is nowhere in the window of Paint.
colour='10 230 90'
colour_png='iVBORw0KGgoAAAANSUhEUgAAAoAAAAGQAQMAAAAEPUNmAAAAA1BMVEUK5lopd1SMAAAANklEQVR42u3BMQEAAADCoPVPbQ0PoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB4NH6QAAF17NuoAAAAAElFTkSuQmCC'

fail() {
  echo "AppImage check: $1" >&2
  local log
  for log in "$out"/*.log; do if [ -s "$log" ]; then echo "--- ${log##*/}" >&2; tail -n 60 "$log" >&2; fi; done
  exit 1
}

# What is in a screenshot (binary PPM): the number of colours, the share of the largest one, and that of $colour, in percent.
picture() {
  local header
  header=$(head -n 3 "$1" | wc -c)
  tail -c "+$((header + 1))" "$1" | od -An -v -tu1 -w3 | awk -v want="$colour" '
    function near(a, b) { return a - b <= 6 && b - a <= 6 }
    BEGIN { split(want, w, " ") }
    { seen[$1 " " $2 " " $3]++ }
    END {
      for (key in seen) { kinds++; if (seen[key] > most) most = seen[key]; split(key, c, " "); if (near(c[1], w[1]) && near(c[2], w[2]) && near(c[3], w[3])) wanted += seen[key] }
      printf "%d %d %d\n", kinds, NR ? 100 * most / NR : 100, NR ? 100 * wanted / NR : 0
    }'
}

# An empty window, or none at all, is one colour, perhaps with a border and a title. That of Paint has text and icons.
drawn() { # KINDS MOST WANTED yes|no (whether the image has to be in it)
  [ "$1" -ge 50 ] && [ "$2" -le 90 ] && { [ "$4" = no ] || [ "$3" -ge 2 ]; }
}

# The memory of a process and everything it started, in MiB. What they share counts once (PSS).
memory() {
  local todo=("$1") pid child kib total=0
  while [ ${#todo[@]} -gt 0 ]; do
    pid=${todo[0]}; todo=("${todo[@]:1}")
    for child in $(cat "/proc/$pid/task/"*/children 2>/dev/null || true); do todo+=("$child"); done
    kib=$(awk '/^Pss:/ { print $2; exit }' "/proc/$pid/smaps_rollup" 2>/dev/null || true)
    [ -n "$kib" ] || kib=$(awk '/^VmRSS:/ { print $2; exit }' "/proc/$pid/status" 2>/dev/null || true)
    total=$((total + ${kib:-0}))
  done
  echo $(((total + 1023) / 1024)) # rounded up: 0 only when nothing could be measured
}

start() { # NAME FOLDER [ARGUMENT...]
  name=$1; log="$out/$1.log"; local folder=$2; shift 2
  # PWD as a shell gives it; AppRun itself moves to its own folder.
  local settings=(PWD="$folder" OPENAEC_BEHEERD=1 OPENAEC_MAP="$work"); expected="managed=true updates=false gpu=false folder=$work"
  # As systemd or a menu does: no variable that says anything, and a home of its own, so without the drafts of the others.
  if [ "$name" = bare ]; then settings=(HOME="$tmp/other"); expected='managed=false updates=true gpu=false folder='; fi
  (cd "$folder" && exec "${clean[@]}" WAYLAND_DISPLAY="$display" "${settings[@]}" "$root/AppRun" "$@") > "$log" 2>&1 &
  app=$!
}

see() { # yes|no: whether the image has to be in it
  local facts='' until=$((SECONDS + wait_seconds))
  while :; do
    kill -0 "$app" 2>/dev/null || fail "$name: the app stopped by itself"
    if "${clean[@]}" WAYLAND_DISPLAY="$display" $screenshot -t ppm "$tmp/screen.ppm" 2> "$out/screenshot.log"; then
      facts=$(picture "$tmp/screen.ppm")
      # shellcheck disable=SC2086 # three numbers
      if drawn $facts "$1"; then break; fi
    fi
    if [ $SECONDS -ge $until ]; then
      "${clean[@]}" WAYLAND_DISPLAY="$display" $screenshot "$out/$name.png" || true
      fail "$name: the window is empty or incomplete (colours, largest %, image %: ${facts:-no screenshot})"
    fi
    sleep 1
  done
  "${clean[@]}" WAYLAND_DISPLAY="$display" $screenshot "$out/$name.png"
  echo "$name: drawn (colours, largest %, image %: $facts)"
}

stop() {
  local status=0 until=$((SECONDS + stop_seconds))
  kill -TERM "$app"
  while kill -0 "$app" 2>/dev/null; do
    [ $SECONDS -lt $until ] || fail "$name: still running $stop_seconds seconds after SIGTERM"
    sleep 0.2
  done
  wait "$app" || status=$?
  app=''
  [ $status -eq 0 ] || fail "$name: exit code $status after SIGTERM"
  grep -qF '[openaec] SIGTERM: the drafts are on disk' "$log" || fail "$name: the drafts were not finished on SIGTERM"
  grep -qxF "[openaec] $expected" "$log" || fail "$name: the environment is not recognised"
  if grep -Eiq 'panicked at|EGL_BAD|Could not create default EGL display|Failed to initialize gtk|cannot open display|undefined symbol' "$log"; then fail "$name: an error in the log"; fi
  echo "$name: stopped on SIGTERM, drafts written"
}

inside() { # APPIMAGE OUTPUT-FOLDER
  mkdir -p "$2"; out=$(cd "$2" && pwd)
  tmp=$(mktemp -d); app=''; screen=''
  trap 'for pid in $app $screen; do kill -KILL "$pid" 2>/dev/null || true; done; rm -rf "$tmp"' EXIT
  cp "$1" "$tmp/paint.AppImage"; chmod +x "$tmp/paint.AppImage"
  (cd "$tmp" && ./paint.AppImage --appimage-extract > "$out/extract.log" 2>&1) || fail 'cannot be extracted'
  rm "$out/extract.log"
  root="$tmp/squashfs-root"
  [ -x "$root/AppRun" ] || fail 'no AppRun after extracting'

  local pattern found names=()
  IFS=';' read -ra names <<< "$excluded"
  for pattern in "${names[@]}"; do
    found=$(find "$root" -name "$pattern" -print -quit)
    [ -z "$found" ] || fail "${found##*/} is in the AppImage; build with LINUXDEPLOY_EXCLUDED_LIBRARIES and @tauri-apps/cli 2.12.0 or later"
  done

  work="$tmp/openaec"
  mkdir -p "$work/drawings" "$tmp/home" "$tmp/other" "$tmp/run"; chmod 700 "$tmp/run"
  clean=(env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$tmp/home" LANG=C.UTF-8 XDG_RUNTIME_DIR="$tmp/run")
  "${clean[@]}" WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 $compositor > "$out/compositor.log" 2>&1 &
  screen=$!
  display=''
  for _ in $(seq 100); do
    display=$(find "$tmp/run" -name 'wayland-*' ! -name '*.lock' -print -quit)
    [ -z "$display" ] || break
    kill -0 "$screen" 2>/dev/null || fail 'the compositor stopped'
    sleep 0.2
  done
  [ -n "$display" ] || fail 'the compositor has no display'
  display=${display##*/}

  start empty "$work"; see no
  sleep "$rest_seconds"
  local used; used=$(memory "$app")
  [ "$used" -gt 0 ] || fail 'the memory use could not be measured'
  printf 'OpenAEC Linux: %s MiB geheugen in rust / memory at rest (uitgepakte AppImage, geen bestand open, zonder GPU / extracted AppImage, no file open, no GPU).\n' "$used" | tee "$out/memory.txt"
  stop

  # A path seen from the folder of the user, not from that of AppRun.
  base64 -d <<< "$colour_png" > "$work/drawings/plan.png"
  start file "$work/drawings" plan.png; see yes; stop

  start bare / "$work/drawings/plan.png"; see yes; stop

  # The image was in no file of Paint yet. Gone from the disk, it can only come from the draft.
  rm "$work/drawings/plan.png"
  start draft "$work"; see yes; stop
  echo 'AppImage check: passed'
}

main() {
  case "${1:-}" in
    --excluded) echo "$excluded"; return ;;
    --inside) inside "$2" "$3"; return ;;
  esac
  [ $# -eq 2 ] || { echo 'Usage: scripts/check-appimage.sh APPIMAGE OUTPUT-FOLDER | --excluded' >&2; exit 2; }
  [ -f "$1" ] || { echo "Not found: $1" >&2; exit 1; }
  mkdir -p "$2"
  # No --device and no --privileged: a container has no graphics card and no FUSE of its own. Root only installs; the
  # compositor and Paint run as an ordinary user, because root would hide a fault with permissions.
  docker run --rm -v "$(realpath "$1"):/input/paint.AppImage:ro" -v "$(realpath "${BASH_SOURCE[0]}"):/input/check.sh:ro" -v "$(realpath "$2"):/output" "$image" \
    bash -c "set -e; echo 'Acquire::Retries \"5\";' > /etc/apt/apt.conf.d/80-retries
      apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends $packages > /dev/null
      useradd -m paint; chown paint /output
      exec runuser -u paint -- bash /input/check.sh --inside /input/paint.AppImage /output"
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then main "$@"; fi
