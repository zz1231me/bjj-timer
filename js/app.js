(function () {
    var APP_VERSION = '1.4.6';
    var CONFIRM_MS = 2500;
    // The confirming tap must be a separate tap, not the second half of a double tap.
    var CONFIRM_MIN_MS = 400;
    // Taps this soon after a screen change are ignored, so a double tap can't hit the next screen.
    var GHOST_TAP_MS = 350;
    // Start/stop and reset/home each ignore a second tap this soon (double tap = one action).
    var CONTROL_DEBOUNCE_MS = 450;
    // A saved session older than this was closed on purpose, not lost to a crash or reload.
    var SESSION_RESTORE_MS = 2 * 60 * 1000;
    var SESSION_SAVE_EVERY_MS = 10 * 1000;
    // Outside operating hours: an untouched idle/paused timer closes after this long...
    var IDLE_CLOSE_MS = 5 * 60 * 1000;
    // ...and a running one that nobody has touched for this long closes at the end of its round.
    var RUN_CLOSE_MS = 2 * 60 * 60 * 1000;
    // At closing time the screen is not dimmed under someone's fingers.
    var DIM_IDLE_MS = 60 * 1000;
    // An always-on screen reloads itself once a day to pick up updates, only while unattended.
    var RELOAD_AFTER_MS = 24 * 60 * 60 * 1000;
    var RELOAD_IDLE_MS = 10 * 60 * 1000;
    var $ = function (id) { return document.getElementById(id); };
    var S = Timer.State;

    var presets = Settings.loadPresets();
    var appSettings = Settings.loadAppSettings();
    var currentScreen = 'dashboard';
    var editingPresetId = null;
    var lastTickSec = -1;
    var lastScreenOnState = null;
    var lastScheduleActive = false;

    // Monotonic: correcting the device clock must never make taps look "too soon" and be ignored.
    function mono() {
        return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    }

    var loadedAt = mono();
    var lastTouchAt = mono();
    // Operating hours ended while a timer was running: close it when the current round is over.
    var closeAfterRound = false;
    // Operating hours ended on another screen: dim once nobody is touching it.
    var dimPending = false;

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
        popup: $('preset-popup'),
        popupNum: $('popup-num'),
        popupName: $('popup-name'),
        popupTimes: $('popup-times'),
        popupWarning: $('popup-warning'),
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
        // On forms the bottom holds the save / delete buttons: show it at the top there.
        els.toast.classList.toggle('top', currentScreen === 'settings' || currentScreen === 'presetEdit');
        els.toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, 2200);
    }

    // ── Preset popup ──
    // Shown when a preset is picked by number key: the timer screen itself doesn't name it.
    var POPUP_MS = 2200;
    var popupTimer = null;

    function hidePresetPopup() {
        clearTimeout(popupTimer);
        els.popup.classList.remove('show');
    }

    function showPresetPopup(number, p) {
        els.popupNum.textContent = String(number);
        els.popupName.textContent = p.name;
        renderPresetTimes(els.popupTimes, p);
        els.popupWarning.textContent = p.warningSec > 0 ? '종료 경고 ' + p.warningSec + '초' : '종료 경고 없음';
        els.popup.classList.add('show');
        clearTimeout(popupTimer);
        popupTimer = setTimeout(hidePresetPopup, POPUP_MS);
    }

    // ── Navigation ──
    // Sub-screens are pushed onto browser history so the browser / Android back button works.
    var lastScreenChangeAt = -GHOST_TAP_MS;

    // The timer is dark, every other screen is light: match the browser bar / camera-notch strip.
    function applyShellColor() {
        var dark = currentScreen === 'timer';
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', dark ? '#000000' : '#f2f4f6');
        Bridge.setDarkShell(dark);
    }

    function setScreen(name) {
        var prev = currentScreen;
        if (prev === name) return;
        if (prev === 'settings') applySoundSettings();
        if (prev === 'timer') {
            Sound.stopKeepAlive();
            closeAfterRound = false;
            clearOwnSession();
            releaseTimerLock();
        }
        Object.keys(screens).forEach(function (k) {
            screens[k].classList.toggle('active', k === name);
        });
        currentScreen = name;
        applyShellColor();
        // A notice about the screen just left ("press again to leave") is out of date.
        els.toast.classList.remove('show');
        hidePresetPopup();
        lastScreenChangeAt = mono();
        if (name === 'timer') {
            Sound.startKeepAlive();
            holdTimerLock();
        }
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

    // ── Unsaved changes ──
    var savedForm = '';
    var leaveArmedAt = -Infinity;

    function formState() {
        if (currentScreen === 'presetEdit') {
            return JSON.stringify([els.peName.value, editRoundSec, editRestSec, editWarningSec]);
        }
        if (currentScreen === 'settings') {
            return JSON.stringify([
                els.asEnabled.checked, els.asStart.value, els.asEnd.value, els.asSound.checked,
                els.asVolume.value, els.asVibrate.checked, els.asKiosk.checked,
                checkedValue('bell-type', 1), checkedValue('bell-dur', 1)
            ]);
        }
        return '';
    }

    function openForm(name) {
        navigate(name);
        savedForm = formState();
        leaveArmedAt = -Infinity;
    }

    function isFormDirty() {
        return formState() !== savedForm && (currentScreen === 'presetEdit' || currentScreen === 'settings');
    }

    // False (with a notice) the first time someone tries to leave a form with unsaved changes.
    function mayLeaveForm() {
        if (!isFormDirty()) return true;
        var sinceArmed = mono() - leaveArmedAt;
        if (sinceArmed < CONFIRM_MIN_MS) return false;
        if (sinceArmed < CONFIRM_MS) return true;
        leaveArmedAt = mono();
        showToast('저장하지 않았어요. 한 번 더 누르면 나갑니다');
        return false;
    }

    document.addEventListener('click', function (e) {
        if (mono() - lastScreenChangeAt < GHOST_TAP_MS) {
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
        if (target !== currentScreen && !mayLeaveForm()) {
            history.pushState({ screen: currentScreen }, '');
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

        if (scheduleNow) closeAfterRound = false;
        if (lastScheduleActive && !scheduleNow) {
            if (!timerOn) dimPending = true;
            else if (isTimerActive()) closeAfterRound = true;
        }
        lastScheduleActive = scheduleNow;
        if (scheduleNow || timerOn) dimPending = false;
        if (dimPending && mono() - lastTouchAt >= DIM_IDLE_MS) dimScreen();

        var shouldBeOn = timerOn || scheduleNow || dimPending;

        if (shouldBeOn !== lastScreenOnState) {
            lastScreenOnState = shouldBeOn;
            Bridge.keepScreenOn(shouldBeOn);
        }
    }

    function isTimerActive() {
        var s = Timer.getState();
        return s === S.RUNNING || s === S.RESTING;
    }

    function dimScreen() {
        dimPending = false;
        lastScreenOnState = false;
        Bridge.keepScreenOn(false);
        Bridge.screenOff();
    }

    function isAfterHours() {
        return appSettings.scheduleEnabled && !isScheduleActive();
    }

    // A touch withdraws the "nobody is here" reason, but not the end of operating hours.
    function shouldCloseAfterRound() {
        return isAfterHours() && (closeAfterRound || mono() - lastTouchAt >= RUN_CLOSE_MS);
    }

    function closeTimerForNight() {
        if (currentScreen !== 'timer' || !isAfterHours()) return;
        Timer.reset();
        navigate('dashboard');
        dimScreen();
    }

    // A timer screen left open after operating hours must not stay lit (or ring) all night.
    function closeForgottenTimer() {
        if (currentScreen !== 'timer' || !isAfterHours()) return;
        if (!isTimerActive()) {
            if (mono() - lastTouchAt >= IDLE_CLOSE_MS) closeTimerForNight();
        } else if (Timer.getState() === S.RESTING && shouldCloseAfterRound()) {
            closeTimerForNight();
        }
    }

    function reloadIfUnattended() {
        var now = mono();
        if (now - loadedAt < RELOAD_AFTER_MS || now - lastTouchAt < RELOAD_IDLE_MS) return;
        if (currentScreen !== 'dashboard' || navigator.onLine === false) return;
        // Without a service worker a failed reload would leave an error page on the wall.
        if (!navigator.serviceWorker || !navigator.serviceWorker.controller) return;
        loadedAt = now;
        location.reload();
    }

    // ── Clock ──
    var lastDrift = Date.now() - mono();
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
        Bridge.retryWakeLock();
        closeForgottenTimer();
        reloadIfUnattended();
        // The saved session is on the wall clock: write it again at once when that clock is corrected.
        var drift = Date.now() - mono();
        var clockChanged = Math.abs(drift - lastDrift) > 2000;
        lastDrift = drift;
        if (currentScreen === 'timer' && (clockChanged || mono() - lastSessionSaveAt >= SESSION_SAVE_EVERY_MS)) {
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
        if (m > 0 && s > 0) return m + '분 ' + s + '초';
        if (m > 0) return m + '분';
        return s + '초';
    }

    // Two unbreakable parts: a long pair wraps between them, never inside a time.
    function renderPresetTimes(el, p) {
        var restMs = Settings.getRestMs(p);
        el.textContent = '';
        [
            '스파링 ' + formatTagTime(Settings.getRoundMs(p)) + ' · ',
            restMs > 0 ? '휴식 ' + formatTagTime(restMs) : '휴식 없음'
        ].forEach(function (text) {
            var part = document.createElement('span');
            part.textContent = text;
            el.appendChild(part);
        });
    }

    function renderPresets() {
        els.presetList.innerHTML = '';
        els.presetEmpty.classList.toggle('hidden', presets.length > 0);
        presets.forEach(function (p, index) {
            var card = document.createElement('div');
            card.className = 'preset-card';
            card.setAttribute('role', 'button');
            card.tabIndex = 0;

            var icon = document.createElement('div');
            icon.className = 'preset-icon';
            // The number is also the key that opens this preset.
            if (index < 9) icon.textContent = String(index + 1);
            else icon.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M9.5 2.5h5"/></svg>';

            var info = document.createElement('div');
            info.className = 'preset-info';

            var nm = document.createElement('div');
            nm.className = 'preset-name';
            nm.textContent = p.name;

            var times = document.createElement('div');
            times.className = 'preset-times';
            renderPresetTimes(times, p);

            info.appendChild(nm);
            info.appendChild(times);

            var editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'btn-icon preset-edit-btn';
            editBtn.setAttribute('aria-label', p.name + ' 편집');
            editBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>';
            editBtn.addEventListener('click', function (e) {
                e.stopPropagation();
                openPresetEdit(p);
            });

            card.appendChild(icon);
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

    // Several tabs share one saved session: only the tab that wrote it may clear it.
    var ownsSession = false;
    var releaseLock = null;

    function clearOwnSession() {
        if (ownsSession) Settings.clearSession();
        ownsSession = false;
    }

    // Held while the timer screen is open, so a second browser tab doesn't copy a running timer.
    var TIMER_LOCK = 'bjj-timer-open';
    var useLocks = !Bridge.isAndroidWebView() && !!(navigator.locks && navigator.locks.query);

    function holdTimerLock() {
        if (!useLocks || releaseLock) return;
        var released = new Promise(function (resolve) { releaseLock = resolve; });
        navigator.locks.request(TIMER_LOCK, { mode: 'shared' }, function () { return released; })
            .catch(function () {});
    }

    function releaseTimerLock() {
        if (releaseLock) releaseLock();
        releaseLock = null;
    }

    function saveSession() {
        lastSessionSaveAt = mono();
        if (currentScreen !== 'timer' || !timerPreset || Timer.getState() === S.IDLE) {
            clearOwnSession();
            return;
        }
        ownsSession = true;
        var snap = Timer.snapshot();
        snap.preset = timerPreset;
        snap.savedAt = Date.now();
        snap.closeAfterRound = closeAfterRound;
        snap.scheduleActive = lastScheduleActive;
        Settings.saveSession(snap);
    }

    // After a crash or reload in the middle of a class, continue the running timer.
    function restoreSession() {
        var snap = Settings.loadSession();
        if (!snap) return;
        if (!useLocks) {
            resumeSession(snap);
            return;
        }
        navigator.locks.query().then(function (state) {
            var open = (state.held || []).some(function (l) { return l.name === TIMER_LOCK; });
            if (!open && currentScreen === 'dashboard') resumeSession(snap);
        }).catch(function () {});
    }

    function resumeSession(snap) {
        Settings.clearSession();
        if (!snap || !(Date.now() - snap.savedAt < SESSION_RESTORE_MS)) return;
        var preset = Settings.normalizePreset(snap.preset);
        if (!preset || !Timer.restore(snap, preset)) return;
        timerPreset = preset;
        // Operating hours may have ended while the page was down.
        closeAfterRound = !!snap.closeAfterRound;
        lastScheduleActive = !!snap.scheduleActive;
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

        // Ticks during the preset's end warning (0 = none); skipped on a period's first second so they don't clash with the bell.
        var totalSec = Math.ceil(status.totalMs / 1000);
        if (active && sec >= 1 && sec <= status.warningSec && sec < totalSec && sec !== lastTickSec) {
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
        // Before the next round's bell (1s later when there is no rest).
        if (shouldCloseAfterRound()) {
            setTimeout(function () {
                if (isTimerActive() && shouldCloseAfterRound()) closeTimerForNight();
            }, 800);
        }
    });

    function debounced(fn) {
        var lastAt = -CONTROL_DEBOUNCE_MS;
        return function () {
            var now = mono();
            if (now - lastAt < CONTROL_DEBOUNCE_MS) return;
            lastAt = now;
            fn();
        };
    }

    els.btnStart.addEventListener('click', debounced(function () {
        Sound.unlock();
        var s = Timer.getState();
        // Operated by hand: someone is still here, so don't cut it short.
        closeAfterRound = false;
        if (s === S.RUNNING || s === S.RESTING) Timer.pause();
        else {
            hidePresetPopup();
            Timer.start();
            if (appSettings.soundOn && Bridge.isMuted()) showToast('기기 음량이 너무 작아요. 벨이 안 들릴 수 있어요');
        }
        saveSession();
    }));

    els.btnReset.addEventListener('click', debounced(function () {
        if (Timer.getState() === S.IDLE) {
            navigate('dashboard');
            return;
        }
        lastTickSec = -1;
        closeAfterRound = false;
        Timer.reset();
        saveSession();
    }));

    // ── Preset Edit ──
    var editRoundSec = 300;
    var editRestSec = 60;
    var editWarningSec = 10;
    var deleteArmed = false;
    var deleteArmTimer = null;
    var deleteArmedAt = 0;

    function updateTimeDisplays() {
        els.peRoundDisplay.textContent = formatClock(editRoundSec);
        els.peRestDisplay.textContent = formatClock(editRestSec);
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
        setChecked('pe-warning', editWarningSec);
        openForm('presetEdit');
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
            }
            updateTimeDisplays();
        });
    });

    document.querySelectorAll('input[name="pe-warning"]').forEach(function (radio) {
        radio.addEventListener('change', function () { editWarningSec = checkedValue('pe-warning', 10); });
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
            deleteArmedAt = mono();
            els.btnDeletePreset.textContent = '한 번 더 누르면 삭제됩니다';
            els.btnDeletePreset.classList.add('armed');
            clearTimeout(deleteArmTimer);
            deleteArmTimer = setTimeout(disarmDelete, CONFIRM_MS + 500);
            return;
        }
        if (mono() - deleteArmedAt < CONFIRM_MIN_MS) return;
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
        els.asVolume.style.setProperty('--fill-to', readVolume() + '%');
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
        openForm('settings');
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
        btn.addEventListener('click', function () {
            if (mayLeaveForm()) navigate('dashboard');
        });
    });

    // ── Keyboard ──
    // Space: start / pause / resume. 1-9: open or switch to that preset. Esc: back.
    var escArmedAt = -Infinity;
    var switchArmedAt = -Infinity;
    var switchArmedNumber = 0;

    function pickPreset(number) {
        if (mono() - lastScreenChangeAt < GHOST_TAP_MS) return;
        escArmedAt = -Infinity;
        if (isTimerActive()) {
            showToast('일시정지한 뒤 바꿀 수 있어요');
            return;
        }
        var preset = presets[number - 1];
        if (!preset) {
            showToast(number + '번 프리셋이 없어요');
            return;
        }
        if (Timer.getState() === S.PAUSED) {
            // Switching drops the time left in this round: ask for the same key once more.
            var sinceArmed = switchArmedNumber === number ? mono() - switchArmedAt : Infinity;
            if (sinceArmed < CONFIRM_MIN_MS) return;
            if (sinceArmed >= CONFIRM_MS) {
                switchArmedNumber = number;
                switchArmedAt = mono();
                showToast('한 번 더 누르면 ' + number + '번으로 바꿔요');
                return;
            }
        }
        switchArmedAt = -Infinity;
        els.toast.classList.remove('show');
        if (currentScreen === 'dashboard') {
            startTimer(preset);
        } else {
            lastTickSec = -1;
            timerPreset = preset;
            closeAfterRound = false;
            Timer.configure(preset);
            saveSession();
        }
        showPresetPopup(number, preset);
    }

    function escape() {
        if (currentScreen === 'dashboard' || mono() - lastScreenChangeAt < GHOST_TAP_MS) return;
        if (currentScreen !== 'timer' || Timer.getState() === S.IDLE) {
            if (mayLeaveForm()) navigate('dashboard');
            return;
        }
        // A stray Esc must not end a round: it has to be paused first, then confirmed.
        if (isTimerActive()) {
            showToast('일시정지한 뒤 나갈 수 있어요');
            return;
        }
        var sinceArmed = mono() - escArmedAt;
        if (sinceArmed < CONFIRM_MIN_MS) return;
        if (sinceArmed >= CONFIRM_MS) {
            escArmedAt = mono();
            showToast('한 번 더 누르면 리셋하고 나갑니다');
            return;
        }
        escArmedAt = -Infinity;
        Timer.reset();
        navigate('dashboard');
    }

    function isSpace(e) { return e.key === ' ' || e.code === 'Space'; }

    document.addEventListener('keydown', function (e) {
        if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Escape') {
            e.preventDefault();
            if (!e.repeat) escape();
        } else if (currentScreen === 'timer' && isSpace(e)) {
            // Always start / pause, even when another button has the focus.
            e.preventDefault();
            switchArmedAt = -Infinity;
            if (!e.repeat) els.btnStart.click();
        } else if ((currentScreen === 'dashboard' || currentScreen === 'timer') && !e.repeat && /^[1-9]$/.test(e.key)) {
            pickPreset(Number(e.key));
        }
    }, true);

    // A focused button is pressed when Space is released; the keydown above already handled it.
    document.addEventListener('keyup', function (e) {
        if (currentScreen === 'timer' && isSpace(e)) e.preventDefault();
    }, true);

    window.BJJApp = {
        // Lets the Android shell refresh the page only when nothing is in progress.
        canReload: function () {
            return currentScreen === 'dashboard' && Timer.getState() === S.IDLE;
        },
        // Android back button. Returns 'exit' only when leaving the app is safe.
        onBack: function () {
            if (mono() - lastScreenChangeAt < GHOST_TAP_MS) return 'handled';
            if (currentScreen === 'dashboard') return 'exit';
            if (currentScreen === 'timer' && Timer.getState() !== S.IDLE) {
                showToast('리셋한 뒤 나갈 수 있어요');
                return 'handled';
            }
            if (mayLeaveForm()) navigate('dashboard');
            return 'handled';
        },
        // The app came back after being left: restore the pinning the settings ask for.
        onReturn: function () {
            if (appSettings.kioskMode && !Bridge.isPinned()) Bridge.setPinned(true);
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
    document.addEventListener('pointerdown', function () {
        lastTouchAt = mono();
        Sound.unlock();
    }, true);

    document.addEventListener('keydown', function () { lastTouchAt = mono(); }, true);

    // Browser only: warn before leaving would wipe a running timer or unsaved changes. (Chrome lets a
    // second Back skip history entries added without a tap, so popstate alone can't stop it.)
    window.addEventListener('beforeunload', function (e) {
        if (Bridge.isAndroidWebView() || (Timer.getState() === S.IDLE && !isFormDirty())) return;
        e.preventDefault();
        e.returnValue = '';
    });

    // ── Init ──
    history.replaceState({ screen: 'dashboard' }, '');
    els.appVersion.textContent =
        'BJJ Timer v' + APP_VERSION + (Bridge.isAndroidWebView() ? ' · Android' : ' · Web');
    applyShellColor();
    applySoundSettings();
    renderPresets();
    restoreSession();
    scheduleClock();
    // Kiosk mode: pin again on every launch (pinning doesn't survive a restart).
    if (appSettings.kioskMode && Bridge.supportsPinning() && !Bridge.isPinned()) Bridge.setPinned(true);
})();
