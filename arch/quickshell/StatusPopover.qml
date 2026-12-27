pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts
import QtQuick.Shapes
import Quickshell
import Quickshell.Wayland
import "theme" as Theme

PanelWindow {
    id: popover
    required property Theme.Palette theme

    required property PanelWindow bar
    readonly property Component activePanel: selection.panel

    signal opening()

    function toggle(panel: Component, title: string): void {
        if (activePanel === panel) {
            close();
        } else {
            if (!activePanel)
                opening();
            selection.title = title;
            selection.panel = panel;
        }
    }

    function close(): void {
        selection.panel = null;
    }

    QtObject {
        id: selection
        property Component panel: null
        property string title: ""
    }

    screen: bar.screen
    anchors { top: true; right: true }
    margins { top: 8; right: 8 }
    exclusionMode: ExclusionMode.Normal
    exclusiveZone: 0
    WlrLayershell.layer: WlrLayer.Top
    WlrLayershell.namespace: "standalone-status-popover"
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.OnDemand
    visible: activePanel !== null
    color: "transparent"
    implicitWidth: screen ? Math.min(320, Math.max(1, screen.width - 16)) : 320
    implicitHeight: body.implicitHeight + 24

    GlassColors { id: paletteGlass; theme: popover.theme }

    GlassSurface {
        anchors.fill: parent
        glass: paletteGlass
    }

    ColumnLayout {
        id: body

        anchors.fill: parent
        anchors.margins: 12
        spacing: 10

        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            Item {
                Layout.preferredWidth: 24
                Layout.preferredHeight: 32

                Shape {
                    anchors.centerIn: parent
                    width: 16
                    height: 16
                    preferredRendererType: Shape.CurveRenderer
                    ShapePath {
                        strokeColor: paletteGlass.text
                        strokeWidth: 1.35
                        fillColor: "transparent"
                        capStyle: ShapePath.RoundCap
                        joinStyle: ShapePath.RoundJoin
                        PathSvg {
                            path: {
                                switch (selection.title) {
                                case "Network": return "M 1 5.5 Q 8 0 15 5.5 M 3.4 8 Q 8 4.5 12.6 8 M 5.7 10.5 Q 8 8.6 10.3 10.5 M 7.8 13 H 8.2"
                                case "Bluetooth": return "M 4 4 L 11.5 11 L 8 14.5 V 1.5 L 11.5 5 L 4 12"
                                case "Volume": return "M 1.5 6 H 4.5 L 8 3 V 13 L 4.5 10 H 1.5 Z M 10.5 5.5 Q 13 8 10.5 10.5 M 12.5 3.5 Q 17 8 12.5 12.5"
                                case "Battery": return "M 1 4.5 H 13 V 11.5 H 1 Z M 15 6.5 V 9.5 M 3 8 H 10"
                                default: return ""
                                }
                            }
                        }
                    }
                }
            }

            Text {
                Layout.fillWidth: true
                text: selection.title
                textFormat: Text.PlainText
                color: paletteGlass.text
                font.pixelSize: 17
                font.weight: Font.DemiBold
                elide: Text.ElideRight
            }

            StatusAction {
                glass: paletteGlass
                text: "Close"
                focus: true
                onClicked: popover.close()
            }
        }

        Separator { glass: paletteGlass }

        Loader {
            Layout.fillWidth: true
            sourceComponent: popover.activePanel
        }
    }
}
