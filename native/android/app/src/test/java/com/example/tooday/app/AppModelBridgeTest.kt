package com.example.tooday.app

import com.example.tooday.account.SessionRenewal
import com.example.tooday.account.WebTicketResult
import com.example.tooday.bridge.Dispatcher
import java.util.concurrent.Executor
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppModelBridgeTest {
    private class Account : AppAccount {
        var signedIn = true
        var ticket: WebTicketResult = WebTicketResult.Ticket("ticket")
        var opened = true
        var holdOpen = false
        var pendingOpen: ((Boolean) -> Unit)? = null
        val opens = mutableListOf<String>()
        var tickets = 0
        var signOuts = 0

        override fun isSignedIn() = signedIn

        override fun webTicket(): WebTicketResult {
            tickets += 1
            return ticket
        }

        override fun openWebSession(ticket: String, done: (Boolean) -> Unit) {
            opens += ticket
            if (holdOpen) pendingOpen = done else done(opened)
        }

        override fun signOut() {
            signOuts += 1
        }

        var renewal: SessionRenewal? = null
        var renewals = 0

        override fun renewIfExpiring(): SessionRenewal? {
            renewals += 1
            return renewal
        }

        var tooOld = false

        override fun isTooOld() = tooOld
    }

    private val account = Account()
    private val now = Executor { it.run() }
    private var time = 1_000_000L

    private fun model() = AppModel(account, now, now, now, { time }) {}.also { it.start() }

    private fun renew(model: AppModel): Renewal? {
        var result: Renewal? = null
        var called = false
        model.renewWebSession {
            result = it
            called = true
        }
        assertTrue(called)
        return result
    }

    @Test
    fun renewsTheWebSessionWithAFreshTicket() {
        val model = model()
        assertEquals(Renewal.Renewed, renew(model))
        assertEquals(listOf("ticket"), account.opens)
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun saysSignedOutAndShowsTheLoginWhenTheAppSessionIsGone() {
        val model = model()
        account.ticket = WebTicketResult.SignedOut
        assertEquals(Renewal.SignedOut, renew(model))
        assertEquals(Screen.SignIn, model.screen)
        assertTrue(account.opens.isEmpty())
    }

    @Test
    fun failsWhenNoTicketOrNoSession() {
        val model = model()
        account.ticket = WebTicketResult.Unavailable
        assertNull(renew(model))
        account.ticket = WebTicketResult.Ticket("ticket")
        account.opened = false
        assertNull(renew(model))
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun refusesToRenewAgainWithinAMinute() {
        val model = model()
        assertEquals(Renewal.Renewed, renew(model))
        time += 59_000
        assertNull(renew(model))
        time += 2_000
        assertEquals(Renewal.Renewed, renew(model))
        assertEquals(2, account.opens.size)
    }

    @Test
    fun aFailedRenewalDoesNotStartTheCooldown() {
        val model = model()
        account.opened = false
        assertNull(renew(model))
        account.opened = true
        assertEquals(Renewal.Renewed, renew(model))
    }

    @Test
    fun refusesWhenTheWebIsNotShown() {
        account.signedIn = false
        val model = model()
        assertNull(renew(model))
        assertEquals(0, account.tickets)
    }

    @Test
    fun concurrentRenewalsShareOneTicket() {
        val model = model()
        account.holdOpen = true
        val results = mutableListOf<Renewal?>()
        model.renewWebSession { results += it }
        model.renewWebSession { results += it }
        account.pendingOpen!!(true)
        assertEquals(listOf(Renewal.Renewed, Renewal.Renewed), results)
        assertEquals(1, account.tickets)
    }

    @Test
    fun endingTheSessionSignsOutAndShowsTheLogin() {
        val model = model()
        var ended = false
        model.endSession { ended = true }
        assertTrue(ended)
        assertEquals(1, account.signOuts)
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun anEndWhileTheWebSessionOpensWinsOverTheRenewal() {
        val model = model()
        account.holdOpen = true
        val results = mutableListOf<Renewal?>()
        model.renewWebSession { results += it }
        model.endSession {}
        account.pendingOpen!!(true)
        assertEquals(listOf(Renewal.SignedOut), results)
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun anEndWhileTheTicketIsFetchedWinsOverTheRenewal() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }) {}
        model.start()
        deferred.removeAt(0).run()
        deferred.removeAt(0).run()
        assertEquals(1, account.renewals)
        val results = mutableListOf<Renewal?>()
        model.renewWebSession { results += it }
        model.endSession {}
        deferred.removeAt(0).run()
        assertEquals(listOf(Renewal.SignedOut), results)
        assertTrue(account.opens.isEmpty())
    }

    @Test
    fun theBridgeAdvertisesAndAnswersBothMethods() {
        val model = model()
        val dispatcher = Dispatcher(model.bridgeHandlers)
        val answers = mutableListOf<JSONObject>()
        dispatcher.receive("""{"jsonrpc":"2.0","id":"1","method":"initialize","params":{"protocol":1}}""") { answers += JSONObject(it) }
        dispatcher.receive("""{"jsonrpc":"2.0","id":"2","method":"session.renew","params":{}}""") { answers += JSONObject(it) }
        dispatcher.receive("""{"jsonrpc":"2.0","id":"3","method":"session.end","params":{}}""") { answers += JSONObject(it) }
        assertEquals("[\"session.renew\",\"session.end\"]", answers[0].getJSONObject("result").getJSONArray("capabilities").toString())
        assertEquals("renewed", answers[1].getJSONObject("result").getString("status"))
        assertEquals("ended", answers[2].getJSONObject("result").getString("status"))
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun aFailedRenewalAnswersUnavailableOverTheBridge() {
        val model = model()
        account.ticket = WebTicketResult.Unavailable
        val answers = mutableListOf<JSONObject>()
        Dispatcher(model.bridgeHandlers).receive("""{"jsonrpc":"2.0","id":"2","method":"session.renew","params":{}}""") { answers += JSONObject(it) }
        assertEquals(1, answers.single().getJSONObject("error").getInt("code"))
    }
}
