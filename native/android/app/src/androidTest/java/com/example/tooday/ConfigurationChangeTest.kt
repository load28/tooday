package com.example.tooday

import android.app.Activity
import android.app.Application
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Bundle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class ConfigurationChangeTest {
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
        shell("cmd uimode night no")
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

    private fun shell(command: String) {
        InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand(command).close()
    }

    private fun assertKeepsTheActivityAndTheWebView(what: String, change: (MainActivity) -> Unit, changed: (MainActivity) -> Boolean) {
        val activity = withActivity { it }
        eventually("the web screen") { withActivity { it.window.decorView.findWebView() } != null }
        val webView = withActivity { it.window.decorView.findWebView() }
        val destroyed = AtomicInteger()
        val callbacks = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityDestroyed(activity: Activity) {
                destroyed.incrementAndGet()
            }

            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}

            override fun onActivityStarted(activity: Activity) {}

            override fun onActivityResumed(activity: Activity) {}

            override fun onActivityPaused(activity: Activity) {}

            override fun onActivityStopped(activity: Activity) {}

            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        }
        withActivity { it.application.registerActivityLifecycleCallbacks(callbacks) }
        withActivity(change)
        eventually(what) { withActivity(changed) }
        withActivity { it.application.unregisterActivityLifecycleCallbacks(callbacks) }
        assertEquals("activities destroyed", 0, destroyed.get())
        assertSame(activity, withActivity { it })
        assertSame(webView, withActivity { it.window.decorView.findWebView() })
    }

    @Test
    fun keepsTheActivityAndTheWebViewWhenRotated() {
        assertKeepsTheActivityAndTheWebView(
            "the window laid out in landscape",
            change = { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE },
            changed = {
                it.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE &&
                    it.window.decorView.width > it.window.decorView.height
            },
        )
    }

    @Test
    fun keepsTheActivityAndTheWebViewWhenTheDarkThemeTurnsOn() {
        assertKeepsTheActivityAndTheWebView(
            "the night mode",
            change = { shell("cmd uimode night yes") },
            changed = {
                it.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            },
        )
    }
}
