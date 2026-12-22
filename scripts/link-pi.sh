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

for name in settings.json keybindings.json models.json modes.json mcp.json model-favorites.json AGENTS.md; do
  [[ -f "$source_dir/$name" ]] || continue
  link_pi_file "$source_dir/$name" "$target_dir/$name"
done
for dir in extensions agents mode-prompts themes; do
  [[ -d "$source_dir/$dir" ]] || continue
  while IFS= read -r -d '' source; do
    link_pi_file "$source" "$target_dir/${source#"$source_dir/"}"
  done < <(find "$source_dir/$dir" -type f -print0)
done
