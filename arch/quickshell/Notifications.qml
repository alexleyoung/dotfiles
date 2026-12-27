pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import QtQuick.Shapes
import Quickshell
import Quickshell.Io
import Quickshell.Services.Notifications
import Quickshell.Wayland
import "theme" as Theme

Scope {
    id: root
    required property Theme.Palette theme

    readonly property int unreadCount: entries.filter(entry => entry.unread).length
    readonly property alias historyWindow: panel

    signal opening()

    function toggle(): void {
        if (historyOpen) {
            dismiss();
            return;
        }

        opening();
        historyOpen = true;
        for (const entry of entries) {
            entry.unread = false;
            entry.popup = false;
        }
        viewport.contentY = 0;
    }

    function dismiss(): void {
        if (!historyOpen)
            return;

        historyOpen = false;
        viewport.contentY = 0;
    }

    IpcHandler {
        target: "notificationCenter"

        function toggle(): bool {
            root.toggle();
            return root.historyOpen;
        }

        function unread(): int {
            return root.unreadCount;
        }
    }

    property bool historyOpen: false
    property list<Entry> entries: []
    readonly property list<Entry> visibleEntries: historyOpen ? entries : entries.filter(entry => entry.popup)
    readonly property int historyLimit: 50
    readonly property int popupLimit: 3

    function publish(entry: Entry): void {
        const ordered = [entry, ...entries.filter(other => other !== entry)];
        const evicted = ordered.splice(historyLimit);
        entry.unread = !historyOpen && !entry.isTransient;
        entry.popup = !historyOpen;
        const popups = ordered.filter(other => other.popup);
        for (let i = popupLimit; i < popups.length; ++i)
            popups[i].popup = false;
        entries = ordered;
        for (const old of evicted)
            old.discard();
    }

    function remove(entry: Entry): void {
        entries = entries.filter(other => other !== entry);
        entry.discard();
    }

    function clear(): void {
        const old = entries.slice();
        entries = [];
        for (const entry of old)
            entry.discard();
    }

    GlassColors { id: paletteGlass; theme: root.theme }

    NotificationServer {
        keepOnReload: false
        persistenceSupported: false
        bodySupported: true
        bodyMarkupSupported: false
        bodyHyperlinksSupported: false
        bodyImagesSupported: false
        actionsSupported: true
        actionIconsSupported: false
        imageSupported: false
        inlineReplySupported: false

        onNotification: notification => {
            notification.tracked = true;
            const entry = entryFactory.createObject(root, { live: notification }) as Entry;
            entry.refresh();
        }
    }

    Component {
        id: entryFactory
        Entry {}
    }

    component Entry: Scope {
        id: entry

        required property Notification live
        property bool isTransient: false
        property bool critical: false
        property bool unread: false
        property bool popup: false
        property string app: ""
        property string summary: ""
        property string body: ""
        property string time: ""
        property string iconSource: ""

        function updateIcon(): void {
            if (!live)
                return;

            const desktopId = live.desktopEntry.replace(/\.desktop$/, "");
            const desktopIcon = desktopId ? DesktopEntries.byId(desktopId)?.icon : "";
            for (const name of [live.appIcon, desktopIcon]) {
                if (name && /^[\w.-]+$/.test(name)) {
                    const source = Quickshell.iconPath(name, true);
                    if (source) {
                        iconSource = source;
                        return;
                    }
                }
            }
            iconSource = "";
        }

        function refresh(): void {
            if (!live)
                return;

            app = live.appName.slice(0, 100) || "Notification";
            summary = live.summary.slice(0, 240) || app;
            body = live.body.slice(0, 2000);
            time = Qt.formatTime(new Date(), "h:mm AP");
            isTransient = live.transient;
            critical = live.urgency === NotificationUrgency.Critical;
            entry.updateIcon();

            expiry.stop();
            if (!critical && live.expireTimeout !== 0) {
                expiry.interval = live.expireTimeout > 0 ? live.expireTimeout : 6000;
                expiry.start();
            }
            root.publish(entry);
        }

        function scheduleRefresh(): void {
            expiry.stop();
            Qt.callLater(entry.refresh);
        }

        function discard(): void {
            // Disconnect before dismiss(), which emits closed synchronously.
            const notification = live;
            live = null;
            expiry.stop();
            if (notification)
                notification.dismiss();
            destroy();
        }

        Timer {
            id: expiry
            onTriggered: {
                if (entry.live)
                    entry.live.expire();
            }
        }

        Connections {
            target: entry.live

            // Replacements update the same object without emitting NotificationServer.notification.
            function onAppNameChanged(): void { entry.scheduleRefresh(); }
            function onSummaryChanged(): void { entry.scheduleRefresh(); }
            function onBodyChanged(): void { entry.scheduleRefresh(); }
            function onUrgencyChanged(): void { entry.scheduleRefresh(); }
            function onTransientChanged(): void { entry.scheduleRefresh(); }
            function onExpireTimeoutChanged(): void { entry.scheduleRefresh(); }
            function onActionsChanged(): void { entry.scheduleRefresh(); }
            function onAppIconChanged(): void { entry.updateIcon(); }
            function onDesktopEntryChanged(): void { entry.updateIcon(); }

            function onClosed(reason: int): void {
                const wasTransient = entry.live.transient;
                entry.live = null;
                expiry.stop();
                entry.popup = false;
                if (wasTransient || reason !== NotificationCloseReason.Expired)
                    root.remove(entry);
            }
        }
    }

    PanelWindow {
        id: panel

        anchors { top: true; right: true }
        // Respect the bar's exclusive zone without reserving more space.
        margins { top: 8; right: 8 }
        exclusionMode: ExclusionMode.Normal
        exclusiveZone: 0
        WlrLayershell.layer: WlrLayer.Top
        WlrLayershell.namespace: "standalone-notifications"
        WlrLayershell.keyboardFocus: root.historyOpen ? WlrKeyboardFocus.OnDemand : WlrKeyboardFocus.None
        visible: root.historyOpen || root.visibleEntries.length > 0
        color: "transparent"
        implicitWidth: Math.min(364, screen ? Math.max(1, screen.width - 16) : 364)
        implicitHeight: Math.max(1, Math.min(heightLimit, cards.implicitHeight
            + (root.historyOpen ? 2 * inset + header.implicitHeight + panelBody.spacing : 0)))
        readonly property int inset: root.historyOpen ? 12 : 0
        readonly property real heightLimit: Math.min(480, screen ? Math.max(1, screen.height - 44) : 480)

        GlassSurface {
            anchors.fill: parent
            visible: root.historyOpen
            glass: paletteGlass
        }

        ColumnLayout {
            id: panelBody
            anchors.fill: parent
            anchors.margins: panel.inset
            spacing: 9

            ColumnLayout {
                id: header
                Layout.fillWidth: true
                visible: root.historyOpen
                spacing: 9

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 6

                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.leftMargin: 3
                        spacing: 1

                        Text {
                            Layout.fillWidth: true
                            text: "Notification Center"
                            color: paletteGlass.text
                            font.pixelSize: 17
                            font.weight: Font.DemiBold
                            elide: Text.ElideRight
                        }

                        Text {
                            Layout.fillWidth: true
                            readonly property int count: root.entries.length
                            visible: count > 0
                            text: (count === 1 ? "1 notification" : `${count} notifications`) + " · All read"
                            color: paletteGlass.muted
                            font.pixelSize: 11
                            elide: Text.ElideRight
                        }
                    }

                    SmallButton {
                        emphasized: true
                        text: "Clear all"
                        enabled: root.entries.length > 0
                        onClicked: root.clear()
                    }

                    SmallButton {
                        iconOnly: true
                        text: "Close Notification Center"
                        onClicked: root.dismiss()
                    }
                }

                Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: 1
                    color: paletteGlass.quietEdge
                }
            }

            Flickable {
                id: viewport
                Layout.fillWidth: true
                Layout.fillHeight: true
                contentWidth: width
                contentHeight: cards.implicitHeight
                boundsBehavior: Flickable.StopAtBounds
                clip: true
                ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

                Column {
                    id: cards
                    width: viewport.width
                    spacing: root.historyOpen ? 6 : 8

                    Item {
                        width: cards.width
                        height: 114
                        visible: root.historyOpen && root.visibleEntries.length === 0

                        Column {
                            anchors.centerIn: parent
                            spacing: 7

                            Shape {
                                anchors.horizontalCenter: parent.horizontalCenter
                                width: 18
                                height: 18
                                ShapePath {
                                    strokeColor: paletteGlass.accent
                                    strokeWidth: 1.4
                                    fillColor: "transparent"
                                    capStyle: ShapePath.RoundCap
                                    joinStyle: ShapePath.RoundJoin
                                    PathSvg { path: "M 3 12 Q 5 10 5 6 A 4 4 0 0 1 13 6 Q 13 10 15 12 Z M 7 15 Q 9 17 11 15" }
                                }
                            }

                            Text {
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: "You're all caught up"
                                color: paletteGlass.text
                                font.pixelSize: 14
                                font.weight: Font.DemiBold
                            }

                            Text {
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: "No notifications"
                                color: paletteGlass.muted
                                font.pixelSize: 12
                            }
                        }
                    }

                    Repeater {
                        model: root.visibleEntries
                        delegate: Card { width: cards.width }
                    }
                }
            }
        }
    }

    component SmallButton: Button {
        id: button
        property bool emphasized: false
        property bool iconOnly: false

        horizontalPadding: iconOnly ? 0 : 9
        verticalPadding: iconOnly ? 0 : 4
        implicitHeight: Math.max(26, implicitContentHeight + topPadding + bottomPadding)
        hoverEnabled: true
        Accessible.name: text
        GlassToolTip {
            theme: root.theme
            visible: button.iconOnly && button.hovered
            text: button.text
        }
        HoverHandler { cursorShape: button.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor }

        contentItem: Item {
            implicitWidth: button.iconOnly ? 26 : label.implicitWidth
            implicitHeight: button.iconOnly ? 12 : label.implicitHeight

            Text {
                id: label
                anchors.fill: parent
                visible: !button.iconOnly
                text: button.text
                textFormat: Text.PlainText
                color: button.emphasized || button.down ? paletteGlass.text : paletteGlass.muted
                opacity: button.enabled ? 1 : 0.55
                font.pixelSize: 12
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
                elide: Text.ElideRight
            }

            Loader {
                anchors.centerIn: parent
                active: button.iconOnly
                sourceComponent: Shape {
                    width: 12
                    height: 12
                    ShapePath {
                        strokeColor: button.down || button.hovered ? paletteGlass.text : paletteGlass.muted
                        strokeWidth: 1.4
                        capStyle: ShapePath.RoundCap
                        fillColor: "transparent"
                        PathSvg { path: "M 3 3 L 9 9 M 9 3 L 3 9" }
                    }
                }
            }
        }

        background: GlassSurface {
            visible: button.emphasized || button.down || button.hovered || button.visualFocus
            glass: paletteGlass
            material: button.iconOnly ? GlassSurface.Well : GlassSurface.Pill
            engaged: button.down
            highlighted: button.enabled && button.hovered
            focused: button.visualFocus
            opacity: button.enabled ? 1 : 0.55
        }
    }

    component Card: GlassSurface {
        id: card
        required property Entry modelData
        required property int index

        readonly property list<NotificationAction> availableActions: modelData.live ? modelData.live.actions : []
        readonly property bool joinsPrevious: root.historyOpen && root.entries[index - 1]?.app === modelData.app
        readonly property bool joinsNext: root.historyOpen && root.entries[index + 1]?.app === modelData.app

        implicitHeight: Math.max(appBadge.height, details.implicitHeight) + 24
        topLeftRadius: joinsPrevious ? 7 : radius
        topRightRadius: topLeftRadius
        bottomLeftRadius: joinsNext ? 7 : radius
        bottomRightRadius: bottomLeftRadius
        glass: paletteGlass
        material: root.historyOpen ? GlassSurface.Card : GlassSurface.Panel
        alert: modelData.critical

        Item {
            id: appBadge
            anchors { top: parent.top; left: parent.left; topMargin: 12; leftMargin: 12 }
            width: 30
            height: width

            Image {
                id: appIcon
                anchors.centerIn: parent
                width: 20
                height: width
                sourceSize.width: 24
                sourceSize.height: 24
                source: card.modelData.iconSource
                fillMode: Image.PreserveAspectFit
                visible: status === Image.Ready
            }

            Text {
                anchors.centerIn: parent
                visible: !appIcon.visible
                text: Array.from(card.modelData.app.trim())[0]?.toUpperCase() || "?"
                textFormat: Text.PlainText
                color: card.modelData.critical ? paletteGlass.critical : paletteGlass.text
                font.pixelSize: 13
                font.weight: Font.DemiBold
            }
        }

        ColumnLayout {
            id: details
            anchors { top: parent.top; left: appBadge.right; right: parent.right; topMargin: 11; leftMargin: 10; rightMargin: 11 }
            spacing: 4

            RowLayout {
                Layout.fillWidth: true
                spacing: 7

                Text {
                    Layout.fillWidth: true
                    text: card.modelData.app
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: card.modelData.critical ? paletteGlass.critical : paletteGlass.accent
                    font.pixelSize: 12
                    font.weight: Font.DemiBold
                }

                Text {
                    text: card.modelData.time
                    color: paletteGlass.muted
                    font.pixelSize: 12
                }

                SmallButton {
                    iconOnly: true
                    text: "Dismiss notification"
                    onClicked: root.remove(card.modelData)
                }
            }

            Text {
                Layout.fillWidth: true
                text: card.modelData.summary
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                maximumLineCount: 2
                elide: Text.ElideRight
                color: paletteGlass.text
                font.pixelSize: 14
                font.weight: Font.DemiBold
            }

            Text {
                Layout.fillWidth: true
                visible: text.length > 0
                text: card.modelData.body
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                maximumLineCount: root.historyOpen ? 6 : 3
                elide: Text.ElideRight
                color: paletteGlass.muted
                font.pixelSize: 13
                lineHeight: 1.15
            }

            Flow {
                id: actionRow
                Layout.fillWidth: true
                Layout.topMargin: 3
                visible: actionButtons.count > 0
                spacing: 6

                Repeater {
                    id: actionButtons
                    model: card.availableActions.slice(0, 4)
                    delegate: SmallButton {
                        required property NotificationAction modelData
                        width: Math.min(implicitWidth, actionRow.width)
                        emphasized: true
                        text: modelData.text.slice(0, 80) || (modelData.identifier === "default" ? "Open" : "Action")
                        onClicked: modelData.invoke()
                    }
                }
            }
        }
    }
}
