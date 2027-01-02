package com.example.tooday.app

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
}

enum class Renewal(val status: String) { Renewed("renewed"), SignedOut("signed-out") }

const val RENEW_COOLDOWN_MILLIS = 60_000L

class AppModel(
    private val account: AppAccount,
    private val worker: Executor,
    private val main: Executor,
    private val ender: Executor = worker,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
    private val show: (Screen) -> Unit,
) {
    var screen: Screen = Screen.Starting
        private set

    private var starting = false
    private var closed = false
    private var blocked = false
    private var renewing: MutableList<(Renewal?) -> Unit>? = null
    private var lastRenewal: Long? = null

    fun close() {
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
        )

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
        screen = next
        show(next)
    }
}
