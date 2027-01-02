package com.example.tooday

import android.os.SystemClock
import android.webkit.WebView
import android.widget.Button
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class WebRecoveryTest {
    private var server: WebOriginServer? = null
    private var scenario: ActivityScenario<MainActivity>? = null

    @Before
    fun setUp() {
        signInForTest()
    }

    @After
    fun tearDown() {
        scenario?.close()
        server?.close()
        signOutForTest()
    }

    private fun launch() {
        scenario = ActivityScenario.launch(MainActivity::class.java)
    }

    private fun <T> withActivity(block: (MainActivity) -> T): T {
        val result = AtomicReference<T>()
        checkNotNull(scenario).onActivity { result.set(block(it)) }
        return result.get()
    }

    private fun webView(): WebView? = withActivity { it.window.decorView.findWebView() }

    private fun loadedWebView(): WebView {
        eventually("the web origin in a WebView") {
            webView()?.let { onMain { it.url } } == "${BuildConfig.WEB_ORIGIN}/"
        }
        return checkNotNull(webView())
    }

    private fun crash(webView: WebView) {
        onMain { webView.loadUrl("chrome://crash") }
    }

    private fun assertShowsTheFailureScreen() {
        eventually("the failure screen") {
            withActivity { activity ->
                activity.window.decorView.findWebView() == null &&
                    activity.window.decorView.findButton()?.text == activity.getString(R.string.app_retry)
            }
        }
    }

    private fun android.view.View.findButton(): Button? =
        when (this) {
            is Button -> this
            is android.view.ViewGroup -> (0 until childCount).firstNotNullOfOrNull { getChildAt(it).findButton() }
            else -> null
        }

    @Test
    fun opensAFreshWebViewWhenTheRendererIsGone() {
        server = WebOriginServer()
        launch()
        val crashed = loadedWebView()
        crash(crashed)
        eventually("a fresh WebView") { webView().let { it != null && it !== crashed } }
        assertNotSame(crashed, loadedWebView())
    }

    @Test
    fun showsTheFailureScreenWhenTheRendererIsGoneTwiceInAMinute() {
        server = WebOriginServer()
        launch()
        val first = loadedWebView()
        crash(first)
        eventually("a fresh WebView") { webView().let { it != null && it !== first } }
        crash(loadedWebView())
        assertShowsTheFailureScreen()
    }

    @Test
    fun keepsTheWebWhenOnlyAnImageFailsToLoad() {
        server = WebOriginServer("<img src=\"http://localhost:1/missing.png\">")
        launch()
        val webView = loadedWebView()
        eventually("the page to finish loading") { webView.evaluate("document.readyState") == "\"complete\"" }
        SystemClock.sleep(1_000)
        assertSame(webView, webView())
    }

    @Test
    fun showsTheFailureScreenWhenTheWebOriginDoesNotAnswer() {
        launch()
        assertShowsTheFailureScreen()
    }
}
