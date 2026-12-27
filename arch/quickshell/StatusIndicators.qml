pragma ComponentBehavior: Bound

import QtQuick
import Quickshell
import Quickshell.Bluetooth
import Quickshell.Networking
import Quickshell.Services.Pipewire
import Quickshell.Services.UPower
import "theme" as Theme

Row {
    id: root

    required property Theme.Palette theme
    property bool volumeActive: false
    property bool batteryActive: false
    property bool networkActive: false
    property bool bluetoothActive: false
    signal volumeActivated()
    signal batteryActivated()
    signal networkActivated()
    signal bluetoothActivated()

    spacing: 10

    readonly property PwNode sink: Pipewire.defaultAudioSink
    readonly property UPowerDevice battery: UPower.displayDevice
    readonly property BatteryRateHistory batteryRateHistory: BatteryRateHistory {
        direction: {
            const device = root.battery;
            if (!device?.ready || !device.isPresent || device.type !== UPowerDeviceType.Battery)
                return 0;
            return device.state === UPowerDeviceState.Charging ? 1
                : device.state === UPowerDeviceState.Discharging ? -1 : 0;
        }
        watts: Math.abs(root.battery?.changeRate ?? NaN)
    }

    PwObjectTracker {
        objects: root.sink ? [root.sink] : []
    }

    StatusSymbol {
        readonly property BluetoothAdapter adapter: Bluetooth.defaultAdapter
        readonly property int connected: (adapter?.devices.values ?? [])
            .filter(device => (device as BluetoothDevice).connected).length
        anchors.verticalCenter: parent.verticalCenter
        theme: root.theme
        actionable: true
        active: root.bluetoothActive
        onActivated: root.bluetoothActivated()
        available: adapter?.enabled ?? false
        outline: "M 4 4 L 11.5 11 L 8 14.5 V 1.5 L 11.5 5 L 4 12"
            + (!available ? " M 2 2 L 14 14" : connected > 0 ? " M 13.5 8 H 14" : "")
        description: !adapter ? "Bluetooth unavailable" : adapter.state === BluetoothAdapterState.Blocked ? "Bluetooth blocked"
            : !available ? "Bluetooth off" : connected > 0 ? `Bluetooth · ${connected} connected` : "Bluetooth on"
    }

    StatusSymbol {
        anchors.verticalCenter: parent.verticalCenter
        theme: root.theme
        readonly property PwNodeAudio audio: root.sink?.audio ?? null
        readonly property int level: Math.round((audio?.volume ?? 0) * 100)
        readonly property bool muted: audio?.muted ?? false
        actionable: true
        active: root.volumeActive
        onActivated: root.volumeActivated()
        available: (root.sink?.ready ?? false) && audio !== null
        outline: "M 1.5 6 H 4.5 L 8 3 V 13 L 4.5 10 H 1.5 Z"
            + (!available || muted ? " M 11 6.5 L 14 9.5 M 14 6.5 L 11 9.5"
                : " M 10.5 5.5 Q 13 8 10.5 10.5" + (level >= 50 ? " M 12.5 3.5 Q 17 8 12.5 12.5" : ""))
        detail: available && !muted ? `${level}%` : ""
        description: !available ? "Volume unavailable" : muted ? "Volume muted" : `Volume · ${level}%`
    }

    StatusSymbol {
        anchors.verticalCenter: parent.verticalCenter
        theme: root.theme
        readonly property bool wired: Networking.devices.values.some(device =>
            (device as NetworkDevice).connected && (device as NetworkDevice).type === DeviceType.Wired)
        readonly property bool wifi: Networking.devices.values.some(device =>
            (device as NetworkDevice).connected && (device as NetworkDevice).type === DeviceType.Wifi)
        readonly property bool connecting: Networking.devices.values.some(device =>
            (device as NetworkDevice).state === ConnectionState.Connecting)
        readonly property bool restricted: Networking.connectivity === NetworkConnectivity.Portal
            || Networking.connectivity === NetworkConnectivity.Limited

        actionable: true
        active: root.networkActive
        onActivated: root.networkActivated()
        available: wired || wifi || Networking.connectivity === NetworkConnectivity.Full
        outline: wired && !wifi ? "M 2 3.5 H 14 V 10.5 H 11 V 13 H 5 V 10.5 H 2 Z M 6 6 V 8 M 10 6 V 8"
            : "M 1 5.5 Q 8 0 15 5.5 M 3.4 8 Q 8 4.5 12.6 8 M 5.7 10.5 Q 8 8.6 10.3 10.5 M 7.8 13 H 8.2"
                + (!available && !restricted && !connecting ? " M 2 2 L 14 14" : "")
        tint: restricted ? root.theme.critical : connecting && !available ? root.theme.accent
            : available ? root.theme.text : root.theme.muted
        description: {
            if (Networking.backend === NetworkBackendType.None)
                return "Network unavailable";
            if (Networking.connectivity === NetworkConnectivity.Portal)
                return "Network sign-in required";
            if (Networking.connectivity === NetworkConnectivity.Limited)
                return "Limited connectivity";
            if (wired)
                return wifi ? "Ethernet + Wi-Fi" : "Ethernet";
            if (wifi)
                return "Wi-Fi";
            if (available)
                return "Network online";
            if (connecting)
                return "Network connecting";
            return "Network offline";
        }
    }

    StatusSymbol {
        anchors.verticalCenter: parent.verticalCenter
        theme: root.theme
        readonly property int count: Quickshell.screens.length
        outline: "M 1.5 2.5 H 14.5 V 10.5 H 1.5 Z M 8 10.5 V 13.5 M 5 13.5 H 11"
        detail: count > 1 ? `${count}` : ""
        description: count === 1 ? "1 display" : `${count} displays`
    }

    StatusSymbol {
        anchors.verticalCenter: parent.verticalCenter
        theme: root.theme
        readonly property int level: Math.round((root.battery?.percentage ?? 0) * 100)
        readonly property bool charging: root.battery?.state === UPowerDeviceState.Charging
        actionable: true
        active: root.batteryActive
        onActivated: root.batteryActivated()
        visible: (root.battery?.ready ?? false) && root.battery.isPresent && root.battery.type === UPowerDeviceType.Battery
        outline: "M 1 4.5 H 13 V 11.5 H 1 Z M 15 6.5 V 9.5"
            + (charging ? " M 7.5 5.8 L 6 8 H 8 L 6.5 10.2"
                : level > 0 ? ` M 3 8 H ${3 + 8 * Math.min(level, 100) / 100}` : "")
        detail: `${level}%`
        description: `Battery · ${level}%${charging ? " · Charging" : ""}`
    }
}
