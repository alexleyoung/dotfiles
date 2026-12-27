pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import Quickshell.Bluetooth
import Quickshell.Io
import "theme" as Theme

ColumnLayout {
    id: panel
    required property Theme.Palette theme

    signal pairingRequested()

    readonly property BluetoothAdapter adapter: Bluetooth.defaultAdapter
    readonly property int adapterState: adapter?.state ?? BluetoothAdapterState.Disabled
    readonly property bool powered: adapterState === BluetoothAdapterState.Enabled
    readonly property bool canTogglePower: adapter !== null
        && (powered || adapterState === BluetoothAdapterState.Disabled)
    readonly property list<BluetoothDevice> allDevices: adapter?.devices.values ?? []
    readonly property list<BluetoothDevice> devices: allDevices
        .filter(device => device.paired || device.connected)
    readonly property list<BluetoothDevice> unpaired: showUnpaired && powered ? allDevices
        .filter(device => !device.paired && !device.connected && !device.blocked)
        .sort((a, b) => {
            const aName = friendlyName(a);
            const bName = friendlyName(b);
            if (!aName !== !bName)
                return aName ? -1 : 1;
            return aName.localeCompare(bName) || a.address.localeCompare(b.address);
        }) : []
    readonly property int unpairedLimit: 24
    readonly property bool pairingBusy: pairPath !== "" || allDevices.some(device => device.pairing)
    readonly property BluetoothDevice pairingDevice: pairPath
        ? allDevices.find(device => device.dbusPath === pairPath) ?? null : null

    property bool showUnpaired: false
    property bool scanRequested: false
    property bool scanReady: false
    property bool scanFailed: false
    property string pairPath: ""
    property string pairStatus: ""
    property bool pairFailed: false

    spacing: 8

    // BlueZ aliases a device to its dashed address until it reports a name.
    function friendlyName(device: BluetoothDevice): string {
        if (!device)
            return "";
        const reported = device.deviceName?.trim();
        if (reported)
            return reported;
        const alias = device.name?.trim();
        return alias && alias !== device.address?.split(":").join("-") ? alias : "";
    }

    function startScan(): void {
        if (!visible || !powered || scanRequested || discovery.running)
            return;
        showUnpaired = true;
        scanReady = false;
        scanFailed = false;
        scanRequested = true;
        discovery.running = true;
    }

    function stopScan(): void {
        scanRequested = false;
        discovery.running = false;
    }

    function resetDiscovery(): void {
        stopScan();
        showUnpaired = false;
        scanFailed = false;
    }

    function canPair(device: BluetoothDevice): bool {
        return visible && powered && !pairingBusy && device && device.adapter === adapter
            && !device.paired && !device.connected && !device.blocked
            && device.state === BluetoothDeviceState.Disconnected;
    }

    function requestPair(device: BluetoothDevice): void {
        if (!canPair(device))
            return;
        pairStatus = "Pairing…";
        pairFailed = false;
        pairPath = device.dbusPath;
        device.pair();
    }

    function cancelPair(): void {
        if (pairingDevice?.pairing)
            pairingDevice.cancelPair();
    }

    function clearPairStatus(): void {
        pairPath = "";
        pairStatus = "";
        pairFailed = false;
    }

    onVisibleChanged: visible ? startScan() : resetDiscovery()
    Component.onCompleted: startScan()
    Component.onDestruction: resetDiscovery()
    onPoweredChanged: {
        if (powered) {
            startScan();
        } else {
            resetDiscovery();
            clearPairStatus();
        }
    }
    onAdapterChanged: {
        resetDiscovery();
        clearPairStatus();
        startScan();
    }

    GlassColors { id: paletteGlass; theme: panel.theme }

    // Quickshell exposes the shared Discovering flag, not a menu-owned session.
    // A separate D-Bus connection lets BlueZ release only our session on exit.
    Process {
        id: discovery

        command: ["/usr/bin/python3", "-I", "-c", `
import ctypes as c
import sys
import time

sd = c.CDLL("libsystemd.so.0")
bus = c.c_void_p()
sd.sd_bus_open_system.argtypes = [c.POINTER(c.c_void_p)]
sd.sd_bus_call_method.argtypes = [c.c_void_p, c.c_char_p, c.c_char_p,
    c.c_char_p, c.c_char_p, c.c_void_p, c.c_void_p, c.c_char_p]
if sd.sd_bus_open_system(c.byref(bus)) < 0 or sd.sd_bus_call_method(
    bus, b"org.bluez", sys.argv[1].encode(), b"org.bluez.Adapter1",
    b"StartDiscovery", None, None, None) < 0:
    sys.exit(1)
print("ready", flush=True)
while True:
    time.sleep(3600)
`, panel.adapter?.dbusPath ?? ""]

        stdout: SplitParser {
            onRead: line => {
                if (panel.scanRequested && line === "ready")
                    panel.scanReady = true;
            }
        }
        onExited: (exitCode, exitStatus) => {
            if (panel.scanRequested) {
                panel.scanFailed = exitCode !== 0 || Number(exitStatus) !== 0 || !panel.scanReady;
                panel.scanRequested = false;
            }
        }
        onRunningChanged: {
            if (!running && panel.scanRequested) {
                panel.scanFailed = true;
                panel.scanRequested = false;
            }
        }
    }

    // pair() has no QML reply. Allow Paired to arrive just after Pairing clears.
    Timer {
        interval: 500
        running: panel.pairPath !== "" && !panel.pairingDevice?.pairing
        onTriggered: {
            const device = panel.pairingDevice;
            panel.pairFailed = !device?.paired;
            panel.pairStatus = !device ? "Device is no longer available. Scan again."
                : device.paired ? "Device paired."
                : "Pairing did not complete. Check pairing mode or try bluetoothctl.";
            panel.pairPath = "";
        }
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: 8

        Text {
            Layout.fillWidth: true
            text: {
                if (!panel.adapter)
                    return "Bluetooth unavailable";
                switch (panel.adapterState) {
                case BluetoothAdapterState.Enabled: return "Bluetooth on";
                case BluetoothAdapterState.Enabling: return "Turning on…";
                case BluetoothAdapterState.Disabling: return "Turning off…";
                case BluetoothAdapterState.Blocked: return "Bluetooth blocked";
                default: return "Bluetooth off";
                }
            }
            color: paletteGlass.text
            font.pixelSize: 13
            font.weight: Font.DemiBold
            wrapMode: Text.Wrap
        }

        StatusAction {
            glass: paletteGlass
            visible: panel.adapter !== null
            enabled: panel.canTogglePower
            text: panel.powered || panel.adapterState === BluetoothAdapterState.Disabling ? "Turn off" : "Turn on"
            onClicked: {
                if (panel.canTogglePower)
                    panel.adapter.enabled = !panel.powered;
            }
        }
    }

    Detail {
        visible: panel.powered && panel.devices.length === 0
        text: "No paired or connected devices"
    }

    DeviceList {
        entries: panel.devices
        heightLimit: 168
    }

    Separator {
        glass: paletteGlass
        visible: panel.powered
    }

    RowLayout {
        Layout.fillWidth: true
        visible: panel.powered
        spacing: 8

        Detail {
            text: "Find new devices"
            color: paletteGlass.text
            font.weight: Font.DemiBold
        }

        StatusAction {
            glass: paletteGlass
            enabled: panel.powered && (panel.scanRequested || !discovery.running)
            text: panel.scanRequested ? "Stop scan" : "Scan"
            onClicked: {
                if (panel.scanRequested)
                    panel.stopScan();
                else
                    panel.startScan();
            }
        }
    }

    Detail {
        visible: panel.powered
        color: panel.scanFailed ? paletteGlass.critical : paletteGlass.muted
        text: {
            if (panel.scanFailed)
                return "Could not start scanning. Try again or open bluetoothctl.";
            if (panel.scanRequested)
                return panel.scanReady ? "Scanning…" : "Starting scan…";
            if (panel.unpaired.length === 0)
                return "No unpaired devices found.";
            if (panel.unpaired.length > panel.unpairedLimit)
                return `Showing ${panel.unpairedLimit} of ${panel.unpaired.length} unpaired devices.`;
            return "Scan stopped. Select a device to pair.";
        }
        Accessible.role: Accessible.StatusBar
    }

    DeviceList {
        entries: panel.unpaired.slice(0, panel.unpairedLimit)
        heightLimit: 144
        forPairing: true
    }

    RowLayout {
        Layout.fillWidth: true
        visible: panel.powered && (panel.pairStatus !== "" || panel.pairingBusy)
        spacing: 8

        Detail {
            text: panel.pairStatus || "Pairing in progress…"
            color: panel.pairFailed ? paletteGlass.critical : paletteGlass.muted
            Accessible.role: Accessible.StatusBar
        }

        StatusAction {
            Layout.alignment: Qt.AlignRight
            glass: paletteGlass
            visible: panel.pairingDevice !== null
            text: "Cancel"
            Accessible.name: "Cancel pairing"
            onClicked: panel.cancelPair()
        }
    }

    Separator { glass: paletteGlass }

    RowLayout {
        Layout.fillWidth: true
        spacing: 8

        Detail {
            text: "PINs, passkeys, and advanced settings"
            visible: panel.adapter !== null
        }

        StatusAction {
            Layout.alignment: Qt.AlignRight
            glass: paletteGlass
            text: "Open bluetoothctl"
            enabled: panel.adapter !== null
            onClicked: panel.pairingRequested()
        }
    }

    component Detail: Text {
        Layout.fillWidth: true
        color: paletteGlass.muted
        font.pixelSize: 13
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
    }

    component DeviceList: ScrollView {
        id: deviceList

        required property list<BluetoothDevice> entries
        required property int heightLimit
        property bool forPairing: false
        readonly property var viewport: deviceList.contentItem

        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(deviceRows.implicitHeight, heightLimit)
        visible: entries.length > 0
        clip: true
        contentWidth: availableWidth
        rightPadding: deviceRows.implicitHeight > height ? 12 : 0
        ScrollBar.horizontal.policy: ScrollBar.AlwaysOff

        ColumnLayout {
            id: deviceRows

            width: deviceList.availableWidth
            spacing: 6

            Repeater {
                model: deviceList.entries

                delegate: RowLayout {
                    id: deviceRow

                    required property BluetoothDevice modelData
                    readonly property bool busy: modelData.pairing
                        || modelData.state === BluetoothDeviceState.Connecting
                        || modelData.state === BluetoothDeviceState.Disconnecting
                    readonly property bool canConnect: panel.powered && !busy
                        && (modelData.connected || (modelData.paired && !modelData.blocked))
                    readonly property string label: panel.friendlyName(modelData) || "Unknown device"

                    Layout.fillWidth: true
                    spacing: 8

                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2

                        Text {
                            Layout.fillWidth: true
                            text: deviceRow.label
                            textFormat: Text.PlainText
                            color: paletteGlass.text
                            font.pixelSize: 13
                            elide: Text.ElideRight
                        }

                        Text {
                            Layout.fillWidth: true
                            text: {
                                const device = deviceRow.modelData;
                                if (device.pairing)
                                    return "Pairing…";
                                if (deviceList.forPairing)
                                    return device.address;
                                switch (device.state) {
                                case BluetoothDeviceState.Connecting: return "Connecting…";
                                case BluetoothDeviceState.Disconnecting: return "Disconnecting…";
                                }
                                return device.connected ? "Connected" : device.blocked ? "Blocked" : "Paired";
                            }
                            textFormat: Text.PlainText
                            color: paletteGlass.muted
                            font.pixelSize: 12
                            elide: Text.ElideRight
                        }
                    }

                    StatusAction {
                        glass: paletteGlass
                        text: deviceList.forPairing ? "Pair" : deviceRow.modelData.connected ? "Disconnect" : "Connect"
                        Accessible.name: `${text} ${deviceRow.label}`
                        Accessible.description: deviceList.forPairing ? deviceRow.modelData.address : ""
                        enabled: deviceList.forPairing ? panel.canPair(deviceRow.modelData) : deviceRow.canConnect
                        onActiveFocusChanged: {
                            if (!activeFocus || !deviceList.viewport)
                                return;
                            if (deviceRow.y < deviceList.viewport.contentY)
                                deviceList.viewport.contentY = deviceRow.y;
                            else if (deviceRow.y + deviceRow.height > deviceList.viewport.contentY + deviceList.viewport.height)
                                deviceList.viewport.contentY = deviceRow.y + deviceRow.height - deviceList.viewport.height;
                        }
                        onClicked: {
                            if (deviceList.forPairing)
                                panel.requestPair(deviceRow.modelData);
                            else if (deviceRow.canConnect)
                                deviceRow.modelData.connected = !deviceRow.modelData.connected;
                        }
                    }
                }
            }
        }
    }
}
