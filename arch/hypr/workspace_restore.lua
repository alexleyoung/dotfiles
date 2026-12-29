local function valid_workspace(selector)
  if selector:match("^[1-9]%d*$") then
    return tonumber(selector) <= 0xffffffff
  end
  local name = selector:match("^name:([^%c]+)$")
  return name and not (name:match("^%s") or name:match("%s$") or name:match("^%-?%d+$"))
end

local function workspace_selector(ws)
  if not ws or ws.special then return end
  -- Hyprland 0.57 exposes a raw address and no numeric ID for named workspaces.
  local selector = ws.id and tostring(ws.id) or (ws.addressable_name and "name:" .. ws.addressable_name)
  if selector and valid_workspace(selector) then return selector end
end

local function has_desktop_output()
  for _, monitor in ipairs(hl.get_monitors()) do
    if monitor.hardware_details.backend == "drm" then return true end
  end
  return false
end

local function state_directory()
  local state_home = os.getenv("XDG_STATE_HOME")
  if not state_home or not state_home:match("^/") then
    local home = os.getenv("HOME")
    if not home or not home:match("^/") then return end
    state_home = home .. "/.local/state"
  end
  return state_home .. "/hyprland"
end

local function read_state(path, apps)
  local state = {}
  local file = io.open(path, "r")
  if not file then return state end
  while true do
    local line = file:read("l")
    if not line then break end
    local class, selector = line:match("^([^\t]+)\t(.+)$")
    if apps[class] and valid_workspace(selector) then state[class] = selector end
  end
  file:close()
  return state
end

local function write_state(dir, path, state, classes)
  local instance = (os.getenv("HYPRLAND_INSTANCE_SIGNATURE") or "local"):gsub("[^%w_-]", "_")
  local temp = path .. "." .. instance .. ".tmp"
  local file = io.open(temp, "w")
  if not file then
    local quoted = "'" .. dir:gsub("'", "'\\''") .. "'"
    if not os.execute("umask 077; mkdir -p -- " .. quoted) then return end
    file = io.open(temp, "w")
    if not file then return end
  end
  local lines = {}
  for _, class in ipairs(classes) do
    if state[class] then lines[#lines + 1] = class .. "\t" .. state[class] .. "\n" end
  end
  local written = file:write(table.concat(lines))
  local closed = file:close()
  if written and closed and os.rename(temp, path) then return true end
  os.remove(temp)
end

return function(rex, browser)
  local dir = state_directory()
  if not dir then return end
  local path = dir .. "/app-workspaces.tsv"
  local classes = { "dev.shuv.rex-rune", "chromium-browser", "vesktop" }
  local apps = {
    ["dev.shuv.rex-rune"] = { default = "1", command = rex },
    ["chromium-browser"] = { default = "2", command = browser },
    vesktop = { default = "3", command = "/usr/bin/vesktop" },
  }
  local saved, started, shutting_down
  local function state()
    if not saved then saved = read_state(path, apps) end
    return saved
  end

  local function record(win, ws, only_missing)
    if shutting_down or not win or not win.mapped or win.pinned then return end
    local class = win.class
    if not apps[class] then return end
    local selector = workspace_selector(ws)
    if not selector or not has_desktop_output() then return end
    local current = state()
    local previous = current[class]
    if previous == selector or (only_missing and previous) then return end
    current[class] = selector
    if not write_state(dir, path, current, classes) then current[class] = previous end
  end

  hl.on("window.open", function(win) record(win, win.workspace) end)
  hl.on("window.move_to_workspace", function(win, ws) record(win, ws) end)
  hl.on("config.reloaded", function()
    for _, win in ipairs(hl.get_windows()) do record(win, win.workspace, true) end
  end)
  -- 0.57 focus reasons: toggling a special workspace, unmapping (three reasons), and mapping.
  local automatic_focus = (1 << 12) | (1 << 13) | (1 << 14) | (1 << 15) | (1 << 16)
  hl.on("window.active", function(win, reason)
    if win and (reason & automatic_focus) == 0 then record(win, win.workspace) end
  end)
  hl.on("hyprland.shutdown", function() shutting_down = true end)

  hl.on("hyprland.start", function()
    if started or not has_desktop_output() then return end
    started = true
    local present = {}
    for _, win in ipairs(hl.get_windows()) do
      if apps[win.class] then present[win.class] = true end
    end
    for _, class in ipairs(classes) do
      if not present[class] then
        local app = apps[class]
        local selector = state()[class] or app.default
        hl.exec_cmd("exec " .. app.command, { workspace = selector .. " silent", no_initial_focus = true })
      end
    end
  end)
end
