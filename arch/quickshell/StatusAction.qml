pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic

Button {
    id: button

    required property GlassColors glass
    hoverEnabled: true
    horizontalPadding: 11
    verticalPadding: 5

    Keys.onReturnPressed: clicked()
    Keys.onEnterPressed: clicked()
    HoverHandler { cursorShape: button.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor }

    contentItem: Text {
        text: button.text
        textFormat: Text.PlainText
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        color: button.glass.text
        opacity: button.enabled ? 1 : 0.55
        font.pixelSize: 12
    }

    background: GlassSurface {
        glass: button.glass
        material: GlassSurface.Pill
        engaged: button.down
        highlighted: button.enabled && button.hovered
        focused: button.visualFocus
        opacity: button.enabled ? 1 : 0.55
    }
}
