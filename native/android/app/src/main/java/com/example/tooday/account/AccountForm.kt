package com.example.tooday.account

enum class AccountMessage {
    CurrentRequired,
    PasswordRequired,
    PasswordTooLong,
    NewTooShort,
    NewTooLong,
    InvalidPassword,
    PasswordUnchanged,
    PasswordTooCommon,
    RateLimited,
    ServerBusy,
    Unexpected,
}

object AccountForm {
    fun changeProblem(current: String, new: String): AccountMessage? =
        when {
            current.isEmpty() -> AccountMessage.CurrentRequired
            current.length > LoginForm.MAX_PASSWORD_LENGTH -> AccountMessage.PasswordTooLong
            new.length < SignUpForm.MIN_PASSWORD_LENGTH -> AccountMessage.NewTooShort
            new.length > SignUpForm.MAX_PASSWORD_LENGTH -> AccountMessage.NewTooLong
            else -> null
        }

    fun deleteProblem(password: String): AccountMessage? =
        when {
            password.isEmpty() -> AccountMessage.PasswordRequired
            password.length > LoginForm.MAX_PASSWORD_LENGTH -> AccountMessage.PasswordTooLong
            else -> null
        }

    fun message(error: Throwable): AccountMessage {
        val rejected = error as? AccountApiException.Rejected ?: return AccountMessage.Unexpected
        return when {
            rejected.code == "INVALID_PASSWORD" -> AccountMessage.InvalidPassword
            rejected.code == "RATE_LIMITED" -> AccountMessage.RateLimited
            rejected.code == "PASSWORD_UNCHANGED" -> AccountMessage.PasswordUnchanged
            rejected.code == "PASSWORD_TOO_COMMON" -> AccountMessage.PasswordTooCommon
            rejected.code == "SERVER_BUSY" -> AccountMessage.ServerBusy
            rejected.status == 403 -> AccountMessage.InvalidPassword
            rejected.status == 429 -> AccountMessage.RateLimited
            rejected.status == 422 -> AccountMessage.PasswordUnchanged
            rejected.status == 503 -> AccountMessage.ServerBusy
            else -> AccountMessage.Unexpected
        }
    }
}
