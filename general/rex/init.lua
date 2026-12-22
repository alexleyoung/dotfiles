-- Rex loads this file on the server that owns the configuration.
local source = debug.getinfo(1, "S").source
local normalized_source = source:gsub("\\", "/")
local config_dir = normalized_source:match("^@?(.+)/[^/]+$")
  or ((os.getenv("XDG_CONFIG_HOME") or ((os.getenv("HOME") or ".") .. "/.config")) .. "/rex")
local platform = {}
if os.getenv("OS") == "Windows_NT" or package.config:sub(1, 1) == "\\" then
  -- Installed beside init.lua, or in windows/rex when run from the dotfiles checkout.
  local candidates = { config_dir .. "/platform.lua" }
  if config_dir:match("/general/rex$") then
    candidates[#candidates + 1] = config_dir .. "/../../windows/rex/platform.lua"
  end
  for _, candidate in ipairs(candidates) do
    local file = io.open(candidate, "r")
    if file then
      file:close()
      platform = assert(loadfile(candidate))()
      break
    end
  end
end
-- Migrated from herdr's keybindings (config.toml).
-- Herdr prefix (ctrl+space) becomes a Rex key sequence starter.

local p = "ctrl+space>"

-- Tabs (herdr tabs)
rex.bind(p .. "c", "tab_new_after")
rex.bind(p .. ",", "client.tab.rename")
rex.bind(p .. "p", "client.tab.previous")
rex.bind(p .. "n", "client.tab.next")
rex.bind(p .. "shift+x", "client.tab.close")
for i = 1, 9 do
  rex.bind(p .. tostring(i), "client.tab.goto", { index = i })
end
rex.bind("ctrl+shift+t", "tab_new_after")

-- Panes
rex.bind(p .. "x", "client.close")
rex.bind(p .. "z", "pane.zoom")
rex.bind(p .. "[", "pane.copy_mode.enter")
rex.bind(p .. "h", "pane.focus", { direction = "left" })
rex.bind(p .. "j", "pane.focus", { direction = "down" })
rex.bind(p .. "k", "pane.focus", { direction = "up" })
rex.bind(p .. "l", "pane.focus", { direction = "right" })
rex.bind(p .. "\\", "pane.split", { direction = "right" })
rex.bind(p .. "-", "pane.split", { direction = "down" })
rex.bind(p .. "o", "client.navigate.back")
rex.bind(p .. "i", "client.navigate.forward")
rex.bind(p .. "shift+p", "pane.rename")
rex.bind(p .. "shift+h", "pane.move", { direction = "left" })
rex.bind(p .. "shift+j", "pane.move", { direction = "down" })
rex.bind(p .. "shift+k", "pane.move", { direction = "up" })
rex.bind(p .. "shift+l", "pane.move", { direction = "right" })
rex.bind(p .. "tab", "pane.focus_next")
rex.bind(p .. "shift+tab", "pane.focus_previous")

-- Resize: leader + hjkl, 5% per press, nothing else
rex.mode("resize", { exclusive = true })
rex.bind(p .. "shift+r", "client.mode.enter", { name = "resize" })
rex.bind("resize/h", "pane.resize", { direction = "left" })
rex.bind("resize/j", "pane.resize", { direction = "down" })
rex.bind("resize/k", "pane.resize", { direction = "up" })
rex.bind("resize/l", "pane.resize", { direction = "right" })

-- Sessions (herdr workspaces)
rex.bind(p .. "s", "session.switch")
rex.bind(p .. "shift+n", "session.new")
rex.bind(p .. "shift+d", "session.close")
rex.bind(p .. "shift+w", "session.rename")
rex.bind(p .. "f", "pane.go_to")
-- 1-9 address sessions 1-9, 0 addresses the tenth (tmux order)
for i = 1, 10 do
  local key = i == 10 and "0" or tostring(i)
  rex.bind(p .. "shift+" .. key, "switch_session_index", { index = i - 1 })
end

-- App
rex.bind(p .. "b", "client.sidebar.toggle")
rex.bind(p .. "shift+s", "client.settings")
rex.bind(p .. "r", "client.config.reload")

-- Floating popups, 90% wide/tall, centered: herdr prefix+t / shift+t / g
local terminal = "com.superlogical.terminal.shell"

-- The focused pane's directory, from the terminal's reported pwd
-- ("file://host/path" or a plain path).
local function focused_cwd(ctx)
  local info = rex.block.call("com.superlogical.terminal", "pwd", { block_id = ctx.block_id })
  local pwd = info and info.pwd
  if pwd == nil then return nil end
  pwd = pwd:gsub("^file://[^/]*", "")
  return (pwd:gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end))
