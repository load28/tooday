package com.example.tooday.account

enum class LoginMessage {
    EmailRequired,
    EmailTooLong,
    PasswordRequired,
    PasswordTooLong,
    InvalidCredentials,
    RateLimited,
    ServerBusy,
    Unexpected,
}

object LoginForm {
    const val MAX_EMAIL_LENGTH = 254
    const val MAX_PASSWORD_LENGTH = 1024

    data class Checked(val email: String, val problem: LoginMessage?)

    fun check(typedEmail: String, password: String): Checked {
        val email = typedEmail.trim()
        return Checked(email, problem(email, password))
    }

    fun problem(email: String, password: String): LoginMessage? =
        when {
            email.isEmpty() -> LoginMessage.EmailRequired
            email.length > MAX_EMAIL_LENGTH -> LoginMessage.EmailTooLong
            password.isEmpty() -> LoginMessage.PasswordRequired
            password.length > MAX_PASSWORD_LENGTH -> LoginMessage.PasswordTooLong
            else -> null
        }

    fun message(error: Throwable): LoginMessage {
        val rejected = error as? AccountApiException.Rejected ?: return LoginMessage.Unexpected
        return when {
            rejected.code == "INVALID_CREDENTIALS" || rejected.status == 401 -> LoginMessage.InvalidCredentials
            rejected.status == 429 || rejected.code == "RATE_LIMITED" -> LoginMessage.RateLimited
            rejected.status == 503 || rejected.code == "SERVER_BUSY" -> LoginMessage.ServerBusy
            else -> LoginMessage.Unexpected
        }
    }
}
