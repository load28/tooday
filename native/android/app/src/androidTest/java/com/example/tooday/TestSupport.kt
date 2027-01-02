package com.example.tooday

import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewCompat
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

fun <T> onMain(block: () -> T): T {
    val result = AtomicReference<T>()
    InstrumentationRegistry.getInstrumentation().runOnMainSync { result.set(block()) }
    return result.get()
}

fun eventually(what: String, timeoutMillis: Long = 10_000, condition: () -> Boolean) {
    val deadline = SystemClock.uptimeMillis() + timeoutMillis
    while (!condition()) {
        check(SystemClock.uptimeMillis() < deadline) { "timed out waiting for $what" }
        SystemClock.sleep(50)
    }
}

fun WebView.evaluate(script: String): String {
    val result = AtomicReference<String>()
    val done = CountDownLatch(1)
    onMain {
        evaluateJavascript(script) {
            result.set(it)
            done.countDown()
        }
    }
    check(done.await(10, TimeUnit.SECONDS)) { "script did not finish: $script" }
    return result.get()
}

fun WebView.loadPage(baseUrl: String, html: String) {
    onMain { loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", baseUrl) }
    eventually("$baseUrl to load") { onMain { url } == baseUrl && evaluate("document.readyState") == "\"complete\"" }
    val drawn = CountDownLatch(1)
    onMain {
        WebViewCompat.postVisualStateCallback(this, 0) { drawn.countDown() }
    }
    check(drawn.await(10, TimeUnit.SECONDS)) { "$baseUrl was not drawn" }
}

fun View.findWebView(): WebView? =
    when (this) {
        is WebView -> this
        is ViewGroup -> (0 until childCount).firstNotNullOfOrNull { getChildAt(it).findWebView() }
        else -> null
    }

fun View.screenRect(): android.graphics.Rect {
    val location = IntArray(2)
    getLocationOnScreen(location)
    return android.graphics.Rect(location[0], location[1], location[0] + width, location[1] + height)
}

fun signInForTest() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    com.example.tooday.account.TokenVault(com.example.tooday.account.KeystoreCipher(), MainActivity.accountDirectory(context))
        .save(com.example.tooday.account.AppTokens("test-access", "test-refresh"))
}

fun signOutForTest() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    com.example.tooday.account.TokenVault(com.example.tooday.account.KeystoreCipher(), MainActivity.accountDirectory(context)).clear()
}
