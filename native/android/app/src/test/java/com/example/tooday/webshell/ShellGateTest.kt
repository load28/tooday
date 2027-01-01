package com.example.tooday.webshell

import org.junit.Assert.assertEquals
import org.junit.Test

class ShellGateTest {
    @Test
    fun opensTheWebWhenTheWebViewSupportsWebMessageListener() {
        assertEquals(ShellGate.Open, ShellGate.decide("com.google.android.webview") { true })
    }

    @Test
    fun asksToUpdateTheWebViewThatLacksWebMessageListener() {
        assertEquals(
            ShellGate.UpdateWebView("com.google.android.webview"),
            ShellGate.decide("com.google.android.webview") { false },
        )
    }

    @Test
    fun asksToUpdateWithoutAskingTheFeatureWhenThereIsNoWebView() {
        assertEquals(
            ShellGate.UpdateWebView(null),
            ShellGate.decide(null) { throw AssertionError("feature asked without a WebView package") },
        )
    }
}
