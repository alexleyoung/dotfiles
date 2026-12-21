#!/usr/bin/env bash
set -euo pipefail

DOTFILES_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
HYPR_CONFIG_DIR="$HOME/.config/hypr"
OMARCHY_HYPR_DIR="$DOTFILES_ROOT/arch/hypr/omarchy"
OMASNAP_CONFIG_DIR="$DOTFILES_ROOT/arch/omasnap"

link_file() {
  local source="$1"
  local target="$2"

  if [[ -e "$target" && ! -L "$target" ]]; then
    if cmp -s "$source" "$target"; then
      rm "$target"
    else
      printf 'Refusing to replace different regular file: %s\n' "$target" >&2
      return 1
    fi
  fi

  ln -sfn "$source" "$target"
  printf 'Linked %s -> %s\n' "$target" "$source"
}

mkdir -p "$HYPR_CONFIG_DIR"
for name in bindings.lua input.lua looknfeel.lua; do
  link_file "$OMARCHY_HYPR_DIR/$name" "$HYPR_CONFIG_DIR/$name"
done

mkdir -p "$HOME/.config/omasnap"
link_file "$OMASNAP_CONFIG_DIR/omasnap.conf" "$HOME/.config/omasnap/omasnap.conf"

theme_name="$(omarchy theme current)"
background_name="artemis-ii-moon-venus.jpg"
background_source="$DOTFILES_ROOT/rice/wallpapers/$background_name"
background_dir="$HOME/.config/omarchy/backgrounds/$theme_name"
background_target="$background_dir/$background_name"

mkdir -p "$background_dir"
link_file "$background_source" "$background_target"
omarchy theme bg set "$background_target"
