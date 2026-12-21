# alex's dotfiles !

## Omarchy on Arch

The personal Hyprland Lua overrides for Omarchy live in `arch/hypr/omarchy/`,
and Omasnap preferences live in `arch/omasnap/`. Link them into the user config
and install the tracked Artemis II image as a background for the current
Omarchy theme with:

```bash
./arch/link-omarchy.sh
```

The script links only `bindings.lua`, `input.lua`, and `looknfeel.lua` under
Hyprland, plus the Omasnap config. It leaves Omarchy's packaged defaults and the
rest of `~/.config/hypr/` in place. Omasnap copies captures to the clipboard
without saving files automatically; use Edit to save one when needed.
