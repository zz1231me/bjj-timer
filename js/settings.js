var Settings = (function () {
    var PRESETS_KEY = 'bjj-presets';
    var APP_KEY = 'bjj-app-settings';
    var SESSION_KEY = 'bjj-session';
    var NAME_MAX = 20;
    var TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
    var WARNING_CHOICES = [0, 3, 5, 10];
    var idSeq = 0;

    var defaultPresets = [
        { id: 'p1', name: '기본 스파링', roundMin: 5, roundSec: 0, restMin: 1, restSec: 0, warningSec: 10 },
        { id: 'p2', name: '짧은 스파링', roundMin: 4, roundSec: 0, restMin: 2, restSec: 0, warningSec: 10 },
        { id: 'p3', name: '롱 스파링', roundMin: 7, roundSec: 0, restMin: 1, restSec: 0, warningSec: 10 }
    ];

    var defaultAppSettings = {
        scheduleEnabled: false,
        scheduleStart: '18:00',
        scheduleEnd: '22:00',
        soundOn: true,
        volume: 80,
        vibrateOn: true,
        bellType: 1,
        bellDuration: 1,
        kioskMode: false
    };

    function toInt(v, def, lo, hi) {
        var n = parseInt(v, 10);
        if (isNaN(n)) n = def;
        return Math.max(lo, Math.min(hi, n));
    }

    // Presets saved by older versions may hold any value up to 60: use the closest choice.
    function nearestWarning(sec) {
        return WARNING_CHOICES.reduce(function (best, choice) {
            return Math.abs(choice - sec) <= Math.abs(best - sec) ? choice : best;
        });
    }

    function toBool(v, def) {
        return typeof v === 'boolean' ? v : def;
    }

    function generateId() {
        idSeq += 1;
        return 'p' + Date.now().toString(36) + idSeq.toString(36);
    }

    function normalizePreset(p) {
        if (!p || typeof p !== 'object') return null;
        var name = typeof p.name === 'string' ? p.name.trim() : '';
        var preset = {
            id: typeof p.id === 'string' && p.id ? p.id : generateId(),
            name: (name || '프리셋').slice(0, NAME_MAX),
            roundMin: toInt(p.roundMin, 5, 0, 99),
            roundSec: toInt(p.roundSec, 0, 0, 59),
            restMin: toInt(p.restMin, 1, 0, 99),
            restSec: toInt(p.restSec, 0, 0, 59),
            warningSec: nearestWarning(toInt(p.warningSec, 10, 0, 60))
        };
        if (preset.roundMin === 0 && preset.roundSec === 0) preset.roundSec = 30;
        return preset;
    }

    function normalizeAppSettings(s) {
        var d = defaultAppSettings;
        s = s && typeof s === 'object' ? s : {};
        return {
            scheduleEnabled: toBool(s.scheduleEnabled, d.scheduleEnabled),
            scheduleStart: TIME_RE.test(s.scheduleStart) ? s.scheduleStart : d.scheduleStart,
            scheduleEnd: TIME_RE.test(s.scheduleEnd) ? s.scheduleEnd : d.scheduleEnd,
            soundOn: toBool(s.soundOn, d.soundOn),
            volume: toInt(s.volume, d.volume, 0, 100),
            vibrateOn: toBool(s.vibrateOn, d.vibrateOn),
            bellType: toInt(s.bellType, d.bellType, 1, 7),
            bellDuration: toInt(s.bellDuration, d.bellDuration, 1, 3),
            kioskMode: toBool(s.kioskMode, d.kioskMode)
        };
    }

    function loadPresets() {
        try {
            var raw = localStorage.getItem(PRESETS_KEY);
            if (raw !== null) {
                var parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    var seen = {};
                    return parsed.map(normalizePreset).filter(Boolean).map(function (p) {
                        if (seen[p.id]) p.id = generateId();
                        seen[p.id] = true;
                        return p;
                    });
                }
            }
        } catch (e) {}
        return defaultPresets.map(function (p) { return Object.assign({}, p); });
    }

    function savePresets(presets) {
        try { localStorage.setItem(PRESETS_KEY, JSON.stringify(presets)); } catch (e) {}
    }

    function loadAppSettings() {
        try {
            var raw = localStorage.getItem(APP_KEY);
            if (raw !== null) return normalizeAppSettings(JSON.parse(raw));
        } catch (e) {}
        return normalizeAppSettings(null);
    }

    function saveAppSettings(s) {
        try { localStorage.setItem(APP_KEY, JSON.stringify(s)); } catch (e) {}
    }

    // A timer session in progress, kept so a crashed or reloaded page can pick it back up.
    function loadSession() {
        try {
            var raw = localStorage.getItem(SESSION_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function saveSession(s) {
        try { localStorage.setItem(SESSION_KEY, JSON.stringify(s)); } catch (e) {}
    }

    function clearSession() {
        try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
    }

    function getRoundMs(preset) {
        return (preset.roundMin * 60 + preset.roundSec) * 1000;
    }

    function getRestMs(preset) {
        return (preset.restMin * 60 + preset.restSec) * 1000;
    }

    return {
        NAME_MAX: NAME_MAX,
        loadPresets: loadPresets,
        savePresets: savePresets,
        loadAppSettings: loadAppSettings,
        saveAppSettings: saveAppSettings,
        normalizePreset: normalizePreset,
        normalizeAppSettings: normalizeAppSettings,
        loadSession: loadSession,
        saveSession: saveSession,
        clearSession: clearSession,
        generateId: generateId,
        getRoundMs: getRoundMs,
        getRestMs: getRestMs
    };
})();
