package com.example.tooday.webshell

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import com.example.tooday.BuildConfig
import com.example.tooday.links.LinkDecision
import com.example.tooday.links.LinkPolicy
import com.example.tooday.links.WebOrigin

class WebShell(
    context: Context,
    private val webOrigin: WebOrigin,
    private val openExternally: (Uri) -> Unit,
) {
    private val policy = LinkPolicy(webOrigin)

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
