package com.example.tooday.webshell

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import com.example.tooday.BuildConfig
import com.example.tooday.bridge.BridgeHandler
import com.example.tooday.bridge.Dispatcher
import com.example.tooday.links.LinkDecision
import com.example.tooday.links.LinkPolicy
import com.example.tooday.links.WebOrigin

class WebShell(
    context: Context,
    private val webOrigin: WebOrigin,
    handlers: List<BridgeHandler> = emptyList(),
    events: Map<String, (Any?) -> Unit> = emptyMap(),
    private val onRenderGone: () -> Unit = {},
    private val onLoadFailed: () -> Unit = {},
    private val openExternally: (Uri) -> Unit,
) {
    private val policy = LinkPolicy(webOrigin)
    private val dispatcher = Dispatcher(handlers, events)
    private val main = Handler(Looper.getMainLooper())
    private var destroyed = false

    init {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    }

    val webView: WebView = WebView(context).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.setSupportMultipleWindows(false)
        webViewClient = Navigator()
        WebViewCompat.addWebMessageListener(this, BRIDGE_NAME, setOf(webOrigin.bridgeRule)) { _, message, _, isMainFrame, reply ->
            if (!isMainFrame || message.type != WebMessageCompat.TYPE_STRING) return@addWebMessageListener
            val text = message.data ?: return@addWebMessageListener
            dispatcher.receive(text) { answer ->
                if (Looper.myLooper() == Looper.getMainLooper()) {
                    if (!destroyed) reply.postMessage(answer)
                } else {
                    main.post { if (!destroyed) reply.postMessage(answer) }
                }
            }
        }
    }

    companion object {
        const val BRIDGE_NAME = "tooday"
        const val COOKIES_CHANGED = "cookies.changed"
    }

    fun start() {
        webView.loadUrl(webOrigin.url)
    }

    fun destroy() {
        if (destroyed) return
        destroyed = true
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
    }

    private inner class Navigator : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            when (policy.decide(request.url.webOrigin(), request.isForMainFrame)) {
                LinkDecision.OPEN -> false
                LinkDecision.OPEN_EXTERNALLY -> {
                    openExternally(request.url)
                    true
                }
                LinkDecision.BLOCK -> true
            }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame && !destroyed) onLoadFailed()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (!destroyed) {
                destroy()
                onRenderGone()
            }
            return true
        }
    }
}

internal fun Uri.webOrigin(): WebOrigin? = WebOrigin.of(scheme, host, port)
