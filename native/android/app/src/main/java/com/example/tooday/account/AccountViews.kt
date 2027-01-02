package com.example.tooday.account

import android.content.Context
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import com.example.tooday.R

class ChangePasswordView(
    context: Context,
    private val submit: (String, String, (AccountMessage?) -> Unit) -> Unit,
    cancel: () -> Unit,
) {
    private val current = passwordField(context, R.string.account_current_password, View.AUTOFILL_HINT_PASSWORD)
    private val new = passwordField(context, R.string.account_new_password, SignUpView.NEW_PASSWORD_HINT)
    private val message = messageView(context)
    private val send = Button(context).apply {
        setText(R.string.account_change_submit)
        setOnClickListener { send() }
    }

    val view: View = column(context).apply {
        addView(TextView(context).apply { setText(R.string.account_change_title) })
        addView(TextView(context).apply { setText(R.string.account_change_description) })
        addView(current)
        addView(new)
        addView(message)
        addView(send)
        addView(cancelButton(context, cancel))
    }

    private fun send() {
        send.isEnabled = false
        submit(current.text.toString(), new.text.toString()) { problem ->
            send.isEnabled = true
            message.text = problem?.let { text(message.context, it) } ?: ""
        }
    }
}

class DeleteAccountView(
    context: Context,
    private val submit: (String, (AccountMessage?) -> Unit) -> Unit,
    cancel: () -> Unit,
) {
    private val password = passwordField(context, R.string.login_password, View.AUTOFILL_HINT_PASSWORD)
    private val message = messageView(context)
    private val confirm = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        visibility = View.GONE
        addView(TextView(context).apply { setText(R.string.account_delete_confirm_title) })
        addView(TextView(context).apply { setText(R.string.account_delete_confirm_description) })
        addView(password)
        addView(message)
    }
    private val send = Button(context).apply {
        setText(R.string.account_delete_submit)
        visibility = View.GONE
        setOnClickListener { send() }
    }
    private val warning = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        addView(TextView(context).apply { setText(R.string.account_delete_warning_title) })
        addView(TextView(context).apply { setText(R.string.account_delete_warning_description) })
        addView(Button(context).apply {
            setText(R.string.account_delete_continue)
            setOnClickListener { proceed() }
        })
    }

    val view: View = column(context).apply {
        addView(warning)
        addView(confirm)
        addView(send)
        addView(cancelButton(context, cancel))
    }

    private fun proceed() {
        warning.visibility = View.GONE
        confirm.visibility = View.VISIBLE
        send.visibility = View.VISIBLE
    }

    private fun send() {
        send.isEnabled = false
        submit(password.text.toString()) { problem ->
            send.isEnabled = true
            message.text = problem?.let { text(message.context, it) } ?: ""
        }
    }
}

private fun column(context: Context) =
    LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        val gap = (24 * resources.displayMetrics.density).toInt()
        setPadding(gap, gap, gap, gap)
    }

private fun passwordField(context: Context, hint: Int, autofill: String) =
    EditText(context).apply {
        setHint(hint)
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        setAutofillHints(autofill)
    }

private fun messageView(context: Context) =
    TextView(context).apply { accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE }

private fun cancelButton(context: Context, cancel: () -> Unit) =
    Button(context).apply {
        setText(R.string.account_cancel)
        setOnClickListener { cancel() }
    }

private fun text(context: Context, message: AccountMessage): String {
    val resources = context.resources
    return when (message) {
        AccountMessage.CurrentRequired -> resources.getString(R.string.account_current_required)
        AccountMessage.PasswordRequired -> resources.getString(R.string.account_password_required)
        AccountMessage.PasswordTooLong -> resources.getString(R.string.login_password_too_long, LoginForm.MAX_PASSWORD_LENGTH)
        AccountMessage.NewTooShort -> resources.getString(R.string.account_new_too_short, SignUpForm.MIN_PASSWORD_LENGTH)
        AccountMessage.NewTooLong -> resources.getString(R.string.account_new_too_long, SignUpForm.MAX_PASSWORD_LENGTH)
        AccountMessage.InvalidPassword -> resources.getString(R.string.account_invalid_password)
        AccountMessage.PasswordUnchanged -> resources.getString(R.string.account_password_unchanged)
        AccountMessage.PasswordTooCommon -> resources.getString(R.string.signup_password_too_common)
        AccountMessage.RateLimited -> resources.getString(R.string.login_rate_limited)
        AccountMessage.ServerBusy -> resources.getString(R.string.login_server_busy)
        AccountMessage.Unexpected -> resources.getString(R.string.account_unexpected)
    }
}
