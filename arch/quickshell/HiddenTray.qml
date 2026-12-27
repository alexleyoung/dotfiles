pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import Quickshell
import Quickshell.Services.SystemTray
import Quickshell.Widgets
import "theme" as Theme

PopupWindow {
    id: tray
    required property Theme.Palette theme

    required property Item chevron
    property list<PopupWindow> contextMenus: []
    readonly property int inset: 8
    readonly property int cellSize: 32
    readonly property int columns: 5

    anchor {
        item: tray.chevron
        edges: Edges.Bottom | Edges.Right
        gravity: Edges.Bottom | Edges.Left
        margins.bottom: -9
    }
    color: "transparent"
    implicitWidth: columns * cellSize + 2 * inset
    implicitHeight: Math.max(1, Math.min(4, Math.ceil(icons.count / columns))) * cellSize + 2 * inset

    signal opening()

    function toggle(): void {
        if (!visible)
            opening();
        visible = !visible;
    }

    function closeContextMenus(depth: int): void {
        const closing = contextMenus.slice(depth);
        contextMenus = contextMenus.slice(0, depth);
        for (const popup of closing.reverse()) {
            popup.visible = false;
            popup.destroy();
        }
    }

    function openContextMenu(menu: QsMenuHandle, anchorItem: Item, depth: int): void {
        closeContextMenus(depth);
        const popup = contextMenu.createObject(tray, { menu, anchorItem, depth });
        contextMenus = [...contextMenus, popup];
        popup.visible = true;
    }

    onVisibleChanged: {
        if (!visible && contextMenus.length > 0)
            closeContextMenus(0);
    }

    GlassColors { id: paletteGlass; theme: tray.theme }

    // Own these surfaces so they can share the tray's compositor grab, including submenus.
    Component {
        id: contextMenu

        PopupWindow {
            id: popup
            required property QsMenuHandle menu
            required property Item anchorItem
            required property int depth

            anchor {
                item: popup.anchorItem
                edges: popup.depth === 0 ? Edges.Bottom | Edges.Left : Edges.Top | Edges.Right
                gravity: Edges.Bottom | Edges.Right
            }
            color: "transparent"
            implicitWidth: 232
            implicitHeight: Math.min(360, Math.max(1, rows.contentHeight)) + 12
            onClosed: {
                if (tray.contextMenus[depth] === popup)
                    tray.closeContextMenus(depth);
            }
            onMenuChanged: {
                if (!menu && tray.contextMenus[depth] === popup)
                    tray.closeContextMenus(depth);
            }

            QsMenuOpener { id: opener; menu: popup.menu }

            GlassSurface {
                anchors.fill: parent
                glass: paletteGlass
                radius: 12

                ListView {
                    id: rows
                    anchors.fill: parent
                    anchors.margins: 6
                    clip: true
                    model: opener.children
                    boundsBehavior: Flickable.StopAtBounds
                    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

                    delegate: Loader {
                        id: row
                        required property QsMenuEntry modelData
                        width: rows.width
                        sourceComponent: modelData.isSeparator ? separator : action

                        Component {
                            id: separator
                            MenuSeparator {
                                width: row.width
                                palette.mid: paletteGlass.quietEdge
                            }
                        }

                        Component {
                            id: action
                            MenuItem {
                                width: row.width
                                enabled: row.modelData.enabled
                                focusPolicy: Qt.StrongFocus
                                highlighted: hovered || visualFocus
                                palette.windowText: enabled ? paletteGlass.text : paletteGlass.muted
                                palette.light: paletteGlass.hover
                                palette.midlight: paletteGlass.accentFill
                                text: row.modelData.text + (row.modelData.hasChildren ? "  ›" : "")
                                icon.source: row.modelData.icon
                                icon.color: "transparent"
                                checkable: row.modelData.buttonType !== QsMenuButtonType.None
                                checked: row.modelData.checkState !== Qt.Unchecked
                                onTriggered: {
                                    if (row.modelData.hasChildren) {
                                        tray.openContextMenu(row.modelData, row, popup.depth + 1);
                                    } else {
                                        row.modelData.triggered();
                                        tray.closeContextMenus(0);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    GlassSurface {
        anchors.fill: parent
        radius: 18
        glass: paletteGlass

        Text {
            anchors.centerIn: parent
            visible: icons.count === 0
            text: "No tray icons"
            textFormat: Text.PlainText
            color: paletteGlass.muted
            font.pixelSize: 13
        }

        MouseArea {
            anchors.fill: parent
            enabled: tray.contextMenus.length > 0
            acceptedButtons: Qt.AllButtons
            onClicked: tray.closeContextMenus(0)
        }

        GridView {
            id: icons

            anchors.fill: parent
            anchors.margins: tray.inset
            visible: count > 0
            clip: true
            cellWidth: tray.cellSize
            cellHeight: tray.cellSize
            boundsBehavior: Flickable.StopAtBounds
            interactive: contentHeight > height
            model: SystemTray.items

            ScrollBar.vertical: ScrollBar {
                policy: ScrollBar.AsNeeded
            }

            delegate: Item {
                id: cell
                required property SystemTrayItem modelData
                readonly property string label: modelData?.tooltipTitle || modelData?.title || modelData?.id || "Tray icon"

                width: icons.cellWidth
                height: icons.cellHeight

                GlassSurface {
                    anchors.fill: parent
                    anchors.margins: 2
                    visible: hit.containsMouse || hit.pressed || hit.activeFocus
                    glass: paletteGlass
                    material: GlassSurface.Well
                    engaged: hit.pressed
                    highlighted: hit.containsMouse
                    focused: hit.activeFocus
                }

                IconImage {
                    anchors.centerIn: parent
                    implicitSize: 18
                    source: cell.modelData?.icon ?? ""
                }

                MouseArea {
                    id: hit

                    anchors.fill: parent
                    anchors.margins: 2
                    acceptedButtons: Qt.LeftButton | Qt.MiddleButton | Qt.RightButton
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    Accessible.role: Accessible.Button
                    Accessible.name: cell.label
                    GlassToolTip {
                        theme: tray.theme
                        visible: hit.containsMouse && !hit.pressed && tray.contextMenus.length === 0
                        text: cell.label
                    }

                    onClicked: mouse => {
                        const item = cell.modelData;
                        if (!item)
                            return;

                        if (mouse.button === Qt.RightButton || (mouse.button === Qt.LeftButton && item.onlyMenu)) {
                            if (item.hasMenu)
                                tray.openContextMenu(item.menu, hit, 0);
                            else
                                tray.closeContextMenus(0);
                        } else {
                            tray.visible = false;
                            if (mouse.button === Qt.MiddleButton)
                                item.secondaryActivate();
                            else
                                item.activate();
                        }
                    }

                    onWheel: wheel => {
                        const horizontal = Math.abs(wheel.angleDelta.x) > Math.abs(wheel.angleDelta.y);
                        const delta = horizontal ? wheel.angleDelta.x : wheel.angleDelta.y;
                        if (delta !== 0)
                            cell.modelData?.scroll(delta, horizontal);
                    }
                }
            }
        }
    }
}
