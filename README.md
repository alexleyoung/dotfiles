# alex's dotfiles !

## Desktop on plain Arch

- `arch/hypr/` holds the Hyprland, Hyprlock, and Hypridle configs.
- `arch/quickshell/` holds the panel, Spotlight launcher, notifications, and the MIT-licensed volume slider.
- `rice/` holds the shared Artemis wallpaper, its Hyprland module, and the palette renderer.
- `arch/kitty/kitty.conf` is optional and is not linked by the desktop setup. Shell and editor setup are separate.

Use Hyprland with Lua config support (verified with 0.57.2), Quickshell
(0.3.2), Hyprlock, Fuzzel, `swaybg`, and Python 3. The panel uses PipeWire,
WirePlumber, UPower, NetworkManager, BlueZ, and the GNOME interface font
setting (`gsettings`). Enable the services that you want to use. For the
app and media bindings, provide Foot, Thunar, Chromium, GNOME Calendar,
`grim`, `slurp`, `wl-clipboard`, `hyprpicker`, `rofimoji`, `brightnessctl`,
`playerctl`, and `eject` as needed. The Rex Rune bindings use a running Rex
socket and the Pi, Neovim, and btop executables; the terminal shortcut falls
back to Foot.

From the checkout, run both commands before starting the desktop:

```bash
./arch/link.sh
./rice/themes/apply.py
```

The linker uses `${XDG_CONFIG_HOME:-$HOME/.config}` and creates per-file
symlinks for Hyprland and Quickshell, including the shared Artemis module.
It leaves existing managed links alone and refuses conflicts. Move divergent
files or foreign links aside and rerun it. To adopt byte-identical copies,
run `./arch/link.sh --adopt-identical`; it saves the originals in a private
`~/.arch-desktop-backup.*` directory and prints the exact path.

The second command is required: it generates `quickshell/theme/Palette.qml`,
`hypr/matugen-borders.lua`, and `fuzzel/matugen-colors.ini` as local files
under the config home, not in the checkout. If `fuzzel/fuzzel.ini` already
exists, make sure its `[main]` section includes the generated fragment by its
absolute path. Put the include after any existing color settings to give the
palette precedence. Rerun the renderer after changing the palette, or use
`--palette PATH` to apply another Matugen hex JSON export. Hyprland starts
Quickshell and sets the wallpaper on login. Hyprland and Hyprlock use the
same wallpaper link.

Hyprland also reopens Rex Rune, Chromium, and Vesktop on their last-used
workspaces. Install the apps you want to reopen. Their workspace assignments
live in `${XDG_STATE_HOME:-$HOME/.local/state}/hyprland/app-workspaces.tsv`;
this doesn't restore running commands or browser tabs.

Install Hypridle to lock before suspend, and use `fprintd` to enroll a
fingerprint for Hyprlock if your reader is supported. Password unlock still
works. For tap-to-suspend and hold-to-shut-down, install
`arch/systemd/logind.conf.d/60-power-button.conf` in
`/etc/systemd/logind.conf.d/` and reload `systemd-logind.service`. Before
using the button, check that `systemd-inhibit --list` shows Hypridle with a
`sleep` delay inhibitor.

Both keyboard lock shortcuts and Hypridle use the launcher installed by
`./arch/link.sh`. It selects the staged fade only with stock Hyprlock v0.9.8,
the matching local build, and both configs in place. Otherwise it uses
`/usr/bin/hyprlock`. Both lockers use the normal password and fingerprint
settings.

If the staged binary is already installed, just rerun `./arch/link.sh` and
reload Hyprland and restart Hypridle so that both read their updated configs.
To install or rebuild the binary, run `bash arch/hypr/staged-fade/build.sh`
with CMake, hyprwayland-scanner, and Hyprlock's build dependencies installed.
Use the path printed as `Trial binary` in place of `/path/to/build/hyprlock`:

```bash
staged="$HOME/.local/lib/hyprlock-staged/hyprlock"
install -Dm755 /path/to/build/hyprlock "$staged.new" && mv -fT -- "$staged.new" "$staged"
```

Then run `./arch/link.sh` if needed. To revert to the stock locker, move the
local binary aside; the next lock uses stock without a config reload.

To check the linked config without launching or reloading the desktop:

```bash
fuzzel --check-config
Hyprland --verify-config --config "${XDG_CONFIG_HOME:-$HOME/.config}/hypr/hyprland.lua"
```

To regenerate the checked-in Artemis palette with Matugen 4.2.0:

```bash
matugen image rice/wallpapers/artemis-ii-moon-venus.jpg --mode dark \
  --source-color-index 0 --json hex --dry-run --include-image-in-json false \
  > rice/themes/artemis.json
```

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
if a path conflicts, move it aside and rerun the script.

`exec zsh` opens Zsh in the current terminal without changing your login shell.
To make Zsh your login shell, run `./arch/setup-zsh.sh --login-shell`, then log
out and back in before opening a new terminal.
