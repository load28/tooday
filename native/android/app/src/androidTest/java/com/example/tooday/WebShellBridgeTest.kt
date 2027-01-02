package com.example.tooday

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.tooday.bridge.BridgeHandler
import com.example.tooday.bridge.BridgeReply
import com.example.tooday.links.WebOrigin
import com.example.tooday.webshell.WebShell
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WebShellBridgeTest {
    private val webOrigin = WebOrigin("https", "app.example.com", 443)
    private lateinit var scenario: ActivityScenario<MainActivity>
    private lateinit var shell: WebShell

    private val page = """
        <!doctype html><script>
        window.answers = [];
        if (window.tooday) window.tooday.addEventListener('message', (event) => window.answers.push(event.data));
        </script>
    """.trimIndent()
    private var slowReply: ((BridgeReply) -> Unit)? = null

    private fun open(host: String = webOrigin.host, port: Int? = null) {
        scenario = ActivityScenario.launch(MainActivity::class.java)
        scenario.onActivity { activity ->
            shell = WebShell(
                activity,
                webOrigin,
                listOf(
                    BridgeHandler("session.end") { _, reply -> reply(BridgeReply.Result(JSONObject().put("status", "ended"))) },
                    BridgeHandler("session.renew") { _, reply -> slowReply = reply },
                ),
            ) {}
            shell.webView.webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                    WebResourceResponse("text/html", "utf-8", page.byteInputStream())
            }
            activity.setContentView(shell.webView)
            shell.webView.loadUrl(if (port == null) "https://$host/" else "https://$host:$port/")
        }
        eventually("page") { shell.webView.evaluate("typeof window.answers") == "\"object\"" }
    }

    @After
    fun tearDown() {
        scenario.close()
    }

    private fun send(message: String) {
        shell.webView.evaluate("window.tooday && window.tooday.postMessage(${JSONObject.quote(message)})")
    }

    private fun answers(): String = shell.webView.evaluate("JSON.stringify(window.answers || [])")

    @Test
    fun answersInitializeWithTheRegisteredCapabilities() {
        open()
        send("""{"jsonrpc":"2.0","id":"1","method":"initialize","params":{"protocol":1}}""")
        eventually("initialize answer") { answers().contains("capabilities") }
        val answer = JSONObject(org.json.JSONArray(JSONObject("{\"a\":${answers()}}").getString("a")).getString(0))
        assertEquals("1", answer.getString("id"))
        assertEquals("session.end", answer.getJSONObject("result").getJSONArray("capabilities").getString(0))
    }

    @Test
    fun answersAHandlerOnTheWebOrigin() {
        open()
        send("""{"jsonrpc":"2.0","id":"2","method":"session.end","params":{}}""")
        eventually("session.end answer") { answers().contains("ended") }
    }

    @Test
    fun exposesNoBridgeToAnotherOrigin() {
        open(host = "other.example.com")
        assertEquals("\"undefined\"", shell.webView.evaluate("typeof window.tooday"))
    }

    @Test
    fun exposesNoBridgeToAnOriginThatDiffersOnlyInPort() {
        open(port = 8443)
        assertEquals("\"undefined\"", shell.webView.evaluate("typeof window.tooday"))
    }

    @Test
    fun ignoresASubframeOfTheSameOrigin() {
        open()
        shell.webView.evaluate(
            """
            const frame = document.createElement('iframe');
            frame.src = '/frame';
            frame.onload = () => {
              frame.contentWindow.tooday.addEventListener('message', (event) => window.answers.push('frame:' + event.data));
              frame.contentWindow.tooday.postMessage('{"jsonrpc":"2.0","id":"f","method":"initialize","params":{"protocol":1}}');
              window.frameSent = true;
            };
            document.body.appendChild(frame);
            """.trimIndent(),
        )
        eventually("frame message") { shell.webView.evaluate("window.frameSent === true") == "true" }
        Thread.sleep(500)
        assertEquals("\"[]\"", answers())
    }

    @Test
    fun ignoresAMessageThatIsNotAString() {
        open()
        shell.webView.evaluate("window.tooday.postMessage(new TextEncoder().encode('{\"jsonrpc\":\"2.0\",\"id\":\"b\",\"method\":\"initialize\",\"params\":{\"protocol\":1}}').buffer)")
        Thread.sleep(500)
        assertEquals("\"[]\"", answers())
    }

    @Test
    fun deliversOneAnswerWhenTwoThreadsReplyOnTheSameDocument() {
        open()
        send("""{"jsonrpc":"2.0","id":"both","method":"session.renew","params":{}}""")
        eventually("renew arrives") { slowReply != null }
        val start = java.util.concurrent.CountDownLatch(1)
        val threads = List(2) {
            kotlin.concurrent.thread {
                start.await()
                slowReply!!(BridgeReply.Result(JSONObject().put("status", "renewed")))
            }
        }
        start.countDown()
        threads.forEach { it.join() }
        eventually("renew answer") { answers().contains("renewed") }
        Thread.sleep(500)
        assertEquals(1, org.json.JSONArray(JSONObject("{\"a\":${answers()}}").getString("a")).length())
    }

    @Test
    fun dropsALateAnswerAfterTheDocumentChanges() {
        open()
        send("""{"jsonrpc":"2.0","id":"late","method":"session.renew","params":{}}""")
        eventually("renew arrives") { slowReply != null }
        onMain { shell.webView.loadUrl("https://${webOrigin.host}/next") }
        eventually("next page") { onMain { shell.webView.url }?.endsWith("/next") == true && shell.webView.evaluate("typeof window.answers") == "\"object\"" }
        Thread.sleep(50)
        kotlin.concurrent.thread { slowReply!!(BridgeReply.Result(JSONObject().put("status", "renewed"))) }.join()
        Thread.sleep(500)
        assertEquals("\"[]\"", answers())
    }
}
