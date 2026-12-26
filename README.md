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

## Artemis on plain Arch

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

### Fuzzel and Hyprland colors

Run `./rice/themes/apply.py` with Python 3 to apply the checked-in Artemis dark
palette. Rerun it after updating the palette, or pass `--palette PATH` to use
another Matugen hex JSON export. It generates `fuzzel/matugen-colors.ini` and
`hypr/matugen-borders.lua` under `${XDG_CONFIG_HOME:-$HOME/.config}` without
reloading Hyprland.

If `fuzzel/fuzzel.ini` is absent, the script creates it with an include for
`matugen-colors.ini`. If you already have `fuzzel.ini`, add `include=` followed
by the absolute path to the generated fragment in its main section. To give
the palette precedence over your existing `[colors]` entries, put the include
at the end under `[main]`. Run `fuzzel --check-config` to validate it without
opening the launcher (tested with Fuzzel 1.15.1).

In `desktop.lua` (or the Lua file that sets your Hyprland borders), add this
before your `hl.config` call, replacing the two hardcoded border locals. Keep
your own previous colors as the defaults if they differ:

```lua
local active_border = "rgb(687372)"
local inactive_border = "rgba(595959aa)"
local config_home = os.getenv("XDG_CONFIG_HOME")
if not config_home or config_home == "" then
  config_home = os.getenv("HOME") .. "/.config"
end
local border_path = config_home .. "/hypr/matugen-borders.lua"
local file, err, errno = io.open(border_path, "r")
if file then
  file:close()
  local borders = dofile(border_path)
  active_border = borders.active_border
  inactive_border = borders.inactive_border
elseif errno ~= 2 then
  error(err)
end
```

Use those locals for `general.col.active_border` and
`general.col.inactive_border`, and for `group.col.border_active` and
`group.col.border_inactive` if you want the same colors on grouped windows.
Verify before reloading:

```bash
Hyprland --verify-config --config "${XDG_CONFIG_HOME:-$HOME/.config}/hypr/hyprland.lua"
hyprctl reload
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
