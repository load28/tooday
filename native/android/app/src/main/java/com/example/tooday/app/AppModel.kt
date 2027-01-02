package com.example.tooday.app

import com.example.tooday.account.WebTicketResult
import java.util.concurrent.Executor

enum class Screen { Starting, SignIn, OpeningWeb, Web, Failed }

interface AppAccount {
    fun isSignedIn(): Boolean

    fun webTicket(): WebTicketResult

    fun openWebSession(ticket: String, done: (Boolean) -> Unit)
}

class AppModel(
    private val account: AppAccount,
    private val worker: Executor,
    private val main: Executor,
    private val show: (Screen) -> Unit,
) {
    var screen: Screen = Screen.Starting
        private set

    private var starting = false
    private var closed = false

    fun close() {
        closed = true
    }

    fun start() {
        if (closed || screen != Screen.Starting || starting) return
        starting = true
        worker.execute {
            val signedIn = account.isSignedIn()
            main.execute {
                starting = false
                if (!closed && screen == Screen.Starting) move(if (signedIn) Screen.Web else Screen.SignIn)
            }
        }
    }

    fun signedIn() {
        if (!closed) openWeb()
    }

    fun retry() {
        if (!closed && screen == Screen.Failed) openWeb()
    }

    private fun openWeb() {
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

    private fun move(next: Screen) {
        if (closed) return
        screen = next
        show(next)
    }
}
