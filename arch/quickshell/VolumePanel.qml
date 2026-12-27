pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import Quickshell.Services.Pipewire
import "volumecontrols" as VolumeControls
import "theme" as Theme

ColumnLayout {
    id: panel
    required property Theme.Palette theme

    required property PwNode sink

    spacing: 8

    GlassColors { id: paletteGlass; theme: panel.theme }

    AudioRow {
        node: panel.sink
        output: true
    }

    Separator { glass: paletteGlass }

    Text {
        Layout.fillWidth: true
        text: "Application playback"
        color: paletteGlass.text
        font.pixelSize: 13
        font.weight: Font.DemiBold
    }

    Text {
        Layout.fillWidth: true
        visible: !playback.visible
        text: "No active playback streams"
        color: paletteGlass.muted
        font.pixelSize: 13
    }

    Flickable {
        id: playback

        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(contentHeight, 180)
        visible: contentHeight > 0
        contentWidth: width
        contentHeight: appRows.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.VerticalFlick

        function reveal(item: Item): void {
            const top = item.mapToItem(appRows, 0, 0).y;
            if (top < contentY)
                contentY = top;
            else if (top + item.height > contentY + height)
                contentY = top + item.height - height;
        }

        ScrollBar.vertical: ScrollBar {
            id: scrollBar
            policy: playback.contentHeight > playback.height ? ScrollBar.AlwaysOn : ScrollBar.AlwaysOff
        }

        ColumnLayout {
            id: appRows

            width: playback.width - (scrollBar.visible ? scrollBar.width + 2 : 0)
            spacing: 6

            Repeater {
                model: Pipewire.nodes

                delegate: Loader {
                    id: entry

                    required property PwNode modelData

                    Layout.fillWidth: true
                    // Quickshell marks Stream/Output/Audio with its Sink flag.
                    active: !!modelData?.isStream && modelData.isSink && modelData.audio !== null
                    visible: active
                    sourceComponent: AudioRow {
                        node: entry.modelData
                        onControlsFocusedChanged: {
                            if (controlsFocused)
                                playback.reveal(entry);
                        }
                    }
                }
            }
        }
    }

    component AudioRow: ColumnLayout {
        id: row

        required property PwNode node
        property bool output: false
        readonly property PwNodeAudio audio: node?.ready ? node.audio : null
        readonly property bool muted: audio?.muted ?? false
        readonly property real percent: (audio?.volume ?? 0) * 100
        readonly property bool controlsFocused: slider.activeFocus || muteButton.activeFocus
        readonly property string label: {
            const n = row.node;
            if (row.output)
                return row.audio ? (n.description || n.nickname || n.name || "Default output")
                    : "No audio output available";

            const props = row.audio ? n.properties : {};
            const app = props["application.name"]?.trim();
            const media = props["media.name"]?.trim();
            if (app && media && app !== media)
                return `${app} · ${media}`;
            return app || media || n?.description || n?.nickname || n?.name || "Playback stream";
        }

        Layout.fillWidth: true
        spacing: 4

        PwObjectTracker {
            objects: row.node ? [row.node] : []
        }

        Text {
            Layout.fillWidth: true
            text: row.label
            textFormat: Text.PlainText
            color: row.audio ? paletteGlass.text : paletteGlass.muted
            font.pixelSize: 13
            font.weight: row.output && row.audio ? Font.DemiBold : Font.Normal
            wrapMode: row.output ? Text.Wrap : Text.NoWrap
            elide: Text.ElideRight
        }

        RowLayout {
            Layout.fillWidth: true
            visible: !row.output || row.audio !== null
            enabled: row.audio !== null
            spacing: 10

            VolumeControls.DSlider {
                id: slider

                property PwNodeAudio gestureAudio: null

                Layout.fillWidth: true
                to: 100
                stepSize: 1
                Accessible.name: row.output ? "Output volume" : `${row.label} volume`
                fillColor: row.muted ? Qt.alpha(paletteGlass.muted, 0.42) : paletteGlass.meterFill
                trackColor: paletteGlass.track
                trackSheen: paletteGlass.trackSheen
                thumbColor: row.muted ? paletteGlass.muted : paletteGlass.thumb
                focusRingColor: paletteGlass.focus

                Binding on value {
                    when: !slider.pressed
                    value: row.percent
                    restoreMode: Binding.RestoreNone
                }

                Connections {
                    target: row
                    // Cancel the gesture even if the original device returns before release.
                    function onAudioChanged(): void { slider.gestureAudio = null; }
                }

                onPressedChanged: gestureAudio = pressed ? row.audio : null
                onMoved: {
                    const audio = row.audio;
                    if (audio && (!pressed || gestureAudio === audio))
                        audio.volume = value / 100;
                }
            }

            Text {
                text: row.audio ? `${Math.round(row.percent)}%` : "—"
                color: row.audio ? paletteGlass.text : paletteGlass.muted
                font.pixelSize: 13
            }

            StatusAction {
                id: muteButton

                glass: paletteGlass
                text: row.muted ? "Unmute" : "Mute"
                Accessible.name: `${text} ${row.output ? "output" : row.label}`
                onClicked: {
                    const audio = row.audio;
                    if (audio)
                        audio.muted = !audio.muted;
                }
            }
        }
    }
}
