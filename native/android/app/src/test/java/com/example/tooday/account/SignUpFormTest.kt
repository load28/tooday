package com.example.tooday.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SignUpFormTest {
    private fun SignUpForm.Checked.key(): String = (this as SignUpForm.Checked.Ready).request.key

    private fun ready(name: String) = form.check(name, "one@example.com", "password-1") as SignUpForm.Checked.Ready
    private val supply = ArrayDeque((1..10).map { "k-$it" })
    private val form = SignUpForm { supply.removeFirst() }

    @Test
    fun trimsTheNameAndEmailAndMakesAKey() {
        assertEquals(
            SignUpForm.Checked.Ready(SignUpRequest("하나", "one@example.com", "password-1", "k-1")),
            form.check(" 하나 ", " one@example.com \n", "password-1"),
        )
    }

    @Test
    fun stopsInputTheServerWouldRefuse() {
        val cases = listOf(
            Triple("   ", "one@example.com", "password-1") to SignUpMessage.NameRequired,
            Triple("가".repeat(51), "one@example.com", "password-1") to SignUpMessage.NameTooLong,
            Triple("😀".repeat(26), "one@example.com", "password-1") to SignUpMessage.NameTooLong,
            Triple("하나", "not-an-email", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "one@example", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "one@example.c", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "o'neil@example.com", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "한글@example.com", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "a..b@example.com", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "one@exa_mple.com", "password-1") to SignUpMessage.EmailInvalid,
            Triple("하나", "a".repeat(243) + "@example.com", "password-1") to SignUpMessage.EmailTooLong,
            Triple("하나", "one@example.com", "short") to SignUpMessage.PasswordTooShort,
            Triple("하나", "one@example.com", "p".repeat(129)) to SignUpMessage.PasswordTooLong,
            Triple("하나", "one@example.com", "😀".repeat(65)) to SignUpMessage.PasswordTooLong,
        )
        for ((input, expected) in cases) {
            assertEquals(input.toString(), SignUpForm.Checked.Problem(expected), form.check(input.first, input.second, input.third))
        }
    }

    @Test
    fun acceptsInputAtTheLimits() {
        val cases = listOf(
            Triple("가".repeat(50), "one@example.com", "password"),
            Triple("하나", "a".repeat(242) + "@example.com", "password"),
            Triple("하나", "first.last+tag@sub-domain.example.co", "😀".repeat(4)),
            Triple("하나", "one@example.com", "p".repeat(128)),
            Triple("😀".repeat(25), "one@example.com", "😀".repeat(64)),
        )
        for (input in cases) assertTrue(input.toString(), form.check(input.first, input.second, input.third) is SignUpForm.Checked.Ready)
    }

    @Test
    fun keepsAKeyForEachContentLikeTheWeb() {
        assertEquals("k-1", form.check("하나", "one@example.com", "password-1").key())
        assertEquals("k-2", form.check("둘", "one@example.com", "password-1").key())
        assertEquals("k-1", form.check("하나", "one@example.com", "password-1").key())
    }

    @Test
    fun keepsTheKeyForTheSameContentUntilSettled() {
        assertEquals("k-1", form.check("하나", "one@example.com", "password-1").key())
        assertEquals("k-1", form.check(" 하나", "one@example.com", "password-1").key())
        assertEquals("k-2", form.check("둘", "one@example.com", "password-1").key())
        form.settled((form.check("둘", "one@example.com", "password-1") as SignUpForm.Checked.Ready).request)
        assertEquals("k-3", form.check("둘", "one@example.com", "password-1").key())
    }

    @Test
    fun dropsTheKeyAfterTheEmailIsTakenButNotAfterOtherFailures() {
        val first = ready("하나").request
        assertEquals(SignUpMessage.Unexpected, form.failed(first, AccountApiException.Unavailable))
        assertEquals("k-1", form.check("하나", "one@example.com", "password-1").key())
        assertEquals(SignUpMessage.EmailTaken, form.failed(first, AccountApiException.Rejected(409, "EMAIL_TAKEN")))
        assertEquals("k-2", form.check("하나", "one@example.com", "password-1").key())
    }

    @Test
    fun settlesOnlyTheKeyOfTheRequestThatFinished() {
        val a = ready("하나").request
        val b = ready("둘").request
        form.settled(b)
        assertEquals(a.key, ready("하나").request.key)
        assertEquals("k-3", ready("둘").request.key)
        form.failed(a, AccountApiException.Unavailable)
        assertEquals(a.key, ready("하나").request.key)
    }

    @Test
    fun choosesTheSameMessagesAsTheWeb() {
        val cases = listOf(
            AccountApiException.Rejected(409, "EMAIL_TAKEN") to SignUpMessage.EmailTaken,
            AccountApiException.Rejected(409, "CONFLICT") to SignUpMessage.EmailTaken,
            AccountApiException.Rejected(400, "PASSWORD_TOO_COMMON") to SignUpMessage.PasswordTooCommon,
            AccountApiException.Rejected(429, "TOO_MANY_REQUESTS") to SignUpMessage.RateLimited,
            AccountApiException.Rejected(503, "SERVER_BUSY") to SignUpMessage.ServerBusy,
            AccountApiException.Rejected(400, "BAD_REQUEST") to SignUpMessage.Unexpected,
            AccountApiException.Unavailable to SignUpMessage.Unexpected,
        )
        for ((error, expected) in cases) assertEquals(error.toString(), expected, SignUpForm.message(error))
    }
}
