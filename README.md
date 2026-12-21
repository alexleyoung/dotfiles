# alex's dotfiles !

## Omarchy on Arch

The Omarchy setup links the personal Hyprland and Omasnap overrides, Zsh and
tmux configs, and the Neovim config submodule into the user config. Initialize
the Neovim submodule first on a fresh clone, then run:

```bash
git submodule update --init general/nvim
./arch/link-omarchy.sh
```

The script links the three Hyprland overrides, Omasnap config, `.zshenv`,
`.zshrc`, tmux config, and Neovim config. It preserves any conflicting local
Zsh, tmux, or Neovim config at a `.pre-dotfiles` path. It also links the tracked
Artemis II image as the background for the current Omarchy theme. Omarchy's
packaged defaults and the rest of `~/.config/hypr/` stay in place. Omasnap
copies captures to the clipboard without saving files automatically; use Edit
to save one when needed.
