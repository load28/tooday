package com.example.tooday.links

import org.junit.Assert.assertEquals
import org.junit.Test

class LinkPolicyTest {
    private fun decide(url: String, isMainFrame: Boolean, webOrigin: String = "https://app.example.com"): LinkDecision {
        val origin = checkNotNull(WebOrigin.fromConfiguration(webOrigin, allowLocalhost = true))
        return LinkPolicy(origin).decide(url, isMainFrame)
    }

    private val frames = listOf(true, false)

    @Test
    fun opensTheWebOrigin() {
        listOf("https://app.example.com/", "https://APP.example.com:443/tasks/1?a=1#b").forEach { url ->
            frames.forEach { isMainFrame ->
                assertEquals("$url main=$isMainFrame", LinkDecision.OPEN, decide(url, isMainFrame))
            }
        }
    }

    @Test
    fun opensOtherHttpsOutsideUnlessInSubframe() {
        listOf(
            "https://example.com/",
            "https://api.example.com/",
            "https://app.example.com:8443/",
            "https://app.example.com.evil.com/",
            "https://evil-app.example.com/",
            "https://app.example.com@evil.com/",
            "https://evil.com/?u=https://app.example.com",
            "https://evil.com/#https://app.example.com",
        ).forEach { url ->
            assertEquals(url, LinkDecision.OPEN_EXTERNALLY, decide(url, isMainFrame = true))
            assertEquals(url, LinkDecision.BLOCK, decide(url, isMainFrame = false))
        }
    }

    @Test
    fun blocksTheRest() {
        listOf(
            "http://app.example.com/",
            "http://evil.com/",
            "http://localhost:3000/",
            "javascript:alert(1)",
            "data:text/html,a",
            "about:blank",
            "blob:https://app.example.com/1",
            "file:///etc/hosts",
            "tooday://app.example.com/",
            "tel:0100000000",
            "intent://app.example.com/",
            "intent://app.example.com/#Intent;scheme=https;package=com.android.chrome;end",
        ).forEach { url ->
            frames.forEach { isMainFrame ->
                assertEquals("$url main=$isMainFrame", LinkDecision.BLOCK, decide(url, isMainFrame))
            }
        }
    }

    @Test
    fun comparesSchemeAndPortOnLocalhost() {
        val webOrigin = "http://localhost:3000"
        assertEquals(LinkDecision.OPEN, decide("http://localhost:3000/tasks", isMainFrame = true, webOrigin = webOrigin))
        assertEquals(LinkDecision.BLOCK, decide("http://localhost:3001/", isMainFrame = true, webOrigin = webOrigin))
        assertEquals(LinkDecision.OPEN_EXTERNALLY, decide("https://localhost:3000/", isMainFrame = true, webOrigin = webOrigin))
    }
}
