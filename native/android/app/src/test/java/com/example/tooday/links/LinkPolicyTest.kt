package com.example.tooday.links

import org.junit.Assert.assertEquals
import org.junit.Test

class LinkPolicyTest {
    private val policy = LinkPolicy(WebOrigin("https", "app.example.com", 443))
    private val frames = listOf(true, false)

    @Test
    fun opensTheWebOrigin() {
        frames.forEach { isMainFrame ->
            assertEquals(LinkDecision.OPEN, policy.decide(WebOrigin("https", "app.example.com", 443), isMainFrame))
        }
    }

    @Test
    fun opensOtherHttpsOutsideUnlessInSubframe() {
        listOf(
            WebOrigin("https", "example.com", 443),
            WebOrigin("https", "api.example.com", 443),
            WebOrigin("https", "app.example.com", 8443),
            WebOrigin("https", "app.example.com.evil.com", 443),
            WebOrigin("https", "app_x.example.com", 443),
        ).forEach { target ->
            assertEquals("$target", LinkDecision.OPEN_EXTERNALLY, policy.decide(target, isMainFrame = true))
            assertEquals("$target", LinkDecision.BLOCK, policy.decide(target, isMainFrame = false))
        }
    }

    @Test
    fun blocksTheRest() {
        listOf(
            WebOrigin("http", "app.example.com", 80),
            WebOrigin("http", "evil.com", 80),
            WebOrigin("http", "localhost", 3000),
            null,
        ).forEach { target ->
            frames.forEach { isMainFrame ->
                assertEquals("$target main=$isMainFrame", LinkDecision.BLOCK, policy.decide(target, isMainFrame))
            }
        }
    }

    @Test
    fun comparesSchemeAndPortOnLocalhost() {
        val localhost = LinkPolicy(WebOrigin("http", "localhost", 3000))
        assertEquals(LinkDecision.OPEN, localhost.decide(WebOrigin("http", "localhost", 3000), isMainFrame = true))
        assertEquals(LinkDecision.BLOCK, localhost.decide(WebOrigin("http", "localhost", 3001), isMainFrame = true))
        assertEquals(LinkDecision.OPEN_EXTERNALLY, localhost.decide(WebOrigin("https", "localhost", 3000), isMainFrame = true))
    }
}
