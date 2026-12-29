#!/bin/sh

export LC_ALL=C
properties=$(busctl --system --timeout=1s get-property org.freedesktop.UPower \
    /org/freedesktop/UPower/devices/DisplayDevice org.freedesktop.UPower.Device \
    Type IsPresent Percentage 2>/dev/null) || exit 0

printf '%s\n' "$properties" | awk '
    NR == 1 { battery = ($0 == "u 2") }
    NR == 2 { present = ($0 == "b true") }
    NR == 3 && NF == 2 && $1 == "d" && $2 ~ /^[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$/ {
        percent = $2 + 0
        valid = (percent <= 100)
    }
    END {
        if (NR != 3 || !battery || !present || !valid) exit
        split("    ", icons)
        printf "<span size=\"82%%\" alpha=\"75%%\"><span font_family=\"FiraCode Nerd Font\">%s</span>  %d%%</span>\n",
            icons[1 + int(percent / 25 + .5)], int(percent + .5)
    }
'
