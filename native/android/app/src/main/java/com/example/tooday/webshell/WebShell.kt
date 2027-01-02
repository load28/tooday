package com.example.tooday.webshell

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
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
    private val openExternally: (Uri) -> Unit,
) {
    private val policy = LinkPolicy(webOrigin)
    private val dispatcher = Dispatcher(handlers, mapOf(COOKIES_CHANGED to { CookieManager.getInstance().flush() }))
    private val main = Handler(Looper.getMainLooper())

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
                if (Looper.myLooper() == Looper.getMainLooper()) reply.postMessage(answer) else main.post { reply.postMessage(answer) }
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
    }
}

internal fun Uri.webOrigin(): WebOrigin? = WebOrigin.of(scheme, host, port)
