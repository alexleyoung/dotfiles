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
                text: `${chart.windowMs / 60000} min window`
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

            Item {
                Layout.fillWidth: true
                Layout.preferredHeight: 54
                Layout.minimumWidth: 24

                Rectangle {
                    anchors { left: parent.left; right: parent.right; top: parent.top; topMargin: 2 }
                    height: 1
                    color: Qt.alpha(chart.glass.quietEdge, 0.16)
                }

                Rectangle {
                    anchors { left: parent.left; right: parent.right; bottom: parent.bottom; bottomMargin: 2 }
                    height: 1
                    color: chart.glass.quietEdge
                }

                Shape {
                    id: plot
                    anchors.fill: parent
                    anchors.margins: 2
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

            ColumnLayout {
                Layout.fillHeight: true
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
