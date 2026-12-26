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
