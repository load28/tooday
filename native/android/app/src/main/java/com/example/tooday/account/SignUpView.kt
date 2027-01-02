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

class SignUpView(
    context: Context,
    private val form: SignUpForm,
    private val signUp: (SignUpRequest) -> Unit,
    private val worker: Executor,
    private val onSignedUp: () -> Unit,
    onSignIn: () -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val name = EditText(context).apply {
        setHint(R.string.signup_name)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PERSON_NAME
        setAutofillHints(View.AUTOFILL_HINT_NAME)
    }
    private val email = EditText(context).apply {
        setHint(R.string.login_email)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        setAutofillHints(View.AUTOFILL_HINT_EMAIL_ADDRESS)
    }
    private val password = EditText(context).apply {
        hint = context.getString(R.string.signup_password, SignUpForm.MIN_PASSWORD_LENGTH)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        setAutofillHints(NEW_PASSWORD_HINT)
    }
    private val message = TextView(context).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }
    private val submit = Button(context).apply {
        setText(R.string.signup_submit)
        setOnClickListener { submit() }
    }

    val view: View = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        val gap = (24 * resources.displayMetrics.density).toInt()
        setPadding(gap, gap, gap, gap)
        addView(TextView(context).apply { setText(R.string.signup_title) })
        addView(name)
        addView(email)
        addView(password)
        addView(message)
        addView(submit)
        addView(Button(context).apply {
            setText(R.string.signup_to_login)
            setOnClickListener { onSignIn() }
        })
    }

    private fun submit() {
        val request = when (val checked = form.check(name.text.toString(), email.text.toString(), password.text.toString())) {
            is SignUpForm.Checked.Problem -> {
                show(checked.message)
                return
            }
            is SignUpForm.Checked.Ready -> checked.request
        }
        submit.isEnabled = false
        worker.execute {
            val failure = runCatching { signUp(request) }.exceptionOrNull()
            main.post {
                submit.isEnabled = true
                if (failure == null) {
                    form.settled(request)
                    password.text.clear()
                    message.text = ""
                    onSignedUp()
                } else {
                    show(form.failed(request, failure))
                }
            }
        }
    }

    private fun show(problem: SignUpMessage) {
        val resources = message.resources
        message.text = when (problem) {
            SignUpMessage.NameRequired -> resources.getString(R.string.signup_name_required)
            SignUpMessage.NameTooLong -> resources.getString(R.string.signup_name_too_long, SignUpForm.MAX_NAME_LENGTH)
            SignUpMessage.EmailInvalid -> resources.getString(R.string.signup_email_invalid)
            SignUpMessage.EmailTooLong -> resources.getString(R.string.login_email_too_long, LoginForm.MAX_EMAIL_LENGTH)
            SignUpMessage.PasswordTooShort -> resources.getString(R.string.signup_password_too_short, SignUpForm.MIN_PASSWORD_LENGTH)
            SignUpMessage.PasswordTooLong -> resources.getString(R.string.login_password_too_long, SignUpForm.MAX_PASSWORD_LENGTH)
            SignUpMessage.EmailTaken -> resources.getString(R.string.signup_email_taken)
            SignUpMessage.PasswordTooCommon -> resources.getString(R.string.signup_password_too_common)
            SignUpMessage.RateLimited -> resources.getString(R.string.login_rate_limited)
            SignUpMessage.ServerBusy -> resources.getString(R.string.login_server_busy)
            SignUpMessage.Unexpected -> resources.getString(R.string.login_unexpected)
        }
    }

    companion object {
        const val NEW_PASSWORD_HINT = "newPassword"
    }
}
