import QtQuick
import QtQuick.Shapes

Rectangle {
    id: surface

    enum Material { Panel, Card, Recess, Pill, Well, Tooltip }

    required property GlassColors glass
    property int material: GlassSurface.Panel
    property bool highlighted: false
    property bool engaged: false
    property bool focused: false
    property bool alert: false

    readonly property bool outer: material === GlassSurface.Panel || material === GlassSurface.Tooltip
    readonly property bool control: material === GlassSurface.Pill || material === GlassSurface.Well
    readonly property color light: engaged ? glass.activeLight : highlighted ? glass.hoverLight
        : outer ? (material === GlassSurface.Tooltip ? glass.tooltipBase : glass.panelLight)
        : control ? glass.controlLight : material === GlassSurface.Recess ? glass.recessLight : glass.cardLight
    readonly property color base: engaged ? glass.activeBase : highlighted ? glass.hoverBase
        : outer ? (material === GlassSurface.Tooltip ? glass.tooltipBase : glass.panelBase)
        : control ? glass.controlBase : material === GlassSurface.Recess ? glass.recessBase : glass.cardBase

    radius: outer ? 22 : control ? height / 2 : material === GlassSurface.Recess ? 18 : 16
    gradient: Gradient {
        GradientStop { position: 0; color: surface.light }
        GradientStop {
            position: 0.48
            color: surface.material === GlassSurface.Panel ? surface.glass.panelMid : surface.base
        }
        GradientStop { position: 1; color: surface.base }
    }

    Shape {
        id: rim
        anchors.fill: parent
        visible: width > weight * 2 && height > weight * 2
        preferredRendererType: Shape.CurveRenderer
        readonly property real weight: surface.focused ? 1.5 : 1

        ShapePath {
            strokeWidth: -1
            fillRule: ShapePath.OddEvenFill
            fillGradient: LinearGradient {
                x1: 0; y1: 0
                x2: rim.width * 0.58; y2: rim.height
                GradientStop {
                    position: 0
                    color: surface.alert ? surface.glass.criticalEdge : surface.focused ? surface.glass.focus
                        : surface.outer ? surface.glass.pearl
                        : Qt.alpha(surface.glass.pearl, surface.engaged ? 0.78 : surface.control ? 0.50 : 0.59)
                }
                GradientStop {
                    position: 0.61
                    color: surface.alert ? Qt.alpha(surface.glass.criticalEdge, 0.65) : surface.focused ? surface.glass.focus
                        : surface.outer || surface.engaged || surface.highlighted ? surface.glass.pearlShade : surface.glass.quietEdge
                }
                GradientStop {
                    position: 1
                    color: surface.alert ? surface.glass.criticalEdge : surface.focused ? surface.glass.focus
                        : surface.outer ? surface.glass.pearlReturn : Qt.alpha(surface.glass.pearlReturn, surface.engaged ? 0.62 : 0.43)
                }
            }

            PathRectangle {
                width: rim.width
                height: rim.height
                topLeftRadius: surface.topLeftRadius
                topRightRadius: surface.topRightRadius
                bottomLeftRadius: surface.bottomLeftRadius
                bottomRightRadius: surface.bottomRightRadius
            }
            PathRectangle {
                x: rim.weight; y: rim.weight
                width: Math.max(0, rim.width - 2 * rim.weight)
                height: Math.max(0, rim.height - 2 * rim.weight)
                topLeftRadius: Math.max(0, surface.topLeftRadius - rim.weight)
                topRightRadius: Math.max(0, surface.topRightRadius - rim.weight)
                bottomLeftRadius: Math.max(0, surface.bottomLeftRadius - rim.weight)
                bottomRightRadius: Math.max(0, surface.bottomRightRadius - rim.weight)
            }
        }
    }
}
