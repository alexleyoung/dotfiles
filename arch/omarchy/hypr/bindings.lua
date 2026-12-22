-- Keep only your personal keybinding overrides here. Add new bindings with
-- o.bind or replace defaults with o.rebind.

-- Omarchy launchers keep these shortcuts aligned with the selected defaults.
o.rebind("SUPER + T", "Terminal", o.launch_terminal())
o.rebind("SUPER + W", "Browser", { omarchy = "browser" })
o.rebind("SUPER + E", "File manager", { omarchy = "files" })
o.bind("SUPER + SHIFT + S", "Screenshot to clipboard (edit to save)", "omarchy-capture-screenshot")
o.bind("SUPER + CTRL + S", "Sleep", "systemctl suspend")

o.rebind("SUPER + CTRL + SPACE", "Emoji picker (then S)", hl.dsp.submap("emoji-picker"))
hl.define_submap("emoji-picker", "reset", function()
  o.bind("S", "Emojis", { panel = "omarchy.emojis" }, { ignore_mods = true })
  hl.bind("Escape", hl.dsp.submap("reset"), { ignore_mods = true })
  hl.bind("catchall", hl.dsp.submap("reset"), { non_consuming = true })
end)

o.window({ class = [[^org\.gnome\.Calendar$]], modal = false }, {
  workspace = "special:calendar",
  float = true,
  center = true,
  size = { "monitor_w*0.82", "monitor_h*0.80" },
})
hl.on("window.open", function(window)
  if window.class ~= "org.gnome.Calendar" then
    return
  end
  -- Hyprland can report the workspace as visible until the window finishes mapping.
  hl.timer(function()
    local workspace = window.workspace
    if workspace and workspace.name == "special:calendar" and not workspace.visible then
      hl.dispatch(hl.dsp.workspace.toggle_special("calendar"))
    end
  end, { timeout = 1, type = "oneshot" })
end)
o.rebind("SUPER + CTRL + N", "Toggle GNOME Calendar", function()
  local calendar = hl.get_workspace("special:calendar")
  if calendar and not calendar.is_empty then
    hl.dispatch(hl.dsp.workspace.toggle_special("calendar"))
  else
    hl.exec_cmd(o.launch("gnome-calendar"))
  end
end)

-- AeroSpace-style focus and window movement.
local monocle_workspaces = {}
local set_workspace_mode = o.workspace_mode
o.workspace_mode = function(spec)
  if spec.workspace then
    local workspace = tostring(spec.workspace)
    monocle_workspaces[workspace] = spec.mode == "monocle" or nil
  end
  return set_workspace_mode(spec)
end

local function focus_or_cycle(direction, next)
  return function()
    local workspace = hl.get_active_workspace()
    if workspace and monocle_workspaces[tostring(workspace.id)] then
      hl.dispatch(hl.dsp.window.cycle_next({ next = next }))
    else
      hl.dispatch(hl.dsp.focus({ direction = direction }))
    end
  end
end

o.rebind("SUPER + H", "Focus left / previous", focus_or_cycle("l", false))
o.rebind("SUPER + J", "Focus down / previous", focus_or_cycle("d", false))
o.rebind("SUPER + K", "Focus up / next", focus_or_cycle("u", true))
o.rebind("SUPER + L", "Focus right / next", focus_or_cycle("r", true))
o.bind("SUPER + ALT + SHIFT + K", "Keybindings", { menu = "learn.keybindings" })

o.bind("SUPER + SHIFT + H", "Move window left", hl.dsp.window.swap({ direction = "l" }))
o.bind("SUPER + SHIFT + J", "Move window down", hl.dsp.window.swap({ direction = "d" }))
o.bind("SUPER + SHIFT + K", "Move window up", hl.dsp.window.swap({ direction = "u" }))
o.bind("SUPER + SHIFT + L", "Move window right", hl.dsp.window.swap({ direction = "r" }))

-- AeroSpace's Ctrl+Shift+F toggles floating/tiling; Cmd+Shift+F is fullscreen.
o.bind("CTRL + SHIFT + F", "Toggle floating/tiling", hl.dsp.window.float({ action = "toggle" }))
o.rebind("SUPER + SHIFT + F", "Fullscreen", hl.dsp.window.fullscreen({ mode = "fullscreen" }))

-- AeroSpace-style tiling and stacking layouts.
local keyboard = require("default.hypr.keyboard")
hl.unbind("SUPER + " .. keyboard.key("SLASH"))
o.rebind("ALT + " .. keyboard.key("SLASH"), "Tiled layout", "omarchy-hyprland-workspace-layout-toggle dwindle")
o.rebind("ALT + comma", "Stacked layout", function()
  local workspace = hl.get_active_workspace()
  if workspace and workspace.id > 0 then
    o.workspace_mode({ workspace = tostring(workspace.id), mode = "monocle" })
  end
end)

-- Ctrl+1..0 selects workspaces 1..10; Super+1..0 selects 11..20.
-- Shift moves the active window to the corresponding workspace.
for slot = 1, 10 do
  local key = "code:" .. tostring(slot + 9)
  local second_monitor_workspace = slot + 10

  o.bind("CTRL + " .. key, "Switch to workspace " .. slot,
    hl.dsp.focus({ workspace = tostring(slot) }))
  o.bind("CTRL + SHIFT + " .. key, "Move window to workspace " .. slot,
    hl.dsp.window.move({ workspace = tostring(slot) }))

  o.rebind("SUPER + " .. key, "Switch to workspace " .. second_monitor_workspace,
    hl.dsp.focus({ workspace = tostring(second_monitor_workspace) }))
  o.rebind("SUPER + SHIFT + " .. key, "Move window to workspace " .. second_monitor_workspace,
    hl.dsp.window.move({ workspace = tostring(second_monitor_workspace) }))
end

-- See current bindings and descriptions:
--   omarchy menu keybindings --print

-- To disable every Omarchy default binding, set this in
-- ~/.config/hypr/hyprland.lua before require("default.hypr.omarchy"), then add
-- only the bindings you want below:
--   omarchy_default_bindings = false

-- To disable only the preinstalled app/webapp bindings, set this in the same
-- place in ~/.config/hypr/hyprland.lua:
--   omarchy_preinstalled_bindings = false

-- Add a new binding. xdg-terminal-exec opens the default terminal.
-- o.bind("SUPER + SHIFT + R", "SSH", "xdg-terminal-exec -e ssh your-server")

-- Change an existing binding. o.rebind takes the same arguments as o.bind.
-- This example replaces the default file manager with Flea.
-- o.rebind("SUPER + SHIFT + F", "File manager", { launch = "flea" })

-- Disable a default binding without replacing it.
-- hl.unbind("SUPER + SHIFT + B")

-- Logitech MX Keys examples:
-- o.bind("SUPER + H", nil, "voxtype record toggle")
-- o.bind("SUPER + PERIOD", nil, { panel = "omarchy.emojis" })
