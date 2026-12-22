#!/usr/bin/env bash
set -euo pipefail

DOTFILES_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
HYPR_CONFIG_DIR="$HOME/.config/hypr"
OMARCHY_CONFIG_DIR="$DOTFILES_ROOT/arch/omarchy"
OMARCHY_HYPR_DIR="$OMARCHY_CONFIG_DIR/hypr"
OMASNAP_CONFIG_DIR="$DOTFILES_ROOT/arch/omasnap"
KITTY_CONFIG_DIR="$DOTFILES_ROOT/arch/kitty"
NVIM_CONFIG_DIR="$DOTFILES_ROOT/general/nvim"

link_file() {
  local source="$1"
  local target="$2"
  local backup="${3:-}"

  if [[ -e "$target" && ! -L "$target" ]]; then
    if cmp -s "$source" "$target"; then
      rm "$target"
    elif [[ -n "$backup" && ! -e "$backup" ]]; then
      mv "$target" "$backup"
    else
      printf 'Refusing to replace different regular file: %s\n' "$target" >&2
      return 1
    fi
  fi

  ln -sfn "$source" "$target"
  printf 'Linked %s -> %s\n' "$target" "$source"
}

link_directory() {
  local source="$1"
  local target="$2"
  local backup="$3"

  if [[ -e "$target" && ! -L "$target" ]]; then
    if [[ -e "$backup" ]]; then
      printf 'Refusing to replace directory; backup already exists: %s\n' "$backup" >&2
      return 1
    fi
    mv "$target" "$backup"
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

mkdir -p "$HOME/.config/omarchy"
link_file "$OMARCHY_CONFIG_DIR/shell.json" "$HOME/.config/omarchy/shell.json" "$HOME/.config/omarchy/shell.json.pre-dotfiles"
mkdir -p "$HOME/.config/omarchy/hooks/theme-set.d"
link_file "$OMARCHY_CONFIG_DIR/hooks/theme-set.d/sync-nvim-theme" "$HOME/.config/omarchy/hooks/theme-set.d/sync-nvim-theme"

mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
link_file "$OMARCHY_CONFIG_DIR/rex-rune-terminal" "$HOME/.local/bin/rex-rune-terminal"
link_file "$OMARCHY_CONFIG_DIR/dev.shuv.rex-rune.desktop" "$HOME/.local/share/applications/dev.shuv.rex-rune.desktop"
if [[ ! -e "$HOME/.config/xdg-terminals.list" && ! -L "$HOME/.config/xdg-terminals.list" ]]; then
  cp "$OMARCHY_CONFIG_DIR/xdg-terminals.list" "$HOME/.config/xdg-terminals.list"
fi

mkdir -p "$HOME/.config/kitty"
link_file "$KITTY_CONFIG_DIR/kitty.conf" "$HOME/.config/kitty/kitty.conf" "$HOME/.config/kitty/kitty.conf.pre-dotfiles"

link_file "$DOTFILES_ROOT/general/.zshenv" "$HOME/.zshenv" "$HOME/.zshenv.pre-dotfiles"
link_file "$DOTFILES_ROOT/general/.zshrc" "$HOME/.zshrc" "$HOME/.zshrc.pre-dotfiles"
mkdir -p "$HOME/.config/starship"
link_file "$DOTFILES_ROOT/general/starship/starship.toml" "$HOME/.config/starship/starship.toml" "$HOME/.config/starship/starship.toml.pre-dotfiles"
mkdir -p "$HOME/.config/tmux"
link_file "$DOTFILES_ROOT/general/tmux/tmux.conf" "$HOME/.config/tmux/tmux.conf" "$HOME/.config/tmux/tmux.conf.pre-dotfiles"
link_directory "$NVIM_CONFIG_DIR" "$HOME/.config/nvim" "$HOME/.config/nvim.pre-dotfiles"
bash "$DOTFILES_ROOT/scripts/link-pi.sh"

theme_name="$(omarchy theme current)"
background_name="artemis-ii-moon-venus.jpg"
background_source="$DOTFILES_ROOT/rice/wallpapers/$background_name"
background_dir="$HOME/.config/omarchy/backgrounds/$theme_name"
background_target="$background_dir/$background_name"

mkdir -p "$background_dir"
link_file "$background_source" "$background_target"
omarchy theme bg set "$background_target"
