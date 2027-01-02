package com.example.tooday

import android.content.pm.ActivityInfo
import android.graphics.Rect
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Collections
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class MainActivityTest {
    private val safeArea = WindowInsetsCompat.Type.systemBars() or
        WindowInsetsCompat.Type.displayCutout() or
        WindowInsetsCompat.Type.ime()
    private lateinit var scenario: ActivityScenario<MainActivity>
    private lateinit var server: WebOriginServer

    @Before
    fun setUp() {
        signInForTest()
        server = WebOriginServer()
        scenario = ActivityScenario.launch(MainActivity::class.java)
    }

    @After
    fun tearDown() {
        withActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED }
        scenario.close()
        server.close()
        signOutForTest()
    }

    private fun <T> withActivity(block: (MainActivity) -> T): T {
        val result = AtomicReference<T>()
        scenario.onActivity { result.set(block(it)) }
        return result.get()
    }

    private fun webView(): WebView {
        eventually("the web screen") { withActivity { it.window.decorView.findWebView() } != null }
        return withActivity { checkNotNull(it.window.decorView.findWebView()) }
    }

    private fun rootInsets(type: Int): Insets =
        withActivity { ViewCompat.getRootWindowInsets(it.window.decorView)?.getInsets(type) ?: Insets.NONE }

    private fun assertKeepsTheWebViewInsideTheSafeArea() {
        val webView = webView()
        val dispatched = Collections.synchronizedList(mutableListOf<Insets>())
        withActivity {
            ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
                dispatched += insets.getInsets(safeArea)
                ViewCompat.onApplyWindowInsets(view, insets)
            }
            ViewCompat.requestApplyInsets(it.window.decorView)
        }
        eventually("the WebView laid out inside the safe area") {
            val area = rootInsets(safeArea)
            val (width, height) = withActivity { it.window.decorView.width to it.window.decorView.height }
            onMain { webView.screenRect() } == Rect(area.left, area.top, width - area.right, height - area.bottom)
        }
        assertTrue("insets dispatched to the WebView: $dispatched", dispatched.all { it == Insets.NONE })
    }

    @Test
    fun opensTheConfiguredWebOrigin() {
        val webView = webView()
        eventually("${BuildConfig.WEB_ORIGIN} in the WebView") { onMain { webView.url } == "${BuildConfig.WEB_ORIGIN}/" }
    }

    @Test
    fun keepsTheWebViewBetweenTheStatusBarAndTheNavigationBar() {
        val bars = rootInsets(WindowInsetsCompat.Type.systemBars())
        assertTrue("status bar $bars", bars.top > 0)
        assertTrue("navigation bar $bars", bars.bottom > 0)
        assertKeepsTheWebViewInsideTheSafeArea()
    }

    @Test
    fun keepsTheWebViewBesideTheCutoutInLandscape() {
        withActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
        eventually("the cutout on a side") {
            val cutout = rootInsets(WindowInsetsCompat.Type.displayCutout())
            val bars = rootInsets(WindowInsetsCompat.Type.systemBars())
            cutout.left > bars.left || cutout.right > bars.right
        }
        assertKeepsTheWebViewInsideTheSafeArea()
    }

    @Test
    fun keepsTheWebViewAboveTheKeyboard() {
        val webView = webView()
        webView.loadPage(
            "http://localhost:3000/",
            "<!doctype html><meta name=viewport content=\"width=device-width\"><input autofocus>",
        )
        withActivity {
            webView.requestFocus()
            WindowCompat.getInsetsController(it.window, webView).show(WindowInsetsCompat.Type.ime())
        }
        webView.evaluate("document.querySelector('input').focus()")
        eventually("the keyboard to show") { rootInsets(WindowInsetsCompat.Type.ime()).bottom > 0 }
        assertKeepsTheWebViewInsideTheSafeArea()
    }
}
