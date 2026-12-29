require("./desktop.lua")
require("./bindings.lua")

local nested = os.getenv("HYPR_STANDALONE_NESTED") == "1"
if nested then
  hl.config({ xwayland = { enabled = false } })
end
require("./apps.lua")(nested)

if not nested then
  hl.on("hyprland.start", function()
    hl.exec_cmd("exec hypridle")
  end)
  require("./artemis.lua")
  for _, namespace in ipairs({
    "standalone-status-popover",
    "standalone-notifications",
    "standalone-spotlight",
  }) do
    hl.layer_rule({
      name = namespace .. "-glass",
      match = { namespace = "^" .. namespace .. "$" },
      blur = true,
      ignore_alpha = 0.25,
    })
  end
end

if not nested or os.getenv("HYPR_STANDALONE_NESTED_BAR") == "1" then
  hl.on("hyprland.start", function()
    hl.exec_cmd([[exec env -u QS_CONFIG_NAME -u QS_MANIFEST QT_QPA_PLATFORM=wayland qs --no-duplicate --path "${XDG_CONFIG_HOME:-$HOME/.config}/quickshell/shell.qml"]])
  end)
end
