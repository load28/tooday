package com.example.tooday.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.net.URI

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
    fun readsComponents() {
        listOf(
            Triple("https", "app.example.com", -1),
            Triple("HTTPS", "APP.example.com", -1),
            Triple("https", "app.example.com", 443),
        ).forEach { (scheme, host, port) ->
            assertEquals("$scheme $host $port", webOrigin, WebOrigin.of(scheme, host, port))
        }
        assertEquals(WebOrigin("http", "localhost", 80), WebOrigin.of("http", "localhost", -1))
        assertEquals(WebOrigin("https", "app_x.example.com", 443), WebOrigin.of("https", "app_x.example.com", -1))
    }

    @Test
    fun otherOrigin() {
        listOf(
            Triple("https", "app.example.com", 8443),
            Triple("https", "api.example.com", -1),
            Triple("https", "example.com", -1),
            Triple("https", "app.example.com.", -1),
            Triple("http", "app.example.com", -1),
        ).forEach { (scheme, host, port) ->
            assertNotEquals("$scheme $host $port", webOrigin, WebOrigin.of(scheme, host, port))
        }
    }

    @Test
    fun readsNothingButWebSchemesWithAHost() {
        listOf(
            Triple("intent", "app.example.com", -1),
            Triple("tooday", "app.example.com", -1),
            Triple("file", "", -1),
            Triple("javascript", null, -1),
            Triple(null, "app.example.com", -1),
            Triple("https", null, -1),
            Triple("https", "", -1),
        ).forEach { (scheme, host, port) ->
            assertNull("$scheme $host $port", WebOrigin.of(scheme, host, port))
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
            val origin = checkNotNull(WebOrigin.fromConfiguration(value, allowLocalhost = true))
            val url = URI(origin.url)
            assertEquals(value, origin, WebOrigin.of(url.scheme, url.host, url.port))
        }
    }

    @Test
    fun bridgeRuleDropsOnlyTheDefaultPort() {
        assertEquals("https://app.example.com", WebOrigin("https", "app.example.com", 443).bridgeRule)
        assertEquals("https://app.example.com:8443", WebOrigin("https", "app.example.com", 8443).bridgeRule)
        assertEquals("http://localhost:3000", WebOrigin("http", "localhost", 3000).bridgeRule)
        assertEquals("http://localhost", WebOrigin("http", "localhost", 80).bridgeRule)
    }
}
