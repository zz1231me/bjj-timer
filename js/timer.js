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
    // Set when a zero-rest round start was passed over by a pause; the bell rings on resume.
    var pendingStartBell = false;
    var loopId = null;
    var listeners = {};

    // While visible the timer runs on a monotonic clock, so the device correcting its wall clock
    // mid-round can't shorten or stretch the round. While hidden (screen off, CPU may sleep) it
    // follows the wall clock, which keeps counting through sleep.
    var hasPerf = typeof performance !== 'undefined' && typeof performance.now === 'function';
    var hasDoc = typeof document !== 'undefined';
    var clockOffset = hasPerf ? Date.now() - performance.now() : 0;

    function resyncClock() {
        if (hasPerf) clockOffset = Date.now() - performance.now();
    }

    // Going hidden switches from the monotonic to the wall clock. If the wall clock was corrected
    // meanwhile, move the running period along with it so the time left stays the same.
    function onVisibilityChange() {
        var before = clockOffset;
        resyncClock();
        if (document.visibilityState === 'hidden') phaseEnd += clockOffset - before;
    }

    function clock() {
        if (!hasPerf) return Date.now();
        if (hasDoc && document.visibilityState === 'hidden') {
            resyncClock();
            return Date.now();
        }
        return performance.now() + clockOffset;
    }

    if (hasDoc) document.addEventListener('visibilitychange', onVisibilityChange);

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
        if (phase === 'round' && next === 'round') {
            // Zero rest: the next round's start bell follows right after the end bell.
            if (silent) pendingStartBell = true;
            else if (now - startAt < STALE_EVENT_MS) emit('roundStart');
        }
        phase = next;
        state = activeStateOf(next);
        totalMs = durationOf(next);
        phaseEnd = startAt + totalMs;
        endFired = false;
    }

    // Anchors every transition to the scheduled end time, so missed ticks never cause drift.
    function settle(now) {
        // The wall clock went back while hidden: never show more than a full period.
        if (phaseEnd - now > totalMs) phaseEnd = now + totalMs;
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
            var now = clock();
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
        var now = clock();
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
            if (pendingStartBell) {
                pendingStartBell = false;
                emit('roundStart');
            }
        } else {
            return;
        }
        startLoop();
        update();
    }

    function pause() {
        if (!isActive()) return;
        var now = clock();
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
        pendingStartBell = false;
        emit('update', getStatus());
    }

    function refresh() {
        if (isActive()) update();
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

    // Snapshot of a session in progress. phaseEnd is on the wall-clock scale, so a reloaded page
    // can continue it.
    function snapshot() {
        return {
            state: state,
            phase: phase,
            remainingMs: remainingMs,
            phaseEnd: phaseEnd - clock() + Date.now(),
            endFired: endFired,
            pendingStartBell: pendingStartBell
        };
    }

    function restore(s, p) {
        var allowed = [State.RUNNING, State.RESTING, State.PAUSED];
        if (!s || !p || allowed.indexOf(s.state) === -1) return false;
        if (s.phase !== 'round' && s.phase !== 'rest') return false;
        if (!isFinite(s.remainingMs) || !isFinite(s.phaseEnd)) return false;
        if (s.phase === 'rest' && Settings.getRestMs(p) <= 0) return false;
        if (s.state !== State.PAUSED && s.state !== activeStateOf(s.phase)) return false;

        stopLoop();
        preset = p;
        state = s.state;
        phase = s.phase;
        totalMs = durationOf(phase);
        remainingMs = Math.max(0, Math.min(totalMs, s.remainingMs));
        phaseEnd = s.phaseEnd - Date.now() + clock();
        endFired = !!s.endFired;
        pendingStartBell = !!s.pendingStartBell;
        if (state === State.PAUSED && remainingMs <= 0) {
            reset();
            return false;
        }
        if (isActive()) {
            // The device clock went back since the snapshot: go by the time that was left.
            if (phaseEnd - clock() > totalMs) phaseEnd = clock() + remainingMs;
            startLoop();
            update();
        } else {
            emit('update', getStatus());
        }
        return true;
    }

    return {
        State: State,
        on: on,
        configure: configure,
        start: start,
        pause: pause,
        reset: reset,
        refresh: refresh,
        getStatus: getStatus,
        getState: getState,
        snapshot: snapshot,
        restore: restore
    };
})();
