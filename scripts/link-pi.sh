#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
source_dir="$root/general/pi/agent"
target_dir="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"

link_pi_file() {
  local source="$1" target="$2" backup
  mkdir -p -- "$(dirname -- "$target")"
  if [[ -L "$target" ]]; then
    if [[ "$(readlink -- "$target")" == "$source" ]]; then
      return
    fi
  elif [[ -e "$target" ]]; then
    backup="$target.pre-dotfiles"
    if [[ -e "$backup" || -L "$backup" ]]; then
      printf 'Refusing to overwrite existing backup: %s\n' "$backup" >&2
      return 1
    fi
    mv -- "$target" "$backup"
  fi
  ln -sfnT -- "$source" "$target"
  printf 'Linked %s -> %s\n' "$target" "$source"
}

for name in settings.json keybindings.json; do
  link_pi_file "$source_dir/$name" "$target_dir/$name"
done
for extension in "$source_dir"/extensions/*.ts; do
  [[ -f "$extension" ]] || continue
  link_pi_file "$extension" "$target_dir/extensions/${extension##*/}"
done
