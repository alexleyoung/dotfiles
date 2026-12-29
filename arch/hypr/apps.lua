local d = hl.dsp
local function command(keys, description, cmd, opts)
  opts = opts or {}
  opts.description = description
  hl.bind(keys, d.exec_cmd(cmd), opts)
end

local function special_app(name, cmd, rules)
  return function()
    local ws = hl.get_workspace("special:" .. name)
    if ws and not ws.is_empty then
      hl.dispatch(d.workspace.toggle_special(name))
    else
      hl.exec_cmd("exec " .. cmd, rules)
    end
  end
end

return function(nested)
  local rex = 'rex-rune --endpoint="unix://${XDG_RUNTIME_DIR}/rex/server.sock"'
  local foot = "env HISTFILE=/dev/null foot --config=/dev/null"
  local terminal = nested and (foot .. " bash --noprofile --norc") or (rex .. " || foot")
  local pi = rex .. " --app-id=local.pi --title=Pi -e /usr/bin/pi"

  command("SUPER + T", nested and "Test terminal" or "Rex Rune", terminal)
  command("SUPER + RETURN", nested and "Test terminal" or "Rex Rune", terminal)

  local toggle_console = special_app("qconsole", nested and terminal or pi, { workspace = "special:qconsole" })
  hl.bind("SUPER + code:49", toggle_console, { description = nested and "Test console" or "Quake console (Pi)" })
  hl.gesture({ fingers = 3, direction = "up", action = toggle_console })

  if nested and os.getenv("HYPR_STANDALONE_NESTED_BAR") ~= "1" then
    command("SUPER + SPACE", "App launcher", "fuzzel")
  else
    -- Quickshell can exit successfully even when the IPC target is missing.
    command("SUPER + SPACE", "Spotlight", [[
      case "$(env -u QS_CONFIG_NAME -u QS_MANIFEST qs ipc \
        --path "${XDG_CONFIG_HOME:-$HOME/.config}/quickshell/shell.qml" call spotlight toggle 2>/dev/null)" in
        true|false) ;;
        *) exec fuzzel ;;
      esac
    ]])
  end

  if nested then
    hl.bind("CTRL + ALT + SHIFT + Escape", d.exit(), { description = "Exit nested Hyprland" })
    return
  end

  command("SUPER + CTRL + SHIFT + A", "Pi in Rex Rune", pi)
  command("SUPER + SHIFT + N", "Neovim in Rex Rune", rex .. " --app-id=local.editor --title=Editor -e /usr/bin/nvim")
  command("SUPER + SHIFT + T", "Activity (btop) in Rex Rune", rex .. " --app-id=local.activity --title=Activity -e /usr/bin/btop")
  -- The current /usr/bin/chromium wrapper loads live desktop flags.
  local browser = "/usr/lib/chromium/chromium --ozone-platform=wayland"
  -- Keep existing installs usable until the linker installs the restore module.
  if package.searchpath("workspace_restore", package.path) then
    require("workspace_restore")(rex, browser)
  end
  for _, key in ipairs({ "SUPER + W", "SUPER + SHIFT + B", "SUPER + SHIFT + RETURN" }) do
    command(key, "Chromium", browser)
  end
  command("SUPER + SHIFT + ALT + B", "Private Chromium", browser .. " --incognito")
  command("SUPER + E", "File manager", "thunar")
  for _, key in ipairs({ "SUPER + ALT + SPACE", "SUPER + SHIFT + code:201" }) do
    command(key, "App launcher", "fuzzel")
  end
  hl.gesture({ fingers = 3, direction = "down", action = function() hl.exec_cmd("fuzzel") end })
  command("SUPER + ALT + SHIFT + K", "List bindings", foot .. [[ bash --noprofile --norc -c 'hyprctl binds | less']])

  local emoji = "rofimoji --selector fuzzel --clipboarder wl-copy --action copy"
  command("SUPER + CTRL + E", "Copy emoji", emoji)
  hl.bind("SUPER + CTRL + SPACE", d.submap("emoji-picker"), { description = "Emoji picker (then S)" })
  hl.define_submap("emoji-picker", "reset", function()
    command("S", "Copy emoji", emoji, { ignore_mods = true })
    hl.bind("Escape", d.submap("reset"), { ignore_mods = true })
    hl.bind("catchall", d.submap("reset"), { non_consuming = true })
  end)

  hl.window_rule({
    name = "calendar-popup",
    match = { class = [[^org\.gnome\.Calendar$]], modal = false },
    workspace = "special:calendar", float = true, center = true,
    size = { "monitor_w*0.82", "monitor_h*0.80" },
  })
  hl.on("window.open", function(win)
    if win.class ~= "org.gnome.Calendar" then return end
    -- Wait until the calendar is mapped before checking special workspace visibility.
    hl.timer(function()
      local ws = hl.get_workspace("special:calendar")
      if ws and not ws.is_empty and not ws.visible then
        hl.dispatch(d.workspace.toggle_special("calendar"))
      end
    end, { timeout = 1, type = "oneshot" })
  end)
  hl.bind("SUPER + CTRL + N", special_app("calendar", "gnome-calendar"), { description = "Toggle GNOME Calendar" })

  local screenshot = [[region=$(slurp) && grim -g "$region" - | wl-copy --type image/png]]
  for _, key in ipairs({ "Print", "SUPER + SHIFT + S", "SUPER + CTRL + ALT + C" }) do
    command(key, "Copy screenshot region", screenshot)
  end
  command("SUPER + Print", "Copy picked color", "hyprpicker -a")
  command("SUPER + CTRL + S", "Suspend", "systemctl suspend")
  local lock = [[
    launcher="${XDG_CONFIG_HOME:-${HOME}/.config}/hypr/lock.sh"
    if [ -x "${launcher}" ]; then exec "${launcher}"; fi
    pgrep -u "$(id -u)" -x hyprlock >/dev/null && exit 0
    [ -n "${XDG_CONFIG_HOME-}" ] || unset XDG_CONFIG_HOME
    exec /usr/bin/hyprlock
  ]]
  command("SUPER + CTRL + L", "Lock", lock)
  command("SUPER + CTRL + Q", "Lock", lock)

  for _, media in ipairs({
    { "XF86AudioRaiseVolume", "Volume up", "wpctl set-volume -l 1 @DEFAULT_AUDIO_SINK@ 5%+", true },
    { "XF86AudioLowerVolume", "Volume down", "wpctl set-volume @DEFAULT_AUDIO_SINK@ 5%-", true },
    { "ALT + XF86AudioRaiseVolume", "Volume up 1%", "wpctl set-volume -l 1 @DEFAULT_AUDIO_SINK@ 1%+", true },
    { "ALT + XF86AudioLowerVolume", "Volume down 1%", "wpctl set-volume @DEFAULT_AUDIO_SINK@ 1%-", true },
    { "XF86AudioMute", "Toggle mute", "wpctl set-mute @DEFAULT_AUDIO_SINK@ toggle" },
    { "XF86AudioMicMute", "Toggle microphone mute", "wpctl set-mute @DEFAULT_AUDIO_SOURCE@ toggle" },
    { "XF86MonBrightnessUp", "Brightness up", "brightnessctl -c backlight set 5%+", true },
    { "XF86MonBrightnessDown", "Brightness down", "brightnessctl -c backlight set 5%-", true },
    { "ALT + XF86MonBrightnessUp", "Brightness up 1%", "brightnessctl -c backlight set 1%+", true },
    { "ALT + XF86MonBrightnessDown", "Brightness down 1%", "brightnessctl -c backlight set 1%-", true },
    { "SHIFT + XF86MonBrightnessUp", "Set maximum brightness", "brightnessctl -c backlight set 100%" },
    { "SHIFT + XF86MonBrightnessDown", "Set minimum brightness", "brightnessctl -c backlight set 1%" },
    { "XF86KbdBrightnessUp", "Keyboard backlight up", "brightnessctl -d '*::kbd_backlight' set 10%+", true },
    { "XF86KbdBrightnessDown", "Keyboard backlight down", "brightnessctl -d '*::kbd_backlight' set 10%-", true },
    { "CTRL + XF86MonBrightnessUp", "Keyboard backlight up", "brightnessctl -d '*::kbd_backlight' set 10%+", true },
    { "CTRL + XF86MonBrightnessDown", "Keyboard backlight down", "brightnessctl -d '*::kbd_backlight' set 10%-", true },
    { "XF86AudioNext", "Next track", "playerctl next" },
    { "ALT + XF86AudioPlay", "Next track", "playerctl next" },
    { "XF86AudioPrev", "Previous track", "playerctl previous" },
    { "ALT + SHIFT + XF86AudioPlay", "Previous track", "playerctl previous" },
    { "XF86AudioPlay", "Play/pause", "playerctl play-pause" },
    { "XF86AudioPause", "Play/pause", "playerctl play-pause" },
    { "XF86Eject", "Eject media", "eject" },
  }) do
    command(media[1], media[2], media[3], { locked = true, repeating = media[4] })
  end
end
