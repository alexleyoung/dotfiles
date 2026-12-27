pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic

ToolTip {
    id: tip

    delay: 650
    horizontalPadding: 10
    verticalPadding: 5

    GlassColors { id: paletteGlass }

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
