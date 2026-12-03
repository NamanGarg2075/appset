#!/usr/bin/env bash
set -euo pipefail

if [[ "$FORMAT" == deb ]]; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y flatpak dbus-x11 xvfb xauth /workspace/packages/*.deb
else
  dnf -y install flatpak dbus-x11 xorg-x11-server-Xvfb xorg-x11-xauth /workspace/packages/*.rpm
fi

exe="$(readlink -f "$(command -v appset)")"
source="$(dirname "$exe")/resources/app.asar/src"
useradd --create-home appset-test
runtime="$(mktemp -d)"
chown appset-test "$runtime"
chmod 700 "$runtime"
runuser -u appset-test -- env XDG_RUNTIME_DIR="$runtime" ELECTRON_RUN_AS_NODE=1 \
  dbus-run-session -- "$exe" /workspace/scripts/flatpak-lifecycle.cjs "$source"
