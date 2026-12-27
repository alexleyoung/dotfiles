pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Shapes
import Quickshell
import "theme" as Theme

Item {
    id: symbol

    required property Theme.Palette theme
    required property string outline
    required property string description
    property bool available: true
    property string detail: ""
    property color tint: available ? theme.text : theme.muted
    property bool actionable: false
    property bool active: false
    signal activated()

    readonly property bool highlighted: actionable && (active || trigger.down)
    readonly property bool wantsTip: visible && hover.hovered && !highlighted
    property bool tipReady: false

    implicitWidth: glyph.implicitWidth + (actionable ? 8 : 0)
    implicitHeight: actionable ? 24 : glyph.implicitHeight
    onWantsTipChanged: if (!wantsTip) tipReady = false

    Button {
        id: trigger

        anchors.fill: parent
        visible: symbol.actionable
        focusPolicy: Qt.StrongFocus
        padding: 0
        Accessible.name: symbol.description
        onClicked: symbol.activated()
        Keys.onReturnPressed: clicked()
        Keys.onEnterPressed: clicked()

        background: Rectangle {
            radius: 5
            color: symbol.highlighted ? symbol.theme.accentFill
                : hover.hovered || trigger.visualFocus ? symbol.theme.hover : "transparent"
            border.color: trigger.visualFocus ? symbol.theme.accent : "transparent"
        }
    }

    Row {
        id: glyph

        anchors.centerIn: parent
        spacing: 3
        Accessible.role: Accessible.StaticText
        Accessible.name: symbol.description
        Accessible.ignored: symbol.actionable

        Shape {
            anchors.verticalCenter: parent.verticalCenter
            width: 16
            height: 16
            preferredRendererType: Shape.CurveRenderer

            ShapePath {
                strokeColor: symbol.highlighted ? symbol.theme.accentText : symbol.tint
                strokeWidth: 1.35
                fillColor: "transparent"
                capStyle: ShapePath.RoundCap
                joinStyle: ShapePath.RoundJoin
                PathSvg { path: symbol.outline }
            }
        }

        Text {
            anchors.verticalCenter: parent.verticalCenter
            visible: text !== ""
            color: symbol.highlighted ? symbol.theme.accentText : symbol.tint
            font.pixelSize: 12
            text: symbol.detail
        }
    }

    HoverHandler {
        id: hover
        cursorShape: symbol.actionable ? Qt.PointingHandCursor : Qt.ArrowCursor
    }

    Timer {
        running: symbol.wantsTip
        interval: 500
        onTriggered: symbol.tipReady = true
    }

    GlassColors { id: paletteGlass; theme: symbol.theme }

    PopupWindow {
        id: tip
        visible: symbol.wantsTip && symbol.tipReady
        anchor.item: symbol
        anchor.rect.x: Math.round(symbol.width / 2)
        anchor.rect.y: symbol.height + (symbol.actionable ? 4 : 8)
        anchor.gravity: Edges.Bottom
        implicitWidth: tipLabel.implicitWidth + 16
        implicitHeight: tipLabel.implicitHeight + 10
        color: "transparent"
        mask: Region {}

        GlassSurface {
            anchors.fill: parent
            glass: paletteGlass
            material: GlassSurface.Tooltip
            radius: height / 2

            Text {
                id: tipLabel
                anchors.centerIn: parent
                text: symbol.description
                textFormat: Text.PlainText
                color: paletteGlass.text
                font.pixelSize: 12
            }
        }
    }
}
