package com.example.tooday.app

import com.example.tooday.account.AccountForm
import com.example.tooday.account.AccountMessage
import com.example.tooday.account.AccountSignedOutException
import com.example.tooday.account.SessionRenewal
import com.example.tooday.account.WebTicketResult
import com.example.tooday.bridge.BridgeError
import com.example.tooday.bridge.BridgeHandler
import com.example.tooday.bridge.BridgeReply
import java.util.concurrent.Executor
import org.json.JSONObject

enum class Screen { Starting, SignIn, SignUp, OpeningWeb, Web, Failed, UpdateRequired }

interface AppAccount {
    fun isSignedIn(): Boolean

    fun webTicket(): WebTicketResult

    fun openWebSession(ticket: String, done: (Boolean) -> Unit)

    fun signOut()

    fun renewIfExpiring(): SessionRenewal?

    fun isTooOld(): Boolean

    fun changePassword(current: String, new: String)

    fun deleteAccount(password: String)

    fun clearWebData(done: () -> Unit)
}

enum class AccountScreen(val wire: String) {
    ChangePassword("change-password"),
    DeleteAccount("delete-account"),
    ;

    companion object {
        fun of(wire: Any?): AccountScreen? = entries.firstOrNull { it.wire == wire }
    }
}

enum class Renewal(val status: String) { Renewed("renewed"), SignedOut("signed-out") }

const val RENEW_COOLDOWN_MILLIS = 60_000L
const val CRASH_WINDOW_MILLIS = 60_000L

