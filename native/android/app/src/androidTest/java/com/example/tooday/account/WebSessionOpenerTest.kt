package com.example.tooday.account

import android.webkit.CookieManager
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WebSessionOpenerTest {
    private class Server(private val respond: (String) -> String) {
        val socket = ServerSocket(0)
        val requests = CopyOnWriteArrayList<List<String>>()
        val origin = "http://localhost:${socket.localPort}"

        init {
            thread(isDaemon = true) {
                while (!socket.isClosed) {
                    val client = runCatching { socket.accept() }.getOrNull() ?: break
                    client.use {
                        val reader = it.getInputStream().bufferedReader()
                        val lines = generateSequence { reader.readLine() }.takeWhile { line -> line.isNotEmpty() }.toList()
                        requests += lines
                        val path = lines.firstOrNull()?.split(" ")?.getOrNull(1) ?: ""
                        it.getOutputStream().write(respond(path).toByteArray())
                    }
                }
            }
        }
    }

    private val servers = mutableListOf<Server>()
    private val ticket = "ab".repeat(32)

    @After
    fun stop() {
        servers.forEach { it.socket.close() }
        CookieManager.getInstance().removeAllCookies(null)
    }

    private fun serve(respond: (String) -> String) = Server(respond).also { servers += it }

    private fun open(origin: String, timeoutMillis: Long = 10_000): Boolean {
        val result = CountDownLatch(1)
        var opened = false
        WebSessionOpener(ApplicationProvider.getApplicationContext(), origin, timeoutMillis).open(ticket) {
            opened = it
            result.countDown()
        }
        assertTrue(result.await(20, TimeUnit.SECONDS))
        return opened
    }

    private fun reply(status: String, vararg headers: String) =
        "HTTP/1.1 $status\r\nContent-Length: 0\r\nConnection: close\r\n" + headers.joinToString("") { "$it\r\n" } + "\r\n"

    @Test
    fun sendsTheTicketInAHeaderAndKeepsTheCookie() {
        val server = serve { reply("200 OK", "Set-Cookie: session=web; Path=/; HttpOnly", "Cache-Control: no-store") }
        assertTrue(open(server.origin))
        val request = server.requests.first()
        assertEquals("GET /auth/web-session HTTP/1.1", request.first())
        assertTrue(request.any { it.equals("X-Web-Ticket: $ticket", ignoreCase = true) })
        assertTrue(CookieManager.getInstance().getCookie(server.origin).orEmpty().contains("session=web"))
    }

    @Test
    fun reportsARejectedTicket() {
        for (status in listOf("401 Unauthorized", "429 Too Many Requests", "500 Internal Server Error")) {
            val server = serve { reply(status) }
            assertFalse(status, open(server.origin))
        }
    }

    @Test
    fun doesNotFollowARedirectWithTheTicket() {
        val server = serve { path -> if (path == "/auth/web-session") reply("302 Found", "Location: /elsewhere") else reply("200 OK") }
        assertFalse(open(server.origin))
        Thread.sleep(300)
        assertEquals(1, server.requests.size)
    }

    @Test
    fun givesUpWhenTheServerIsGone() {
        val server = serve { reply("200 OK") }
        server.socket.close()
        assertFalse(open(server.origin, timeoutMillis = 3_000))
    }
}
