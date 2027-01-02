package com.example.tooday.app

import com.example.tooday.account.WebTicketResult
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppModelTest {
    private class Probe : AppAccount {
        var signedIn = false
        var ticket: WebTicketResult = WebTicketResult.Ticket("ticket")
        var opened = true
        var holdOpen = false
        var pendingOpen: ((Boolean) -> Unit)? = null
        val opens = mutableListOf<String>()
        var tickets = 0
        var screenAtTicket: Screen? = null
        var signOuts = 0
        lateinit var model: AppModel

        override fun isSignedIn() = signedIn

        override fun webTicket(): WebTicketResult {
            tickets += 1
            screenAtTicket = model.screen
            return ticket
        }

        override fun signOut() {
            signOuts += 1
        }

        override fun openWebSession(ticket: String, done: (Boolean) -> Unit) {
            opens += ticket
            if (holdOpen) pendingOpen = done else done(opened)
        }
    }

    private val probe = Probe()
    private val shown = mutableListOf<Screen>()
    private val now = Executor { it.run() }
    private val model = AppModel(probe, now, now) { shown += it }.also { probe.model = it }

    @Test
    fun showsTheWebRightAwayWhenSignedIn() {
        probe.signedIn = true
        model.start()
        assertEquals(Screen.Web, model.screen)
        assertTrue(probe.opens.isEmpty())
    }

    @Test
    fun asksToSignInWhenSignedOut() {
        model.start()
        assertEquals(Screen.SignIn, model.screen)
        assertEquals(listOf(Screen.SignIn), shown)
    }

    @Test
    fun startsOnce() {
        model.start()
        probe.signedIn = true
        model.start()
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun ignoresASecondStartWhileTheFirstIsRunning() {
        val queued = mutableListOf<Runnable>()
        val deferred = AppModel(probe, { queued += it }, now) { shown += it }
        deferred.start()
        deferred.start()
        assertEquals(1, queued.size)
    }

    @Test
    fun opensTheWebWithATicketAfterSigningIn() {
        model.start()
        model.signedIn()
        assertEquals(listOf("ticket"), probe.opens)
        assertEquals(Screen.OpeningWeb, probe.screenAtTicket)
        assertEquals(listOf(Screen.SignIn, Screen.OpeningWeb, Screen.Web), shown)
    }

    @Test
    fun goesBackToSignInWhenTheTicketSaysSignedOut() {
        probe.ticket = WebTicketResult.SignedOut
        model.signedIn()
        assertEquals(Screen.SignIn, model.screen)
        assertTrue(probe.opens.isEmpty())
    }

    @Test
    fun offersARetryWhenTheTicketIsUnavailable() {
        probe.ticket = WebTicketResult.Unavailable
        model.signedIn()
        assertEquals(Screen.Failed, model.screen)
        probe.ticket = WebTicketResult.Ticket("again")
        model.retry()
        assertEquals(listOf("again"), probe.opens)
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun offersARetryWhenTheWebSessionIsNotMade() {
        probe.opened = false
        model.signedIn()
        assertEquals(Screen.Failed, model.screen)
    }

    @Test
    fun aClosedModelIgnoresLateResultsAndNewRequests() {
        val queued = mutableListOf<Runnable>()
        val deferred = AppModel(probe, { queued += it }, now) { shown += it }
        probe.model = deferred
        deferred.signedIn()
        deferred.close()
        queued.removeAt(0).run()
        deferred.signedIn()
        deferred.retry()
        deferred.start()
        assertTrue(queued.isEmpty())
        assertTrue(probe.opens.isEmpty())
        assertEquals(listOf(Screen.OpeningWeb), shown)
    }

    @Test
    fun aScreenClosedWhileTheWebSessionOpensStaysAsItWas() {
        for (outcome in listOf(true, false)) {
            shown.clear()
            probe.holdOpen = true
            val opening = AppModel(probe, now, now) { shown += it }.also { probe.model = it }
            opening.signedIn()
            opening.close()
            probe.pendingOpen!!(outcome)
            assertEquals(Screen.OpeningWeb, opening.screen)
            assertEquals(listOf(Screen.OpeningWeb), shown)
        }
    }

    @Test
    fun aScreenClosedWhileStartingShowsNothing() {
        probe.signedIn = true
        val queued = mutableListOf<Runnable>()
        val starting = AppModel(probe, { queued += it }, now) { shown += it }
        starting.start()
        starting.close()
        queued.single().run()
        assertEquals(Screen.Starting, starting.screen)
        assertTrue(shown.isEmpty())
    }

    @Test
    fun retriesOnlyAfterAFailure() {
        model.start()
        model.retry()
        assertEquals(Screen.SignIn, model.screen)
        assertEquals(0, probe.tickets)
    }
}
