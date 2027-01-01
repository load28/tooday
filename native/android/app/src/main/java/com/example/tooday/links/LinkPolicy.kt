package com.example.tooday.links

enum class LinkDecision { OPEN, OPEN_EXTERNALLY, BLOCK }

class LinkPolicy(private val webOrigin: WebOrigin) {
    fun decide(target: WebOrigin?, isMainFrame: Boolean): LinkDecision =
        when {
            target == null -> LinkDecision.BLOCK
            target == webOrigin -> LinkDecision.OPEN
            isMainFrame && target.scheme == "https" -> LinkDecision.OPEN_EXTERNALLY
            else -> LinkDecision.BLOCK
        }
}
