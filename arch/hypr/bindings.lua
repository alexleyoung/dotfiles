local d = hl.dsp
local function bind(keys, description, action, opts)
  opts = opts or {}
  opts.description = description
  hl.bind(keys, action, opts)
end

local function set_layout(layout)
  local ws = hl.get_active_workspace()
  if ws and ws.id and ws.id > 0 then
    hl.workspace_rule({ workspace = tostring(ws.id), layout = layout })
  end
end

local function cycle_layout(step)
  return function()
    local ws = hl.get_active_workspace()
    local layouts = { "dwindle", "scrolling", "monocle" }
    for i, layout in ipairs(layouts) do
      if ws and ws.tiled_layout == layout then
        set_layout(layouts[(i - 1 + step) % #layouts + 1])
        return
      end
    end
    set_layout("dwindle")
  end
end

bind("ALT + slash", "Tiled layout (dwindle)", function() set_layout("dwindle") end)
bind("ALT + comma", "Stacked layout (monocle)", function() set_layout("monocle") end)
bind("SUPER + ALT + L", "Previous layout", cycle_layout(-1))
bind("XF86Display", "Next layout", cycle_layout(1))

local function focus_or_cycle(direction, forward)
  return function()
    local ws = hl.get_active_special_workspace() or hl.get_active_workspace()
    if ws and ws.tiled_layout == "monocle" then
      hl.dispatch(d.layout(forward and "cyclenext" or "cycleprev"))
    else
      hl.dispatch(d.focus({ direction = direction }))
    end
  end
end

for _, keys in ipairs({ { "H", "LEFT", "l", false }, { "J", "DOWN", "d", false },
                       { "K", "UP", "u", true }, { "L", "RIGHT", "r", true } }) do
  local vim, arrow, dir, forward = table.unpack(keys)
  bind("SUPER + " .. vim, "Focus " .. arrow:lower() .. " / cycle", focus_or_cycle(dir, forward))
  bind("SUPER + " .. arrow, "Focus " .. arrow:lower(), d.focus({ direction = dir }))
  for _, key in ipairs({ vim, arrow }) do
    bind("SUPER + SHIFT + " .. key, "Swap window " .. arrow:lower(), d.window.swap({ direction = dir }))
  end
  bind("SUPER + SHIFT + ALT + " .. arrow, "Move workspace to monitor " .. arrow:lower(), d.workspace.move({ monitor = dir }))
  bind("SUPER + SHIFT + CTRL + " .. arrow, "Move window to monitor " .. arrow:lower(), d.window.move({ monitor = dir }))
  bind("SUPER + ALT + " .. arrow, "Move window to group " .. arrow:lower(), d.window.move({ into_group = dir }))
end

for slot = 1, 10 do
  local key = " + code:" .. (slot + 9)
  for _, bank in ipairs({ { "CTRL", slot }, { "SUPER", slot + 10 } }) do
    local mod, ws = table.unpack(bank)
    bind(mod .. key, "Switch to workspace " .. ws, d.focus({ workspace = ws }))
    bind(mod .. " + SHIFT" .. key, "Move window to workspace " .. ws, d.window.move({ workspace = ws }))
  end
  bind("SUPER + SHIFT + ALT" .. key, "Move window silently to workspace " .. slot,
    d.window.move({ workspace = slot, follow = false }))
  if slot <= 5 then
    bind("SUPER + ALT" .. key, "Switch to group window " .. slot, d.group.active({ index = slot }))
  end
end

for _, sign in ipairs({ { "+", "TAB", "mouse_down", "right" }, { "-", "SHIFT + TAB", "mouse_up", "left" } }) do
  local offset, tab, wheel, direction = table.unpack(sign)
  local workspace = d.focus({ workspace = "m" .. offset .. "1" })
  local step = offset == "+" and "Next" or "Previous"
  bind("SUPER + " .. tab, step .. " workspace", workspace)
  bind("SUPER + " .. wheel, step .. " workspace", workspace)
  bind("CTRL + ALT + " .. tab, step .. " monitor", d.focus({ monitor = offset .. "1" }))
  hl.gesture({ fingers = 3, direction = direction, action = function()
    hl.dispatch(d.focus({ workspace = "r" .. offset .. "1" }))
  end })
  hl.gesture({ fingers = 4, direction = direction, action = function()
    hl.dispatch(d.window.move({ workspace = "r" .. offset .. "1" }))
  end })
end
hl.gesture({ fingers = 4, direction = "down", action = "fullscreen" })
bind("SUPER + CTRL + TAB", "Previous workspace on this monitor", d.focus({ workspace = "previous_per_monitor" }))

bind("SUPER + Q", "Close window", d.window.close())
for _, key in ipairs({ "SUPER + F", "SUPER + SHIFT + F" }) do
  bind(key, "Fullscreen", d.window.fullscreen({ mode = "fullscreen" }))
end
bind("SUPER + ALT + F", "Maximize", d.window.fullscreen({ mode = "maximized" }))
bind("SUPER + CTRL + F", "Toggle fullscreen inside the tile", function()
  local win = hl.get_active_window()
  if win then
    hl.dispatch(d.window.fullscreen_state({ internal = 0, client = win.fullscreen_client == 2 and 0 or 2 }))
  end
end)
bind("CTRL + SHIFT + F", "Toggle floating/tiling", d.window.float({ action = "toggle" }))
bind("SUPER + O", "Pop window out (float and pin)", function()
  local win = hl.get_active_window()
  if not win then return end
  if win.pinned then
    hl.dispatch(d.window.pin({ action = "disable" }))
    hl.dispatch(d.window.float({ action = "disable" }))
  else
    hl.dispatch(d.window.float({ action = "enable" }))
    hl.dispatch(d.window.pin({ action = "enable" }))
  end
end)

bind("SUPER + S", "Toggle scratchpad", d.workspace.toggle_special("scratchpad"))
bind("SUPER + ALT + S", "Move window to scratchpad", d.window.move({ workspace = "special:scratchpad", follow = false }))
bind("SUPER + SHIFT + code:49", "Move window to Quake console", d.window.move({ workspace = "special:qconsole", follow = false }))

bind("ALT + TAB", "Next window", function()
  local ws = hl.get_active_special_workspace() or hl.get_active_workspace()
  if ws and ws.tiled_layout == "monocle" then
    hl.dispatch(d.layout("cyclenext"))
  else
    hl.dispatch(d.window.cycle_next())
    hl.dispatch(d.window.bring_to_top())
  end
end)
bind("ALT + SHIFT + TAB", "Previous window", function()
  local ws = hl.get_active_special_workspace() or hl.get_active_workspace()
  if ws and ws.tiled_layout == "monocle" then
    hl.dispatch(d.layout("cycleprev"))
  else
    -- Raising the new window also changes the order that cycling uses.
    hl.dispatch(d.window.alter_zorder({ mode = "bottom" }))
    hl.dispatch(d.window.cycle_next({ next = false }))
  end
end)

for _, size in ipairs({ { "", 100 }, { " + ALT", 25 }, { " + CTRL", 300 } }) do
  local mod, px = table.unpack(size)
  for _, sign in ipairs({ { "20", -px }, { "21", px } }) do
    local key, delta = table.unpack(sign)
    bind("SUPER" .. mod .. " + code:" .. key, "Resize window horizontally", d.window.resize({ x = delta, y = 0, relative = true }))
    bind("SUPER" .. mod .. " + SHIFT + code:" .. key, "Resize window vertically", d.window.resize({ x = 0, y = delta, relative = true }))
  end
end

bind("SUPER + mouse:272", "Drag window", d.window.drag(), { mouse = true })
bind("SUPER + mouse:273", "Resize window", d.window.resize(), { mouse = true })
bind("SUPER + G", "Toggle window group", d.group.toggle())
bind("SUPER + ALT + G", "Move window out of group", d.window.move({ out_of_group = true }))
for _, key in ipairs({ "SUPER + ALT + TAB", "SUPER + CTRL + RIGHT", "SUPER + ALT + mouse_down" }) do
  bind(key, "Next window in group", d.group.next())
end
for _, key in ipairs({ "SUPER + ALT + SHIFT + TAB", "SUPER + CTRL + LEFT", "SUPER + ALT + mouse_up" }) do
  bind(key, "Previous window in group", d.group.prev())
end

bind("SUPER + SHIFT + BACKSPACE", "Toggle gaps", function()
  local gaps = hl.get_config("general.gaps_out").top == 0 and 5 or 0
  hl.config({ general = { gaps_in = gaps, gaps_out = gaps } })
end)
bind("SUPER + CTRL + Z", "Zoom in", function()
  hl.config({ cursor = { zoom_factor = hl.get_config("cursor.zoom_factor") + 1 } })
end)
bind("SUPER + CTRL + ALT + Z", "Reset zoom", function()
  hl.config({ cursor = { zoom_factor = 1 } })
end)

local terminals = { ["dev.shuv.rex-rune"] = true, ["local.pi"] = true, ["local.editor"] = true,
                    ["local.activity"] = true, foot = true, ["org.codeberg.dnkl.foot"] = true,
                    kitty = true, Alacritty = true, ["com.mitchellh.ghostty"] = true }
for _, shortcut in ipairs({ { "A", "Select all" }, { "C", "Copy", true }, { "V", "Paste", true }, { "X", "Cut" } }) do
  local key, description, terminal_shift = table.unpack(shortcut)
  bind("SUPER + " .. key, description, function()
    local win = hl.get_active_window()
    local mods = terminal_shift and win and terminals[win.class] and "CTRL SHIFT" or "CTRL"
    hl.dispatch(d.send_key_state({ mods = mods, key = key, state = "down" }))
    hl.timer(function()
      hl.dispatch(d.send_key_state({ mods = mods, key = key, state = "up" }))
    end, { timeout = 50, type = "oneshot" })
  end)
end
