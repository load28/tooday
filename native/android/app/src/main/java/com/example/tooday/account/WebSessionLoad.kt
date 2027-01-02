package com.example.tooday.account

class WebSessionLoad(private val target: String) {
    private var failed = false
    var result: Boolean? = null
        private set

    fun redirected() {
        failed = true
    }

    fun mainFrameFailed() {
        failed = true
    }

    fun finished(url: String?): Boolean? {
        if (result == null) result = !failed && url == target
        return result
    }

    fun timedOut(): Boolean? {
        if (result == null) result = false
        return result
    }

    companion object {
        fun target(bffOrigin: String): String = bffOrigin.trimEnd('/') + "/auth/web-session"
    }
}
