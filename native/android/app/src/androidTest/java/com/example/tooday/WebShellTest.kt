package com.example.tooday

import android.net.Uri
import android.os.SystemClock
import android.view.MotionEvent
import android.webkit.WebSettings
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
    private val webOrigin = WebOrigin("https", "app.example.com", 443)
    private val home = "https://app.example.com/"
    private val openedExternally: MutableList<Uri> = Collections.synchronizedList(mutableListOf())
    private lateinit var scenario: ActivityScenario<MainActivity>
    private lateinit var shell: WebShell

    @Before
    fun setUp() {
        scenario = ActivityScenario.launch(MainActivity::class.java)
        scenario.onActivity { activity ->
            shell = WebShell(activity, webOrigin) { openedExternally += it }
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

    private fun assertStaysHome() {
        SystemClock.sleep(1_500)
        assertEquals(home, onMain { shell.webView.url })
    }

    @Test
    fun opensOtherHttpsOutsideAndStays() {
        loadHome()
        navigate("https://example.com/path")
        eventually("a link opened outside") { openedExternally.isNotEmpty() }
        assertStaysHome()
        assertEquals(listOf(Uri.parse("https://example.com/path")), openedExternally.toList())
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
        eventually("the blank target in the same WebView") { onMain { webView.url } == "https://app.example.com/next" }
        assertEquals(emptyList<Uri>(), openedExternally.toList())
    }

    @Test
    fun blocksHttpAndIntentWithoutOpeningOutside() {
        loadHome()
        listOf("http://example.com/", "intent://app.example.com/#Intent;scheme=https;end").forEach { url ->
            navigate(url)
            assertStaysHome()
        }
        assertEquals(emptyList<Uri>(), openedExternally.toList())
    }

    @Test
    fun opensNothingOutsideForSubframes() {
        loadHome("<iframe src=\"https://example.com/frame\"></iframe><iframe src=\"intent://app.example.com/#Intent;scheme=https;end\"></iframe>")
        assertStaysHome()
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
