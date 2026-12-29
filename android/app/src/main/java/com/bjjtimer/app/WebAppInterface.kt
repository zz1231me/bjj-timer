package com.bjjtimer.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.WindowManager
import android.webkit.JavascriptInterface

/** Methods exposed to the web app as `window.AndroidBridge`. Called on a WebView background thread. */
class WebAppInterface(private val activity: MainActivity) {

    private companion object {
        const val MAX_VIBRATION_MS = 5000L
        const val MAX_PATTERN_PARTS = 16
    }

    private val audioManager = activity.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    @Volatile
    private var audioFocusRequest: AudioFocusRequest? = null

    @JavascriptInterface
    fun keepScreenOn(on: Boolean) {
        activity.runOnUiThread {
            if (on) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                activity.restoreBrightness()
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    @JavascriptInterface
    fun screenOff() {
        activity.runOnUiThread {
            activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            val params = activity.window.attributes
            params.screenBrightness = 0f
            activity.window.attributes = params
        }
    }

    @JavascriptInterface
    fun vibrate(ms: Long) {
        val duration = ms.coerceIn(1L, MAX_VIBRATION_MS)
        val vibrator = getVibrator() ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(duration)
        }
    }

    /** [pattern] uses navigator.vibrate() semantics: "on,off,on,...". */
    @JavascriptInterface
    fun vibratePattern(pattern: String) {
        val parts = pattern.split(",")
            .take(MAX_PATTERN_PARTS)
            .mapNotNull { it.trim().toLongOrNull()?.coerceIn(0L, MAX_VIBRATION_MS) }
        if (parts.isEmpty()) return
        val timings = longArrayOf(0L) + parts.toLongArray()
        val vibrator = getVibrator() ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator.vibrate(VibrationEffect.createWaveform(timings, -1))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(timings, -1)
        }
    }

    private fun getVibrator(): Vibrator? {
        val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (activity.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            activity.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
        return if (vibrator.hasVibrator()) vibrator else null
    }

    @JavascriptInterface
    fun setPinned(on: Boolean) {
        activity.runOnUiThread { activity.setPinned(on) }
    }

    @JavascriptInterface
    fun isPinned(): Boolean = activity.isPinned()

    @JavascriptInterface
    fun setDarkShell(dark: Boolean) {
        activity.runOnUiThread { activity.setDarkShell(dark) }
    }

    /** True when the media volume (which bells play at) is at most 10%, too low to hear in a gym. */
    @JavascriptInterface
    fun isMuted(): Boolean =
        audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) * 10 <=
            audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)

    /** Ducks other apps (e.g. gym music) while a bell plays. */
    @JavascriptInterface
    fun requestAudioFocus(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val req = audioFocusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                .build()
                .also { audioFocusRequest = it }
            audioManager.requestAudioFocus(req) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        } else {
            @Suppress("DEPRECATION")
            audioManager.requestAudioFocus(
                null,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
            ) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        }
    }

    @JavascriptInterface
    fun abandonAudioFocus() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
        } else {
            @Suppress("DEPRECATION")
            audioManager.abandonAudioFocus(null)
        }
    }
}
