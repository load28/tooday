package com.example.tooday.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccountFormTest {
    @Test
    fun checksThePasswordsBeforeSending() {
        assertEquals(AccountMessage.CurrentRequired, AccountForm.changeProblem("", "new-pass-1"))
        assertEquals(AccountMessage.PasswordTooLong, AccountForm.changeProblem("a".repeat(1025), "new-pass-1"))
        assertEquals(AccountMessage.NewTooShort, AccountForm.changeProblem("old-pass", "a".repeat(7)))
        assertNull(AccountForm.changeProblem("old-pass", "a".repeat(8)))
        assertEquals(AccountMessage.NewTooLong, AccountForm.changeProblem("old-pass", "😀".repeat(65)))
        assertNull(AccountForm.changeProblem(" " + "a".repeat(1023), "b".repeat(128)))
        assertEquals(AccountMessage.PasswordRequired, AccountForm.deleteProblem(""))
        assertEquals(AccountMessage.PasswordTooLong, AccountForm.deleteProblem("a".repeat(1025)))
        assertNull(AccountForm.deleteProblem("a".repeat(1024)))
    }

    @Test
    fun showsTheWebsMessageForEachError() {
        val cases = listOf(
            AccountApiException.Rejected(403, "INVALID_PASSWORD") to AccountMessage.InvalidPassword,
            AccountApiException.Rejected(403, null) to AccountMessage.InvalidPassword,
            AccountApiException.Rejected(429, null) to AccountMessage.RateLimited,
            AccountApiException.Rejected(422, "PASSWORD_TOO_COMMON") to AccountMessage.PasswordTooCommon,
            AccountApiException.Rejected(422, "PASSWORD_UNCHANGED") to AccountMessage.PasswordUnchanged,
            AccountApiException.Rejected(422, null) to AccountMessage.PasswordUnchanged,
            AccountApiException.Rejected(503, null) to AccountMessage.ServerBusy,
            AccountApiException.Rejected(401, null) to AccountMessage.Unexpected,
            AccountApiException.Unavailable to AccountMessage.Unexpected,
        )
        for ((error, message) in cases) assertEquals(error.toString(), message, AccountForm.message(error))
    }
}
