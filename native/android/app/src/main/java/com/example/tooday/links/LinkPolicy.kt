package com.example.tooday.links

enum class LinkDecision { OPEN, OPEN_EXTERNALLY, BLOCK }

class LinkPolicy(private val webOrigin: WebOrigin) {
    fun decide(url: String, isMainFrame: Boolean): LinkDecision {
        val origin = WebOrigin.of(url) ?: return LinkDecision.BLOCK
        return when {
            origin == webOrigin -> LinkDecision.OPEN
            isMainFrame && origin.scheme == "https" -> LinkDecision.OPEN_EXTERNALLY
            else -> LinkDecision.BLOCK
        }
    }
}
