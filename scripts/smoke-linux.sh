#!/usr/bin/env bash
# Only inside a disposable GitHub worker with Xvfb and a session bus.
set -euo pipefail
[[ "${RUNNER_ENVIRONMENT:-}" == github-hosted && "${GITHUB_ACTIONS:-}" == true ]]
version=$(node -p "require('./package.json').version")
base="$PWD/dist/Lens-$version-Linux-x86_64"
work=$(mktemp -d "$RUNNER_TEMP/lens-XXXXXX")
trap 'rm -rf "$work"' EXIT
export HOME="$work/home" XDG_CONFIG_HOME="$work/config" XDG_DATA_HOME="$work/data" XDG_CACHE_HOME="$work/cache"
mkdir -p "$HOME" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
profile="$XDG_DATA_HOME/app.janitorlens.client"
check_bundle() {
  local tree=$1 binary=$1/usr/bin/janitor-lens
  test -x "$binary"
  file "$binary" | grep -F x86-64
  grep -aqF "__TAURI_BUNDLE_TYPE_VAR_$2" "$binary"
  if grep -aqF '__TAURI_BUNDLE_TYPE_VAR_UNK' "$binary"; then echo 'Missing bundle type stamp'; exit 1; fi
  grep -aqF 'app.janitorlens.client' "$binary"
  if grep -aqF '/demo.html' "$binary"; then echo 'Development page in public package'; exit 1; fi
  grep -Eq '^Exec=.*janitor-lens' "$tree"/usr/share/applications/*.desktop
  local notices
  notices=$(find "$tree/usr/lib" -name THIRD_PARTY_NOTICES.txt -print -quit)
  if [[ -z "$notices" ]]; then
    echo "Missing Lens notices in $tree"
    find "$tree/usr" -iname '*license*' -o -iname '*notices*'
    exit 1
  fi
  echo "Checking Lens resources in ${notices%/*}"
  cmp LICENSE "${notices%/*}/LICENSE.txt"
  cmp THIRD_PARTY_NOTICES.txt "$notices"
}
launch() {
  local kind=$1 exe=$2
  local log="$work/$kind.log"
  setsid "$exe" >"$log" 2>&1 &
  local pid=$! ready=false
  for i in $(seq 1 75); do
    sleep 1
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    if [[ -s "$profile/config.json" ]] && xdotool search --onlyvisible --name 'Lens' >/dev/null && pgrep -f 'WebKitWebProcess' >/dev/null; then
      ready=true
      break
    fi
  done
  kill -TERM -- "-$pid" 2>/dev/null || true
  wait "$pid" || true
  if [[ $ready != true ]]; then echo "$kind failed to open a Lens window"; tail -40 "$log"; exit 1; fi
  test -d "$profile/WebKitGTK"
  test ! -d "$XDG_DATA_HOME/app.janitorlens.desktop"
  echo "$kind opened a Lens window with WebKitGTK."
}
dpkg-deb --raw-extract "$base.deb" "$work/deb"
check_bundle "$work/deb" DEB
test "$(dpkg-deb -f "$base.deb" Package)" = janitor-lens
sudo dpkg -i "$base.deb"
launch deb /usr/bin/janitor-lens
before=$(sha256sum "$profile/config.json")
sudo dpkg -i "$base.deb"
test "$before" = "$(sha256sum "$profile/config.json")"
sudo dpkg -r janitor-lens
test "$before" = "$(sha256sum "$profile/config.json")"
echo 'Debian reinstall and uninstall preserved the profile.'
(cd "$work" && "$base.AppImage" --appimage-extract >/dev/null)
check_bundle "$work/squashfs-root" APP
grep -qF 'AppImageKit · AppRun' "$base.AppImage.txt"
grep -qF 'launchpad.net/ubuntu/+source/' "$base.AppImage.txt"
export APPIMAGE_EXTRACT_AND_RUN=1
launch AppImage "$base.AppImage"
test "$before" = "$(sha256sum "$profile/config.json")"
echo 'Both packages used the same isolated public profile.'
