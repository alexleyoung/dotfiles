hl.monitor({ output = "", mode = "preferred", position = "auto", scale = "auto" })
hl.monitor({
  output = "desc:China Star Optoelectronics Technology Co. Ltd MND508ZB1-1",
  mode = "2880x1920@120", position = "auto", scale = 2,
})

local active_border = "rgb(687372)"
local inactive_border = "rgba(595959aa)"
local config_home = os.getenv("XDG_CONFIG_HOME")
if not config_home or config_home == "" then
  config_home = os.getenv("HOME") .. "/.config"
end
local border_path = config_home .. "/hypr/matugen-borders.lua"
local file, err, errno = io.open(border_path, "r")
if file then
  file:close()
  local borders = dofile(border_path)
  active_border = borders.active_border
  inactive_border = borders.inactive_border
elseif errno ~= 2 then
  error(err)
end

hl.config({
  general = {
    gaps_in = 5, gaps_out = 5, border_size = 2, layout = "dwindle",
    col = { active_border = active_border, inactive_border = inactive_border },
    resize_on_border = true, extend_border_grab_area = 8, hover_icon_on_border = true,
    allow_tearing = false,
  },
  dwindle = { preserve_split = true, force_split = 2 },
  scrolling = { column_width = 0.49 },
  decoration = {
    rounding = 10, rounding_power = 2, dim_special = 0.6,
    shadow = { enabled = false },
    blur = { enabled = true, new_optimizations = true, xray = false, size = 12, passes = 1 },
  },
  group = {
    col = { border_active = active_border, border_inactive = inactive_border },
    groupbar = {
      font_size = 12, font_family = "monospace",
      font_weight_active = "ultraheavy", font_weight_inactive = "normal",
      indicator_height = 1, indicator_gap = 5, height = 22, gaps_in = 5, gaps_out = 0,
      text_color = "rgb(ffffff)", text_color_inactive = "rgba(ffffff90)",
      col = { active = "rgba(00000040)", inactive = "rgba(00000020)" },
      gradients = true, gradient_rounding = 0, gradient_round_only_edges = false,
    },
  },
  animations = { enabled = true },
  input = {
    kb_layout = "us", kb_options = "ctrl:nocaps,compose:ralt",
    follow_mouse = 1, repeat_rate = 40, repeat_delay = 250, numlock_by_default = true,
    touchpad = { natural_scroll = true, clickfinger_behavior = true, scroll_factor = 0.4 },
  },
  cursor = { hide_on_key_press = true, warp_on_change_workspace = 1 },
  misc = {
    disable_hyprland_logo = true, disable_splash_rendering = true,
    background_color = "rgb(000000)", focus_on_activate = true,
    anr_missed_pings = 3, on_focus_under_fullscreen = 1, initial_workspace_tracking = 0,
    vrr = 0, key_press_enables_dpms = true, mouse_move_enables_dpms = true,
    session_lock_xray = true,
    -- Limit desktop exposure if the lock surface fails to appear during the fade.
    lockdead_screen_delay = 250,
    bell_sound = "none",
  },
  render = { cm_auto_hdr = 0 },
  binds = { hide_special_on_workspace_change = true },
  ecosystem = { no_update_news = true, no_donation_nag = true },
})

hl.curve("easeOutQuint", { type = "bezier", points = { { 0.23, 1 }, { 0.32, 1 } } })
hl.curve("linear", { type = "bezier", points = { { 0, 0 }, { 1, 1 } } })
hl.curve("almostLinear", { type = "bezier", points = { { 0.5, 0.5 }, { 0.75, 1 } } })
hl.curve("quick", { type = "bezier", points = { { 0.15, 0 }, { 0.1, 1 } } })

for _, anim in ipairs({
  { "global", 10, "default" },
  { "border", 5.39, "easeOutQuint" },
  { "windows", 4.79, "easeOutQuint" },
  { "windowsIn", 4.1, "easeOutQuint", "popin 87%" },
  { "windowsOut", 1.49, "linear", "popin 87%" },
  { "fadeIn", 1.73, "almostLinear" },
  { "fadeOut", 1.46, "almostLinear" },
  { "fade", 3.03, "quick" },
  { "layers", 3.81, "easeOutQuint" },
  { "layersIn", 4, "easeOutQuint", "fade" },
  { "layersOut", 1.5, "linear", "fade" },
  { "fadeLayersIn", 1.79, "almostLinear" },
  { "fadeLayersOut", 1.39, "almostLinear" },
  { "workspaces", 1.94, "almostLinear", "fade" },
  { "workspacesIn", 1.21, "almostLinear", "fade" },
  { "workspacesOut", 1.94, "almostLinear", "fade" },
  { "specialWorkspaceIn", 3, "easeOutQuint", "slide top" },
  { "specialWorkspaceOut", 2, "easeOutQuint", "slide bottom" },
}) do
  hl.animation({ leaf = anim[1], enabled = true, speed = anim[2], bezier = anim[3], style = anim[4] })
end
hl.animation({ leaf = "fadeSwitch", enabled = false })
hl.animation({ leaf = "monitorAdded", enabled = false })
