package com.example.tooday.account

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LoginFormTest {
    @Test
    fun asksForTheEmailFirst() {
        assertEquals(LoginMessage.EmailRequired, LoginForm.problem("", ""))
        assertEquals(LoginMessage.PasswordRequired, LoginForm.problem("one@example.com", ""))
    }

    @Test
    fun trimsTheEmailBeforeCheckingAndSending() {
        assertEquals(LoginForm.Checked("", LoginMessage.EmailRequired), LoginForm.check("  \n ", "p"))
        assertEquals(LoginForm.Checked("one@example.com", null), LoginForm.check("  one@example.com \n", "p"))
        assertEquals(LoginMessage.PasswordRequired, LoginForm.check(" one@example.com ", "").problem)
    }

    @Test
    fun stopsInputTheServerWouldRefuse() {
        assertEquals(LoginMessage.EmailTooLong, LoginForm.problem("a".repeat(243) + "@example.com", "p"))
        assertEquals(LoginMessage.PasswordTooLong, LoginForm.problem("one@example.com", "p".repeat(1025)))
        assertNull(LoginForm.problem("a".repeat(242) + "@example.com", "p".repeat(1024)))
    }

    @Test
    fun countsLengthsInUtf16UnitsLikeTheWeb() {
        assertEquals(LoginMessage.EmailTooLong, LoginForm.problem("😀".repeat(122) + "@example.com", "p"))
        assertEquals(LoginMessage.PasswordTooLong, LoginForm.problem("one@example.com", "😀".repeat(513)))
    }

    @Test
    fun choosesTheSameMessagesAsTheWeb() {
        val cases = listOf(
            AccountApiException.Rejected(401, "INVALID_CREDENTIALS") to LoginMessage.InvalidCredentials,
            AccountApiException.Rejected(401, "UNAUTHORIZED") to LoginMessage.InvalidCredentials,
            AccountApiException.Rejected(400, "BAD_REQUEST") to LoginMessage.Unexpected,
            AccountApiException.Rejected(429, "TOO_MANY_REQUESTS") to LoginMessage.RateLimited,
            AccountApiException.Rejected(403, "RATE_LIMITED") to LoginMessage.RateLimited,
            AccountApiException.Rejected(503, "SERVER_BUSY") to LoginMessage.ServerBusy,
            AccountApiException.Rejected(503, "SERVICE_UNAVAILABLE") to LoginMessage.ServerBusy,
            AccountApiException.Rejected(403, "FORBIDDEN") to LoginMessage.Unexpected,
            AccountApiException.Unavailable to LoginMessage.Unexpected,
            AccountApiException.Malformed to LoginMessage.Unexpected,
            IOException("disk") to LoginMessage.Unexpected,
        )
        for ((error, expected) in cases) assertEquals(error.toString(), expected, LoginForm.message(error))
    }
}
