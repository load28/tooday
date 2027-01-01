package com.example.tooday

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.example.tooday.links.LinkDecision
import com.example.tooday.links.LinkPolicy
import com.example.tooday.links.WebOrigin
import com.example.tooday.webshell.webOrigin
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class UrlDecisionTest {
    private val policy = LinkPolicy(WebOrigin("https", "app.example.com", 443))

    private fun decide(url: String, isMainFrame: Boolean): LinkDecision = policy.decide(Uri.parse(url).webOrigin(), isMainFrame)

    @Test
    fun opensTheWebOrigin() {
        listOf(
            "https://app.example.com/",
            "https://APP.example.com:443/tasks/1?a=1#b",
            "https://app.example.com/?q=a|b",
            "https://app.example.com/?q={x}",
            "https://app.example.com/a^b",
            "https://app.example.com/#a#b",
        ).forEach { url ->
            listOf(true, false).forEach { isMainFrame ->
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
            "https://app_x.example.com/",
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
            listOf(true, false).forEach { isMainFrame ->
                assertEquals("$url main=$isMainFrame", LinkDecision.BLOCK, decide(url, isMainFrame))
            }
        }
    }
}
