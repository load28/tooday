package com.example.tooday

import android.net.Uri
import android.os.SystemClock
import android.view.MotionEvent
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.tooday.links.WebOrigin
import com.example.tooday.webshell.WebShell
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Collections

@RunWith(AndroidJUnit4::class)
class WebShellTest {
    private data class Decision(val url: String, val isMainFrame: Boolean, val overridden: Boolean)

    private val webOrigin = WebOrigin("https", "app.example.com", 443)
    private val home = "https://app.example.com/"
    private val openedExternally: MutableList<Uri> = Collections.synchronizedList(mutableListOf())
    private val decisions: MutableList<Decision> = Collections.synchronizedList(mutableListOf())
    private lateinit var scenario: ActivityScenario<MainActivity>
    private lateinit var shell: WebShell

    @Before
    fun setUp() {
        scenario = ActivityScenario.launch(MainActivity::class.java)
        scenario.onActivity { activity ->
            shell = WebShell(activity, webOrigin) { openedExternally += it }
            val client = shell.webView.webViewClient
            shell.webView.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    client.shouldOverrideUrlLoading(view, request).also {
                        decisions += Decision(request.url.toString(), request.isForMainFrame, it)
                    }

                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    if (request.url.host == webOrigin.host) {
                        WebResourceResponse("text/html", "utf-8", "<!doctype html>".byteInputStream())
                    } else {
                        null
                    }
            }
            activity.setContentView(shell.webView)
        }
    }

    @After
    fun tearDown() {
        scenario.close()
    }

    private fun loadHome(body: String = "") {
        shell.webView.loadPage(home, "<!doctype html><meta name=viewport content=\"width=device-width\">$body")
    }

    private fun navigate(url: String) {
        shell.webView.evaluate("location.href = \"$url\"")
    }

    private fun decisionFor(url: String): Decision {
        eventually("a decision for $url") { decisions.any { it.url == url } }
        return decisions.first { it.url == url }
    }

    private fun url(): String? = onMain { shell.webView.url }

    @Test
    fun opensOtherHttpsOutsideAndStays() {
        loadHome()
        listOf("https://example.com/path", "https://app_x.example.com/").forEach { url ->
            navigate(url)
            assertEquals(Decision(url, isMainFrame = true, overridden = true), decisionFor(url))
            assertEquals(home, url())
        }
        assertEquals(listOf(Uri.parse("https://example.com/path"), Uri.parse("https://app_x.example.com/")), openedExternally.toList())
    }

    @Test
    fun opensSameOriginUrlsThatStrictParsersReject() {
        listOf(
            "https://app.example.com/next?q=a|b",
            "https://app.example.com/next?q={x}",
            "https://app.example.com/a^b",
            "https://app.example.com/next#a#b",
        ).forEach { target ->
            loadHome()
            navigate(target)
            eventually("$target in the WebView") { url().let { it != null && it != home && it.startsWith("https://app.example.com/") } }
            assertEquals(listOf(false), decisions.filter { it.isMainFrame }.map { it.overridden }.distinct())
            decisions.clear()
        }
        assertEquals(emptyList<Uri>(), openedExternally.toList())
    }

    @Test
    fun opensSameOriginBlankTargetInTheSameWebView() {
        loadHome(
            "<a target=\"_blank\" href=\"https://app.example.com/next\" " +
                "style=\"position:fixed;inset:0;display:block\">next</a>",
        )
        val webView = shell.webView
        onMain {
            val x = webView.width / 2f
            val y = webView.height / 2f
            val downTime = SystemClock.uptimeMillis()
            listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).forEach { action ->
                val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x, y, 0)
                webView.dispatchTouchEvent(event)
                event.recycle()
            }
        }
        eventually("the blank target in the same WebView") { url() == "https://app.example.com/next" }
        assertEquals(emptyList<Uri>(), openedExternally.toList())
    }

    @Test
    fun blocksHttpAndIntentWithoutOpeningOutside() {
        loadHome()
        listOf("http://example.com/", "intent://app.example.com/#Intent;scheme=https;end").forEach { url ->
            navigate(url)
            assertEquals(Decision(url, isMainFrame = true, overridden = true), decisionFor(url))
            assertEquals(home, url())
        }
        assertEquals(emptyList<Uri>(), openedExternally.toList())
    }

    @Test
    fun opensNothingOutsideForSubframes() {
        val intent = "intent://app.example.com/#Intent;scheme=https;end"
        loadHome("<iframe src=\"https://example.com/frame\"></iframe><iframe src=\"$intent\"></iframe>")
        assertEquals(Decision(intent, isMainFrame = false, overridden = true), decisionFor(intent))
        assertEquals(home, url())
        assertEquals(emptyList<Uri>(), openedExternally.toList())
    }

    @Test
    fun configuresTheWebView() {
        onMain {
            val settings = shell.webView.settings
            assertTrue(settings.javaScriptEnabled)
            assertTrue(settings.domStorageEnabled)
            assertFalse(settings.allowFileAccess)
            assertFalse(settings.allowContentAccess)
            assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.mixedContentMode)
            assertFalse(settings.supportMultipleWindows())
        }
    }
}
