package com.example.tooday.app

import com.example.tooday.account.SessionRenewal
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

        var renewal: SessionRenewal? = null
        var renewals = 0

        override fun renewIfExpiring(): SessionRenewal? {
            renewals += 1
            return renewal
        }

        var tooOld = false

        override fun isTooOld() = tooOld

        val changes = mutableListOf<List<String>>()
        var changeError: Throwable? = null
        val deletions = mutableListOf<String>()
        var deleteError: Throwable? = null
        var webDataCleared = 0

        override fun changePassword(current: String, new: String) {
            changes += listOf(current, new)
            changeError?.let { throw it }
        }

        override fun deleteAccount(password: String) {
            deletions += password
            deleteError?.let { throw it }
        }

        override fun clearWebData(done: () -> Unit) {
            webDataCleared += 1
            done()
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
    fun checksTheAppSessionRightAfterALaunchIntoTheWeb() {
        probe.signedIn = true
        probe.renewal = SessionRenewal.Renewed
        model.start()
        assertEquals(1, probe.renewals)
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun showsTheLoginWhenTheAppSessionEndedBeforeTheLaunch() {
        probe.signedIn = true
        probe.renewal = SessionRenewal.SignedOut
        model.start()
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun renewsTheAppSessionWhenComingBackToTheWeb() {
        probe.signedIn = true
        model.start()
        probe.renewal = SessionRenewal.Renewed
        model.cameToForeground()
        assertEquals(2, probe.renewals)
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun showsTheLoginFromTheFailureScreenWhenTheAppSessionHasEnded() {
        probe.ticket = WebTicketResult.Unavailable
        model.signedIn()
        assertEquals(Screen.Failed, model.screen)
        probe.renewal = SessionRenewal.SignedOut
        model.cameToForeground()
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun keepsTheWebWhenTheRenewalCannotBeDecided() {
        probe.signedIn = true
        model.start()
        probe.renewal = SessionRenewal.Unavailable
        model.cameToForeground()
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun aLateSignedOutDoesNotRedrawAScreenThatAlreadyChanged() {
        probe.signedIn = true
        probe.renewal = SessionRenewal.SignedOut
        val queued = mutableListOf<Runnable>()
        val deferred = AppModel(probe, { queued += it }, now, now) { shown += it }
        deferred.start()
        queued.removeAt(0).run()
        assertEquals(Screen.Web, deferred.screen)
        deferred.endSession {}
        val shownBefore = shown.size
        queued.removeAt(0).run()
        assertEquals(Screen.SignIn, deferred.screen)
        assertEquals(shownBefore, shown.size)
    }

    @Test
    fun doesNotRenewBeforeTheWebIsShown() {
        model.cameToForeground()
        model.start()
        model.cameToForeground()
        assertEquals(0, probe.renewals)
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun switchesBetweenSignInAndSignUp() {
        model.start()
        model.showSignUp()
        assertEquals(Screen.SignUp, model.screen)
        model.showSignIn()
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun switchesOnlyFromTheMatchingScreen() {
        probe.signedIn = true
        model.start()
        model.showSignUp()
        model.showSignIn()
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun blocksATooOldAppWhateverItWasShowing() {
        probe.signedIn = true
        model.start()
        probe.tooOld = true
        model.checkVersion()
        assertEquals(Screen.UpdateRequired, model.screen)
    }

    @Test
    fun staysBlockedWhenTheStartFinishesAfterTheCheck() {
        for (signedIn in listOf(false, true)) {
            probe.signedIn = signedIn
            probe.tooOld = true
            val queued = mutableListOf<Runnable>()
            val deferred = AppModel(probe, { queued += it }, now, now) {}
            deferred.start()
            deferred.checkVersion(now)
            queued.removeAt(0).run()
            assertEquals("signedIn=$signedIn", Screen.UpdateRequired, deferred.screen)
        }
    }

    @Test
    fun staysBlockedWhenAWebOpeningInFlightFails() {
        probe.ticket = WebTicketResult.Unavailable
        val queued = mutableListOf<Runnable>()
        val deferred = AppModel(probe, { queued += it }, now, now) {}
        deferred.start()
        queued.removeAt(0).run()
        deferred.signedIn()
        probe.tooOld = true
        deferred.checkVersion(now)
        while (queued.isNotEmpty()) queued.removeAt(0).run()
        assertEquals(1, probe.tickets)
        assertEquals(Screen.UpdateRequired, deferred.screen)
    }

    @Test
    fun asksForNoTicketOnceBlockedAndCannotLeave() {
        probe.tooOld = true
        model.checkVersion()
        model.signedIn()
        model.showSignUp()
        model.endSession {}
        assertEquals(0, probe.tickets)
        assertEquals(Screen.UpdateRequired, model.screen)
    }

    @Test
    fun startsNothingOnceBlocked() {
        probe.tooOld = true
        val queued = mutableListOf<Runnable>()
        val deferred = AppModel(probe, { queued += it }, now, now) {}
        deferred.checkVersion(now)
        deferred.start()
        assertEquals(0, queued.size)
    }

    @Test
    fun letsACurrentAppThrough() {
        model.checkVersion()
        model.start()
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun retriesOnlyAfterAFailure() {
        model.start()
        model.retry()
        assertEquals(Screen.SignIn, model.screen)
        assertEquals(0, probe.tickets)
    }
}
