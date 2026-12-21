-- Keep only your personal keybinding overrides here. Add new bindings with
-- o.bind or replace defaults with o.rebind.

-- Omarchy launchers keep these shortcuts aligned with the selected defaults.
o.rebind("SUPER + T", "Terminal", o.launch_terminal())
o.rebind("SUPER + W", "Browser", { omarchy = "browser" })
o.rebind("SUPER + E", "File manager", { omarchy = "files" })
o.rebind("SUPER + S", "Screenshot to clipboard (edit to save)", "omarchy-capture-screenshot")

-- AeroSpace-style focus and window movement.
o.rebind("SUPER + H", "Focus left", hl.dsp.focus({ direction = "l" }))
o.rebind("SUPER + J", "Focus down", hl.dsp.focus({ direction = "d" }))
o.rebind("SUPER + K", "Focus up", hl.dsp.focus({ direction = "u" }))
o.rebind("SUPER + L", "Focus right", hl.dsp.focus({ direction = "r" }))
o.bind("SUPER + ALT + SHIFT + K", "Keybindings", { menu = "learn.keybindings" })

o.bind("SUPER + SHIFT + H", "Move window left", hl.dsp.window.swap({ direction = "l" }))
o.bind("SUPER + SHIFT + J", "Move window down", hl.dsp.window.swap({ direction = "d" }))
o.bind("SUPER + SHIFT + K", "Move window up", hl.dsp.window.swap({ direction = "u" }))
o.bind("SUPER + SHIFT + L", "Move window right", hl.dsp.window.swap({ direction = "r" }))

-- AeroSpace's Ctrl+Shift+F toggles floating/tiling; Cmd+Shift+F is fullscreen.
o.bind("CTRL + SHIFT + F", "Toggle floating/tiling", hl.dsp.window.float({ action = "toggle" }))
o.rebind("SUPER + SHIFT + F", "Fullscreen", hl.dsp.window.fullscreen({ mode = "fullscreen" }))

-- Omarchy's dwindle and scrolling modes stand in for AeroSpace tiles/accordion.
local keyboard = require("default.hypr.keyboard")
o.rebind("ALT + " .. keyboard.key("SLASH"), "Tiled layout", "omarchy-hyprland-workspace-layout-toggle dwindle")
o.rebind("ALT + comma", "Scrolling layout", "omarchy-hyprland-workspace-layout-toggle scrolling")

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
