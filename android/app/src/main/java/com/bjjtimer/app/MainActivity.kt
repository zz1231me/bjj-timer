package com.bjjtimer.app

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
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
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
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
        const val TIMER_URL = "https://zz1231me.github.io/bjj-timer/"
        const val APP_HOST = "zz1231me.github.io"
        const val APP_PATH_PREFIX = "/bjj-timer/"
        const val PREFS_NAME = "bjj_timer_prefs"
        const val KEY_LAST_REFRESH = "last_refresh_date"
        const val KEY_ORIGINAL_VOLUME = "original_music_volume"
    }

    private lateinit var container: FrameLayout
    private lateinit var webView: WebView
    private val handler = Handler(Looper.getMainLooper())

    private var mainFrameFailed = false
    private var retriedFromCache = false
    private var showingOfflinePage = false

    // The page decides what back means (previous screen, ignore while a timer runs, or exit),
    // so a running timer can never be closed by the back button.
    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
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
        window.addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)

        recoverMusicVolume()

        container = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        setContentView(container)
        ViewCompat.setOnApplyWindowInsetsListener(container) { v, insets ->
            // Keep the page clear of a camera notch / punch hole; the strip stays black.
            val cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            v.setPadding(cutout.left, cutout.top, cutout.right, cutout.bottom)
            if (insets.isVisible(WindowInsetsCompat.Type.navigationBars()) ||
                insets.isVisible(WindowInsetsCompat.Type.statusBars())
            ) {
                handler.removeCallbacksAndMessages(null)
                handler.postDelayed({ applyFullscreen() }, 500)
            }
            WindowInsetsCompat.CONSUMED
        }

        if (!createWebView()) {
            Toast.makeText(this, "WebView 초기화 실패", Toast.LENGTH_LONG).show()
            finish()
            return
        }
        applyFullscreen()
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

        view.setBackgroundColor(Color.BLACK)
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
        view.webViewClient = AppWebViewClient()
        view.webChromeClient = WebChromeClient()
        view.addJavascriptInterface(WebAppInterface(this), "AndroidBridge")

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

            retriedFromCache = false
            view.settings.cacheMode = WebSettings.LOAD_DEFAULT
            markRefreshedToday()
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
        webView.settings.cacheMode = WebSettings.LOAD_DEFAULT
        val html = """
            <!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width,initial-scale=1">
            <style>
            html,body{height:100%;margin:0;background:#000;color:#bbb;font-family:sans-serif}
            body{display:flex;flex-direction:column;align-items:center;justify-content:center;
                 gap:14px;padding:24px;box-sizing:border-box;text-align:center}
            h1{margin:0;color:#FFD600;font-size:22px}
            p{margin:0;line-height:1.6}
            button{margin-top:10px;height:52px;padding:0 36px;border:0;border-radius:12px;
                   background:#FFD600;color:#000;font-size:16px;font-weight:800}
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
        if (::webView.isInitialized) webView.saveState(outState)
    }

    fun applyFullscreen() {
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
        applyFullscreen()
        restoreBrightness()

        if (shouldRefreshToday() && isNetworkAvailable()) {
            if (showingOfflinePage) webView.loadUrl(TIMER_URL) else reloadIfIdle()
        }
    }

    // Picks up a new web version once a day, but never while a timer is in progress.
    private fun reloadIfIdle() {
        webView.evaluateJavascript(
            "(function(){try{return !!(window.BJJApp&&window.BJJApp.canReload());}catch(e){return false;}})()"
        ) { result ->
            if (result == "true") webView.reload()
        }
    }

    override fun onPause() {
        if (::webView.isInitialized) webView.onPause()
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) applyFullscreen()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (::webView.isInitialized) {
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

    // Older builds lowered the media volume and could leave it at 0; put it back on launch.
    private fun recoverMusicVolume() {
        val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val saved = prefs().getInt(KEY_ORIGINAL_VOLUME, -1)
        if (saved > 0) {
            am.setStreamVolume(AudioManager.STREAM_MUSIC, saved.coerceAtMost(max), 0)
            prefs().edit().remove(KEY_ORIGINAL_VOLUME).apply()
        } else if (am.getStreamVolume(AudioManager.STREAM_MUSIC) <= 1 && max > 1) {
            am.setStreamVolume(AudioManager.STREAM_MUSIC, (max * 7 / 10).coerceAtLeast(1), 0)
        }
    }

    private fun isNetworkAvailable(): Boolean {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
