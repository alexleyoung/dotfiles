import QtQuick

Timer {
    id: history

    required property int direction
    required property real watts
    readonly property int windowMs: 3 * 60 * 60 * 1000
    readonly property var samples: buffer.samples

    interval: 30000
    repeat: true
    triggeredOnStart: true
    running: direction !== 0 && Number.isFinite(watts) && watts > 0

    onDirectionChanged: buffer.samples = []
    onRunningChanged: {
        if (!running)
            buffer.samples = [];
    }
    onTriggered: {
        const now = Date.now();
        const last = samples[samples.length - 1];
        // A suspend or clock adjustment can leave a gap even while the timer is running.
        const recent = last && now > last.at && now - last.at <= 2 * interval
            ? samples.filter(sample => now - sample.at <= windowMs) : [];
        buffer.samples = recent.concat({ at: now, watts }).slice(-1 - Math.floor(windowMs / interval));
    }

    property QtObject storage: QtObject {
        id: buffer
        property var samples: []
    }
}
