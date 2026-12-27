pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts
import Quickshell.Services.UPower
import "theme" as Theme

ColumnLayout {
    id: panel
    required property Theme.Palette theme

    required property UPowerDevice device
    required property BatteryRateHistory rateHistory
    readonly property bool present: !!device?.ready && device.isPresent && device.type === UPowerDeviceType.Battery
    readonly property int batteryState: present ? device.state : UPowerDeviceState.Unknown
    readonly property bool charging: batteryState === UPowerDeviceState.Charging
    readonly property bool discharging: batteryState === UPowerDeviceState.Discharging
    readonly property real rate: present ? Math.abs(device.changeRate) : NaN
    readonly property real seconds: charging ? device.timeToFull : discharging ? device.timeToEmpty : 0

    spacing: 6

    GlassColors { id: paletteGlass; theme: panel.theme }

    function describeState(): string {
        switch (batteryState) {
        case UPowerDeviceState.Charging: return "Charging";
        case UPowerDeviceState.Discharging: return "Discharging";
        case UPowerDeviceState.FullyCharged: return "Fully charged";
        case UPowerDeviceState.Empty: return "Empty";
        case UPowerDeviceState.PendingCharge: return "Waiting to charge";
        case UPowerDeviceState.PendingDischarge: return "Waiting to discharge";
        default: return present ? "Unknown state" : "Battery unavailable";
        }
    }

    function describeEstimate(): string {
        if (!Number.isFinite(seconds) || seconds <= 0)
            return charging || discharging || batteryState === UPowerDeviceState.PendingCharge
                || batteryState === UPowerDeviceState.PendingDischarge ? "No estimate yet" : "No estimate available";

        const minutes = Math.ceil(seconds / 60);
        const hours = Math.floor(minutes / 60);
        const duration = hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
        return charging ? `About ${duration} until full` : `About ${duration} remaining`;
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: 8

        Text {
            readonly property real fraction: panel.present ? panel.device.percentage : NaN
            visible: panel.present
            text: Number.isFinite(fraction) && fraction >= 0 && fraction <= 1 ? `${Math.round(fraction * 100)}%` : "—"
            color: paletteGlass.text
            font.pixelSize: 25
            font.weight: Font.DemiBold
        }

        Detail {
            text: panel.describeState()
        }
    }

    Detail {
        visible: panel.present
        text: {
            if ((!panel.charging && !panel.discharging) || !Number.isFinite(panel.rate) || panel.rate <= 0)
                return "Battery rate unavailable";
            const watts = panel.rate.toFixed(2);
            return panel.charging ? `Charge rate · ${watts} W` : `Battery draw · ${watts} W`;
        }
    }

    Detail {
        visible: panel.present
        text: panel.describeEstimate()
    }

    Separator {
        glass: paletteGlass
        visible: panel.present
    }

    BatteryRateChart {
        Layout.fillWidth: true
        visible: panel.present
        glass: paletteGlass
        samples: panel.rateHistory.samples
        windowMs: panel.rateHistory.windowMs
        available: panel.rateHistory.running
        charging: panel.charging
    }

    component Detail: Text {
        Layout.fillWidth: true
        textFormat: Text.PlainText
        color: paletteGlass.muted
        font.pixelSize: 13
        wrapMode: Text.Wrap
    }
}
