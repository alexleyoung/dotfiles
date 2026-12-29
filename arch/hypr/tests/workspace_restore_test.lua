local source = debug.getinfo(1, "S").source:sub(2)
local hypr_dir = (source:match("^(.*[/])") or "./") .. "../"
package.path = hypr_dir .. "?.lua;" .. package.path

local temp = assert(io.popen("mktemp -d"))
local root = assert(temp:read("l"))
assert(temp:close())
local env = { HOME = root, XDG_STATE_HOME = root .. "/state ' local" }
local state_file = env.XDG_STATE_HOME .. "/hyprland/app-workspaces.tsv"
local getenv = os.getenv
os.getenv = function(key) return env[key] end

local rex, chromium, vesktop = "dev.shuv.rex-rune", "chromium-browser", "vesktop"
local function window(class, workspace)
  return { class = class, workspace = workspace, mapped = true }
end
local function numbered(id)
  return { id = id, addressable_name = tostring(id), special = false }
end
local special = { addressable_name = "special:scratchpad", special = true }
local named = { addressable_name = "Project Chat", special = false }
local function read(path)
  local file = io.open(path or state_file, "r")
  if not file then return end
  local content = file:read("a")
  file:close()
  return content
end

local function setup(backend, present, nested)
  local events, launches = {}, {}
  local function noop() end
  hl = {
    dsp = { exec_cmd = noop, submap = noop, exit = noop },
    bind = noop, gesture = noop, define_submap = noop, window_rule = noop, timer = noop,
    get_windows = function() return present or {} end,
    get_monitors = function() return { { hardware_details = { backend = backend } } } end,
    on = function(event, callback)
      events[event] = events[event] or {}
      table.insert(events[event], callback)
    end,
    exec_cmd = function(command, rules)
      launches[#launches + 1] = { command = command, workspace = rules.workspace }
      assert(rules.no_initial_focus)
    end,
  }
  loadfile(hypr_dir .. "apps.lua")()(nested)
  return function(event, ...)
    for _, callback in ipairs(events[event] or {}) do callback(...) end
  end, launches
end

local function test()
  local rex_win, chrome_win, chat_win = window(rex, numbered(5)), window(chromium, numbered(6)), window(vesktop, named)
  for _, mode in ipairs({ { "drm", true }, { "wayland", false }, { "headless", false } }) do
    local emit, launches = setup(mode[1], { rex_win }, mode[2])
    emit("config.reloaded")
    assert(#launches == 0 and not read())
    emit("hyprland.start")
    emit("window.open", rex_win)
    assert(#launches == 0 and not read())
  end

  local emit, launches = setup("drm")
  emit("config.reloaded")
  assert(#launches == 0 and not read())
  emit("hyprland.start")
  emit("hyprland.start")
  assert(#launches == 3 and not read())
  assert(launches[1].workspace == "1 silent" and launches[1].command ==
    'exec rex-rune --endpoint="unix://${XDG_RUNTIME_DIR}/rex/server.sock"')
  assert(launches[2].workspace == "2 silent" and launches[2].command ==
    "exec /usr/lib/chromium/chromium --ozone-platform=wayland")
  assert(launches[3].workspace == "3 silent" and launches[3].command == "exec /usr/bin/vesktop")

  for _, class in ipairs({ "local.pi", "local.editor", "local.activity", "chromium-browser-other", "foot" }) do
    emit("window.open", window(class, numbered(99)))
  end
  emit("window.open", window(rex, special))
  local pinned = window(rex, numbered(4))
  pinned.pinned = true
  emit("window.active", pinned, 1)
  assert(not read())
  emit("window.open", rex_win)
  emit("window.open", chat_win)
  emit("window.open", chrome_win)
  local second_chrome = window(chromium, numbered(7))
  emit("window.open", second_chrome)
  emit("window.active", nil, 1)
  emit("window.active", chrome_win, 1)
  emit("window.move_to_workspace", rex_win, numbered(9))
  local expected = rex .. "\t9\n" .. chromium .. "\t6\n" .. vesktop .. "\tname:Project Chat\n"
  assert(read() == expected)
  emit("window.move_to_workspace", rex_win, special)
  emit("window.close", chrome_win)
  emit("window.active", second_chrome, 1 << 13)
  emit("window.active", second_chrome, 1 << 12)
  emit("hyprland.shutdown")
  emit("window.active", second_chrome, 1)
  emit("window.move_to_workspace", chat_win, numbered(10))
  assert(read() == expected)

  emit, launches = setup("drm", { window(rex, special), window("local.pi", numbered(1)) })
  emit("hyprland.start")
  assert(#launches == 2 and launches[1].workspace == "6 silent" and launches[2].workspace == "name:Project Chat silent")

  local file = assert(io.open(state_file, "w"))
  assert(file:write(rex .. "\tspecial:scratchpad\n" .. chromium .. "\t99999999999\n" .. vesktop .. "\tname:chat; $(not a command)\n" ..
    "local.pi\t1\nmalformed\n"))
  assert(file:close())
  emit, launches = setup("drm", { window("local.pi", numbered(1)) })
  emit("hyprland.start")
  assert(#launches == 3 and launches[1].workspace == "1 silent" and launches[2].workspace == "2 silent")
  assert(launches[3].workspace == "name:chat; $(not a command) silent" and launches[3].command == "exec /usr/bin/vesktop")

  file = assert(io.open(state_file, "w"))
  assert(file:write(rex .. "\t9\n"))
  assert(file:close())
  local pinned_chat = window(vesktop, numbered(4))
  pinned_chat.pinned = true
  local unmapped_chat = window(vesktop, numbered(8))
  unmapped_chat.mapped = false
  emit, launches = setup("drm", {
    rex_win, chrome_win, second_chrome, window(vesktop, special), pinned_chat, unmapped_chat,
    window("local.pi", numbered(1)),
  })
  emit("config.reloaded")
  assert(#launches == 0 and read() == rex .. "\t9\n" .. chromium .. "\t6\n", "reload should seed only missing eligible apps")

  emit, launches = setup("drm", { rex_win, second_chrome, chat_win })
  emit("config.reloaded")
  emit("config.reloaded")
  assert(#launches == 0 and read() == expected)

  emit, launches = setup("drm")
  emit("hyprland.start")
  assert(#launches == 3 and launches[1].workspace == "9 silent" and launches[2].workspace == "6 silent"
    and launches[3].workspace == "name:Project Chat silent")

  env.XDG_STATE_HOME = "not-an-absolute-path"
  emit, launches = setup("drm")
  emit("config.reloaded")
  emit("window.open", rex_win)
  assert(#launches == 0 and read(root .. "/.local/state/hyprland/app-workspaces.tsv") == rex .. "\t5\n")
end

local ok, err = xpcall(test, debug.traceback)
os.getenv = getenv
assert(os.execute("rm -rf -- '" .. root .. "'"))
assert(ok, err)
print("workspace restore tests passed")
