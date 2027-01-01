package com.example.tooday

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.example.tooday.links.WebOrigin
import com.example.tooday.webshell.ShellGate
import com.example.tooday.webshell.WebShell

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        val gate = ShellGate.decide(WebViewCompat.getCurrentWebViewPackage(this)?.packageName) {
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        }
        val content = when (gate) {
            ShellGate.Open -> WebShell(this, configuredWebOrigin(), ::openExternally).also { it.start() }.webView
            is ShellGate.UpdateWebView -> updateWebViewScreen(gate.webViewPackageName)
        }
        setContentView(safeAreaContainer(content))
    }

    private fun safeAreaContainer(content: View): View =
        FrameLayout(this).apply {
            addView(content, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
                val area = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or
                        WindowInsetsCompat.Type.displayCutout() or
                        WindowInsetsCompat.Type.ime(),
                )
                view.setPadding(area.left, area.top, area.right, area.bottom)
                WindowInsetsCompat.CONSUMED
            }
        }

    private fun updateWebViewScreen(webViewPackageName: String?): View =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            addView(TextView(context).apply {
                setText(R.string.update_webview_message)
                gravity = Gravity.CENTER
            })
            if (webViewPackageName != null) {
                addView(Button(context).apply {
                    setText(R.string.update_webview_button)
                    setOnClickListener { openExternally(playStorePage(webViewPackageName)) }
                })
            }
        }

    private fun openExternally(uri: Uri) {
        val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
        }
    }

    private fun configuredWebOrigin(): WebOrigin =
        WebOrigin.fromConfiguration(BuildConfig.WEB_ORIGIN, allowLocalhost = BuildConfig.DEBUG)
            ?: error("WEB_ORIGIN must be an https origin, or http://localhost in debug: ${BuildConfig.WEB_ORIGIN}")

    private fun playStorePage(packageName: String): Uri =
        Uri.parse("https://play.google.com/store/apps/details?id=$packageName")
}
