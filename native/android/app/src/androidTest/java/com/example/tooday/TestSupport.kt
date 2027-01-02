package com.example.tooday

import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.test.platform.app.InstrumentationRegistry
import androidx.webkit.WebViewCompat
import com.example.tooday.account.AppTokens
import com.example.tooday.account.KeystoreCipher
import com.example.tooday.account.TokenVault
import com.example.tooday.app.AppGraph
import java.net.BindException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.URI
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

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

private fun testVault(): TokenVault =
    TokenVault(KeystoreCipher(), AppGraph.accountDirectory(InstrumentationRegistry.getInstrumentation().targetContext))

fun signInForTest() {
    testVault().save(AppTokens("test-access", "test-refresh"))
}

fun signOutForTest() {
    testVault().clear()
}

class WebOriginServer(private val body: String = "") : AutoCloseable {
    private val socket = ServerSocket().apply {
        reuseAddress = true
        val port = URI(BuildConfig.WEB_ORIGIN).port
        try {
            bind(InetSocketAddress(InetAddress.getLoopbackAddress(), port))
        } catch (error: BindException) {
            close()
            throw IllegalStateException("localhost:$port is taken. Run `adb reverse --remove tcp:$port` before the tests.", error)
        }
    }

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val client = runCatching { socket.accept() }.getOrNull() ?: break
                thread(isDaemon = true) {
                    client.use {
                        val reader = it.getInputStream().bufferedReader()
                        generateSequence { reader.readLine() }.takeWhile { line -> line.isNotEmpty() }.toList()
                        val page = "<!doctype html><meta name=viewport content=\"width=device-width\">$body"
                        it.getOutputStream().write(
                            ("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${page.toByteArray().size}\r\n" +
                                "Cache-Control: no-store\r\nConnection: close\r\n\r\n$page").toByteArray(),
                        )
                    }
                }
            }
        }
    }

    override fun close() {
        socket.close()
    }
}
