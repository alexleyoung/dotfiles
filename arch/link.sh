#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'arch/link.sh: %s\n' "$*" >&2; exit 1; }

adopt=false
case $#:${1:-} in
  0:) ;;
  1:--adopt-identical) adopt=true ;;
  1:-h|1:--help) printf 'Usage: %s [--adopt-identical]\n' "$0"; exit 0 ;;
  *) fail "usage: $0 [--adopt-identical]" ;;
esac

script=$(realpath -- "${BASH_SOURCE[0]}")
arch=${script%/*}
repo=${arch%/*}
config=${XDG_CONFIG_HOME:-$HOME/.config}
[[ $config == /* && $config != *[$'\r\n']* ]] || fail 'XDG_CONFIG_HOME must be an absolute path without line breaks'
[[ ! -L $config || -d $config ]] || fail "not a config directory: $config"
config=$(realpath -m -- "$config")
[[ $config != "$repo" && $config != "$repo/"* ]] || fail "config directory is inside the checkout: $config"

files=(
  hypr/{hyprland,desktop,bindings,apps,artemis,workspace_restore}.lua
  hypr/{hyprlock,hypridle}.conf hypr/{lock,lock-battery}.sh hypr/staged-fade/hyprlock.conf hypr/artemis-wallpaper.jpg
  quickshell/{BatteryPanel,BatteryRateChart,BatteryRateHistory,BluetoothPanel,GlassColors,GlassSurface,GlassToolTip}.qml
  quickshell/{HiddenTray,NetworkPanel,Notifications,Separator,Spotlight,StatusAction,StatusIndicators}.qml
  quickshell/{StatusPopover,StatusSymbol,VolumePanel,shell}.qml
  quickshell/volumecontrols/{DSlider.qml,LICENSE}
)
source_path() {
  case $1 in
    hypr/artemis.lua) printf '%s\n' "$repo/rice/hypr/artemis.lua" ;;
    hypr/artemis-wallpaper.jpg) printf '%s\n' "$repo/rice/wallpapers/artemis-ii-moon-venus.jpg" ;;
    *) printf '%s\n' "$arch/$1" ;;
  esac
}

# The theme renderer also needs real directories for its local outputs.
for dir in "$config" "$config"/{hypr,hypr/staged-fade,quickshell,quickshell/volumecontrols,quickshell/theme,fuzzel}; do
  if [[ -L $dir || ( -e $dir && ! -d $dir ) ]]; then
    fail "not a real directory: $dir"
  fi
done

adoptions=() installs=()
for file in "${files[@]}"; do
  source=$(source_path "$file")
  dest=$config/$file
  [[ -f $source ]] || fail "missing source: $source"
  if [[ -L $dest ]]; then
    [[ $(readlink -- "$dest") == "$source" ]] || fail "foreign symlink: $dest"
  elif [[ -e $dest ]]; then
    if [[ -f $dest ]] && cmp -s -- "$dest" "$source"; then
      $adopt || fail "identical file: $dest (use --adopt-identical to back it up and link it)"
      adoptions+=("$file")
    else
      fail "conflicting file: $dest (move it aside before linking)"
    fi
  else
    installs+=("$file")
  fi
done

staging=
trap 'if [[ -n $staging ]]; then rm -f -- "$staging/link"; rmdir -- "$staging"; fi' EXIT
if ((${#adoptions[@]})); then
  backup=$(mktemp -d -- "$HOME/.arch-desktop-backup.XXXXXXXX")
  printf 'Backing up original files to %s\n' "$backup"
  for file in "${adoptions[@]}"; do
    mkdir -p -- "$backup/${file%/*}"
    cp -p -- "$config/$file" "$backup/$file"
  done
  for file in "${adoptions[@]}"; do
    source=$(source_path "$file")
    dest=$config/$file
    staging=$(mktemp -d -- "${dest%/*}/.link.XXXXXXXX")
    ln -sT -- "$source" "$staging/link"
    if [[ -L $dest || ! -f $dest ]] || ! cmp -s -- "$dest" "$source" || ! cmp -s -- "$dest" "$backup/$file"; then
      fail "file changed while linking: $dest"
    fi
    mv -T -- "$staging/link" "$dest"
    rmdir -- "$staging"
    staging=
  done
fi

for file in "${installs[@]}"; do
  dest=$config/$file
  mkdir -p -- "${dest%/*}"
  ln -sT -- "$(source_path "$file")" "$dest"
done
