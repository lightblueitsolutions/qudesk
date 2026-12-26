package com.qudesk.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * The QuDesk TV wrapper (06 §8): opens the /tv page full screen, keeps the screen on, plays
 * sound without a tap, and reloads when the network returns. It has no logic of its own;
 * the page holds the pairing and the board.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private var failed = false
    private val retry = Runnable { web.loadUrl(BuildConfig.TV_URL) }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) {
            main.post { if (failed) { failed = false; web.loadUrl(BuildConfig.TV_URL) } }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true // the device secret lives in local storage
        web.settings.mediaPlaybackRequiresUserGesture = false // voice plays without a tap
        web.isFocusable = false
        web.webViewClient = object : WebViewClient() {
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    failed = true
                    main.removeCallbacks(retry)
                    main.postDelayed(retry, 10_000)
                }
            }
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                // Stay on QuDesk: other links never open on the TV.
                return request.url.host != Uri.parse(BuildConfig.TV_URL).host
            }
        }
        setContentView(web)
        hideSystemUi()
        web.loadUrl(BuildConfig.TV_URL)
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(network)
        askToOpenByItself()
    }

    /**
     * Android 10 and later let an app open itself after the TV starts only when a person allowed
     * "Display over other apps". The page for it opens once, on the first start; a TV without that
     * page goes on without it (TV set-up guide, step 4). Android saves the choice only later or when
     * the TV is restarted from its menu: when a power cut came first and it is lost, the page opens again.
     */
    private fun askToOpenByItself() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(this)) return
        val kept = getPreferences(MODE_PRIVATE)
        if (kept.getBoolean("asked_overlay", false) && !kept.getBoolean("allowed_overlay", false)) return
        kept.edit().putBoolean("asked_overlay", true).putBoolean("allowed_overlay", false).apply()
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        } catch (_: ActivityNotFoundException) {
        }
    }

    /** Also when the person comes back from the page above. */
    override fun onResume() {
        super.onResume()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && Settings.canDrawOverlays(this)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("allowed_overlay", true).apply()
        }
    }

    @Suppress("DEPRECATION")
    private fun hideSystemUi() {
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_LAYOUT_STABLE)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) hideSystemUi()
    }

    // The remote's Back button does nothing, so a tap cannot leave the board by accident.
    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean =
        if (keyCode == KeyEvent.KEYCODE_BACK) true else super.onKeyDown(keyCode, event)

    override fun onDestroy() {
        getSystemService(ConnectivityManager::class.java)?.unregisterNetworkCallback(network)
        main.removeCallbacks(retry)
        web.destroy()
        super.onDestroy()
    }
}
