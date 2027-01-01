package com.example.tooday.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WebOriginTest {
    private val webOrigin = WebOrigin("https", "app.example.com", 443)

    @Test
    fun readsConfiguration() {
        listOf(
            "https://app.example.com" to WebOrigin("https", "app.example.com", 443),
            "HTTPS://App.Example.COM" to WebOrigin("https", "app.example.com", 443),
            "https://app.example.com:443" to WebOrigin("https", "app.example.com", 443),
            "https://app.example.com:8443" to WebOrigin("https", "app.example.com", 8443),
            "http://localhost:3000" to WebOrigin("http", "localhost", 3000),
            "http://localhost" to WebOrigin("http", "localhost", 80),
        ).forEach { (value, origin) ->
            assertEquals(value, origin, WebOrigin.fromConfiguration(value, allowLocalhost = true))
        }
    }

    @Test
    fun rejectsConfiguration() {
        listOf(
            "",
            "app.example.com",
            "https://",
            "http:",
            "http://app.example.com",
            "http://localhost.example.com",
            "http://127.0.0.1:3000",
            "ftp://app.example.com",
            "https://app.example.com/",
            "https://app.example.com/tasks",
            "https://app.example.com?a=1",
            "https://app.example.com#a",
            "https://user@app.example.com",
            "https://user:word@app.example.com",
        ).forEach { value ->
            assertNull(value, WebOrigin.fromConfiguration(value, allowLocalhost = true))
        }
    }

    @Test
    fun rejectsLocalhostUnlessAllowed() {
        listOf("http://localhost:3000", "http://localhost").forEach { value ->
            assertNull(value, WebOrigin.fromConfiguration(value, allowLocalhost = false))
        }
        assertEquals(webOrigin, WebOrigin.fromConfiguration("https://app.example.com", allowLocalhost = false))
    }

    @Test
    fun sameOrigin() {
        listOf(
            "https://app.example.com",
            "https://APP.example.com/tasks?a=1#b",
            "https://app.example.com:443/",
        ).forEach { value ->
            assertEquals(value, webOrigin, WebOrigin.of(value))
        }
    }

    @Test
    fun otherOrigin() {
        listOf(
            "https://app.example.com:8443/",
            "https://api.example.com/",
            "https://example.com/",
            "https://app.example.com./",
            "intent://app.example.com/",
        ).forEach { value ->
            assertNotEquals(value, webOrigin, WebOrigin.of(value))
        }
    }

    @Test
    fun schemeIsPartOfTheOrigin() {
        assertNotEquals(
            WebOrigin.fromConfiguration("http://localhost:3000", allowLocalhost = true),
            WebOrigin.fromConfiguration("https://localhost:3000", allowLocalhost = true),
        )
    }

    @Test
    fun urlHasTheSameOrigin() {
        listOf("https://app.example.com", "http://localhost:3000").forEach { value ->
            val origin = WebOrigin.fromConfiguration(value, allowLocalhost = true)
            assertEquals(value, origin, origin?.let { WebOrigin.of(it.url) })
        }
    }
}
