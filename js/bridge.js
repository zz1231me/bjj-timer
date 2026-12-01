var Bridge = (function () {
    var wakeLockSentinel = null;
    var wakeLockPending = false;
    var wantWakeLock = false;

    function isAndroidWebView() {
        return typeof window.AndroidBridge !== 'undefined';
    }

    function keepScreenOn(on) {
        on = !!on;
        if (isAndroidWebView()) {
            try { window.AndroidBridge.keepScreenOn(on); } catch (e) {}
            return;
        }
        wantWakeLock = on;
        if (on) requestWebWakeLock();
        else releaseWebWakeLock();
    }

    function requestWebWakeLock() {
        if (!('wakeLock' in navigator) || wakeLockSentinel || wakeLockPending) return;
        wakeLockPending = true;
        navigator.wakeLock.request('screen').then(function (sentinel) {
            wakeLockPending = false;
            if (!wantWakeLock) {
                sentinel.release();
                return;
            }
            wakeLockSentinel = sentinel;
            sentinel.addEventListener('release', function () {
                if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
            });
        }).catch(function () {
            wakeLockPending = false;
        });
    }

    function releaseWebWakeLock() {
        if (wakeLockSentinel) {
            var s = wakeLockSentinel;
            wakeLockSentinel = null;
            s.release().catch(function () {});
        }
    }

    // The browser drops the wake lock whenever the page is hidden; take it back only if still wanted.
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible' && wantWakeLock) requestWebWakeLock();
    });

    function screenOff() {
        if (isAndroidWebView()) {
            try { window.AndroidBridge.screenOff(); } catch (e) {}
        }
    }

    function vibrate(pattern) {
        if (isAndroidWebView()) {
            try {
                if (Array.isArray(pattern)) window.AndroidBridge.vibratePattern(pattern.join(','));
                else window.AndroidBridge.vibrate(pattern);
            } catch (e) {}
            return;
        }
        // Browsers reject vibration until the page has been tapped once.
        if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
        if (navigator.vibrate) {
            try { navigator.vibrate(pattern); } catch (e) {}
        }
    }

    // Screen pinning (kiosk lock). Only in an app build that has it; older APKs don't.
    function supportsPinning() {
        return isAndroidWebView() && typeof window.AndroidBridge.setPinned === 'function';
    }

    function setPinned(on) {
        if (!supportsPinning()) return;
        try { window.AndroidBridge.setPinned(!!on); } catch (e) {}
    }

    function isPinned() {
        if (!supportsPinning()) return false;
        try { return !!window.AndroidBridge.isPinned(); } catch (e) { return false; }
    }

    function requestAudioFocus() {
        if (isAndroidWebView()) {
            try { return window.AndroidBridge.requestAudioFocus(); } catch (e) {}
        }
        return false;
    }

    function abandonAudioFocus() {
        if (isAndroidWebView()) {
            try { window.AndroidBridge.abandonAudioFocus(); } catch (e) {}
        }
    }

    return {
        isAndroidWebView: isAndroidWebView,
        keepScreenOn: keepScreenOn,
        screenOff: screenOff,
        vibrate: vibrate,
        supportsPinning: supportsPinning,
        setPinned: setPinned,
        isPinned: isPinned,
        requestAudioFocus: requestAudioFocus,
        abandonAudioFocus: abandonAudioFocus
    };
})();
