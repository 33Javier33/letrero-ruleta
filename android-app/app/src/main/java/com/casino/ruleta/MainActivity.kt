package com.casino.ruleta

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient

class MainActivity : Activity() {

    private lateinit var webView: WebView

    companion object {
        const val PORT = 8765
        const val BASE = "http://127.0.0.1:$PORT"

        private var server: LocalServer? = null
        private var updaterStarted = false
        private const val CHECK_EVERY_MS = 5 * 60 * 1000L
        private val webViews = mutableListOf<java.lang.ref.WeakReference<WebView>>()

        fun register(wv: WebView) { synchronized(webViews) { webViews.add(java.lang.ref.WeakReference(wv)) } }

        // Recarga operador y pantalla de la mesa: la ventana sigue en pantalla completa
        private fun reloadAll() {
            Handler(Looper.getMainLooper()).post {
                synchronized(webViews) {
                    webViews.removeAll { it.get() == null }
                    webViews.forEach { it.get()?.reload() }
                }
            }
        }

        // Revisa actualizaciones cada 5 minutos y las aplica al momento
        fun startUpdater(ctx: Context) {
            if (updaterStarted) return
            updaterStarted = true
            Thread {
                while (true) {
                    if (Updater.checkForUpdates(ctx)) { server?.refresh(); reloadAll() }
                    try { Thread.sleep(CHECK_EVERY_MS) } catch (e: InterruptedException) { break }
                }
            }.apply { isDaemon = true }.start()
        }

        fun isLocal(uri: Uri): Boolean =
            uri.scheme == "http" && (uri.host == "127.0.0.1" || uri.host == "localhost") && uri.port == PORT

        // Un solo servidor para todo el proceso (operador + pantalla de la mesa)
        fun ensureServer(ctx: Context) {
            if (server == null) {
                server = LocalServer(PORT, ctx.applicationContext).also { it.start() }
            }
        }

        @SuppressLint("SetJavaScriptEnabled")
        fun setupWebView(wv: WebView) {
            wv.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                cacheMode = WebSettings.LOAD_DEFAULT
                useWideViewPort = true
                loadWithOverviewMode = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                setGeolocationEnabled(false)
            }
            wv.webChromeClient = WebChromeClient()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        ensureServer(this)

        webView = WebView(this)
        setContentView(webView)
        setupWebView(webView)
        register(webView)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                val local = isLocal(uri)
                if (local && !(uri.path ?: "/").startsWith("/operador")) {
                    // "Abrir Pantalla de la Mesa" → pantalla completa aparte
                    startActivity(Intent(this@MainActivity, DisplayActivity::class.java)
                        .putExtra("url", uri.toString()))
                    return true
                }
                if (!local) {
                    // Solo links https (descargas) → navegador del sistema; el resto se bloquea
                    if (uri.scheme == "https") {
                        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (e: Exception) {}
                    }
                    return true
                }
                return false
            }
        }

        webView.loadUrl("$BASE/operador/")

        startUpdater(applicationContext)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }
}
