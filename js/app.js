(function () {
    var APP_VERSION = '1.3.0';
    var CONFIRM_MS = 2500;
    // Taps this soon after a screen change are ignored, so a double tap can't hit the next screen.
    var GHOST_TAP_MS = 350;
    // Start/stop and reset/home each ignore a second tap this soon (double tap = one action).
    var CONTROL_DEBOUNCE_MS = 450;
    // A saved session older than this was closed on purpose, not lost to a crash or reload.
    var SESSION_RESTORE_MS = 2 * 60 * 1000;
    var SESSION_SAVE_EVERY_MS = 10 * 1000;
    var $ = function (id) { return document.getElementById(id); };
    var S = Timer.State;

    var presets = Settings.loadPresets();
    var appSettings = Settings.loadAppSettings();
    var currentScreen = 'dashboard';
    var editingPresetId = null;
    var lastTickSec = -1;
    var lastScreenOnState = null;
    var lastScheduleActive = false;

    var screens = {
        dashboard: $('screen-dashboard'),
        timer: $('screen-timer'),
        presetEdit: $('screen-preset-edit'),
        settings: $('screen-settings')
    };

    var els = {
        dashDate: $('dash-date'),
        dashTime: $('dash-time'),
        scheduleBadge: $('schedule-badge'),
        scheduleText: $('schedule-text'),
        presetList: $('preset-list'),
        presetEmpty: $('preset-empty'),
        btnAddPreset: $('btn-add-preset'),
        btnAppSettings: $('btn-app-settings'),
        countdown: $('countdown'),
        cdMinNum: $('cd-min-num'),
        cdSecLine: $('cd-sec-line'),
        timerBarFill: $('timer-bar-fill'),
        timerBarTopFill: $('timer-bar-top-fill'),
        timerBarElapsed: $('timer-bar-elapsed'),
        timerBarTotal: $('timer-bar-total'),
        btnReset: $('btn-reset'),
        btnStart: $('btn-start'),
        presetEditTitle: $('preset-edit-title'),
        peName: $('pe-name'),
        peRoundDisplay: $('pe-round-display'),
        peRestDisplay: $('pe-rest-display'),
        peWarningDisplay: $('pe-warning-display'),
        btnDeletePreset: $('btn-delete-preset'),
        btnSavePreset: $('btn-save-preset'),
        asEnabled: $('as-enabled'),
        asStart: $('as-start'),
        asEnd: $('as-end'),
        asSound: $('as-sound'),
        asVolume: $('as-volume'),
        asVolumeVal: $('as-volume-val'),
        asVibrate: $('as-vibrate'),
        kioskSection: $('kiosk-section'),
        asKiosk: $('as-kiosk'),
        btnTestSound: $('btn-test-sound'),
        btnSaveAppSettings: $('btn-save-app-settings'),
        appVersion: $('app-version'),
        toast: $('toast')
    };

    function pad2(n) { return (n < 10 ? '0' : '') + n; }

    function formatClock(totalSec) {
        return Math.floor(totalSec / 60) + ':' + pad2(totalSec % 60);
    }

    // ── Toast ──
    var toastTimer = null;
    function showToast(msg) {
        els.toast.textContent = msg;
        els.toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, 2200);
    }

    // ── Navigation ──
    // Sub-screens are pushed onto browser history so the browser / Android back button works.
    var lastScreenChangeAt = 0;

    function setScreen(name) {
        var prev = currentScreen;
        if (prev === name) return;
        if (prev === 'settings') applySoundSettings();
        if (prev === 'timer') {
            Sound.stopKeepAlive();
            Settings.clearSession();
        }
        Object.keys(screens).forEach(function (k) {
            screens[k].classList.toggle('active', k === name);
        });
        currentScreen = name;
        lastScreenChangeAt = Date.now();
        if (name === 'timer') Sound.startKeepAlive();
        updateKeepScreenOn();
    }

    function navigate(name) {
        if (name === currentScreen) return;
        if (name === 'dashboard') {
            // Switch now; the popstate that history.back() fires later is then a no-op.
            setScreen('dashboard');
            history.back();
            return;
        }
        history.pushState({ screen: name }, '');
        setScreen(name);
    }

    document.addEventListener('click', function (e) {
        if (Date.now() - lastScreenChangeAt < GHOST_TAP_MS) {
            e.preventDefault();
            e.stopPropagation();
        }
    }, true);

    window.addEventListener('popstate', function (e) {
        var target = (e.state && e.state.screen) || 'dashboard';
        if (currentScreen === 'timer' && target !== 'timer' && Timer.getState() !== S.IDLE) {
            history.pushState({ screen: 'timer' }, '');
            showToast('리셋한 뒤 나갈 수 있어요');
            return;
        }
        if (currentScreen === 'dashboard' && target !== 'dashboard') {
            // Forward navigation into a stale sub-screen: stay on the dashboard.
            history.back();
            return;
        }
        setScreen(target);
    });

    // ── Schedule / Screen ──
    function toMinutes(hhmm) {
        var p = hhmm.split(':');
        return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
    }

    function isAllDaySchedule() {
        return appSettings.scheduleStart === appSettings.scheduleEnd;
    }

    function isScheduleActive() {
        if (!appSettings.scheduleEnabled) return false;
        if (isAllDaySchedule()) return true;
        var now = new Date();
        var cur = now.getHours() * 60 + now.getMinutes();
        var sm = toMinutes(appSettings.scheduleStart);
        var em = toMinutes(appSettings.scheduleEnd);
        return sm < em ? (cur >= sm && cur < em) : (cur >= sm || cur < em);
    }

    function updateKeepScreenOn() {
        var timerOn = currentScreen === 'timer';
        var scheduleNow = isScheduleActive();
        var shouldBeOn = timerOn || scheduleNow;

        if (lastScheduleActive && !scheduleNow && !timerOn) Bridge.screenOff();
        lastScheduleActive = scheduleNow;

        if (shouldBeOn !== lastScreenOnState) {
            lastScreenOnState = shouldBeOn;
            Bridge.keepScreenOn(shouldBeOn);
        }
    }

    // ── Clock ──
    var DAYS = ['일', '월', '화', '수', '목', '금', '토'];

    function updateClock() {
        var now = new Date();
        els.dashDate.textContent =
            now.getFullYear() + '.' + pad2(now.getMonth() + 1) + '.' + pad2(now.getDate()) +
            ' ' + DAYS[now.getDay()] + '요일';
        els.dashTime.textContent =
            pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds());

        if (appSettings.scheduleEnabled) {
            els.scheduleBadge.classList.remove('hidden');
            els.scheduleText.textContent = isAllDaySchedule()
                ? '24시간 운영중'
                : appSettings.scheduleStart + ' ~ ' + appSettings.scheduleEnd +
                    (isScheduleActive() ? '  운영중' : '  대기중');
        } else {
            els.scheduleBadge.classList.add('hidden');
        }

        updateKeepScreenOn();
        if (currentScreen === 'timer' && Date.now() - lastSessionSaveAt >= SESSION_SAVE_EVERY_MS) {
            saveSession();
        }
    }

    // Aligned to the start of each second so the clock never skips a digit.
    function scheduleClock() {
        updateClock();
        setTimeout(scheduleClock, 1000 - (Date.now() % 1000) + 15);
    }

    // ── Presets ──
    function formatTagTime(ms) {
        var sec = Math.round(ms / 1000);
        var m = Math.floor(sec / 60);
        var s = sec % 60;
        if (m > 0 && s > 0) return m + 'm ' + s + 's';
        if (m > 0) return m + 'm';
        return s + 's';
    }

    function renderPresets() {
        els.presetList.innerHTML = '';
        els.presetEmpty.classList.toggle('hidden', presets.length > 0);
        presets.forEach(function (p) {
            var card = document.createElement('div');
            card.className = 'preset-card';
            card.setAttribute('role', 'button');
            card.tabIndex = 0;

            var accent = document.createElement('div');
            accent.className = 'preset-accent';

            var info = document.createElement('div');
            info.className = 'preset-info';

            var nm = document.createElement('div');
            nm.className = 'preset-name';
            nm.textContent = p.name;

            var times = document.createElement('div');
            times.className = 'preset-times';

            var roundLabel = document.createElement('span');
            roundLabel.className = 'preset-time preset-time-round';
            roundLabel.textContent = formatTagTime(Settings.getRoundMs(p));
            var sep = document.createElement('span');
            sep.className = 'preset-time-sep';
            sep.textContent = '/';
            var restLabel = document.createElement('span');
            restLabel.className = 'preset-time preset-time-rest';
            restLabel.textContent = formatTagTime(Settings.getRestMs(p));

            times.appendChild(roundLabel);
            times.appendChild(sep);
            times.appendChild(restLabel);
            info.appendChild(nm);
            info.appendChild(times);

            var editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'preset-edit-btn';
            editBtn.setAttribute('aria-label', p.name + ' 편집');
            editBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>';
            editBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                openPresetEdit(p);
            });

            card.appendChild(accent);
            card.appendChild(info);
            card.appendChild(editBtn);
            card.addEventListener('click', function () { startTimer(p); });
            card.addEventListener('keydown', function (e) {
                if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault();
                    startTimer(p);
                }
            });
            els.presetList.appendChild(card);
        });
    }

    // ── Timer ──
    var view = {};

    function setText(el, key, value) {
        if (view[key] !== value) {
            view[key] = value;
            el.textContent = value;
        }
    }

    function startTimer(preset) {
        Sound.unlock();
        lastTickSec = -1;
        timerPreset = preset;
        Timer.configure(preset);
        navigate('timer');
    }

    // ── Session recovery ──
    var timerPreset = null;
    var lastSessionSaveAt = 0;

    function saveSession() {
        lastSessionSaveAt = Date.now();
        if (currentScreen !== 'timer' || !timerPreset || Timer.getState() === S.IDLE) {
            Settings.clearSession();
            return;
        }
        var snap = Timer.snapshot();
        snap.preset = timerPreset;
        snap.savedAt = Date.now();
        Settings.saveSession(snap);
    }

    // After a crash or reload in the middle of a class, continue the running timer.
    function restoreSession() {
        var snap = Settings.loadSession();
        Settings.clearSession();
        if (!snap || !(Date.now() - snap.savedAt < SESSION_RESTORE_MS)) return;
        var preset = Settings.normalizePreset(snap.preset);
        if (!preset || !Timer.restore(snap, preset)) return;
        timerPreset = preset;
        lastTickSec = Math.ceil(Timer.getStatus().remainingMs / 1000);
        history.pushState({ screen: 'timer' }, '');
        setScreen('timer');
        saveSession();
        showToast('진행 중이던 타이머를 이어서 표시합니다');
    }

    function updateTimerDisplay(status) {
        var sec = Math.ceil(status.remainingMs / 1000);
        var active = status.state === S.RUNNING || status.state === S.RESTING;
        var m = Math.floor(sec / 60);
        var twoLine = m > 0;

        setText(els.cdMinNum, 'min', twoLine ? String(m) : '');
        setText(els.cdSecLine, 'sec', twoLine ? pad2(sec % 60) : String(sec));
        var cdClass = twoLine
            ? (m >= 10 ? 'two-line wide-min' : 'two-line')
            : (sec <= 9 ? 'single-digit' : '');
        if (view.cdClass !== cdClass) {
            view.cdClass = cdClass;
            els.countdown.className = cdClass;
        }

        var stateName = status.state;
        if (status.state === S.RUNNING && status.warningSec > 0 && sec <= status.warningSec) {
            stateName = 'warning';
        }
        if (view.state !== stateName) {
            view.state = stateName;
            screens.timer.dataset.state = stateName;
        }
        if (view.phase !== status.phase) {
            view.phase = status.phase;
            screens.timer.dataset.phase = status.phase;
        }

        var progress = Math.max(0, Math.min(1, status.progress));
        var progressKey = Math.round(progress * 2000);
        if (view.progress !== progressKey) {
            view.progress = progressKey;
            var t = 'scaleX(' + progress.toFixed(4) + ')';
            els.timerBarFill.style.transform = t;
            els.timerBarTopFill.style.transform = t;
        }
        setText(els.timerBarElapsed, 'elapsed', formatClock(Math.floor((status.totalMs - status.remainingMs) / 1000)));
        setText(els.timerBarTotal, 'total', formatClock(Math.round(status.totalMs / 1000)));

        // Final-10-second ticks; skipped on a period's first second so they don't clash with the bell.
        var totalSec = Math.ceil(status.totalMs / 1000);
        if (active && sec >= 1 && sec <= 10 && sec < totalSec && sec !== lastTickSec) {
            lastTickSec = sec;
            if (appSettings.soundOn) Sound.playCountTick();
            if (appSettings.vibrateOn) Bridge.vibrate(30);
        }

        setText(els.btnStart, 'start',
            status.state === S.IDLE ? '시작' : status.state === S.PAUSED ? '계속' : '정지');
        setText(els.btnReset, 'reset', status.state === S.IDLE ? '홈' : '리셋');
    }

    Timer.on('update', updateTimerDisplay);

    Timer.on('roundStart', function () {
        lastTickSec = -1;
        if (appSettings.soundOn) Sound.playRoundStart(appSettings.bellType);
        if (appSettings.vibrateOn) Bridge.vibrate(300);
    });

    Timer.on('restStart', function () {
        lastTickSec = -1;
        if (appSettings.soundOn) Sound.playRoundEnd(appSettings.bellType);
        if (appSettings.vibrateOn) Bridge.vibrate([200, 100, 200]);
    });

    function debounced(fn) {
        var lastAt = 0;
        return function () {
            var now = Date.now();
            if (now - lastAt < CONTROL_DEBOUNCE_MS) return;
            lastAt = now;
            fn();
        };
    }

    els.btnStart.addEventListener('click', debounced(function () {
        Sound.unlock();
        var s = Timer.getState();
        if (s === S.RUNNING || s === S.RESTING) Timer.pause();
        else Timer.start();
        saveSession();
    }));

    els.btnReset.addEventListener('click', debounced(function () {
        if (Timer.getState() === S.IDLE) {
            navigate('dashboard');
            return;
        }
        lastTickSec = -1;
        Timer.reset();
        saveSession();
    }));

    // ── Preset Edit ──
    var editRoundSec = 300;
    var editRestSec = 60;
    var editWarningSec = 10;
    var deleteArmed = false;
    var deleteArmTimer = null;

    function updateTimeDisplays() {
        els.peRoundDisplay.textContent = formatClock(editRoundSec);
        els.peRestDisplay.textContent = formatClock(editRestSec);
        els.peWarningDisplay.textContent = editWarningSec + '초';
    }

    function disarmDelete() {
        deleteArmed = false;
        clearTimeout(deleteArmTimer);
        els.btnDeletePreset.textContent = '이 프리셋 삭제';
        els.btnDeletePreset.classList.remove('armed');
    }

    function openPresetEdit(preset) {
        disarmDelete();
        if (preset) {
            editingPresetId = preset.id;
            els.presetEditTitle.textContent = '프리셋 수정';
            els.peName.value = preset.name;
            editRoundSec = preset.roundMin * 60 + preset.roundSec;
            editRestSec = preset.restMin * 60 + preset.restSec;
            editWarningSec = preset.warningSec;
            els.btnDeletePreset.classList.remove('hidden');
        } else {
            editingPresetId = null;
            els.presetEditTitle.textContent = '프리셋 추가';
            els.peName.value = '';
            editRoundSec = 300;
            editRestSec = 60;
            editWarningSec = 10;
            els.btnDeletePreset.classList.add('hidden');
        }
        updateTimeDisplays();
        navigate('presetEdit');
    }

    document.querySelectorAll('.ts-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var delta = parseInt(btn.dataset.delta, 10);
            switch (btn.dataset.ts) {
                case 'round':
                    editRoundSec = Math.max(30, Math.min(5940, editRoundSec + delta));
                    break;
                case 'rest':
                    editRestSec = Math.max(0, Math.min(5940, editRestSec + delta));
                    break;
                case 'warning':
                    editWarningSec = Math.max(0, Math.min(60, editWarningSec + delta));
                    break;
            }
            updateTimeDisplays();
        });
    });

    els.btnSavePreset.addEventListener('click', function () {
        var p = Settings.normalizePreset({
            id: editingPresetId || Settings.generateId(),
            name: els.peName.value,
            roundMin: Math.floor(editRoundSec / 60),
            roundSec: editRoundSec % 60,
            restMin: Math.floor(editRestSec / 60),
            restSec: editRestSec % 60,
            warningSec: editWarningSec
        });
        var idx = presets.findIndex(function (x) { return x.id === p.id; });
        if (idx >= 0) presets[idx] = p;
        else presets.push(p);
        Settings.savePresets(presets);
        renderPresets();
        navigate('dashboard');
    });

    els.btnDeletePreset.addEventListener('click', function () {
        if (!editingPresetId) return;
        if (!deleteArmed) {
            deleteArmed = true;
            els.btnDeletePreset.textContent = '한 번 더 누르면 삭제됩니다';
            els.btnDeletePreset.classList.add('armed');
            clearTimeout(deleteArmTimer);
            deleteArmTimer = setTimeout(disarmDelete, CONFIRM_MS + 500);
            return;
        }
        disarmDelete();
        var id = editingPresetId;
        presets = presets.filter(function (x) { return x.id !== id; });
        Settings.savePresets(presets);
        renderPresets();
        navigate('dashboard');
    });

    els.peName.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') els.peName.blur();
    });

    els.btnAddPreset.addEventListener('click', function () { openPresetEdit(null); });

    // ── App Settings ──
    function applySoundSettings() {
        Sound.setVolume(appSettings.volume);
        Sound.setBellDuration(appSettings.bellDuration);
    }

    function checkedValue(name, fallback) {
        var el = document.querySelector('input[name="' + name + '"]:checked');
        return el ? parseInt(el.value, 10) : fallback;
    }

    function setChecked(name, value) {
        var el = document.querySelector('input[name="' + name + '"][value="' + value + '"]');
        if (el) el.checked = true;
    }

    function readVolume() {
        var v = parseInt(els.asVolume.value, 10);
        return isNaN(v) ? appSettings.volume : v;
    }

    function updateVolumeLabel() {
        els.asVolumeVal.textContent = readVolume() + '%';
    }

    function previewBell() {
        Sound.unlock();
        Sound.preview(checkedValue('bell-type', 1), readVolume(), checkedValue('bell-dur', 1));
    }

    els.btnAppSettings.addEventListener('click', function () {
        els.asEnabled.checked = appSettings.scheduleEnabled;
        els.asStart.value = appSettings.scheduleStart;
        els.asEnd.value = appSettings.scheduleEnd;
        els.asSound.checked = appSettings.soundOn;
        els.asVolume.value = appSettings.volume;
        els.asVibrate.checked = appSettings.vibrateOn;
        setChecked('bell-type', appSettings.bellType);
        setChecked('bell-dur', appSettings.bellDuration);
        els.kioskSection.classList.toggle('hidden', !Bridge.supportsPinning());
        els.asKiosk.checked = appSettings.kioskMode;
        updateVolumeLabel();
        navigate('settings');
    });

    els.btnSaveAppSettings.addEventListener('click', function () {
        appSettings = Settings.normalizeAppSettings({
            scheduleEnabled: els.asEnabled.checked,
            scheduleStart: els.asStart.value || appSettings.scheduleStart,
            scheduleEnd: els.asEnd.value || appSettings.scheduleEnd,
            soundOn: els.asSound.checked,
            volume: readVolume(),
            vibrateOn: els.asVibrate.checked,
            bellType: checkedValue('bell-type', 1),
            bellDuration: checkedValue('bell-dur', 1),
            kioskMode: Bridge.supportsPinning() ? els.asKiosk.checked : appSettings.kioskMode
        });
        Settings.saveAppSettings(appSettings);
        applySoundSettings();
        if (Bridge.supportsPinning() && appSettings.kioskMode !== Bridge.isPinned()) {
            Bridge.setPinned(appSettings.kioskMode);
        }
        // Editing the schedule is not the schedule ending: don't let the save itself dim the screen.
        lastScheduleActive = isScheduleActive();
        updateClock();
        navigate('dashboard');
    });

    els.asVolume.addEventListener('input', updateVolumeLabel);
    els.asVolume.addEventListener('change', previewBell);
    els.btnTestSound.addEventListener('click', previewBell);
    document.querySelectorAll('input[name="bell-type"], input[name="bell-dur"]').forEach(function (radio) {
        radio.addEventListener('change', previewBell);
    });

    document.querySelectorAll('[data-close]').forEach(function (btn) {
        btn.addEventListener('click', function () { navigate('dashboard'); });
    });

    window.BJJApp = {
        // Lets the Android shell refresh the page only when nothing is in progress.
        canReload: function () {
            return currentScreen === 'dashboard' && Timer.getState() === S.IDLE;
        },
        // Android back button. Returns 'exit' only when leaving the app is safe.
        onBack: function () {
            if (currentScreen === 'dashboard') return 'exit';
            if (currentScreen === 'timer' && Timer.getState() !== S.IDLE) {
                showToast('리셋한 뒤 나갈 수 있어요');
                return 'handled';
            }
            navigate('dashboard');
            return 'handled';
        }
    };

    // Timers are throttled while hidden; catch the display up the moment the screen comes back.
    // Going hidden is also the last reliable moment to save before the app may be killed.
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState !== 'visible') {
            saveSession();
            return;
        }
        Timer.refresh();
        updateClock();
    });

    // Browsers keep audio locked until a touch; any tap anywhere unlocks it.
    document.addEventListener('pointerdown', function () { Sound.unlock(); }, true);

    // Browser only: warn before a reload or tab close would wipe a running timer.
    window.addEventListener('beforeunload', function (e) {
        if (Bridge.isAndroidWebView() || Timer.getState() === S.IDLE) return;
        e.preventDefault();
        e.returnValue = '';
    });

    // ── Init ──
    history.replaceState({ screen: 'dashboard' }, '');
    els.appVersion.textContent =
        'BJJ Timer v' + APP_VERSION + (Bridge.isAndroidWebView() ? ' · Android' : ' · Web');
    applySoundSettings();
    renderPresets();
    restoreSession();
    scheduleClock();
    // Kiosk mode: pin again on every launch (pinning doesn't survive a restart).
    if (appSettings.kioskMode && Bridge.supportsPinning() && !Bridge.isPinned()) Bridge.setPinned(true);
})();
