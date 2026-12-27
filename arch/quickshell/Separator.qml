pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts

Rectangle {
    id: rule

    required property GlassColors glass

    implicitHeight: 1
    Layout.fillWidth: true
    color: Qt.alpha(glass.rim, 0.6)
}
