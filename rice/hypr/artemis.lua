hl.on("hyprland.start", function()
  hl.exec_cmd([[
    wallpaper="${XDG_CONFIG_HOME:-$HOME/.config}/hypr/artemis-wallpaper.jpg"
    if [ -r "$wallpaper" ]; then
      exec swaybg -m fill -i "$wallpaper"
    fi
    exec swaybg -c 101419
  ]])
end)
