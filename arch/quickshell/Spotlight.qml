pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import QtQuick.Shapes
import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import "theme" as Theme

PanelWindow {
    id: launcher
    required property Theme.Palette theme

    signal opening()

    function toggle(): bool {
        if (visible) {
            dismiss();
        } else {
            opening();
            const monitor = Hyprland.focusedMonitor?.name;
            screen = Quickshell.screens.find(output => output.name === monitor) ?? null;
            search.clear();
            Hyprland.refreshToplevels();
            visible = true;
            search.forceActiveFocus();
        }
        return visible;
    }

    function dismiss(): void {
        visible = false;
    }

    function windowAddress(address: string): string {
        const match = /^(?:0x)?([0-9a-f]{1,16})$/i.exec(address);
        return match && match[0] === address ? "0x" + match[1] : "";
    }

    function iconSource(icon: string): string {
        if (icon.startsWith("/"))
            return "file://" + icon.split("/").map(encodeURIComponent).join("/");
        return icon ? Quickshell.iconPath(icon, true) : "";
    }

    function activate(result): void {
        if (!result)
            return;
        if (result.kind === "Window") {
            const address = windowAddress(result.address);
            if (!address)
                return;
            dismiss();
            // Release the layer's keyboard focus before asking Hyprland to switch windows.
            Qt.callLater(() => Hyprland.dispatch(`hl.dsp.focus({ window = "address:${address}" })`));
        } else if (result.entry) {
            dismiss();
            result.entry.execute();
        }
    }

    function matches(query: string): var {
        const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
        const results = [];

        function append(result, terms) {
            const title = result.title.toLowerCase();
            const details = terms.join(" ").toLowerCase();
            let score = 0;
            for (const token of tokens) {
                if (title.startsWith(token)) score += 4;
                else if (title.includes(token)) score += 3;
                else if (details.includes(token)) score += 1;
                else return;
            }
            result.score = score;
            results.push(result);
        }

        for (const window of Hyprland.toplevels.values) {
            const client = window.lastIpcObject;
            const address = windowAddress(window.address);
            if (!address || client.mapped === false)
                continue;
            const appId = window.wayland?.appId || client["class"] || client.initialClass || "";
            const entry = appId ? DesktopEntries.heuristicLookup(appId) : null;
            const app = entry?.name || appId;
            const title = window.wayland?.title || window.title || app || "Untitled window";
            const workspace = window.workspace?.name || client.workspace?.name;
            const subtitle = [app !== title ? app : "", workspace ? `Workspace ${workspace}` : ""].filter(Boolean).join(" · ");
            append({ kind: "Window", title, subtitle, address, icon: entry?.icon || "" }, [subtitle, appId]);
        }

        for (const entry of DesktopEntries.applications.values) {
            if (!entry.name || entry.noDisplay)
                continue;
            const subtitle = entry.genericName || entry.comment;
            append({ kind: "App", title: entry.name, subtitle, entry, icon: entry.icon },
                [entry.id, entry.genericName, entry.comment, ...entry.keywords]);
        }

        return results.sort((a, b) => b.score - a.score
            || (a.kind === b.kind ? a.title.localeCompare(b.title) : a.kind === "Window" ? -1 : 1));
    }

    visible: false
    anchors { top: true }
    margins { top: screen ? Math.round(screen.height * 0.18) : 120 }
    implicitWidth: screen ? Math.min(580, Math.max(1, screen.width - 24)) : 580
    implicitHeight: body.implicitHeight + 24
    exclusionMode: ExclusionMode.Ignore
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "standalone-spotlight"
    WlrLayershell.keyboardFocus: WlrKeyboardFocus.OnDemand
    color: "transparent"

    GlassColors { id: paletteGlass; theme: launcher.theme }

    GlassSurface {
        anchors.fill: parent
        glass: paletteGlass
    }

    ColumnLayout {
        id: body
        anchors.fill: parent
        anchors.margins: 12
        spacing: 8

        TextField {
            id: search
            Layout.fillWidth: true
            implicitHeight: 48
            leftPadding: LayoutMirroring.enabled ? 14 : 40
            rightPadding: LayoutMirroring.enabled ? 40 : 14
            font.pixelSize: 18
            color: paletteGlass.text
            placeholderText: "Search apps and windows"
            placeholderTextColor: paletteGlass.muted
            Accessible.name: "Search apps and windows"
            selectionColor: paletteGlass.textSelection
            selectedTextColor: paletteGlass.text
            focus: true
            background: GlassSurface {
                glass: paletteGlass
                material: GlassSurface.Recess
                radius: height / 2
                focused: search.activeFocus

                Shape {
                    x: search.LayoutMirroring.enabled ? parent.width - width - 14 : 14
                    anchors.verticalCenter: parent.verticalCenter
                    width: 16
                    height: 16
                    preferredRendererType: Shape.CurveRenderer
                    ShapePath {
                        strokeColor: paletteGlass.muted
                        strokeWidth: 1.35
                        fillColor: "transparent"
                        capStyle: ShapePath.RoundCap
                        PathSvg { path: "M 12 7 A 5 5 0 1 1 2 7 A 5 5 0 1 1 12 7 M 10.6 10.6 L 14.5 14.5" }
                    }
                }
            }

            onTextChanged: results.selectFirst()
            onAccepted: launcher.activate(results.model[results.currentIndex])
            Keys.onEscapePressed: launcher.dismiss()
            Keys.onDownPressed: results.incrementCurrentIndex()
            Keys.onUpPressed: results.decrementCurrentIndex()
            Keys.onPressed: event => {
                if (event.modifiers !== Qt.ControlModifier)
                    return;
                if (event.key === Qt.Key_N)
                    results.incrementCurrentIndex();
                else if (event.key === Qt.Key_P)
                    results.decrementCurrentIndex();
                else
                    return;
                event.accepted = true;
            }
        }

        ListView {
            id: results

            function selectFirst(): void {
                currentIndex = count ? 0 : -1;
                positionViewAtBeginning();
            }

            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(Math.max(count, 1) * 52, 312,
                launcher.screen ? Math.max(52, launcher.screen.height * 0.6 - 104) : 312) + 8
            clip: true
            topMargin: 4
            bottomMargin: 4
            boundsBehavior: Flickable.StopAtBounds
            keyNavigationEnabled: false
            keyNavigationWraps: true
            model: launcher.visible ? launcher.matches(search.text) : []
            onCountChanged: {
                if (currentIndex < 0 || currentIndex >= count)
                    selectFirst();
            }

            Label {
                anchors.centerIn: parent
                visible: results.count === 0
                text: "No matching apps or windows"
                color: paletteGlass.muted
            }

            delegate: Item {
                id: row
                required property var modelData
                readonly property bool selected: ListView.isCurrentItem

                width: results.width
                height: 52

                GlassSurface {
                    anchors.fill: parent
                    anchors.margins: 4
                    anchors.topMargin: 2
                    anchors.bottomMargin: 2
                    radius: 12
                    visible: row.selected || pointer.containsMouse
                    glass: paletteGlass
                    material: GlassSurface.Card
                    engaged: row.selected
                    highlighted: pointer.containsMouse
                }

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 12
                    anchors.rightMargin: 12
                    spacing: 12

                    Item {
                        Layout.preferredWidth: 32
                        Layout.preferredHeight: 32

                        Label {
                            anchors.centerIn: parent
                            visible: icon.status !== Image.Ready
                            text: row.modelData.kind === "Window" ? "▣" : "◆"
                            color: paletteGlass.text
                        }

                        Image {
                            id: icon
                            anchors.fill: parent
                            anchors.margins: 5
                            sourceSize.width: 22
                            sourceSize.height: 22
                            fillMode: Image.PreserveAspectFit
                            source: launcher.iconSource(row.modelData.icon)
                        }
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2

                        Label {
                            Layout.fillWidth: true
                            text: row.modelData.title
                            textFormat: Text.PlainText
                            color: paletteGlass.text
                            font.pixelSize: 15
                            font.weight: row.selected ? Font.DemiBold : Font.Normal
                            elide: Text.ElideRight
                        }

                        Label {
                            Layout.fillWidth: true
                            visible: text !== ""
                            text: row.modelData.subtitle
                            textFormat: Text.PlainText
                            color: paletteGlass.muted
                            font.pixelSize: 12
                            elide: Text.ElideRight
                        }
                    }

                    Label {
                        text: row.modelData.kind
                        color: paletteGlass.muted
                        font.pixelSize: 12
                    }
                }

                MouseArea {
                    id: pointer
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: launcher.activate(row.modelData)
                }
            }
        }

        Label {
            Layout.fillWidth: true
            horizontalAlignment: Text.AlignRight
            text: "↑ ↓ Select    ↵ Open    Esc Close"
            color: paletteGlass.muted
            font.pixelSize: 12
        }
    }
}