class AppModel(
    private val account: AppAccount,
    private val worker: Executor,
    private val main: Executor,
    private val ender: Executor = worker,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    private val showAccount: (AccountScreen?) -> Unit = {},
    private val show: (Screen) -> Unit,
) {
    var screen: Screen = Screen.Starting
        private set

    private var starting = false
    private var closed = false
    private var blocked = false
    private var renewing: MutableList<(Renewal?) -> Unit>? = null
    private var lastRenewal: Long? = null
    var accountScreen: AccountScreen? = null
        private set
    var accountBusy = false
        private set
    private var accountReply: ((String) -> Unit)? = null
    private var accountRun = 0
    private var webOpens = 0
    private var lastCrash: Long? = null

    fun close() {
        finishAccount("cancelled")
        closed = true
    }

    fun checkVersion(checker: Executor = worker) {
        if (closed || blocked) return
        checker.execute {
            val tooOld = account.isTooOld()
            main.execute {
                if (tooOld && !closed && !blocked) {
                    blocked = true
                    move(Screen.UpdateRequired)
                }
            }
        }
    }

    fun start() {
        if (closed || screen != Screen.Starting || starting) return
        starting = true
        worker.execute {
            val signedIn = account.isSignedIn()
            main.execute {
                starting = false
                if (!closed && screen == Screen.Starting) {
                    move(if (signedIn) Screen.Web else Screen.SignIn)
                    cameToForeground()
                }
            }
        }
    }

    fun cameToForeground() {
        if (closed || (screen != Screen.Web && screen != Screen.Failed)) return
        worker.execute {
            val renewal = account.renewIfExpiring()
            main.execute {
                if (renewal == SessionRenewal.SignedOut && (screen == Screen.Web || screen == Screen.Failed)) move(Screen.SignIn)
            }
        }
    }

    fun showSignUp() {
        if (!closed && screen == Screen.SignIn) move(Screen.SignUp)
    }

    fun showSignIn() {
        if (!closed && screen == Screen.SignUp) move(Screen.SignIn)
    }

    fun signedIn() {
        if (!closed) openWeb()
    }

    fun retry() {
        if (!closed && screen == Screen.Failed) openWeb()
    }

    fun webCrashed() {
        if (closed || screen != Screen.Web) return
        val now = clock()
        val last = lastCrash
        if (last != null && now - last < CRASH_WINDOW_MILLIS) {
            lastCrash = null
            move(Screen.Failed)
            return
        }
        lastCrash = now
        if (!accountBusy) finishAccount("cancelled")
        show(Screen.Web)
    }

    fun webFailedToLoad() {
        if (!closed && screen == Screen.Web) move(Screen.Failed)
    }

    private fun openWeb() {
        if (blocked) return
        move(Screen.OpeningWeb)
        worker.execute {
            val ticket = account.webTicket()
            main.execute {
                if (closed) return@execute
                when (ticket) {
                    WebTicketResult.SignedOut -> move(Screen.SignIn)
                    WebTicketResult.Unavailable -> move(Screen.Failed)
                    is WebTicketResult.Ticket -> account.openWebSession(ticket.value) { opened ->
                        main.execute { move(if (opened) Screen.Web else Screen.Failed) }
                    }
                }
            }
        }
    }

    val bridgeHandlers: List<BridgeHandler>
        get() = listOf(
            BridgeHandler("session.renew") { _, reply ->
                main.execute {
                    renewWebSession { renewal ->
                        reply(
                            if (renewal == null) BridgeReply.Failure(BridgeError.Unavailable)
                            else BridgeReply.Result(JSONObject().put("status", renewal.status)),
                        )
                    }
                }
            },
            BridgeHandler("session.end") { _, reply ->
                main.execute { endSession { reply(BridgeReply.Result(JSONObject().put("status", "ended"))) } }
            },
            BridgeHandler("account.open") { params, reply ->
                val screen = AccountScreen.of((params as? JSONObject)?.opt("screen"))
                if (screen == null) {
                    reply(BridgeReply.Failure(BridgeError.InvalidParams))
                } else {
                    main.execute {
                        val refused = openAccount(screen) { status -> reply(BridgeReply.Result(JSONObject().put("status", status))) }
                        if (refused != null) reply(BridgeReply.Failure(refused))
                    }
                }
            },
        )

    fun openAccount(screen: AccountScreen, done: (String) -> Unit): BridgeError? {
        if (closed || this.screen != Screen.Web) return BridgeError.Unavailable
        if (accountReply != null) return BridgeError.Busy
        accountReply = done
        accountScreen = screen
        showAccount(screen)
        return null
    }

    fun cancelAccount() {
        if (!accountBusy) finishAccount("cancelled")
    }

    fun submitChangePassword(current: String, new: String, done: (AccountMessage?) -> Unit) {
        if (accountScreen != AccountScreen.ChangePassword || accountBusy) return
        AccountForm.changeProblem(current, new)?.let { return done(it) }
        val run = accountRun
        accountBusy = true
        worker.execute {
            val failure = runCatching { account.changePassword(current, new) }.exceptionOrNull()
            main.execute {
                when {
                    run != accountRun -> Unit
                    failure is AccountSignedOutException -> signedOutDuringAccount()
                    failure != null -> {
                        accountBusy = false
                        done(AccountForm.message(failure))
                    }
                    else -> reopenAfterPasswordChange(run)
                }
            }
        }
    }

    private fun reopenAfterPasswordChange(run: Int) {
        worker.execute {
            val ticket = account.webTicket()
            main.execute {
                when {
                    run != accountRun -> Unit
                    ticket == WebTicketResult.SignedOut -> signedOutDuringAccount()
                    ticket is WebTicketResult.Ticket -> account.openWebSession(ticket.value) { opened ->
                        main.execute {
                            if (run == accountRun) {
                                if (opened) lastRenewal = clock()
                                finishAccount("completed")
                            }
                        }
                    }
                    else -> finishAccount("completed")
                }
            }
        }
    }

    fun submitDeleteAccount(password: String, done: (AccountMessage?) -> Unit) {
        if (accountScreen != AccountScreen.DeleteAccount || accountBusy) return
        AccountForm.deleteProblem(password)?.let { return done(it) }
        val run = accountRun
        val opens = webOpens
        accountBusy = true
        worker.execute {
            val failure = runCatching { account.deleteAccount(password) }.exceptionOrNull()
            main.execute {
                when {
                    run != accountRun && failure != null -> Unit
                    failure is AccountSignedOutException -> signedOutDuringAccount()
                    failure != null -> {
                        accountBusy = false
                        done(AccountForm.message(failure))
                    }
                    run != accountRun && webOpens != opens -> Unit
                    else -> account.clearWebData {
                        main.execute {
                            if (run == accountRun) {
                                finishAccount("completed")
                                lastRenewal = null
                                move(Screen.SignIn)
                            }
                        }
                    }
                }
            }
        }
    }

    private fun signedOutDuringAccount() {
        finishAccount("cancelled")
        move(Screen.SignIn)
    }

    private fun finishAccount(status: String) {
        val reply = accountReply ?: return
        accountRun += 1
        accountBusy = false
        accountReply = null
        accountScreen = null
        if (!closed) showAccount(null)
        reply(status)
    }

    fun renewWebSession(done: (Renewal?) -> Unit) {
        renewing?.let {
            it += done
            return
        }
        val last = lastRenewal
        if (closed || screen != Screen.Web || (last != null && clock() - last < RENEW_COOLDOWN_MILLIS)) {
            done(null)
            return
        }
        val waiting = mutableListOf(done)
        renewing = waiting
        val finish = { renewal: Renewal? ->
            if (renewing === waiting) renewing = null
            waiting.forEach { it(renewal) }
        }
        worker.execute {
            val ticket = account.webTicket()
            main.execute {
                when {
                    closed || screen != Screen.Web -> finish(Renewal.SignedOut)
                    ticket == WebTicketResult.SignedOut -> {
                        move(Screen.SignIn)
                        finish(Renewal.SignedOut)
                    }
                    ticket is WebTicketResult.Ticket -> account.openWebSession(ticket.value) { opened ->
                        main.execute {
                            when {
                                closed || screen != Screen.Web -> finish(Renewal.SignedOut)
                                opened -> {
                                    lastRenewal = clock()
                                    finish(Renewal.Renewed)
                                }
                                else -> finish(null)
                            }
                        }
                    }
                    else -> finish(null)
                }
            }
        }
    }

    fun endSession(done: () -> Unit) {
        finishAccount("cancelled")
        ender.execute {
            account.signOut()
            main.execute {
                lastRenewal = null
                move(Screen.SignIn)
                done()
            }
        }
    }

    private fun move(next: Screen) {
        if (closed || (blocked && next != Screen.UpdateRequired)) return
        if (next != Screen.Web) finishAccount("cancelled")
        if ((next == Screen.Web || next == Screen.OpeningWeb) && screen != next) webOpens += 1
        screen = next
        show(next)
    }
}
