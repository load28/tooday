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
    sealed class Checked {
        data class Ready(val request: SignUpRequest) : Checked()
        data class Problem(val message: SignUpMessage) : Checked()
    }

    private val keys = mutableMapOf<List<String>, String>()

    fun check(name: String, email: String, password: String): Checked {
        val trimmedName = name.trim()
        val trimmedEmail = email.trim()
        problem(trimmedName, trimmedEmail, password)?.let { return Checked.Problem(it) }
        val key = keys.getOrPut(listOf(trimmedName, trimmedEmail, password), newKey)
        return Checked.Ready(SignUpRequest(trimmedName, trimmedEmail, password, key))
    }

    fun settled(request: SignUpRequest) {
        keys.remove(request.content)
    }

    fun failed(request: SignUpRequest, error: Throwable): SignUpMessage {
        if ((error as? AccountApiException.Rejected)?.code == "EMAIL_TAKEN") settled(request)
        return message(error)
    }

    private val SignUpRequest.content: List<String> get() = listOf(name, email, password)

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
