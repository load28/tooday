package com.example.tooday.links

import java.net.URI
import java.net.URISyntaxException
import java.util.Locale

data class WebOrigin(val scheme: String, val host: String, val port: Int) {
    val url: String get() = "$scheme://$host:$port/"

    val bridgeRule: String
        get() = if (defaultPorts[scheme] == port) "$scheme://$host" else "$scheme://$host:$port"

    companion object {
        private val defaultPorts = mapOf("https" to 443, "http" to 80)

        fun fromConfiguration(value: String, allowLocalhost: Boolean): WebOrigin? {
            val uri = parse(value) ?: return null
            val hasOnlyOrigin = uri.rawUserInfo == null &&
                uri.rawPath.isNullOrEmpty() &&
                uri.rawQuery == null &&
                uri.rawFragment == null
            if (!hasOnlyOrigin) return null
            val origin = of(uri.scheme, uri.host, uri.port) ?: return null
            val allowed = origin.scheme == "https" ||
                (allowLocalhost && origin.scheme == "http" && origin.host == "localhost")
            return origin.takeIf { allowed }
        }

        fun of(scheme: String?, host: String?, port: Int): WebOrigin? {
            val lowerScheme = scheme?.lowercase(Locale.ROOT) ?: return null
            val defaultPort = defaultPorts[lowerScheme] ?: return null
            val lowerHost = host?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() } ?: return null
            return WebOrigin(lowerScheme, lowerHost, if (port == -1) defaultPort else port)
        }

        private fun parse(value: String): URI? =
            try {
                URI(value)
            } catch (_: URISyntaxException) {
                null
            }
    }
}
