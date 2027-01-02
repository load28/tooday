package com.example.tooday.account

import java.util.UUID

enum class SignUpMessage {
    NameRequired,
    NameTooLong,
    EmailInvalid,
    EmailTooLong,
    PasswordTooShort,
    PasswordTooLong,
    EmailTaken,
    PasswordTooCommon,
    RateLimited,
    ServerBusy,
    Unexpected,
}

class SignUpForm(private val newKey: () -> String = { UUID.randomUUID().toString() }) {
    data class Checked(val request: SignUpRequest?, val problem: SignUpMessage?)

    private val keys = mutableMapOf<List<String>, String>()
    private var last: List<String>? = null

    fun check(name: String, email: String, password: String): Checked {
        val trimmedName = name.trim()
        val trimmedEmail = email.trim()
        problem(trimmedName, trimmedEmail, password)?.let { return Checked(null, it) }
        val content = listOf(trimmedName, trimmedEmail, password)
        val key = keys.getOrPut(content, newKey)
        last = content
        return Checked(SignUpRequest(trimmedName, trimmedEmail, password, key), null)
    }

    fun settled() {
        last?.let { keys.remove(it) }
    }

    fun failed(error: Throwable): SignUpMessage {
        if ((error as? AccountApiException.Rejected)?.code == "EMAIL_TAKEN") settled()
        return message(error)
    }

    companion object {
        const val MAX_NAME_LENGTH = 50
        const val MIN_PASSWORD_LENGTH = 8
        const val MAX_PASSWORD_LENGTH = 128
        private val EMAIL = Regex("^[A-Za-z0-9_+-]+(?:\\.[A-Za-z0-9_+-]+)*@[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*\\.[A-Za-z]{2,}$")

        fun problem(name: String, email: String, password: String): SignUpMessage? =
            when {
                name.isEmpty() -> SignUpMessage.NameRequired
                name.length > MAX_NAME_LENGTH -> SignUpMessage.NameTooLong
                email.length > LoginForm.MAX_EMAIL_LENGTH -> SignUpMessage.EmailTooLong
                !EMAIL.matches(email) -> SignUpMessage.EmailInvalid
                password.length < MIN_PASSWORD_LENGTH -> SignUpMessage.PasswordTooShort
                password.length > MAX_PASSWORD_LENGTH -> SignUpMessage.PasswordTooLong
                else -> null
            }

        fun message(error: Throwable): SignUpMessage {
            val rejected = error as? AccountApiException.Rejected ?: return SignUpMessage.Unexpected
            return when {
                rejected.code == "EMAIL_TAKEN" || rejected.status == 409 -> SignUpMessage.EmailTaken
                rejected.code == "PASSWORD_TOO_COMMON" -> SignUpMessage.PasswordTooCommon
                rejected.status == 429 || rejected.code == "RATE_LIMITED" -> SignUpMessage.RateLimited
                rejected.status == 503 || rejected.code == "SERVER_BUSY" -> SignUpMessage.ServerBusy
                else -> SignUpMessage.Unexpected
            }
        }
    }
}
