#!/bin/sh

pgrep -u "$(id -u)" -x hyprlock >/dev/null && exit 0

[ -n "${XDG_CONFIG_HOME-}" ] || unset XDG_CONFIG_HOME
config=${XDG_CONFIG_HOME:-$HOME/.config}/hypr
staged_config=$config/staged-fade/hyprlock.conf
staged=$HOME/.local/lib/hyprlock-staged/hyprlock
stock=/usr/bin/hyprlock

version() {
    timeout -k 1s 1s env -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u DISPLAY -u XDG_RUNTIME_DIR \
        "$1" --version 2>/dev/null
}

# The pinned build must not replace the system locker after an upgrade.
if [ -f "$staged" ] && [ -x "$staged" ] &&
    [ -f "$staged_config" ] && [ -r "$staged_config" ] &&
    [ -f "$config/hyprlock.conf" ] && [ -r "$config/hyprlock.conf" ] &&
    stock_version=$(version "$stock") && [ "$stock_version" = 'Hyprlock version v0.9.8' ] &&
    staged_version=$(version "$staged") && [ "$staged_version" = 'Hyprlock version v0.9.8 (commit 67fcb79-staged-fade)' ]; then
    exec "$staged" --config "$staged_config"
fi

exec "$stock"
