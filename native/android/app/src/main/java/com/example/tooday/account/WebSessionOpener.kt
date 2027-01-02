package com.example.tooday.account

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient

class WebSessionOpener(
    private val context: Context,
    bffOrigin: String,
    private val timeoutMillis: Long = 10_000,
) {
    val target: String = WebSessionLoad.target(bffOrigin)
    private val main = Handler(Looper.getMainLooper())

    fun open(ticket: String, done: (Boolean) -> Unit) {
        main.post { start(ticket, done) }
    }

    private fun start(ticket: String, done: (Boolean) -> Unit) {
        val load = WebSessionLoad(target)
        val webView = WebView(context)
        var finished = false
        val finish = { outcome: Boolean? ->
            if (!finished && outcome != null) {
                finished = true
                main.removeCallbacksAndMessages(load)
                webView.stopLoading()
                webView.webViewClient = WebViewClient()
                webView.destroy()
                if (outcome) CookieManager.getInstance().flush()
                done(outcome)
            }
        }
        webView.settings.javaScriptEnabled = false
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                load.redirected()
                return true
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame) load.mainFrameFailed()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) {
                    load.mainFrameFailed()
                    finish(load.finished(null))
                }
            }

            override fun onPageFinished(view: WebView, url: String?) {
                finish(load.finished(url))
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                load.mainFrameFailed()
                finish(load.finished(null))
                return true
            }
        }
        main.postAtTime({ finish(load.timedOut()) }, load, android.os.SystemClock.uptimeMillis() + timeoutMillis)
        webView.loadUrl(target, mapOf(TICKET_HEADER to ticket))
    }

    companion object {
        const val TICKET_HEADER = "X-Web-Ticket"
    }
}
