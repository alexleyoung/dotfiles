// Split track and thumb adapted from duxlabs-dev/dux-qml-common
// DCommon/Widgets/DSlider.qml and FocusRing.qml at 5ebb9d476fee16d557db1a005c957b05537b210e.
// Copyright (c) 2025-2026 Avenge Media LLC; see LICENSE (MIT).
pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Controls.Basic

Slider {
    id: slider

    required property color fillColor
    required property color trackColor
    required property color trackSheen
    required property color thumbColor
    required property color focusRingColor

    implicitHeight: 26

    background: Item {
        id: sliderTrack

        readonly property real gap: 4
        readonly property real outsideCorner: height / 2
        readonly property real insideCorner: Math.min(2, height / 2)
        readonly property real handleLeft: thumb.x + thumbFace.x - x
        readonly property real handleRight: handleLeft + thumbFace.width
        readonly property real filledStart: slider.mirrored ? handleRight + gap : 0
        readonly property real filledEnd: slider.mirrored ? width : handleLeft - gap
        readonly property real emptyStart: slider.mirrored ? 0 : handleRight + gap
        readonly property real emptyEnd: slider.mirrored ? handleLeft - gap : width

        x: slider.leftPadding
        y: slider.topPadding + (slider.availableHeight - height) / 2
        width: slider.availableWidth
        height: 12
        opacity: slider.enabled ? 1 : 0.45

        Rectangle {
            x: sliderTrack.filledStart
            width: Math.max(0, sliderTrack.filledEnd - sliderTrack.filledStart)
            height: sliderTrack.height
            topLeftRadius: slider.mirrored ? sliderTrack.insideCorner : sliderTrack.outsideCorner
            bottomLeftRadius: topLeftRadius
            topRightRadius: slider.mirrored ? sliderTrack.outsideCorner : sliderTrack.insideCorner
            bottomRightRadius: topRightRadius
            gradient: Gradient {
                GradientStop { position: 0; color: Qt.tint(slider.fillColor, Qt.alpha(slider.thumbColor, 0.26)) }
                GradientStop { position: 1; color: slider.fillColor }
            }
        }

        Rectangle {
            x: sliderTrack.emptyStart
            width: Math.max(0, sliderTrack.emptyEnd - sliderTrack.emptyStart)
            height: sliderTrack.height
            topLeftRadius: slider.mirrored ? sliderTrack.outsideCorner : sliderTrack.insideCorner
            bottomLeftRadius: topLeftRadius
            topRightRadius: slider.mirrored ? sliderTrack.insideCorner : sliderTrack.outsideCorner
            bottomRightRadius: topRightRadius
            gradient: Gradient {
                GradientStop { position: 0; color: slider.trackSheen }
                GradientStop { position: 1; color: slider.trackColor }
            }
        }
    }

    // Only the face shrinks on press; changing the handle width would change Qt's pointer mapping.
    handle: Item {
        id: thumb

        x: slider.leftPadding + slider.visualPosition * Math.max(0, slider.availableWidth - width)
        y: slider.topPadding + (slider.availableHeight - height) / 2
        implicitWidth: 4
        implicitHeight: 18
        opacity: slider.enabled ? 1 : 0.45

        Rectangle {
            id: thumbFace

            anchors.centerIn: parent
            width: slider.pressed ? 2 : thumb.width
            height: thumb.height
            radius: width / 2
            color: slider.thumbColor

            Behavior on width {
                NumberAnimation { duration: 100; easing.type: Easing.OutCubic }
            }

            Rectangle {
                anchors.fill: thumbFace
                anchors.margins: -3
                radius: thumbFace.radius + 3
                color: "transparent"
                border.width: 2
                border.color: slider.focusRingColor
                visible: slider.visualFocus
            }
        }
    }
}
