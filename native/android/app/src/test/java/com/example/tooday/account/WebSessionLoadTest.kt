package com.example.tooday.account

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebSessionLoadTest {
    private val target = "https://bff.example.com/auth/web-session"

    @Test
    fun succeedsWhenTheTargetFinishesWithoutTrouble() {
        assertEquals(true, WebSessionLoad(target).finished(target))
    }

    @Test
    fun failsAfterABlockedRedirectEvenThoughThePageFinishes() {
        val load = WebSessionLoad(target)
        load.redirected()
        assertEquals(false, load.finished(target))
    }

    @Test
    fun failsAfterAMainFrameHttpError() {
        val load = WebSessionLoad(target)
        load.mainFrameFailed()
        assertEquals(false, load.finished(target))
    }

    @Test
    fun failsWhenAnotherAddressFinishes() {
        assertEquals(false, WebSessionLoad(target).finished("https://app.example.com/"))
        assertEquals(false, WebSessionLoad(target).finished(null))
    }

    @Test
    fun keepsTheFirstOutcome() {
        val load = WebSessionLoad(target)
        assertEquals(true, load.finished(target))
        assertEquals(true, load.timedOut())
        val late = WebSessionLoad(target)
        assertEquals(false, late.timedOut())
        assertEquals(false, late.finished(target))
    }

    @Test
    fun hasNoOutcomeBeforeAnyEvent() {
        assertNull(WebSessionLoad(target).result)
    }

    @Test
    fun opensTheSessionPathUnderTheBff() {
        assertEquals("https://bff.example.com/auth/web-session", WebSessionLoad.target("https://bff.example.com/"))
        assertEquals("https://bff.example.com/api/auth/web-session", WebSessionLoad.target("https://bff.example.com/api"))
        assertTrue(WebSessionLoad.target("http://localhost:3002").endsWith(":3002/auth/web-session"))
        assertFalse(WebSessionLoad.target("https://bff.example.com").contains("//auth"))
    }
}
