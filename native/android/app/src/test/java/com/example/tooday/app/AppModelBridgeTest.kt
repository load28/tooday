package com.example.tooday.app

import com.example.tooday.account.AccountApiException
import com.example.tooday.account.AccountMessage
import com.example.tooday.account.AccountSignedOutException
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

        var holdClear = false
        var pendingClear: (() -> Unit)? = null

        override fun clearWebData(done: () -> Unit) {
            webDataCleared += 1
            if (holdClear) pendingClear = done else done()
        }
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
        assertEquals("[\"session.renew\",\"session.end\",\"account.open\"]", answers[0].getJSONObject("result").getJSONArray("capabilities").toString())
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

    private val accountScreens = mutableListOf<AccountScreen?>()

    private fun accountModel() =
        AppModel(account, now, now, now, { time }, showAccount = { accountScreens += it }) {}.also { it.start() }

    private fun open(model: AppModel, screen: String): MutableList<String> {
        val answers = mutableListOf<String>()
        Dispatcher(model.bridgeHandlers).receive(
            """{"jsonrpc":"2.0","id":"1","method":"account.open","params":{"screen":"$screen"}}""",
        ) { answers += it }
        return answers
    }

    private fun status(answers: List<String>) = JSONObject(answers.single()).getJSONObject("result").getString("status")

    private fun errorCode(answers: List<String>) = JSONObject(answers.single()).getJSONObject("error").getInt("code")

    @Test
    fun changingThePasswordReopensTheWebSessionAndCompletes() {
        val model = accountModel()
        val answers = open(model, "change-password")
        assertEquals(AccountScreen.ChangePassword, model.accountScreen)
        assertTrue(answers.isEmpty())
        val messages = mutableListOf<AccountMessage?>()
        model.submitChangePassword("old-pass", "new-pass-1") { messages += it }
        assertEquals("completed", status(answers))
        assertEquals(listOf(listOf("old-pass", "new-pass-1")), account.changes)
        assertEquals(listOf("ticket"), account.opens)
        assertTrue(messages.isEmpty())
        assertNull(model.accountScreen)
        assertEquals(listOf(AccountScreen.ChangePassword, null), accountScreens)
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun aChangedPasswordCompletesEvenWhenTheWebSessionCannotBeReopened() {
        val model = accountModel()
        account.ticket = WebTicketResult.Unavailable
        val answers = open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        assertEquals("completed", status(answers))
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun aCheckOrARejectionStaysOpenWithTheMessage() {
        val model = accountModel()
        val answers = open(model, "change-password")
        val messages = mutableListOf<AccountMessage?>()
        model.submitChangePassword("", "new-pass-1") { messages += it }
        account.changeError = AccountApiException.Rejected(403, "INVALID_PASSWORD")
        model.submitChangePassword("wrong", "new-pass-1") { messages += it }
        assertEquals(
            listOf(AccountMessage.CurrentRequired, AccountMessage.InvalidPassword),
            messages,
        )
        assertEquals(1, account.changes.size)
        assertTrue(answers.isEmpty())
        assertEquals(AccountScreen.ChangePassword, model.accountScreen)
        assertTrue(!model.accountBusy)
        model.cancelAccount()
        assertEquals("cancelled", status(answers))
    }

    @Test
    fun deletingTheAccountClearsTheWebDataAndShowsTheLogin() {
        val model = accountModel()
        val answers = open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        assertEquals("completed", status(answers))
        assertEquals(listOf("pass"), account.deletions)
        assertEquals(1, account.webDataCleared)
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun aSignedOutActionCancelsAndShowsTheLogin() {
        val model = accountModel()
        account.deleteError = AccountSignedOutException()
        val answers = open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        assertEquals("cancelled", status(answers))
        assertEquals(0, account.webDataCleared)
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun opensOneScreenAtATimeOnlyOverTheWebAndChecksTheScreenName() {
        val model = accountModel()
        val first = open(model, "change-password")
        assertEquals(3, errorCode(open(model, "delete-account")))
        assertEquals(-32602, errorCode(open(model, "settings")))
        model.cancelAccount()
        assertEquals("cancelled", status(first))
        model.endSession {}
        assertEquals(1, errorCode(open(model, "change-password")))
    }

    @Test
    fun leavingTheWebOrClosingCancelsTheOpenScreen() {
        val model = accountModel()
        val ended = open(model, "change-password")
        model.endSession {}
        assertEquals("cancelled", status(ended))
        assertNull(model.accountScreen)
        val other = accountModel()
        val closed = open(other, "delete-account")
        other.close()
        assertEquals("cancelled", status(closed))
    }

    @Test
    fun anEndedAppSessionOrABlockCancelsTheOpenScreen() {
        val model = accountModel()
        val answers = open(model, "change-password")
        account.renewal = SessionRenewal.SignedOut
        model.cameToForeground()
        assertEquals(Screen.SignIn, model.screen)
        assertEquals("cancelled", status(answers))
        account.renewal = null
        val blocked = accountModel()
        val held = open(blocked, "delete-account")
        account.tooOld = true
        blocked.checkVersion(now)
        assertEquals(Screen.UpdateRequired, blocked.screen)
        assertEquals("cancelled", status(held))
    }

    @Test
    fun aSignedOutTicketAfterTheChangeCancelsAndShowsTheLogin() {
        val model = accountModel()
        val answers = open(model, "change-password")
        account.ticket = WebTicketResult.SignedOut
        model.submitChangePassword("old-pass", "new-pass-1") {}
        assertEquals("cancelled", status(answers))
        assertEquals(Screen.SignIn, model.screen)
        assertTrue(account.opens.isEmpty())
    }

    @Test
    fun aChangeThatEndsAfterTheWebWasLeftDoesNothingMore() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }) {}
        model.start()
        deferred.removeAt(0).run()
        val answers = open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        model.endSession {}
        assertEquals("cancelled", status(answers))
        val tickets = account.tickets
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        assertEquals(tickets, account.tickets)
        assertTrue(!model.accountBusy)
    }

    @Test
    fun theReopenedWebSessionCountsAsARenewal() {
        val model = accountModel()
        open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        assertNull(renew(model))
        assertEquals(listOf("ticket"), account.opens)
    }

    @Test
    fun answersTheDeletionOnlyAfterTheWebDataIsGone() {
        val model = accountModel()
        account.holdClear = true
        val answers = open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        assertTrue(answers.isEmpty())
        assertEquals(Screen.Web, model.screen)
        account.pendingClear?.invoke()
        assertEquals("completed", status(answers))
        assertEquals(Screen.SignIn, model.screen)
    }

    private val deferred = mutableListOf<Runnable>()

    private fun heldThenSignedInAgain(screen: String, submit: (AppModel) -> Unit): Pair<AppModel, Runnable> {
        val model = AppModel(account, { deferred += it }, now, now, { time }, showAccount = { accountScreens += it }) {}
        model.start()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        val answers = open(model, screen)
        submit(model)
        val held = deferred.single()
        deferred.clear()
        model.endSession {}
        assertEquals("cancelled", status(answers))
        model.signedIn()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        assertEquals(Screen.Web, model.screen)
        return model to held
    }

    @Test
    fun aChangeThatEndsAfterAnotherSignInLeavesTheNewSessionAlone() {
        val (model, held) = heldThenSignedInAgain("change-password") { it.submitChangePassword("old-pass", "new-pass-1") {} }
        val opens = account.opens.toList()
        val reopened = open(model, "delete-account")
        assertTrue(!model.accountBusy)
        held.run()
        assertEquals(Screen.Web, model.screen)
        assertEquals(opens, account.opens)
        assertEquals(AccountScreen.DeleteAccount, model.accountScreen)
        assertTrue(reopened.isEmpty())
    }

    @Test
    fun aDeletionThatEndsAfterAnotherSignInLeavesTheNewSessionAlone() {
        val (model, held) = heldThenSignedInAgain("delete-account") { it.submitDeleteAccount("pass") {} }
        held.run()
        assertEquals(Screen.Web, model.screen)
        assertEquals(0, account.webDataCleared)
    }

    @Test
    fun aDeletionWhoseWebDataClearsAfterAnotherSignInLeavesTheNewSessionAlone() {
        val model = accountModel()
        account.holdClear = true
        val answers = open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        model.endSession {}
        assertEquals("cancelled", status(answers))
        model.signedIn()
        assertEquals(Screen.Web, model.screen)
        account.pendingClear?.invoke()
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun aFailedDeletionThatEndsAfterAnotherSignInLeavesTheNewSessionAlone() {
        account.deleteError = AccountSignedOutException()
        val (model, held) = heldThenSignedInAgain("delete-account") { it.submitDeleteAccount("pass") {} }
        held.run()
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun aRejectedDeletionThatEndsAfterAnotherSignInLeavesTheNewCommandRunning() {
        account.deleteError = AccountApiException.Rejected(403, "INVALID_PASSWORD")
        val (model, held) = heldThenSignedInAgain("delete-account") { it.submitDeleteAccount("pass") {} }
        val reopened = open(model, "delete-account")
        val messages = mutableListOf<AccountMessage?>()
        model.submitDeleteAccount("other-pass") { messages += it }
        assertTrue(model.accountBusy)
        held.run()
        assertTrue(model.accountBusy)
        assertTrue(messages.isEmpty())
        assertTrue(reopened.isEmpty())
    }

    @Test
    fun aDeletionThatEndsWhileAnotherSignInOpensTheWebLeavesItsCookies() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }, showAccount = { accountScreens += it }) {}
        model.start()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        val held = deferred.single()
        deferred.clear()
        model.endSession {}
        model.signedIn()
        assertEquals(Screen.OpeningWeb, model.screen)
        held.run()
        assertEquals(0, account.webDataCleared)
    }

    @Test
    fun aDeletionThatEndsAfterTheActivityClosedStillClearsTheWebData() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }, showAccount = { accountScreens += it }) {}
        model.start()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        val held = deferred.single()
        model.close()
        held.run()
        assertEquals(1, account.webDataCleared)
    }

    @Test
    fun aDeletionThatEndsBeforeTheSignOutFinishesStillClearsTheWebData() {
        val deferred = mutableListOf<Runnable>()
        val ending = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, { ending += it }, { time }, showAccount = { accountScreens += it }) {}
        model.start()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        val held = deferred.single()
        model.endSession {}
        assertEquals(Screen.Web, model.screen)
        held.run()
        assertEquals(1, account.webDataCleared)
    }

    @Test
    fun aDeletionThatEndsAfterTheSessionEndedStillClearsTheWebData() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }, showAccount = { accountScreens += it }) {}
        model.start()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        open(model, "delete-account")
        model.submitDeleteAccount("pass") {}
        val held = deferred.single()
        deferred.clear()
        model.endSession {}
        held.run()
        assertEquals(1, account.webDataCleared)
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun aTicketThatArrivesAfterAnotherSignInOpensNothing() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }, showAccount = { accountScreens += it }) {}
        model.start()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        deferred.removeAt(0).run()
        val ticket = deferred.single()
        deferred.clear()
        model.endSession {}
        model.signedIn()
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        val reopened = open(model, "delete-account")
        val opens = account.opens.toList()
        ticket.run()
        assertEquals(opens, account.opens)
        assertEquals(AccountScreen.DeleteAccount, model.accountScreen)
        assertTrue(reopened.isEmpty())
    }

    @Test
    fun aWebSessionThatOpensAfterAnotherSignInCompletesNothing() {
        val model = accountModel()
        account.holdOpen = true
        open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        val late = account.pendingOpen!!
        account.holdOpen = false
        model.endSession {}
        model.signedIn()
        val reopened = open(model, "delete-account")
        late(true)
        assertEquals(AccountScreen.DeleteAccount, model.accountScreen)
        assertTrue(reopened.isEmpty())
        assertEquals(Renewal.Renewed, renew(model))
    }

    @Test
    fun aSignedOutChangeCancelsAndShowsTheLogin() {
        val model = accountModel()
        account.changeError = AccountSignedOutException()
        val answers = open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        assertEquals("cancelled", status(answers))
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun cannotCancelWhileTheActionRuns() {
        val deferred = mutableListOf<Runnable>()
        val model = AppModel(account, { deferred += it }, now, now, { time }) {}
        model.start()
        deferred.removeAt(0).run()
        val answers = open(model, "change-password")
        model.submitChangePassword("old-pass", "new-pass-1") {}
        assertTrue(model.accountBusy)
        model.cancelAccount()
        assertEquals(AccountScreen.ChangePassword, model.accountScreen)
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
        assertEquals("completed", status(answers))
        assertTrue(!model.accountBusy)
    }
}
