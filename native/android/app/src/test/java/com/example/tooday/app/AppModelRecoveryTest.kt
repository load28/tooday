package com.example.tooday.app

import com.example.tooday.account.AccountApiException
import com.example.tooday.account.AccountMessage
import com.example.tooday.account.SessionRenewal
import com.example.tooday.account.WebTicketResult
import com.example.tooday.bridge.Dispatcher
import java.util.concurrent.Executor
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppModelRecoveryTest {
    private class Account : AppAccount {
        var signedIn = true
        var tickets = 0
        var tooOld = false
        var webDataCleared = 0
        var pendingDelete: (() -> Unit)? = null

        override fun isSignedIn() = signedIn

        override fun webTicket(): WebTicketResult {
            tickets += 1
            return WebTicketResult.Ticket("ticket")
        }

        override fun openWebSession(ticket: String, done: (Boolean) -> Unit) = done(true)

        override fun signOut() = Unit

        override fun renewIfExpiring(): SessionRenewal? = null

        override fun isTooOld() = tooOld

        override fun changePassword(current: String, new: String) = Unit

        var deleteError: Throwable? = null

        override fun deleteAccount(password: String) {
            deleteError?.let { throw it }
        }

        override fun clearWebData(done: () -> Unit) {
            webDataCleared += 1
            done()
        }
    }

    private val account = Account()
    private val now = Executor { it.run() }
    private var time = 1_000_000L
    private val shown = mutableListOf<Screen>()
    private val accountScreens = mutableListOf<AccountScreen?>()
    private val deferred = mutableListOf<Runnable>()

    private fun model(worker: Executor = now) =
        AppModel(account, worker, now, now, { time }, showAccount = { accountScreens += it }) { shown += it }

    private fun runDeferred() {
        while (deferred.isNotEmpty()) deferred.removeAt(0).run()
    }

    private fun started(): AppModel = model().also { it.start() }

    @Test
    fun aCrashedWebViewComesBackAsAFreshWebWithoutANewTicket() {
        val model = started()
        model.webCrashed()
        assertEquals(listOf(Screen.Web, Screen.Web), shown)
        assertEquals(Screen.Web, model.screen)
        assertEquals(0, account.tickets)
    }

    @Test
    fun aSecondCrashWithinAMinuteShowsTheFailureScreen() {
        val model = started()
        model.webCrashed()
        time += CRASH_WINDOW_MILLIS - 1
        model.webCrashed()
        assertEquals(listOf(Screen.Web, Screen.Web, Screen.Failed), shown)
        model.retry()
        assertEquals(Screen.Web, model.screen)
        assertEquals(1, account.tickets)
    }

    @Test
    fun aCrashAMinuteAfterTheLastOneReloadsAgain() {
        val model = started()
        model.webCrashed()
        time += CRASH_WINDOW_MILLIS
        model.webCrashed()
        assertEquals(listOf(Screen.Web, Screen.Web, Screen.Web), shown)
    }

    @Test
    fun theFirstCrashAfterRetryingReloads() {
        val model = started()
        model.webCrashed()
        model.webCrashed()
        model.retry()
        shown.clear()
        model.webCrashed()
        assertEquals(listOf(Screen.Web), shown)
    }

    @Test
    fun aCrashCancelsTheOpenAccountScreen() {
        val model = started()
        val answers = mutableListOf<String>()
        Dispatcher(model.bridgeHandlers).receive(
            """{"jsonrpc":"2.0","id":"1","method":"account.open","params":{"screen":"change-password"}}""",
        ) { answers += it }
        model.webCrashed()
        assertEquals("cancelled", JSONObject(answers.single()).getJSONObject("result").getString("status"))
        assertEquals(listOf(AccountScreen.ChangePassword, null), accountScreens)
    }

    @Test
    fun aDeletionThatSucceedsAfterACrashClearsTheWebDataAndAsksToSignIn() {
        val model = model { deferred += it }
        model.start()
        runDeferred()
        val answers = mutableListOf<String>()
        Dispatcher(model.bridgeHandlers).receive(
            """{"jsonrpc":"2.0","id":"1","method":"account.open","params":{"screen":"delete-account"}}""",
        ) { answers += it }
        model.submitDeleteAccount("password") {}
        model.webCrashed()
        assertEquals(AccountScreen.DeleteAccount, model.accountScreen)
        assertTrue(answers.isEmpty())
        runDeferred()
        assertEquals(1, account.webDataCleared)
        assertEquals("completed", JSONObject(answers.single()).getJSONObject("result").getString("status"))
        assertEquals(Screen.SignIn, model.screen)
    }

    @Test
    fun aRejectedDeletionAfterACrashKeepsTheScreenOpenWithTheMessage() {
        val model = model { deferred += it }
        model.start()
        runDeferred()
        Dispatcher(model.bridgeHandlers).receive(
            """{"jsonrpc":"2.0","id":"1","method":"account.open","params":{"screen":"delete-account"}}""",
        ) {}
        account.deleteError = AccountApiException.Rejected(403, "INVALID_PASSWORD")
        val messages = mutableListOf<AccountMessage?>()
        model.submitDeleteAccount("password") { messages += it }
        model.webCrashed()
        runDeferred()
        assertEquals(1, messages.size)
        assertEquals(AccountScreen.DeleteAccount, model.accountScreen)
        assertEquals(false, model.accountBusy)
        assertEquals(Screen.Web, model.screen)
    }

    @Test
    fun crashesAndLoadFailuresOutsideTheWebChangeNothing() {
        account.signedIn = false
        val model = started()
        model.webCrashed()
        model.webFailedToLoad()
        assertEquals(listOf(Screen.SignIn), shown)
    }

    @Test
    fun crashesAndLoadFailuresAfterClosingChangeNothing() {
        val model = started()
        model.close()
        model.webCrashed()
        model.webFailedToLoad()
        assertEquals(listOf(Screen.Web), shown)
    }

    @Test
    fun aCrashWhileBlockedChangesNothing() {
        account.tooOld = true
        val model = started()
        model.checkVersion(now)
        model.webCrashed()
        assertEquals(listOf(Screen.Web, Screen.UpdateRequired), shown)
    }

    @Test
    fun aMainDocumentThatFailsToLoadShowsTheFailureScreen() {
        val model = started()
        model.webFailedToLoad()
        assertEquals(listOf(Screen.Web, Screen.Failed), shown)
        model.retry()
        assertEquals(Screen.Web, model.screen)
    }
}
