import QtQuick
import "theme" as Theme

QtObject {
    required property Theme.Palette theme

    readonly property color text: theme.text
    readonly property color muted: theme.muted
    readonly property color accent: theme.accent
    readonly property color critical: theme.critical
    readonly property color criticalEdge: Qt.alpha(theme.critical, 0.75)
    readonly property color focus: theme.accent
    readonly property color textSelection: Qt.alpha(theme.accent, 0.55)

    // Translucent body tints: the palette supplies the hue and these alphas
    // keep the glass reading over any wallpaper.
    readonly property color panelLight: Qt.alpha(Qt.tint(theme.panel, Qt.alpha(theme.accent, 0.10)), 0.75)
    readonly property color panelMid: Qt.alpha(Qt.tint(theme.panel, Qt.alpha(theme.accent, 0.06)), 0.75)
    readonly property color panelBase: Qt.alpha(theme.panel, 0.77)
    readonly property color tooltipBase: Qt.alpha(theme.panel, 0.90)
    readonly property color cardLight: Qt.alpha(Qt.tint(theme.card, Qt.alpha(theme.accent, 0.08)), 0.24)
    readonly property color cardBase: Qt.alpha(theme.card, 0.20)
    readonly property color recessLight: Qt.alpha(Qt.tint(theme.surface, Qt.alpha(theme.accent, 0.05)), 0.19)
    readonly property color recessBase: Qt.alpha(theme.surface, 0.29)
    readonly property color controlLight: Qt.alpha(Qt.tint(theme.control, Qt.alpha(theme.accent, 0.12)), 0.33)
    readonly property color controlBase: Qt.alpha(theme.control, 0.24)
    readonly property color hoverLight: Qt.alpha(Qt.tint(theme.hover, Qt.alpha(theme.accent, 0.14)), 0.40)
    readonly property color hoverBase: Qt.alpha(theme.hover, 0.30)
    readonly property color activeLight: Qt.alpha(Qt.tint(theme.accent, Qt.alpha(theme.control, 0.45)), 0.48)
    readonly property color activeBase: Qt.alpha(Qt.tint(theme.accent, Qt.alpha(theme.control, 0.35)), 0.38)

    readonly property color pearl: Qt.alpha(theme.text, 0.87)
    readonly property color pearlShade: Qt.alpha(theme.muted, 0.45)
    readonly property color pearlReturn: Qt.alpha(theme.text, 0.61)
    readonly property color quietEdge: Qt.alpha(theme.muted, 0.22)

    readonly property color plotLine: theme.accent
    readonly property color plotFill: Qt.alpha(theme.accent, 0.47)
    readonly property color track: Qt.alpha(theme.edge, 0.55)
    readonly property color trackSheen: Qt.alpha(theme.muted, 0.28)
    readonly property color meterFill: Qt.alpha(theme.accent, 0.66)
    readonly property color thumb: theme.accentText
}