end

local function popup(options)
  local block = { flavor = terminal }
  if options ~= nil then
    block.options = options
  end
  local layer, err = rex.session.new_layer{
    bounds = { 0.05, 0.05, 0.9, 0.9 },
    focus = true,
    layout = rex.layout.block(block),
  }
  if err ~= nil then error(err, 0) end
  return layer
end

rex.action{
  name = "popup_shell",
  title = "Floating Shell",
  category = "Popups",
  run = function(ctx)
    popup{ command = platform.shell_command, cwd = focused_cwd(ctx) }
  end,
}

rex.action{
  name = "popup_notes",
  title = "Floating TODO.md",
  category = "Popups",
  run = function()
    popup{ command = { "nvim", "TODO.md" }, cwd = "~/notes" }
  end,
}

rex.action{
  name = "popup_lazygit",
  title = "Floating lazygit",
  category = "Popups",
  run = function(ctx, _)
    popup{ command = { "lazygit" }, cwd = focused_cwd(ctx) }
  end,
}

rex.bind(p .. "t", "popup_shell")
rex.bind(p .. "shift+t", "popup_notes")
rex.bind(p .. "g", "popup_lazygit")

-- Tab finder, most recently used first. Neither target.complete nor
-- session.list orders tabs by use, so this keeps its own MRU list of window
-- IDs beside the config file.

local tab_mru_path = config_dir .. "/tab-mru.json"

local function load_tab_mru()
  local file = io.open(tab_mru_path, "r")
  if file == nil then return {} end
  local text = file:read("*a")
  file:close()
  local ids = rex.json.decode(text)
  if type(ids) ~= "table" then return {} end
  return ids
end

local function save_tab_mru(ids)
  local text = rex.json.encode(ids)
  if text == nil then return end
  local file = io.open(tab_mru_path, "w")
  if file == nil then return end
  file:write(text)
  file:close()
end

