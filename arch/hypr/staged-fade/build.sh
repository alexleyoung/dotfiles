#!/usr/bin/env bash
set -euo pipefail

for tool in cmake hyprwayland-scanner; do
    command -v "$tool" >/dev/null || { printf 'Missing build dependency: %s\n' "$tool" >&2; exit 1; }
done

trial=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
tag=v0.9.8
commit=67fcb792c0ba89ded31d3b0685e4a5723cb7046f
work=$(mktemp -d "${TMPDIR:-/tmp}/hyprlock-staged-fade.XXXXXXXX")
printf 'Working directory: %s\n' "$work"

git -c advice.detachedHead=false clone --depth 1 --single-branch --branch "$tag" \
    https://github.com/hyprwm/hyprlock.git "$work/source"
if [[ $(git -C "$work/source" rev-parse HEAD) != "$commit" ]]; then
    printf 'Upstream %s no longer matches %s\n' "$tag" "$commit" >&2
    exit 1
fi
git -C "$work/source" apply --whitespace=error "$trial/render.patch"

cmake -S "$work/source" -B "$work/build" -DCMAKE_BUILD_TYPE=Release \
    -DHYPRLOCK_COMMIT="${commit:0:7}-staged-fade" -DHYPRLOCK_VERSION_COMMIT="${commit:0:7}"
cmake --build "$work/build" --parallel 4
printf 'Trial binary: %s\n' "$work/build/hyprlock"
printf 'Manual trial (locks the selected Wayland session):\n  %q --config %q\n' \
    "$work/build/hyprlock" "$trial/hyprlock.conf"
