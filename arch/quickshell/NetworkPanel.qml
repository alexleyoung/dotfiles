pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import Quickshell
import Quickshell.Networking
import "theme" as Theme

ColumnLayout {
    id: panel
    required property Theme.Palette theme

    signal manageRequested()

    readonly property bool backendAvailable: Networking.backend === NetworkBackendType.NetworkManager
    readonly property list<NetworkDevice> devices: (Networking.devices as ObjectModel).values
    readonly property bool wired: devices.some(device => device.type === DeviceType.Wired && device.connected)
    readonly property list<WifiDevice> wifiDevices: devices.map(device => device as WifiDevice).filter(device => device !== null)
    readonly property WifiDevice wifi: wifiDevices.find(device => device.connected) ?? null
    readonly property WifiNetwork accessPoint: ((wifi?.networks as ObjectModel)?.values.find(network => (network as Network).connected) as WifiNetwork) ?? null
    readonly property list<WifiDevice> managedWifi: wifiDevices.filter(device => device.nmManaged
        && (device.mode === WifiDeviceMode.Station || device.mode === WifiDeviceMode.Unknown))
    readonly property WifiDevice adapter: managedWifi.find(device => device.connected) ?? managedWifi[0] ?? null
    readonly property bool wifiReady: backendAvailable && adapter !== null && Networking.wifiEnabled && Networking.wifiHardwareEnabled
    readonly property list<WifiNetwork> listedNetworks: ((adapter?.networks as ObjectModel)?.values ?? [])
        .map(network => network as WifiNetwork).filter(network => network?.name)
    readonly property var networks: {
        if (!wifiReady)
            return [];
        const available = new Set(listedNetworks);
        for (const network of scanResults) {
            if (network && network.device === adapter && network.signalStrength > 0)
                available.add(network);
        }
        return [...available].sort((a, b) => a.name.localeCompare(b.name));
    }

    property bool initialized: false
    property bool scannedOnOpen: false
    property WifiDevice scanAdapter: null
    property bool ownsScanner: false
    property list<WifiNetwork> scanResults: []
    property WifiNetwork requestedNetwork: null
    property WifiNetwork promptNetwork: null
    property string promptError: ""
    property string feedback: ""

    spacing: 6

    function scanOnOpen(): void {
        if (initialized && visible && wifiReady && !scannedOnOpen) {
            scannedOnOpen = true;
            startScan();
        }
    }

    function startScan(): void {
        if (!visible || !wifiReady || scanWindow.running)
            return;
        scanAdapter = adapter;
        ownsScanner = !adapter.scannerEnabled;
        scanWindow.start();
        if (ownsScanner)
            adapter.scannerEnabled = true;
    }

    function stopScan(): void {
        scanWindow.stop();
        if (ownsScanner && scanAdapter)
            scanAdapter.scannerEnabled = false;
        scanAdapter = null;
        ownsScanner = false;
    }

    function pskCapable(security: int): bool {
        return security === WifiSecurityType.WpaPsk || security === WifiSecurityType.Wpa2Psk
            || security === WifiSecurityType.Sae;
    }

    function canConnect(network: WifiNetwork): bool {
        return network.known || network.security === WifiSecurityType.Open
            || pskCapable(network.security);
    }

    function activate(network: WifiNetwork): void {
        if (!wifiReady || !network || network.device !== adapter || network.connected || network.stateChanging)
            return;
        if (network.known || network.security === WifiSecurityType.Open) {
            startConnect(network);
        } else if (pskCapable(network.security)) {
            promptNetwork = network;
            promptError = "";
        } else {
            manageRequested();
        }
    }

    function closePrompt(): void {
        promptNetwork = null;
        promptError = "";
    }

    function startConnect(network: WifiNetwork): void {
        if (requestedNetwork)
            return;
        feedback = "";
        closePrompt();
        requestedNetwork = network;
        connectionTimeout.restart();
        network.connect();
    }

    function submitPassword(secret: string): void {
        const network = promptNetwork;
        if (!network || !secret || requestedNetwork)
            return;
        feedback = "";
        closePrompt();
        requestedNetwork = network;
        connectionTimeout.restart();
        network.connectWithPsk(secret);
    }

    function finishConnection(message: string): void {
        connectionTimeout.stop();
        requestedNetwork = null;
        feedback = message;
    }

    Component.onCompleted: {
        initialized = true;
        scanOnOpen();
    }
    Component.onDestruction: stopScan()
    onVisibleChanged: {
        if (visible) {
            scanOnOpen();
        } else {
            scannedOnOpen = false;
            stopScan();
            scanResults = [];
            closePrompt();
            finishConnection("");
        }
    }
    onWifiReadyChanged: {
        if (wifiReady) {
            scanOnOpen();
        } else {
            stopScan();
            scanResults = [];
            closePrompt();
            finishConnection("");
        }
    }
    onAdapterChanged: {
        if (scanAdapter !== adapter)
            stopScan();
        scanResults = [];
        closePrompt();
        if (requestedNetwork && requestedNetwork.device !== adapter)
            finishConnection("");
    }

    Timer {
        id: scanWindow
        // Allow for the backend's 10-second scan rate limit without leaving it on.
        interval: 12000
        onTriggered: {
            // Quickshell hides unsaved networks when the scanner stops.
            panel.scanResults = panel.listedNetworks;
            panel.stopScan();
        }
    }

    Timer {
        id: connectionTimeout
        interval: 25000
        onTriggered: panel.finishConnection("Connection not confirmed. Check Wi-Fi or open nmtui.")
    }

    Connections {
        target: panel.requestedNetwork
        function onConnectedChanged(): void {
            if (panel.requestedNetwork?.connected)
                panel.finishConnection("");
        }
        function onConnectionFailed(reason: int): void {
            const network = panel.requestedNetwork;
            panel.finishConnection("");
            if (reason === ConnectionFailReason.NoSecrets && network && panel.pskCapable(network.security)) {
                panel.promptNetwork = network;
                panel.promptError = "Wrong password. Try again.";
            } else {
                panel.feedback = reason === ConnectionFailReason.NoSecrets
                    ? "Credentials required. Open nmtui to update them."
                    : "Could not connect. Try again or open nmtui.";
            }
        }
    }

    GlassColors { id: paletteGlass; theme: panel.theme }

    Detail {
        color: paletteGlass.text
        font.weight: Font.DemiBold
        text: {
            if (!panel.backendAvailable)
                return "NetworkManager unavailable";
            if (Networking.connectivity === NetworkConnectivity.Portal)
                return "Network sign-in required";
            if (Networking.connectivity === NetworkConnectivity.Limited)
                return "Limited connectivity";
            if (panel.wired || panel.wifi || Networking.connectivity === NetworkConnectivity.Full)
                return "Connected";
            if (panel.devices.some(device => device.state === ConnectionState.Connecting))
                return "Connecting…";
            return "Not connected";
        }
    }

    Detail {
        visible: panel.wired
        text: "Ethernet connected"
    }

    RowLayout {
        Layout.fillWidth: true
        visible: panel.backendAvailable
        spacing: 8

        Detail {
            text: {
                if (panel.wifi)
                    return panel.accessPoint?.name ? `Wi-Fi · ${panel.accessPoint.name}` : "Wi-Fi connected";
                if (!panel.wifiDevices.length)
                    return "No Wi-Fi adapter";
                if (!Networking.wifiHardwareEnabled)
                    return "Wi-Fi blocked by hardware";
                if (!Networking.wifiEnabled)
                    return "Wi-Fi off";
                if (!panel.adapter)
                    return "No managed Wi-Fi adapter in station mode";
                return "Wi-Fi not connected";
            }
        }

        StatusAction {
            glass: paletteGlass
            text: "Scan"
            Accessible.name: "Scan for Wi-Fi networks"
            enabled: panel.wifiReady
            onClicked: panel.startScan()
        }
    }

    SignalBars {
        strength: panel.accessPoint?.signalStrength ?? 0
        visible: strength > 0
    }

    Detail {
        visible: panel.wifiReady && (scanWindow.running || !panel.networks.length)
        text: scanWindow.running ? "Refreshing Wi-Fi networks…" : "No Wi-Fi networks found"
    }

    Separator {
        glass: paletteGlass
        visible: panel.networks.length > 0
    }

    Flickable {
        id: networkList

        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(networkRows.implicitHeight, 176)
        visible: panel.networks.length > 0
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        contentWidth: width
        contentHeight: networkRows.height
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        function showRow(row: Item): void {
            if (row.y < contentY)
                contentY = row.y;
            else if (row.y + row.height > contentY + height)
                contentY = row.y + row.height - height;
        }

        ColumnLayout {
            id: networkRows

            width: networkList.width - (implicitHeight > networkList.height ? 12 : 0)
            spacing: 6

            Repeater {
                model: ScriptModel { values: panel.networks }

                delegate: RowLayout {
                    id: networkRow

                    required property WifiNetwork modelData
                    readonly property bool connected: modelData?.connected ?? false
                    readonly property bool busy: modelData !== null && (panel.requestedNetwork === modelData || modelData.stateChanging)
                    readonly property string status: {
                        if (!modelData)
                            return "";
                        if (modelData.state === ConnectionState.Disconnecting)
                            return "Disconnecting…";
                        if (connected)
                            return "Connected";
                        if (busy)
                            return "Connecting…";
                        if (modelData.known)
                            return "Saved";
                        if (modelData.security === WifiSecurityType.Open)
                            return "Open";
                        return panel.pskCapable(modelData.security) ? "Password required" : "Setup required";
                    }
                    readonly property string details: status

                    Layout.fillWidth: true
                    visible: modelData !== null
                    spacing: 8

                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2

                        Detail {
                            color: paletteGlass.text
                            text: networkRow.modelData?.name ?? ""
                            wrapMode: Text.NoWrap
                            elide: Text.ElideRight
                        }

                        Detail {
                            text: networkRow.details
                            font.pixelSize: 12
                            wrapMode: Text.NoWrap
                            elide: Text.ElideRight
                        }
                    }

                    SignalBars {
                        strength: networkRow.modelData?.signalStrength ?? 0
                        visible: strength > 0
                    }

                    StatusAction {
                        glass: paletteGlass
                        text: networkRow.modelData && panel.canConnect(networkRow.modelData) ? "Connect" : "Set up…"
                        Accessible.name: `${text} ${networkRow.modelData?.name ?? ""}`
                        Accessible.description: networkRow.details + (text === "Set up…" ? ". Opens nmtui." : "")
                        visible: !networkRow.connected
                        enabled: !networkRow.busy && (text === "Set up…" || panel.requestedNetwork === null)
                        onActiveFocusChanged: {
                            if (activeFocus)
                                networkList.showRow(networkRow);
                        }
                        onClicked: panel.activate(networkRow.modelData)
                    }
                }
            }
        }
    }

    ColumnLayout {
        Layout.fillWidth: true
        visible: panel.promptNetwork !== null
        spacing: 6

        Detail {
            color: paletteGlass.text
            text: panel.promptNetwork ? `Password for ${panel.promptNetwork.name}` : ""
            wrapMode: Text.NoWrap
            elide: Text.ElideRight
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: 6

            TextField {
                id: passwordField

                Layout.fillWidth: true
                placeholderText: "Wi-Fi password"
                echoMode: TextInput.Password
                passwordCharacter: "•"
                selectByMouse: true
                color: paletteGlass.text
                selectionColor: paletteGlass.textSelection
                selectedTextColor: paletteGlass.text
                placeholderTextColor: paletteGlass.muted
                Accessible.name: panel.promptNetwork
                    ? `Password for ${panel.promptNetwork.name}` : "Wi-Fi password"
                onAccepted: panel.submitPassword(text)
                onActiveFocusChanged: passwordBackground.focused = activeFocus
                onVisibleChanged: {
                    text = "";
                    if (visible)
                        forceActiveFocus();
                }

                background: GlassSurface {
                    id: passwordBackground
                    glass: paletteGlass
                    material: GlassSurface.Well
                }
            }

            StatusAction {
                glass: paletteGlass
                text: "Join"
                enabled: passwordField.text.length > 0
                onClicked: panel.submitPassword(passwordField.text)
            }

            StatusAction {
                glass: paletteGlass
                text: "Cancel"
                onClicked: panel.closePrompt()
            }
        }

        Detail {
            visible: panel.promptError !== ""
            text: panel.promptError
        }
    }

    Detail {
        visible: panel.feedback !== ""
        text: panel.feedback
    }

    StatusAction {
        Layout.alignment: Qt.AlignRight
        glass: paletteGlass
        text: "Advanced setup (nmtui)"
        enabled: panel.backendAvailable
        onClicked: panel.manageRequested()
    }

    component SignalBars: Row {
        id: bars

        property real strength: 0
        readonly property int level: strength > 0 && strength <= 1 ? Math.max(1, Math.round(strength * count)) : 0
        readonly property int count: 4

        spacing: 2
        Accessible.role: Accessible.StaticText
        Accessible.name: level > 0 ? `Signal ${Math.round(strength * 100)}%` : "No signal"

        Repeater {
            model: bars.count

            delegate: Item {
                id: bar

                required property int index
                width: 3
                height: 12

                Rectangle {
                    anchors.bottom: parent.bottom
                    width: parent.width
                    height: 3 + bar.index * 3
                    radius: 1
                    color: bar.index < bars.level ? paletteGlass.muted : Qt.alpha(paletteGlass.muted, 0.3)
                }
            }
        }
    }

    component Detail: Text {
        Layout.fillWidth: true
        color: paletteGlass.muted
        textFormat: Text.PlainText
        font.pixelSize: 13
        wrapMode: Text.WrapAnywhere
    }
}
