var Sound = (function () {
    var ctx = null;
    var volumeLevel = 1.0;
    var bellDuration = 1;

    function getCtx() {
        if (ctx && ctx.state === 'closed') {
            ctx = null;
            bellOut = null;
        }
        if (!ctx) {
            var AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            ctx = new AC();
        }
        if (ctx.state !== 'running' && ctx.resume) {
            var p = ctx.resume();
            if (p && p.catch) p.catch(function () {});
        }
        return ctx;
    }

    // Bells go through a soft limiter: it lifts the quieter waveforms and rounds off peaks, so
    // 100% is as loud as the device can play without harsh clipping.
    var LIMITER_DRIVE = 1.5;
    var bellOut = null;

    function getBellOut(c) {
        if (bellOut) return bellOut;
        var n = 1025;
        var curve = new Float32Array(n);
        for (var i = 0; i < n; i++) {
            var x = (i / (n - 1)) * 2 - 1;
            curve[i] = Math.tanh(LIMITER_DRIVE * x) / Math.tanh(LIMITER_DRIVE);
        }
        bellOut = c.createWaveShaper();
        bellOut.curve = curve;
        bellOut.connect(c.destination);
        return bellOut;
    }

    // Swallows audio errors so a sound problem can never break the timer loop.
    function safely(fn) {
        try {
            if (getCtx()) fn();
        } catch (e) {}
    }

    // Runs fn now, or as soon as a suspended output wakes up. While the browser still blocks audio
    // (no tap yet) old sounds are dropped, so they don't all ring at once on the first tap.
    var LATE_SOUND_MS = 1000;

    function whenRunning(fn) {
        safely(function () {
            if (ctx.state === 'running' || !ctx.resume) return fn();
            var askedAt = Date.now();
            var p = ctx.resume();
            if (!p || !p.then) return fn();
            p.then(function () {
                if (Math.abs(Date.now() - askedAt) < LATE_SOUND_MS) safely(fn);
            }).catch(function () {});
        });
    }

    function unlock() {
        safely(function () {
            var c = getCtx();
            var src = c.createBufferSource();
            src.buffer = c.createBuffer(1, 1, 22050);
            src.connect(c.destination);
            src.start(0);
        });
    }

    function setVolume(v) {
        v = Number(v);
        volumeLevel = isNaN(v) ? 1 : Math.max(0, Math.min(1, v / 100));
    }

    function setBellDuration(sec) {
        sec = Number(sec);
        bellDuration = isNaN(sec) ? 1 : Math.max(1, Math.min(3, sec));
    }

    function makeTone(freq, type, duration, vol, startTime) {
        var c = getCtx();
        var t = startTime || c.currentTime;
        var osc = c.createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        var g = c.createGain();
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.008);
        g.gain.setValueAtTime(vol, t + duration - 0.04);
        g.gain.linearRampToValueAtTime(0, t + duration);
        osc.connect(g);
        g.connect(getBellOut(c));
        osc.start(t);
        osc.stop(t + duration + 0.01);
    }

    // Type 1: 삐! (1000Hz square)
    function type1(dur) {
        makeTone(1000, 'square', dur, volumeLevel);
    }

    // Type 2: 뿌── (440Hz sawtooth)
    function type2(dur) {
        makeTone(440, 'sawtooth', dur, volumeLevel);
    }

    // Type 3: 삑삑! (1200Hz repeated)
    function type3Start(dur) {
        makeTone(1200, 'square', Math.min(dur, 0.25), volumeLevel);
    }
    function type3End(dur) {
        var now = getCtx().currentTime;
        var count = Math.max(1, Math.round(dur / 0.35));
        for (var i = 0; i < count; i++) {
            makeTone(1200, 'square', 0.25, volumeLevel, now + i * 0.35);
        }
    }

    // Type 4: 띵! (1047Hz + 2094Hz sine bell)
    function type4(dur) {
        var c = getCtx();
        var t = c.currentTime;
        var vol = Math.max(0.001, volumeLevel);
        var osc1 = c.createOscillator();
        osc1.type = 'sine'; osc1.frequency.value = 1047;
        var osc2 = c.createOscillator();
        osc2.type = 'sine'; osc2.frequency.value = 2094;
        var g1 = c.createGain();
        g1.gain.setValueAtTime(vol, t);
        g1.gain.exponentialRampToValueAtTime(vol * 0.3, t + dur * 0.3);
        g1.gain.exponentialRampToValueAtTime(0.001, t + dur);
        var g2 = c.createGain();
        g2.gain.setValueAtTime(vol * 0.5, t);
        g2.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.6);
        osc1.connect(g1); g1.connect(getBellOut(c));
        osc2.connect(g2); g2.connect(getBellOut(c));
        osc1.start(t); osc1.stop(t + dur + 0.1);
        osc2.start(t); osc2.stop(t + dur * 0.7);
    }

    // Type 5: 높은 삐 (1600Hz square)
    function type5(dur) {
        makeTone(1600, 'square', dur, volumeLevel);
    }

    // Type 6: 삐삐빅 (pattern)
    function type6Start(dur) {
        var t = getCtx().currentTime;
        makeTone(1200, 'square', 0.12, volumeLevel, t);
        makeTone(1400, 'square', Math.max(0.3, dur - 0.2), volumeLevel, t + 0.2);
    }
    function type6End(dur) {
        var t = getCtx().currentTime;
        var reps = Math.max(1, Math.round(dur / 0.8));
        for (var r = 0; r < reps; r++) {
            var base = t + r * 0.8;
            makeTone(1200, 'square', 0.1, volumeLevel, base);
            makeTone(1200, 'square', 0.1, volumeLevel, base + 0.15);
            makeTone(1400, 'square', 0.35, volumeLevel, base + 0.3);
        }
    }

    // Type 7: 삐빅삐빅 (alternating)
    function type7(dur) {
        var t = getCtx().currentTime;
        var count = Math.max(2, Math.round(dur / 0.2));
        for (var i = 0; i < count; i++) {
            makeTone(i % 2 === 0 ? 1000 : 1300, 'square', 0.15, volumeLevel, t + i * 0.2);
        }
    }

    var startFns = [null, type1, type2, type3Start, type4, type5, type6Start, type7];
    var endFns = [null, type1, type2, type3End, type4, type5, type6End, type7];
    var focusTimerId = null;

    function play(fns, type) {
        var fn = fns[type] || fns[1];
        if (volumeLevel <= 0) return;
        Bridge.requestAudioFocus();
        var volume = volumeLevel;
        var duration = bellDuration;
        whenRunning(function () {
            var current = volumeLevel;
            volumeLevel = volume;
            try { fn(duration); } finally { volumeLevel = current; }
        });
        clearTimeout(focusTimerId);
        focusTimerId = setTimeout(Bridge.abandonAudioFocus, bellDuration * 1000 + 1500);
    }

    function playBell(type) { play(startFns, type); }
    function playRoundStart(type) { play(startFns, type); }
    function playRoundEnd(type) { play(endFns, type); }

    // Plays a bell with unsaved settings without changing the saved ones.
    function preview(type, volumePercent, durationSec) {
        var savedVolume = volumeLevel;
        var savedDuration = bellDuration;
        setVolume(volumePercent);
        setBellDuration(durationSec);
        playBell(type);
        volumeLevel = savedVolume;
        bellDuration = savedDuration;
    }

    function playCountTick() {
        if (volumeLevel <= 0) return;
        whenRunning(function () {
            var c = getCtx();
            var now = c.currentTime;
            var osc = c.createOscillator();
            osc.type = 'square';
            osc.frequency.value = 1000;
            var g = c.createGain();
            g.gain.setValueAtTime(volumeLevel * 0.3, now);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
            osc.connect(g);
            g.connect(c.destination);
            osc.start(now);
            osc.stop(now + 0.07);
        });
    }

    // A near-silent blip every few seconds keeps the audio output awake so bells aren't clipped.
    var keepAliveId = null;

    function startKeepAlive() {
        if (keepAliveId) return;
        keepAliveId = setInterval(function () {
            whenRunning(function () {
                var c = getCtx();
                var osc = c.createOscillator();
                var g = c.createGain();
                g.gain.value = 0.001;
                osc.connect(g);
                g.connect(c.destination);
                osc.start();
                osc.stop(c.currentTime + 0.02);
            });
        }, 4000);
    }

    function stopKeepAlive() {
        if (keepAliveId) {
            clearInterval(keepAliveId);
            keepAliveId = null;
        }
    }

    return {
        unlock: unlock,
        setVolume: setVolume,
        setBellDuration: setBellDuration,
        playBell: playBell,
        playRoundStart: playRoundStart,
        playRoundEnd: playRoundEnd,
        preview: preview,
        playCountTick: playCountTick,
        startKeepAlive: startKeepAlive,
        stopKeepAlive: stopKeepAlive
    };
})();