local function remember_tab(window_id)
  if window_id == nil then return end
  local next_ids = { window_id }
  for _, id in ipairs(load_tab_mru()) do
    if id ~= window_id then next_ids[#next_ids + 1] = id end
  end
  save_tab_mru(next_ids)
end

-- client.tab.new always appends, so a tab beside the current one means
-- creating the window on the server and moving it before the window that
-- follows the active one. The last tab needs no move.
rex.action{
  name = "tab_new_after",
  title = "New Tab After Current",
  category = "Tabs",
  run = function(ctx)
    local view, view_err = rex.call("session.view", { session_id = ctx.session_id })
    if view == nil then error(view_err, 0) end
    local windows = view.windows or {}

    local next_id = nil
    for index, window in ipairs(windows) do
      if window.window_id == view.active_window_id then
        next_id = windows[index + 1] and windows[index + 1].window_id or nil
        break
      end
    end

    local created, create_err = rex.call("session.new_window", {
      session_id = ctx.session_id,
      layout = rex.layout.block{ flavor = terminal, options = platform.shell_command and { command = platform.shell_command } or nil },
      focus = true,
    })
    if created == nil then error(create_err, 0) end
    if next_id == nil then return end

    local _, move_err = rex.call("session.move_window", {
      session_id = ctx.session_id,
      window_id = created.window_id,
      before_window_id = next_id,
    })
    if move_err ~= nil then error(move_err, 0) end
  end,
}

rex.action{
  name = "tab_finder",
  title = "Change Tab (Recent First)…",
  description = "Pick a tab in any session, most recently used first.",
  category = "Tabs",
  run = function(ctx)
    local listed, err = rex.call("session.list")
    if err ~= nil then error(err, 0) end
    local sessions = listed.sessions or {}

    local session_rank, session_labels = {}, {}
    for index, session in ipairs(sessions) do
      session_rank[session.session_id] = index
      session_labels[session.session_id] = session.label
    end

    -- Every window on the server, once each: the reply names each window by
    -- label, by short ID, and by position.
    local completed, complete_err = rex.call("target.complete", { kinds = { "window" }, prefix = "" })
    if completed == nil then error(complete_err, 0) end

    local by_id = {}
    for _, completion in ipairs(completed.completions or {}) do
      local target = completion.target
      if target ~= nil and target.kind == "window" and target.window_id ~= nil and by_id[target.window_id] == nil then
        by_id[target.window_id] = {
          window_id = target.window_id,
          label = target.label,
          ordinal = target.ordinal or 0,
          session_id = target.session_id,
          session_label = session_labels[target.session_id] or "",
        }
      end
    end

    local current = nil
    if ctx.session_id ~= nil then
      local resolved = rex.call("target.resolve", {
        kinds = { "window" },
        queries = { "" },
        context = { session_id = ctx.session_id },
      })
      local result = resolved and resolved.results and resolved.results[1]
      if result ~= nil and result.target ~= nil then current = result.target.window_id end
    end

    local order, placed = {}, {}
    local function place(window_id)
      if window_id ~= nil and by_id[window_id] ~= nil and not placed[window_id] and window_id ~= current then
        placed[window_id] = true
        order[#order + 1] = window_id
      end
    end

    for _, window_id in ipairs(load_tab_mru()) do place(window_id) end

    -- Tabs never opened from here follow in session order, then window order.
    local unseen = {}
    for window_id, window in pairs(by_id) do
      if not placed[window_id] and window_id ~= current then unseen[#unseen + 1] = window end
    end
    local last_rank = #sessions + 1
    table.sort(unseen, function(left, right)
      local left_rank = session_rank[left.session_id] or last_rank
      local right_rank = session_rank[right.session_id] or last_rank
      if left_rank ~= right_rank then return left_rank < right_rank end
      if left.ordinal ~= right.ordinal then return left.ordinal < right.ordinal end
      return left.label < right.label
    end)
    for _, window in ipairs(unseen) do order[#order + 1] = window.window_id end

    -- The tab you're looking at stays out of the list but counts as just used.
    local saved = {}
    if current ~= nil then saved[#saved + 1] = current end
    for _, window_id in ipairs(order) do saved[#saved + 1] = window_id end
    save_tab_mru(saved)

    local items = {}
    for _, window_id in ipairs(order) do
      local window = by_id[window_id]
      local item = { id = window_id, title = window.label, icon = "clock" }
      if window.label ~= window.session_label then
        item.subtitle = window.session_label
      end
      items[#items + 1] = item
    end
    if #items == 0 then return end

    local picked = rex.ui.pick{
      title = "Change Tab",
      placeholder = "Filter tabs",
      items = items,
    }
    if picked == nil then return end

    remember_tab(picked)
    local window = by_id[picked]
    if window.session_id == ctx.session_id then
      -- A pick in this session needs no session switch, and session.select
      -- would re-attach and reload it.
      rex.client.queue("client.tab.goto", { index = window.ordinal })
    else
      rex.client.queue("session.select", { session_id = window.session_id, window_id = picked })
    end
  end,
}

-- Session by index, in sidebar order: 1-9 are the first nine sessions
-- top to bottom, 0 is the tenth.
rex.action{
  name = "switch_session_index",
  title = "Switch to Session by Index",
  description = "Selects a session by its position in the sidebar; 0 is the tenth.",
  category = "Sessions",
  args = { index = "integer" },
  run = function(_, args)
    local result, err = rex.call("session.list")
    if err ~= nil then error(err, 0) end
    local target = result.sessions[args.index + 1]
    if target == nil then
      error(string.format("no session at index %d (server has %d)", args.index, #result.sessions), 0)
    end
    rex.client.queue("session.select", { session_id = target.session_id })
  end,
}
