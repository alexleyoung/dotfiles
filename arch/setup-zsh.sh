#!/usr/bin/env bash
set -euo pipefail

login_shell=false
if [[ $# == 1 && $1 == --login-shell ]]; then
  login_shell=true
elif (( $# != 0 )); then
  printf 'Usage: %s [--login-shell]\n' "$0" >&2
  exit 2
fi

if (( EUID == 0 )); then
  printf 'Run this script as your normal user, not as root.\n' >&2
  exit 1
fi

shared_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../general" && pwd)"
config_dir="$HOME/.config"
paths=(.zshenv .zshrc starship/starship.toml)
targets=("$HOME/.zshenv" "$HOME/.zshrc" "$config_dir/starship/starship.toml")

for dir in "$config_dir" "$config_dir/starship"; do
  if [[ ( -e "$dir" || -L "$dir" ) && ! -d "$dir" ]]; then
    printf 'Expected a directory at %s; move it aside first.\n' "$dir" >&2
    exit 1
  fi
done

for i in "${!paths[@]}"; do
  source_path="$shared_dir/${paths[i]}"
  target="${targets[i]}"
  if [[ ! -f "$source_path" ]]; then
    printf 'Missing config file: %s\n' "$source_path" >&2
    exit 1
  fi
  if [[ ( -e "$target" || -L "$target" ) && ! ( -L "$target" && "$target" -ef "$source_path" ) ]]; then
    printf 'Refusing to overwrite %s; move it aside first.\n' "$target" >&2
    exit 1
  fi
done

sudo pacman -S --needed zsh zsh-completions zsh-autosuggestions zsh-syntax-highlighting starship zoxide eza

mkdir -p -- "$config_dir/starship"
for i in "${!paths[@]}"; do
  source_path="$shared_dir/${paths[i]}"
  target="${targets[i]}"
  if [[ ! ( -L "$target" && "$target" -ef "$source_path" ) ]]; then
    ln -sT -- "$source_path" "$target"
  fi
done

if "$login_shell"; then
  account="$(getent passwd "$EUID")"
  if [[ ${account##*:} != /usr/bin/zsh ]]; then
    chsh -s /usr/bin/zsh
  fi
fi
