var Timer = (function () {
    var State = {
        IDLE: 'idle',
        RUNNING: 'running',
        PAUSED: 'paused',
        RESTING: 'resting'
    };

    var TICK_MS = 100;
    // After a period hits 0 the display holds at 0 for this long before the next period counts.
    var HOLD_MS = 1000;
    // Bells for transitions older than this (e.g. after the page was suspended) are skipped.
    var STALE_EVENT_MS = 3000;

    var state = State.IDLE;
    var phase = 'round';
    var preset = null;
    var totalMs = 0;
    var remainingMs = 0;
    var phaseEnd = 0;
    var endFired = false;
    var loopId = null;
    var listeners = {};

    function on(event, fn) {
        (listeners[event] = listeners[event] || []).push(fn);
    }

    function emit(event, data) {
        (listeners[event] || []).forEach(function (fn) { fn(data); });
    }

    function durationOf(p) {
        return p === 'rest' ? Settings.getRestMs(preset) : Settings.getRoundMs(preset);
    }

    function activeStateOf(p) {
        return p === 'rest' ? State.RESTING : State.RUNNING;
    }

    function isActive() {
        return state === State.RUNNING || state === State.RESTING;
    }

    function startLoop() {
        if (loopId === null) loopId = setInterval(update, TICK_MS);
    }

    function stopLoop() {
        if (loopId !== null) {
            clearInterval(loopId);
            loopId = null;
        }
    }

    function advance(startAt, now, silent) {
        var next = phase === 'round' && Settings.getRestMs(preset) > 0 ? 'rest' : 'round';
        if (phase === 'round' && next === 'round' && !silent && now - startAt < STALE_EVENT_MS) {
            emit('roundStart');
        }
        phase = next;
        state = activeStateOf(next);
        totalMs = durationOf(next);
        phaseEnd = startAt + totalMs;
        endFired = false;
    }

    // Anchors every transition to the scheduled end time, so missed ticks never cause drift.
    function settle(now) {
        var guard = 0;
        while (now >= phaseEnd && guard++ < 10000) {
            if (!endFired) {
                endFired = true;
                if (now - phaseEnd < STALE_EVENT_MS) {
                    emit(phase === 'round' ? 'restStart' : 'roundStart');
                }
            }
            var holdEnd = phaseEnd + HOLD_MS;
            if (now < holdEnd) return;
            advance(holdEnd, now, false);
        }
    }

    function update() {
        if (isActive()) {
            var now = Date.now();
            settle(now);
            remainingMs = Math.max(0, phaseEnd - now);
        }
        emit('update', getStatus());
    }

    function configure(p) {
        preset = p;
        reset();
    }

    function start() {
        if (!preset) return;
        var now = Date.now();
        if (state === State.IDLE) {
            phase = 'round';
            state = State.RUNNING;
            totalMs = durationOf('round');
            phaseEnd = now + totalMs;
            endFired = false;
            emit('roundStart');
        } else if (state === State.PAUSED) {
            state = activeStateOf(phase);
            phaseEnd = now + remainingMs;
        } else {
            return;
        }
        startLoop();
        update();
    }

    function pause() {
        if (!isActive()) return;
        var now = Date.now();
        settle(now);
        // Paused during the 0-hold: move straight to the next period so resuming works.
        if (now >= phaseEnd) advance(now, now, true);
        remainingMs = phaseEnd - now;
        state = State.PAUSED;
        stopLoop();
        emit('update', getStatus());
    }

    function reset() {
        stopLoop();
        state = State.IDLE;
        phase = 'round';
        totalMs = preset ? durationOf('round') : 0;
        remainingMs = totalMs;
        endFired = false;
        emit('update', getStatus());
    }

    function getStatus() {
        return {
            state: state,
            phase: phase,
            remainingMs: remainingMs,
            totalMs: totalMs,
            progress: totalMs > 0 ? remainingMs / totalMs : 0,
            warningSec: preset ? preset.warningSec : 0
        };
    }

    function getState() { return state; }

    return {
        State: State,
        on: on,
        configure: configure,
        start: start,
        pause: pause,
        reset: reset,
        getStatus: getStatus,
        getState: getState
    };
})();
