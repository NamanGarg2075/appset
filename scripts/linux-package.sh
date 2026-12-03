#!/usr/bin/env bash
set -euo pipefail

if [[ "$FORMAT" == deb ]]; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y /workspace/packages/*.deb
  command -v flatpak
  DEBIAN_FRONTEND=noninteractive apt-get install -y dbus dbus-x11 ca-certificates
else
  dnf -y --setopt=timeout=20 --setopt=retries=3 install /workspace/packages/*.rpm
  command -v flatpak
  dnf -y --setopt=timeout=20 --setopt=retries=3 install dbus-daemon dbus-x11 util-linux ca-certificates
fi

# Containers do not start the system D-Bus service during package installation.
mkdir -p /run/dbus
dbus-daemon --system --fork

exe="$(readlink -f "$(command -v appset)")"
source="$(dirname "$exe")/resources/app.asar/src"
test "$(ELECTRON_RUN_AS_NODE=1 "$exe" -p process.arch)" = "$ARCH"
useradd --create-home appset-test
runtime="$(mktemp -d)"
chown appset-test "$runtime"
chmod 700 "$runtime"
runuser -u appset-test -- env XDG_RUNTIME_DIR="$runtime" ELECTRON_RUN_AS_NODE=1 \
  dbus-run-session -- "$exe" /workspace/scripts/flatpak-lifecycle.cjs "$source"

target="ubuntu-$ARCH"
package=(/workspace/packages/*.deb)
if [[ "$FORMAT" == rpm ]]; then
  target="fedora-$ARCH"
  package=(/workspace/packages/*.rpm)
fi
ELECTRON_RUN_AS_NODE=1 "$exe" /workspace/scripts/updater-smoke.cjs "$source" "$target" "${package[0]}"
