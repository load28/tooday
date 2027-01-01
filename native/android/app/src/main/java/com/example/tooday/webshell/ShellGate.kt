package com.example.tooday.webshell

sealed interface ShellGate {
    data object Open : ShellGate

    data class UpdateWebView(val webViewPackageName: String?) : ShellGate

    companion object {
        fun decide(webViewPackageName: String?, supportsWebMessageListener: () -> Boolean): ShellGate =
            when {
                webViewPackageName == null -> UpdateWebView(null)
                !supportsWebMessageListener() -> UpdateWebView(webViewPackageName)
                else -> Open
            }
    }
}
