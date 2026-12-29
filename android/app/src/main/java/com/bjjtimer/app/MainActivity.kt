package com.bjjtimer.app

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private companion object {
        val LIGHT_SHELL = Color.rgb(0xF2, 0xF4, 0xF6)
        const val TIMER_URL = "https://zz1231me.github.io/bjj-timer/"
        const val APP_HOST = "zz1231me.github.io"
        const val APP_PATH_PREFIX = "/bjj-timer/"
        const val PREFS_NAME = "bjj_timer_prefs"
        const val KEY_LAST_REFRESH = "last_refresh_date"
        const val OFFLINE_RETRY_MS = 60_000L
    }

    private lateinit var container: FrameLayout
    private lateinit var webView: WebView
    private val handler = Handler(Looper.getMainLooper())

    private var mainFrameFailed = false
    private var retriedFromCache = false
    private var showingOfflinePage = false
    private var returning = false
    private var density = 0

    // One bridge for every WebView, so audio focus taken before a renderer crash can be released.
    private val bridge by lazy { WebAppInterface(this) }

    private val fullscreenTask = Runnable { applyFullscreen() }

    // E.g. the tablet booted before the Wi-Fi was up: nobody has to tap "retry".
    private val offlineRetryTask = Runnable {
        if (showingOfflinePage && isNetworkAvailable()) webView.loadUrl(TIMER_URL)
        else if (showingOfflinePage) scheduleOfflineRetry()
    }

    private fun scheduleOfflineRetry() {
        handler.removeCallbacks(offlineRetryTask)
        handler.postDelayed(offlineRetryTask, OFFLINE_RETRY_MS)
    }

    // The page decides what back means (previous screen, ignore while a timer runs, or exit),
    // so a running timer can never be closed by the back button.
    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            if (showingOfflinePage) {
                exitApp()
                return
            }
            webView.evaluateJavascript(
                "(function(){try{return window.BJJApp?BJJApp.onBack():'none';}catch(e){return 'none';}})()"
            ) { result ->
                when (result) {
                    "\"handled\"" -> Unit
                    "\"exit\"" -> exitApp()
                    else -> if (webView.canGoBack()) webView.goBack() else exitApp()
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        @Suppress("DEPRECATION")
        window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)

        density = resources.configuration.densityDpi
        container = FrameLayout(this).apply { setBackgroundColor(LIGHT_SHELL) }
        setContentView(container)
        ViewCompat.setOnApplyWindowInsetsListener(container) { v, insets ->
            // Keep the page clear of a camera notch / punch hole; the strip takes the shell colour.
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            // While typing, end the page above the keyboard so the save button stays reachable.
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            v.setPadding(cutout.left, cutout.top, cutout.right, maxOf(cutout.bottom, keyboard))
            if (insets.isVisible(WindowInsetsCompat.Type.navigationBars()) ||
                insets.isVisible(WindowInsetsCompat.Type.statusBars())
            ) {
                handler.removeCallbacks(fullscreenTask)
                handler.postDelayed(fullscreenTask, 500)
            }
            WindowInsetsCompat.CONSUMED
        }

        if (!createWebView()) {
            Toast.makeText(this, "WebView 초기화 실패", Toast.LENGTH_LONG).show()
            finish()
            return
        }
        onBackPressedDispatcher.addCallback(this, backCallback)

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(TIMER_URL)
        }
    }

    private fun exitApp() {
        // While pinned, back must not close the app either (on older Android it would finish it).
        if (isPinned()) {
            Toast.makeText(this, "화면 고정 중에는 나갈 수 없어요. 설정에서 해제하세요.", Toast.LENGTH_SHORT).show()
            return
        }
        backCallback.isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        backCallback.isEnabled = true
    }

    /** True while the app is pinned (screen pinning / lock task), i.e. Home and Recents are blocked. */
    fun isPinned(): Boolean {
        val am = getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        return am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    }

    /**
     * Pins or unpins the app. Pinning asks the user to confirm with a system dialog; Android also
     * offers its own unpin gesture (e.g. hold Back + Recents), which this can't prevent.
     */
    fun setPinned(on: Boolean) {
        try {
            if (on && !isPinned()) startLockTask()
            else if (!on && isPinned()) stopLockTask()
        } catch (_: Exception) {
            // Not in the foreground or blocked by device policy: leave things as they are.
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): Boolean {
        val view = try {
            WebView(this)
        } catch (e: Exception) {
            return false
        }

        view.setBackgroundColor(LIGHT_SHELL)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = false
            allowContentAccess = false
            // The layout sizes the countdown from the viewport; system font scaling would clip it.
            textZoom = 100
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Otherwise a remote or keyboard greys out the whole page; the page marks focus itself.
            view.defaultFocusHighlightEnabled = false
        }
        view.webViewClient = AppWebViewClient()
        view.webChromeClient = WebChromeClient()
        view.addJavascriptInterface(bridge, "AndroidBridge")

        webView = view
        container.addView(
            view,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT)
        )
        return true
    }

    private inner class AppWebViewClient : WebViewClient() {

        // On low-memory tablets the renderer can be killed during a long session. Without this
        // the whole app crashes; instead, build a fresh WebView and reload.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view !== webView) return true
            bridge.abandonAudioFocus()
            container.removeView(view)
            view.destroy()
            mainFrameFailed = false
            retriedFromCache = false
            showingOfflinePage = false
            if (createWebView()) webView.loadUrl(TIMER_URL) else finish()
            return true
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (isAppUrl(request.url)) return false
            try {
                startActivity(Intent(Intent.ACTION_VIEW, request.url))
            } catch (_: ActivityNotFoundException) {
            }
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
            super.onPageStarted(view, url, favicon)
            mainFrameFailed = false
        }

        override fun onReceivedError(
            view: WebView,
            request: WebResourceRequest,
            error: WebResourceError
        ) {
            super.onReceivedError(view, request, error)
            if (request.isForMainFrame) mainFrameFailed = true
        }

        override fun onReceivedHttpError(
            view: WebView,
            request: WebResourceRequest,
            errorResponse: WebResourceResponse
        ) {
            super.onReceivedHttpError(view, request, errorResponse)
            if (request.isForMainFrame) mainFrameFailed = true
        }

        // Wrong device clock, captive portal...: never proceed, show the offline page instead.
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (error.url != TIMER_URL) return
            mainFrameFailed = true
            view.post { if (view === webView && mainFrameFailed && !showingOfflinePage) showOfflinePage() }
        }

        override fun onPageFinished(view: WebView, url: String?) {
            super.onPageFinished(view, url)
            if (url == null || !isAppUrl(Uri.parse(url))) return

            if (mainFrameFailed) {
                if (!retriedFromCache) {
                    retriedFromCache = true
                    view.settings.cacheMode = WebSettings.LOAD_CACHE_ELSE_NETWORK
                    view.loadUrl(TIMER_URL)
                } else {
                    showOfflinePage()
                }
                return
            }

            // A copy from the cache is not today's update.
            if (!retriedFromCache && isNetworkAvailable()) markRefreshedToday()
            retriedFromCache = false
            view.settings.cacheMode = WebSettings.LOAD_DEFAULT
            if (showingOfflinePage) {
                showingOfflinePage = false
                view.clearHistory()
            }
        }
    }

    private fun isAppUrl(uri: Uri?): Boolean {
        if (uri == null) return false
        return uri.scheme == "https" &&
            uri.host == APP_HOST &&
            (uri.path ?: "").startsWith(APP_PATH_PREFIX)
    }

    private fun showOfflinePage() {
        retriedFromCache = false
        showingOfflinePage = true
        scheduleOfflineRetry()
        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
        val html = """
            <!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <style>
            html,body{height:100%;margin:0;background:#f2f4f6;color:#4e5968;font-family:sans-serif}
            body{display:flex;flex-direction:column;align-items:center;justify-content:center;
                 gap:14px;padding:24px;box-sizing:border-box;text-align:center}
            h1{margin:0;color:#191f28;font-size:22px}
            p{margin:0;line-height:1.6}
            button{margin-top:10px;height:52px;padding:0 36px;border:0;border-radius:16px;
                   background:#3182f6;color:#fff;font-size:16px;font-weight:800}
            </style></head><body>
            <h1>연결할 수 없습니다</h1>
            <p>인터넷 연결을 확인한 뒤<br>다시 시도해 주세요.</p>
            <button onclick="location.href='$TIMER_URL'">다시 시도</button>
            </body></html>
        """.trimIndent()
        webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::webView.isInitialized && !showingOfflinePage) webView.saveState(outState)
    }

    /** The timer screen is dark, the others are light; the notch strip follows. */
    fun setDarkShell(dark: Boolean) {
        val color = if (dark) Color.BLACK else LIGHT_SHELL
        container.setBackgroundColor(color)
        webView.setBackgroundColor(color)
    }

    // Called only when the window gains focus or the bars show up: overlapping hide() calls during
    // launch can leave Android 11 with a navigation bar that is drawn and takes taps.
    private fun applyFullscreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let {
                it.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                )
        }
    }

    /** Undoes the dimming applied by [WebAppInterface.screenOff]. Returns true if it was dimmed. */
    fun restoreBrightness(): Boolean {
        val params = window.attributes
        if (params.screenBrightness != 0f) return false
        params.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        window.attributes = params
        return true
    }

    // After the schedule dims the screen, the first touch only wakes it instead of pressing a button.
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN && restoreBrightness()) return true
        return super.dispatchTouchEvent(ev)
    }

    override fun onResume() {
        super.onResume()
        if (!::webView.isInitialized) return
        webView.onResume()
        restoreBrightness()

        if (!isNetworkAvailable()) return
        if (showingOfflinePage) webView.loadUrl(TIMER_URL)
        else if (shouldRefreshToday()) reloadIfIdle()
    }

    // Picks up a new web version once a day, but never while a timer is in progress.
    private fun reloadIfIdle() {
        webView.evaluateJavascript(
            "(function(){try{return !!(window.BJJApp&&window.BJJApp.canReload());}catch(e){return false;}})()"
        ) { result ->
            if (result == "true") webView.reload()
        }
    }

    // The activity survives a "display size" change, but the WebView keeps its old page width until
    // its own size changes: nudge it by one pixel.
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (newConfig.densityDpi == density || !::webView.isInitialized) return
        density = newConfig.densityDpi
        val view = webView
        setRightMargin(view, 1)
        handler.postDelayed({ setRightMargin(view, 0) }, 100)
    }

    private fun setRightMargin(view: WebView, margin: Int) {
        val params = view.layoutParams as? FrameLayout.LayoutParams ?: return
        params.rightMargin = margin
        view.layoutParams = params
    }

    override fun onPause() {
        if (::webView.isInitialized) webView.onPause()
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) return
        applyFullscreen()
        // Only after the app was really left: the system's own pinning dialog also moves the focus.
        if (returning && ::webView.isInitialized) {
            returning = false
            webView.evaluateJavascript("window.BJJApp&&BJJApp.onReturn&&BJJApp.onReturn()", null)
        }
    }

    override fun onStop() {
        returning = true
        super.onStop()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (::webView.isInitialized) {
            bridge.abandonAudioFocus()
            webView.removeJavascriptInterface("AndroidBridge")
            webView.destroy()
        }
        super.onDestroy()
    }

    private fun prefs() = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun todayString(): String = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())

    private fun shouldRefreshToday(): Boolean = prefs().getString(KEY_LAST_REFRESH, "") != todayString()

    private fun markRefreshedToday() {
        prefs().edit().putString(KEY_LAST_REFRESH, todayString()).apply()
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
