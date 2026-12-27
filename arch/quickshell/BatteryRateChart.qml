pragma ComponentBehavior: Bound

import QtQuick
import QtQuick.Layouts
import QtQuick.Shapes

Item {
    id: chart

    required property GlassColors glass
    required property var samples
    required property int windowMs
    required property bool available
    required property bool charging
    readonly property bool hasTrace: available && samples.length >= 2
    readonly property real ceiling: samples.reduce((peak, sample) => Math.max(peak, Math.ceil(sample.watts)), 1)
    readonly property int plotHeight: 54
    readonly property real latestAt: samples.length ? samples[samples.length - 1].at : 0
    readonly property var hourTicks: {
        if (!hasTrace)
            return [];
        const ticks = [];
        const hour = new Date(latestAt);
        hour.setMinutes(0, 0, 0);
        for (let at = hour.getTime(); at >= latestAt - windowMs; at -= 3600000)
            ticks.push(at);
        return ticks;
    }

    implicitWidth: content.implicitWidth + 20
    implicitHeight: content.implicitHeight + 20

    ColumnLayout {
        id: content
        anchors.fill: parent
        anchors.margins: 10
        spacing: 5

        RowLayout {
            Caption {
                Layout.fillWidth: true
                color: chart.glass.text
                font.weight: Font.DemiBold
                text: !chart.available ? "Recent battery power" : chart.charging ? "Recent charge rate" : "Recent draw"
            }

            Caption {
                visible: chart.hasTrace
                text: chart.windowMs >= 3600000
                    ? `${chart.windowMs / 3600000} h window` : `${chart.windowMs / 60000} min window`
            }
        }

        Caption {
            visible: !chart.hasTrace
            text: chart.available ? "Collecting samples…" : "No rate history available"
        }

        RowLayout {
            Layout.fillWidth: true
            visible: chart.hasTrace
            spacing: 6

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 3

                Item {
                    id: plotArea

                    readonly property real inset: 2

                    Layout.fillWidth: true
                    Layout.preferredHeight: chart.plotHeight
                    Layout.minimumWidth: 24

                    function timeToX(at: real): real {
                        return inset + (width - 2 * inset) * (1 - (chart.latestAt - at) / chart.windowMs);
                    }

                    Rectangle {
                        anchors { left: parent.left; right: parent.right; top: parent.top; topMargin: plotArea.inset }
                        height: 1
                        color: Qt.alpha(chart.glass.quietEdge, 0.16)
                    }

                    Rectangle {
                        anchors { left: parent.left; right: parent.right; bottom: parent.bottom; bottomMargin: plotArea.inset }
                        height: 1
                        color: chart.glass.quietEdge
                    }

                    Repeater {
                        model: chart.hourTicks

                        delegate: Rectangle {
                            required property var modelData

                            x: Math.round(plotArea.timeToX(modelData))
                            y: plotArea.inset
                            width: 1
                            height: plotArea.height - 2 * plotArea.inset
                            color: Qt.alpha(chart.glass.quietEdge, 0.35)
                        }
                    }

                    Shape {
                        id: plot
                        anchors.fill: parent
                        anchors.margins: plotArea.inset
                        preferredRendererType: Shape.CurveRenderer
                        readonly property list<point> points: {
                            if (!chart.hasTrace)
                                return [];
                            const latest = chart.samples[chart.samples.length - 1].at;
                            return chart.samples.map(sample => Qt.point(
                                width * (1 - (latest - sample.at) / chart.windowMs),
                                height * (1 - sample.watts / chart.ceiling)));
                        }

                        ShapePath {
                            strokeWidth: -1
                            fillGradient: LinearGradient {
                                x1: 0; y1: 0
                                x2: 0; y2: plot.height
                                GradientStop { position: 0; color: chart.glass.plotFill }
                                GradientStop { position: 1; color: Qt.alpha(chart.glass.plotFill, 0.06) }
                            }
                            PathPolyline {
                                path: plot.points.length ? [...plot.points, Qt.point(plot.width, plot.height),
                                    Qt.point(plot.points[0].x, plot.height)] : []
                            }
                        }

                        ShapePath {
                            strokeWidth: 1.35
                            strokeColor: chart.glass.plotLine
                            fillColor: "transparent"
                            joinStyle: ShapePath.RoundJoin
                            PathPolyline { path: plot.points }
                        }

                        Rectangle {
                            visible: chart.hasTrace
                            readonly property point latest: plot.points[plot.points.length - 1] ?? Qt.point(0, 0)
                            x: latest.x - width / 2
                            y: latest.y - height / 2
                            width: 4
                            height: 4
                            radius: 2
                            color: chart.glass.plotLine
                        }
                    }
                }

                Item {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 12

                    Repeater {
                        model: chart.hourTicks

                        delegate: Caption {
                            required property var modelData

                            x: Math.max(0, Math.min(parent.width - width, plotArea.timeToX(modelData) - width / 2))
                            text: Qt.formatDateTime(new Date(modelData), "hh:mm")
                            font.pixelSize: 10
                        }
                    }
                }
            }

            ColumnLayout {
                Layout.alignment: Qt.AlignTop
                Layout.preferredHeight: chart.plotHeight
                Caption { text: `${chart.ceiling} W` }
                Item { Layout.fillHeight: true }
                Caption { text: "0 W" }
            }
        }
    }

    component Caption: Text {
        color: chart.glass.muted
        font.pixelSize: 11
        textFormat: Text.PlainText
    }
}
