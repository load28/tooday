package com.example.tooday

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.core.content.ContextCompat
import com.example.tooday.account.AccountApi
import com.example.tooday.account.AccountSession
import com.example.tooday.account.KeystoreCipher
import com.example.tooday.account.LoginView
import com.example.tooday.account.TokenVault
import com.example.tooday.account.UrlConnectionHttpClient
import com.example.tooday.account.WebSessionOpener
import com.example.tooday.account.WebTicketResult
import com.example.tooday.app.AppAccount
import com.example.tooday.app.AppModel
import com.example.tooday.app.Screen
import com.example.tooday.links.WebOrigin
import com.example.tooday.webshell.ShellGate
import com.example.tooday.webshell.WebShell
import java.io.File
import java.util.concurrent.Executors

class MainActivity : ComponentActivity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var container: FrameLayout
    private var shell: WebShell? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        container = safeAreaContainer()
        setContentView(container)

        val gate = ShellGate.decide(WebViewCompat.getCurrentWebViewPackage(this)?.packageName) {
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        }
        when (gate) {
            ShellGate.Open -> startApp()
            is ShellGate.UpdateWebView -> showContent(updateWebViewScreen(gate.webViewPackageName))
        }
    }

    override fun onDestroy() {
        worker.shutdown()
        super.onDestroy()
    }

    private fun startApp() {
        val bffOrigin = configuredOrigin(BuildConfig.BFF_ORIGIN, "BFF_ORIGIN").url
        val session = AccountSession(AccountApi(bffOrigin, UrlConnectionHttpClient()), TokenVault(KeystoreCipher(), accountDirectory(this)))
        val opener = WebSessionOpener(this, bffOrigin)
        val account = object : AppAccount {
            override fun isSignedIn() = session.isSignedIn

            override fun webTicket(): WebTicketResult = session.webTicket()

            override fun openWebSession(ticket: String, done: (Boolean) -> Unit) = opener.open(ticket, done)
        }
        lateinit var model: AppModel
        model = AppModel(account, worker, ContextCompat.getMainExecutor(this)) { screen -> show(screen, session, model) }
        model.start()
    }

    private fun show(screen: Screen, session: AccountSession, model: AppModel) {
        if (screen != Screen.Web) shell = null
        when (screen) {
            Screen.Starting, Screen.OpeningWeb -> showContent(ProgressBar(this))
            Screen.SignIn -> showContent(LoginView(this, session::signIn, worker) { model.signedIn() }.view)
            Screen.Web -> {
                val web = shell ?: WebShell(this, configuredOrigin(BuildConfig.WEB_ORIGIN, "WEB_ORIGIN"), openExternally = ::openExternally)
                    .also { shell = it; it.start() }
                showContent(web.webView)
            }
            Screen.Failed -> showContent(failureScreen { model.retry() })
        }
    }

    private fun showContent(content: View) {
        container.removeAllViews()
        container.addView(content, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    }

    private fun failureScreen(retry: () -> Unit): View =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            addView(TextView(context).apply {
                setText(R.string.app_connection_failed)
                gravity = Gravity.CENTER
            })
            addView(Button(context).apply {
                setText(R.string.app_retry)
                setOnClickListener { retry() }
            })
        }

    private fun safeAreaContainer(): FrameLayout =
        FrameLayout(this).apply {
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

    private fun configuredOrigin(value: String, name: String): WebOrigin =
        WebOrigin.fromConfiguration(value, allowLocalhost = BuildConfig.DEBUG)
            ?: error("$name must be an https origin, or http://localhost in debug: $value")

    private fun playStorePage(packageName: String): Uri =
        Uri.parse("https://play.google.com/store/apps/details?id=$packageName")

    companion object {
        fun accountDirectory(context: android.content.Context): File = File(context.noBackupFilesDir, "account")
    }
}
