# alex's dotfiles !

## Zsh on plain Arch

From this checkout on an up-to-date Arch system, run as your normal user:

```bash
./arch/setup-zsh.sh
exec zsh
```

The script uses `sudo` to install Zsh, completions, autosuggestions, syntax
highlighting, Starship, zoxide, and eza from the official Arch repositories. It
checks `~/.zshenv`, `~/.zshrc`, and `~/.config/starship/starship.toml` before
installing anything. Links that already point to this checkout are left alone;
if a path conflicts, move it aside and rerun the script. Omarchy is not needed.

`exec zsh` opens Zsh in the current terminal without changing your login shell.
To make Zsh your login shell, run `./arch/setup-zsh.sh --login-shell`, then log
out and back in before opening a new terminal.

## Artemis wallpaper on plain Hyprland

Install `swaybg` and use a Hyprland version with Lua config support. Link the
module into your existing Hyprland config directory:

```bash
dotfiles_dir="${DOTFILES_DIR:-$HOME/dev/dotfiles}"
hypr_dir="${XDG_CONFIG_HOME:-$HOME/.config}/hypr"
mkdir -p "$hypr_dir"
ln -s "$dotfiles_dir/rice/hypr/artemis.lua" "$hypr_dir/artemis.lua"
```

Add this to `hyprland.lua` and remove any old wallpaper startup command:

```lua
if os.getenv("HYPR_STANDALONE_NESTED") ~= "1" then
  require("./artemis.lua")
end
```

The wallpaper starts at the next non-nested Hyprland login. For a checkout
outside `~/dev/dotfiles`, set `DOTFILES_DIR` to its absolute path both when
linking and in the environment that launches Hyprland.

The exported dark palette is `rice/themes/artemis.json`. To regenerate it, run
from the checkout with Matugen 4.2.0:

```bash
matugen image rice/wallpapers/artemis-ii-moon-venus.jpg --mode dark \
  --source-color-index 0 --json hex --dry-run --include-image-in-json false \
  > rice/themes/artemis.json
```

## Omarchy on Arch

The Omarchy setup links the personal Hyprland and shell overrides, Omasnap,
Kitty, Zsh and tmux configs, and the Neovim config submodule into the user config. Initialize
the Neovim submodule first on a fresh clone, then run:

```bash
git submodule update --init general/nvim
./arch/link-omarchy.sh
```

The script links the three Hyprland overrides, Omarchy `shell.json`, Omasnap
and Kitty configs, `.zshenv`, `.zshrc`, tmux config, and Neovim config. Kitty and tmux explicitly
start Zsh, avoiding stale desktop shell environment values. It preserves any conflicting local
Zsh, tmux, or Neovim config at a `.pre-dotfiles` path. It also links the tracked
Artemis II image as the background for the current Omarchy theme. Omarchy's
packaged defaults and the rest of `~/.config/hypr/` stay in place. Omasnap
copies captures to the clipboard without saving files automatically; use Edit
to save one when needed.
