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
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.ComponentDialog
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.example.tooday.account.ChangePasswordView
import com.example.tooday.account.DeleteAccountView
import com.example.tooday.account.LoginView
import com.example.tooday.account.SignUpForm
import com.example.tooday.account.SignUpView
import com.example.tooday.app.AccountScreen
import com.example.tooday.app.AppGraph
import com.example.tooday.app.AppModel
import com.example.tooday.app.Screen
import com.example.tooday.links.WebOrigin
import com.example.tooday.webshell.ShellGate
import com.example.tooday.webshell.WebShell

class MainActivity : ComponentActivity() {
    private lateinit var container: FrameLayout
    private var shell: WebShell? = null
    private var model: AppModel? = null
    private var graph: AppGraph? = null
    private var accountDialog: ComponentDialog? = null
    private val signUpForm = SignUpForm()
    private val backToSignIn = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            model?.showSignIn()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        container = safeAreaContainer()
        setContentView(container)
        onBackPressedDispatcher.addCallback(this, backToSignIn)

        val gate = ShellGate.decide(WebViewCompat.getCurrentWebViewPackage(this)?.packageName) {
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        }
        when (gate) {
            ShellGate.Open -> startApp()
            is ShellGate.UpdateWebView -> showContent(updateWebViewScreen(gate.webViewPackageName))
        }
    }

    override fun onResume() {
        super.onResume()
        model?.cameToForeground()
    }

    override fun onStop() {
        graph?.writeCookies()
        super.onStop()
    }

    override fun onDestroy() {
        accountDialog?.dismiss()
        accountDialog = null
        model?.close()
        discardShell()
        super.onDestroy()
    }

    private fun startApp() {
        val graph = AppGraph.of(this, configuredOrigin(BuildConfig.BFF_ORIGIN, "BFF_ORIGIN").url).also { this.graph = it }
        lateinit var created: AppModel
        created = AppModel(
            graph.account,
            graph.worker,
            ContextCompat.getMainExecutor(this),
            graph.ender,
            showAccount = { screen -> showAccount(screen, created) },
        ) { screen -> show(screen, graph, created) }
        model = created
        created.start()
        created.checkVersion(graph.versionChecker)
    }

    private fun show(screen: Screen, graph: AppGraph, model: AppModel) {
        if (screen != Screen.Web) discardShell()
        backToSignIn.isEnabled = screen == Screen.SignUp
        when (screen) {
            Screen.Starting, Screen.OpeningWeb -> showContent(ProgressBar(this))
            Screen.SignIn -> showContent(LoginView(this, graph.session::signIn, graph.worker, model::signedIn, model::showSignUp).view)
            Screen.SignUp -> showContent(
                SignUpView(this, signUpForm, graph.session::signUp, graph.worker, model::signedIn, model::showSignIn).view,
            )
            Screen.Web -> showContent((shell ?: webShell(graph, model).also { shell = it; it.start() }).webView)
            Screen.Failed -> showContent(failureScreen { model.retry() })
            Screen.UpdateRequired -> showContent(
                TextView(this).apply {
                    setText(R.string.app_update_required)
                    gravity = Gravity.CENTER
                },
            )
        }
    }

    private fun webShell(graph: AppGraph, model: AppModel): WebShell {
        lateinit var created: WebShell
        created = WebShell(
            this,
            configuredOrigin(BuildConfig.WEB_ORIGIN, "WEB_ORIGIN"),
            model.bridgeHandlers,
            mapOf(WebShell.COOKIES_CHANGED to { _ -> graph.writeCookies() }),
            onRenderGone = {
                if (shell === created) {
                    shell = null
                    model.webCrashed()
                }
            },
            onLoadFailed = { if (shell === created) model.webFailedToLoad() },
            openExternally = ::openExternally,
        )
        return created
    }

    private fun discardShell() {
        shell?.destroy()
        shell = null
    }

    private fun showAccount(screen: AccountScreen?, model: AppModel) {
        accountDialog?.dismiss()
        accountDialog = null
        if (screen == null || isFinishing) return
        val content = when (screen) {
            AccountScreen.ChangePassword -> ChangePasswordView(this, model::submitChangePassword, model::cancelAccount).view
            AccountScreen.DeleteAccount -> DeleteAccountView(this, model::submitDeleteAccount, model::cancelAccount).view
        }
        accountDialog = ComponentDialog(this, android.R.style.Theme_DeviceDefault_Light_NoActionBar).apply {
            setContentView(safeAreaContainer().apply { addView(ScrollView(context).apply { addView(content) }) })
            setCanceledOnTouchOutside(false)
            onBackPressedDispatcher.addCallback(
                this,
                object : OnBackPressedCallback(true) {
                    override fun handleOnBackPressed() {
                        model.cancelAccount()
                    }
                },
            )
            window?.let { WindowCompat.setDecorFitsSystemWindows(it, false) }
            show()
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
}
