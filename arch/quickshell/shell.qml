pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Wayland
import "theme" as Theme

ShellRoot {
    id: root

    readonly property list<QtObject> menuWindows: spotlight.visible ? [spotlight]
        : statusPopover.visible ? [statusPopover]
        : hiddenTray.visible ? [hiddenTray, ...hiddenTray.contextMenus]
        : notifications.historyOpen ? [notifications.historyWindow] : []
    readonly property list<QtObject> grabWindows: spotlight.visible || menuWindows.length === 0
        ? menuWindows : [...menuWindows, panel]

    function dismissMenus(): void {
        spotlight.dismiss();
        statusPopover.close();
        hiddenTray.visible = false;
        notifications.dismiss();
    }

    function dismissIfUnfocused(menu: QtObject): void {
        if (menuWindows[0] === menu && !grabWindows.some(window => window.contentItem.Window.active))
            dismissMenus();
    }

    Instantiator {
        model: root.grabWindows
        delegate: Connections {
            required property QtObject modelData
            target: modelData.contentItem.Window.window

            function onActiveChanged(): void {
                // Wait for keyboard focus to settle when it moves between owned surfaces.
                if (!target.active && root.grabWindows.includes(modelData))
                    Qt.callLater(root.dismissIfUnfocused, root.menuWindows[0]);
            }
        }
    }

    HyprlandFocusGrab {
        // Keep the bar in the grab so that its buttons can toggle or switch menus in one click.
        windows: root.grabWindows
        active: root.menuWindows.length > 0
        onCleared: root.dismissMenus()
    }

    Connections {
        target: Hyprland
        enabled: root.menuWindows.length > 0

        function onActiveToplevelChanged(): void { root.dismissMenus(); }
        function onFocusedWorkspaceChanged(): void { root.dismissMenus(); }
        function onRawEvent(event): void {
            if (event.name === "activespecialv2" && event.parse(3)[2] === Hyprland.focusedMonitor?.name)
                root.dismissMenus();
        }
    }

    Theme.Palette { id: artemis }

    SystemClock {
        id: clock
        precision: SystemClock.Minutes
    }

    Process {
        id: interfaceFont

        property string family: ""
        command: ["gsettings", "get", "org.gnome.desktop.interface", "font-name"]
        running: true
        stdout: StdioCollector {
            onStreamFinished: {
                const match = /^(['"])(.+?)\s+\d+(?:\.\d+)?(?:px)?\1$/.exec(text.trim());
                if (!match)
                    return;

                let name = match[2].replace(/\\(['"\\])/g, "$1");
                const families = Qt.fontFamilies();
                while (name) {
                    const installed = families.find(family => family.toLowerCase() === name.toLowerCase());
                    if (installed) {
                        interfaceFont.family = installed;
                        return;
                    }
                    name = name.replace(/\s*\S+$/, "").trimEnd();
                }
            }
        }
    }

    Spotlight {
        id: spotlight
        theme: artemis
        onOpening: {
            statusPopover.close();
            hiddenTray.visible = false;
            notifications.dismiss();
        }
    }

    IpcHandler {
        target: "spotlight"

        function toggle(): bool { return spotlight.toggle(); }
        function dismiss(): void { spotlight.dismiss(); }
    }

    Notifications {
        id: notifications
        theme: artemis
        onOpening: {
            spotlight.dismiss();
            statusPopover.close();
            hiddenTray.visible = false;
        }
    }

    StatusPopover {
        id: statusPopover
        theme: artemis
        bar: panel
        onOpening: {
            spotlight.dismiss();
            hiddenTray.visible = false;
            notifications.dismiss();
        }
    }

    Component {
        id: volumePanel
        VolumePanel { theme: artemis; sink: statuses.sink }
    }

    Component {
        id: batteryPanel
        BatteryPanel {
            theme: artemis
            device: statuses.battery
            rateHistory: statuses.batteryRateHistory
        }
    }

    Component {
        id: networkPanel
        NetworkPanel {
            theme: artemis
            onManageRequested: {
                statusPopover.close();
                Quickshell.execDetached(["foot", "nmtui"]);
            }
        }
    }

    Component {
        id: bluetoothPanel
        BluetoothPanel {
            theme: artemis
            onPairingRequested: {
                statusPopover.close();
                Quickshell.execDetached(["foot", "bluetoothctl"]);
            }
        }
    }

    component BarLabel: Text {
        color: artemis.text
        font.pixelSize: 13
        textFormat: Text.PlainText
    }

    component Strip: Item {
        id: strip

        property alias content: track.data
        property alias contentWidth: scroll.contentWidth
        readonly property int padding: 3

        implicitWidth: contentWidth > 0 ? contentWidth + 2 * padding : 0
        height: panel.rowHeight
        visible: width > 0

        Flickable {
            id: scroll
            anchors { fill: parent; leftMargin: strip.padding; rightMargin: strip.padding }
            contentHeight: height
            flickableDirection: Flickable.HorizontalFlick
            boundsBehavior: Flickable.StopAtBounds
            interactive: contentWidth > width
            clip: true

            Item {
                id: track
                width: scroll.contentWidth
                height: scroll.height
            }
        }
    }

    PanelWindow {
        id: panel

        readonly property int rowHeight: 28
        readonly property int segmentHeight: 24
        readonly property int segmentRadius: 8

        function buttonColor(engaged: bool, highlighted: bool): color {
            return engaged ? artemis.accentFill : highlighted ? artemis.hover : "transparent";
        }

        function buttonEdge(engaged: bool, focused: bool): color {
            return focused ? artemis.accent : engaged ? Qt.alpha(artemis.accent, 0.45) : "transparent";
        }

        anchors { top: true; left: true; right: true }
        implicitHeight: rowHeight
        exclusionMode: ExclusionMode.Auto
        WlrLayershell.layer: WlrLayer.Top
        WlrLayershell.namespace: "standalone-bar"
        WlrLayershell.keyboardFocus: WlrKeyboardFocus.OnDemand
        color: Qt.alpha(artemis.surface, 0.66)

        Rectangle {
            anchors { bottom: parent.bottom; left: parent.left; right: parent.right }
            height: 1
            color: artemis.edge
            opacity: 0.42
        }

        Shortcut {
            enabled: root.menuWindows.length > 0
            sequence: "Escape"
            context: Qt.ApplicationShortcut
            onActivated: root.dismissMenus()
        }

        MouseArea {
            anchors.fill: parent
            enabled: root.menuWindows.length > 0
            acceptedButtons: Qt.AllButtons
            onClicked: root.dismissMenus()
        }

        Item {
            id: frame

            anchors { fill: parent; leftMargin: 8; rightMargin: 8 }
            readonly property real workspaceReserve: Math.min(workspaceStrip.implicitWidth, width / 4)

            Row {
                id: workspaceRow

                width: Math.max(0, statusRow.x - statusRow.spacing)
                height: panel.rowHeight
                spacing: 9

                Strip {
                    id: workspaceStrip

                    width: Math.min(implicitWidth, Math.max(0, workspaceRow.width - appLabel.width
                        - (appLabel.visible ? workspaceRow.spacing : 0)))
                    contentWidth: workspaces.implicitWidth

                    content: Row {
                        id: workspaces

                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 2

                        Repeater {
                            model: Hyprland.workspaces.values.filter(workspace => workspace.id > 0)
                                .sort((a, b) => a.id - b.id)

                            delegate: Rectangle {
                                id: workspaceButton
                                required property HyprlandWorkspace modelData

                                readonly property bool highlighted: modelData.focused || workspaceMouse.pressed

                                width: Math.max(24, workspaceNumber.implicitWidth + 10)
                                height: 20
                                radius: workspaceMouse.pressed ? 5 : 7
                                color: highlighted ? artemis.accentFill : workspaceMouse.containsMouse ? artemis.hover : "transparent"
                                border.color: highlighted ? Qt.alpha(artemis.accent, 0.45) : "transparent"

                                BarLabel {
                                    id: workspaceNumber
                                    anchors.centerIn: parent
                                    text: workspaceButton.modelData.id
                                    font.weight: workspaceButton.highlighted ? Font.DemiBold : Font.Medium
                                    color: workspaceButton.highlighted ? artemis.accentText
                                        : workspaceMouse.containsMouse ? artemis.text : artemis.muted
                                }

                                MouseArea {
                                    id: workspaceMouse
                                    anchors.fill: parent
                                    hoverEnabled: true
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: {
                                        root.dismissMenus();
                                        workspaceButton.modelData.activate();
                                    }
                                }
                            }
                        }
                    }
                }

                BarLabel {
                    id: appLabel

                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(implicitWidth, 160, Math.max(0, workspaceRow.width - frame.workspaceReserve - workspaceRow.spacing))
                    visible: text.length > 0 && width > 0
                    color: artemis.muted
                    elide: Text.ElideRight
                    text: {
                        const window = Hyprland.activeToplevel;
                        // Hyprland.activeToplevel can retain the previous window when focus clears.
                        if (!window || window.wayland?.activated === false)
                            return "";

                        const appId = window.wayland?.appId || window.lastIpcObject["class"] || window.lastIpcObject.initialClass;
                        if (appId)
                            return DesktopEntries.heuristicLookup(appId)?.name || appId;
                        return window.title || "Unknown app";
                    }
                }
            }

            Row {
                id: statusRow

                readonly property real availableWidth: Math.max(0, frame.width - frame.workspaceReserve - spacing)
                readonly property real stripBudget: Math.max(0, availableWidth - dateButton.width
                    - trayButton.width - 2 * spacing)

                anchors.right: parent.right
                height: panel.rowHeight
                spacing: 2

                Button {
                    id: trayButton

                    readonly property bool engaged: down || hiddenTray.visible

                    anchors.verticalCenter: parent.verticalCenter
                    width: 27
                    height: panel.segmentHeight
                    padding: 0
                    hoverEnabled: true
                    Accessible.name: hiddenTray.visible ? "Hide tray icons" : "Show hidden tray icons"
                    GlassToolTip {
                        theme: artemis
                        visible: trayButton.hovered && !hiddenTray.visible
                        text: trayButton.Accessible.name
                    }

                    onClicked: hiddenTray.toggle()

                    HoverHandler { cursorShape: Qt.PointingHandCursor }

                    background: Rectangle {
                        radius: trayButton.down ? 6 : panel.segmentRadius
                        color: panel.buttonColor(trayButton.engaged, trayButton.hovered || trayButton.visualFocus)
                        border.color: panel.buttonEdge(trayButton.engaged, trayButton.visualFocus)
                    }

                    contentItem: Item {
                        Item {
                            anchors.centerIn: parent
                            width: 10
                            height: 6
                            rotation: hiddenTray.visible ? 180 : 0

                            Repeater {
                                model: 2

                                Rectangle {
                                    required property int index
                                    x: index * 4
                                    y: 2
                                    width: 6
                                    height: 1.5
                                    radius: height / 2
                                    rotation: index === 0 ? 45 : -45
                                    color: trayButton.engaged ? artemis.accentText
                                        : trayButton.hovered ? artemis.text : artemis.muted
                                }
                            }
                        }
                    }
                }

                HiddenTray {
                    id: hiddenTray
                    chevron: trayButton
                    onOpening: {
                        spotlight.dismiss();
                        statusPopover.close();
                        notifications.dismiss();
                    }
                }

                Strip {
                    width: Math.min(implicitWidth, statusRow.stripBudget)
                    contentWidth: statuses.implicitWidth

                    content: StatusIndicators {
                        id: statuses
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 4
                        theme: artemis
                        volumeActive: statusPopover.activePanel === volumePanel
                        batteryActive: statusPopover.activePanel === batteryPanel
                        onVolumeActivated: statusPopover.toggle(volumePanel, "Volume")
                        onBatteryActivated: statusPopover.toggle(batteryPanel, "Battery")
                        networkActive: statusPopover.activePanel === networkPanel
                        bluetoothActive: statusPopover.activePanel === bluetoothPanel
                        onNetworkActivated: statusPopover.toggle(networkPanel, "Network")
                        onBluetoothActivated: statusPopover.toggle(bluetoothPanel, "Bluetooth")
                    }
                }

                Button {
                    id: dateButton

                    readonly property bool engaged: down || notifications.historyOpen

                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.min(implicitWidth, Math.max(0, statusRow.availableWidth - trayButton.width - statusRow.spacing))
                    height: panel.segmentHeight
                    horizontalPadding: 5
                    hoverEnabled: true
                    text: Qt.formatDateTime(clock.date, "ddd MMM d  h:mm AP")
                    Accessible.name: `${text}, Notification Center`
                        + (notifications.unreadCount > 0 ? ` (${notifications.unreadCount} unread)` : "")
                    onClicked: notifications.toggle()

                    HoverHandler { cursorShape: Qt.PointingHandCursor }

                    background: Rectangle {
                        radius: dateButton.down ? 6 : panel.segmentRadius
                        color: panel.buttonColor(dateButton.engaged, dateButton.hovered || dateButton.visualFocus)
                        border.color: panel.buttonEdge(dateButton.engaged, dateButton.visualFocus)
                    }

                    contentItem: Item {
                        implicitWidth: dateLabel.implicitWidth + (unreadDot.visible ? unreadDot.width + 6 : 0)
                        implicitHeight: dateLabel.implicitHeight
                        clip: true

                        Rectangle {
                            id: unreadDot
                            anchors { left: parent.left; verticalCenter: parent.verticalCenter }
                            width: 5
                            height: width
                            radius: width / 2
                            visible: notifications.unreadCount > 0
                            color: artemis.accent
                        }

                        BarLabel {
                            id: dateLabel
                            anchors {
                                left: unreadDot.visible ? unreadDot.right : parent.left
                                leftMargin: unreadDot.visible ? 6 : 0
                                right: parent.right
                                verticalCenter: parent.verticalCenter
                            }
                            color: dateButton.engaged ? artemis.accentText : artemis.text
                            font.weight: Font.Normal
                            elide: Text.ElideRight
                            text: dateButton.text

                            Binding on font.family {
                                when: interfaceFont.family !== ""
                                value: interfaceFont.family
                            }
                        }
                    }
                }
            }
        }
    }
}
