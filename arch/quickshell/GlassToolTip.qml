pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import "theme" as Theme

ToolTip {
    id: tip
    required property Theme.Palette theme

    delay: 650
    horizontalPadding: 10
    verticalPadding: 5

    GlassColors { id: paletteGlass; theme: tip.theme }

    contentItem: Text {
        text: tip.text
        textFormat: Text.PlainText
        font.pixelSize: 12
        color: paletteGlass.text
    }

    background: GlassSurface {
        glass: paletteGlass
        material: GlassSurface.Tooltip
        radius: height / 2
    }
}
