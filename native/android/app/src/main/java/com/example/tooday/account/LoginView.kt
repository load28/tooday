package com.example.tooday.account

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import com.example.tooday.R
import java.util.concurrent.Executor

class LoginView(
    context: Context,
    private val signIn: (String, String) -> Unit,
    private val worker: Executor,
    private val onSignedIn: () -> Unit,
    onSignUp: () -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val email = EditText(context).apply {
        setHint(R.string.login_email)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        setAutofillHints(View.AUTOFILL_HINT_EMAIL_ADDRESS)
    }
    private val password = EditText(context).apply {
        setHint(R.string.login_password)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        setAutofillHints(View.AUTOFILL_HINT_PASSWORD)
    }
    private val message = TextView(context).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
    private val submit = Button(context).apply {
        setText(R.string.login_submit)
        setOnClickListener { submit() }
    }

    val view: View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        val gap = (24 * resources.displayMetrics.density).toInt()
        setPadding(gap, gap, gap, gap)
        addView(TextView(context).apply { setText(R.string.login_title) })
        addView(email)
        addView(password)
        addView(message)
        addView(submit)
        addView(Button(context).apply {
            setText(R.string.login_to_signup)
            setOnClickListener { onSignUp() }
        })
    }

    private fun submit() {
        val typedPassword = password.text.toString()
        val checked = LoginForm.check(email.text.toString(), typedPassword)
        checked.problem?.let {
            show(it)
            return
        }
        val typedEmail = checked.email
        submit.isEnabled = false
        worker.execute {
            val failure = runCatching { signIn(typedEmail, typedPassword) }.exceptionOrNull()
            main.post {
                submit.isEnabled = true
                if (failure == null) {
                    password.text.clear()
                    message.text = ""
                    onSignedIn()
                } else {
                    show(LoginForm.message(failure))
                }
            }
        }
    }

    private fun show(problem: LoginMessage) {
        val resources = message.resources
        message.text = when (problem) {
            LoginMessage.EmailRequired -> resources.getString(R.string.login_email_required)
            LoginMessage.EmailTooLong -> resources.getString(R.string.login_email_too_long, LoginForm.MAX_EMAIL_LENGTH)
            LoginMessage.PasswordRequired -> resources.getString(R.string.login_password_required)
            LoginMessage.PasswordTooLong -> resources.getString(R.string.login_password_too_long, LoginForm.MAX_PASSWORD_LENGTH)
            LoginMessage.InvalidCredentials -> resources.getString(R.string.login_invalid_credentials)
            LoginMessage.RateLimited -> resources.getString(R.string.login_rate_limited)
            LoginMessage.ServerBusy -> resources.getString(R.string.login_server_busy)
            LoginMessage.Unexpected -> resources.getString(R.string.login_unexpected)
        }
    }
}
