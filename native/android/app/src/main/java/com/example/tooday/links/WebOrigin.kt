package com.example.tooday.links

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

data class WebOrigin(val scheme: String, val host: String, val port: Int) {
    val url: String get() = "$scheme://$host:$port/"

    companion object {
        private val defaultPorts = mapOf("https" to 443, "http" to 80)

        fun fromConfiguration(value: String, allowLocalhost: Boolean): WebOrigin? {
            val uri = parse(value) ?: return null
            val hasOnlyOrigin = uri.rawUserInfo == null &&
                uri.rawPath.isNullOrEmpty() &&
                uri.rawQuery == null &&
                uri.rawFragment == null
            if (!hasOnlyOrigin) return null
            val origin = of(uri) ?: return null
            val allowed = origin.scheme == "https" ||
                (allowLocalhost && origin.scheme == "http" && origin.host == "localhost")
            return origin.takeIf { allowed }
        }

        fun of(url: String): WebOrigin? = parse(url)?.let(::of)

        private fun of(uri: URI): WebOrigin? {
            val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
            val defaultPort = defaultPorts[scheme] ?: return null
            val host = uri.host?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: return null
            val port = if (uri.port == -1) defaultPort else uri.port
            return WebOrigin(scheme, host, port)
        }

        private fun parse(value: String): URI? =
            try {
                URI(value)
            } catch (_: URISyntaxException) {
                null
            }
    }
}
