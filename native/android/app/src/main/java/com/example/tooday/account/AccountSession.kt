package com.example.tooday.account

import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.random.Random
import org.json.JSONException
import org.json.JSONObject

interface AccountService {
    fun login(email: String, password: String): AppTokens

    fun signUp(request: SignUpRequest): AppTokens

    fun refresh(refreshToken: String, refreshKey: String): RefreshOutcome

    fun issueWebTicket(accessToken: String): String

    fun logout(accessToken: String, refreshToken: String)

    fun changePassword(accessToken: String, current: String, new: String): AppTokens

    fun deleteAccount(accessToken: String, password: String)
}

class AccountSignedOutException : Exception("signed out")

enum class SessionRenewal { Renewed, SignedOut, Unavailable }

sealed class WebTicketResult {
    data class Ticket(val value: String) : WebTicketResult()
    object SignedOut : WebTicketResult()
    object Unavailable : WebTicketResult()
}

class AccountSession(
    private val api: AccountService,
    private val vault: TokenVault,
    private val revoker: Executor = Executors.newSingleThreadExecutor(),
    private val pause: (Long) -> Unit = { Thread.sleep(it) },
    private val newRefreshKey: () -> String = ::randomRefreshKey,
    private val jitter: () -> Double = { Random.nextDouble() },
    private val clock: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private val lock = Any()
    private var generation = 0
    private var renewing: Pair<Int, CompletableFuture<SessionRenewal>>? = null

    val isSignedIn: Boolean get() = vault.tokens() != null

    fun signIn(email: String, password: String) {
        adopt(api.login(email, password))
    }

    fun signUp(request: SignUpRequest) {
        adopt(api.signUp(request))
    }

    private fun adopt(tokens: AppTokens) {
        synchronized(lock) {
            startNewSession()
            vault.discardPendingRefreshKey()
            vault.save(tokens)
        }
    }

    fun signOut() {
        val tokens = synchronized(lock) {
            startNewSession()
            vault.tokens().also { vault.clear() }
        } ?: return
        revoker.execute { runCatching { api.logout(tokens.accessToken, tokens.refreshToken) } }
    }

    fun changePassword(current: String, new: String) {
        val (started, held) = synchronized(lock) { generation to vault.tokens() }
        val tokens = authorized(started, held) { api.changePassword(it, current, new) }
        val adopted = synchronized(lock) {
            if (started != generation) {
                false
            } else {
                startNewSession()
                vault.discardPendingRefreshKey()
                vault.save(tokens)
                true
            }
        }
        if (!adopted) {
            revoker.execute { runCatching { api.logout(tokens.accessToken, tokens.refreshToken) } }
            throw AccountSignedOutException()
        }
    }

    fun deleteAccount(password: String) {
        val (started, held) = synchronized(lock) { generation to vault.tokens() }
        authorized(started, held) { api.deleteAccount(it, password) }
        synchronized(lock) {
            if (started == generation) {
                startNewSession()
                vault.clear()
            }
        }
    }

    private fun <T> authorized(started: Int, held: AppTokens?, operation: (String) -> T): T {
        val tokens = held ?: throw AccountSignedOutException()
        try {
            return operation(tokens.accessToken)
        } catch (error: AccountApiException.Rejected) {
            if (error.status != 401) throw error
        }
        if (!isCurrent(started)) throw AccountSignedOutException()
        when (renew()) {
            SessionRenewal.SignedOut -> throw AccountSignedOutException()
            SessionRenewal.Unavailable -> throw AccountApiException.Unavailable
            SessionRenewal.Renewed -> Unit
        }
        val renewed = vault.tokens()
        if (!isCurrent(started) || renewed == null) throw AccountSignedOutException()
        try {
            return operation(renewed.accessToken)
        } catch (error: AccountApiException.Rejected) {
            if (error.status == 401) throw AccountApiException.Unavailable
            throw error
        }
    }

    fun renew(): SessionRenewal {
        val (started, future, owner) = synchronized(lock) {
            val current = renewing
            if (current != null && current.first == generation) {
                Triple(current.first, current.second, false)
            } else {
                val made = CompletableFuture<SessionRenewal>()
                renewing = generation to made
                Triple(generation, made, true)
            }
        }
        if (!owner) return future.join()
        var result = SessionRenewal.Unavailable
        try {
            result = renewOnce(started)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        } catch (_: Exception) {
            result = SessionRenewal.Unavailable
        } finally {
            synchronized(lock) { if (renewing?.second === future) renewing = null }
            future.complete(result)
        }
        return result
    }

    fun renewIfExpiring(nowMillis: Long): SessionRenewal? {
        val tokens = vault.tokens() ?: return null
        val expiry = expiryMillis(tokens.accessToken)
        if (expiry != null && expiry - nowMillis > RENEWAL_MARGIN_MILLIS) return null
        return renew()
    }

    fun webTicket(): WebTicketResult {
        val started = synchronized(lock) { generation }
        val tokens = vault.tokens() ?: return WebTicketResult.SignedOut
        val first = issue(tokens)
        if (!isCurrent(started)) return WebTicketResult.SignedOut
        return when (first) {
            is Issued.Ticket -> WebTicketResult.Ticket(first.value)
            Issued.Failed -> WebTicketResult.Unavailable
            Issued.Unauthorized -> when (renew()) {
                SessionRenewal.SignedOut -> WebTicketResult.SignedOut
                SessionRenewal.Unavailable -> WebTicketResult.Unavailable
                SessionRenewal.Renewed -> {
                    val renewed = vault.tokens()
                    if (!isCurrent(started) || renewed == null) return WebTicketResult.SignedOut
                    val second = issue(renewed)
                    when {
                        !isCurrent(started) -> WebTicketResult.SignedOut
                        second is Issued.Ticket -> WebTicketResult.Ticket(second.value)
                        else -> WebTicketResult.Unavailable
                    }
                }
            }
        }
    }

    private fun isCurrent(started: Int) = synchronized(lock) { started == generation }

    private fun startNewSession() {
        generation += 1
        renewing = null
    }

    private sealed class Issued {
        data class Ticket(val value: String) : Issued()
        object Unauthorized : Issued()
        object Failed : Issued()
    }

    private fun issue(tokens: AppTokens): Issued =
        try {
            Issued.Ticket(api.issueWebTicket(tokens.accessToken))
        } catch (error: AccountApiException.Rejected) {
            if (error.status == 401) Issued.Unauthorized else Issued.Failed
        } catch (_: AccountApiException) {
            Issued.Failed
        }

    private fun renewOnce(started: Int): SessionRenewal {
        var giveUpAt: Long? = null
        var superseded = 0
        while (true) {
            val (tokens, key) = synchronized(lock) {
                if (started != generation) return if (isSignedIn) SessionRenewal.Renewed else SessionRenewal.SignedOut
                val tokens = vault.tokens() ?: return SessionRenewal.SignedOut
                val key = vault.pendingRefreshKey() ?: newRefreshKey().also { vault.savePendingRefreshKey(it) }
                tokens to key
            }
            val outcome = api.refresh(tokens.refreshToken, key)
            synchronized(lock) {
                if (started != generation) return if (isSignedIn) SessionRenewal.Renewed else SessionRenewal.SignedOut
                when (outcome) {
                    is RefreshOutcome.Renewed -> {
                        vault.save(outcome.tokens)
                        vault.discardPendingRefreshKey()
                        return SessionRenewal.Renewed
                    }
                    RefreshOutcome.SignedOut -> {
                        vault.clear()
                        return SessionRenewal.SignedOut
                    }
                    RefreshOutcome.Unavailable -> return SessionRenewal.Unavailable
                    RefreshOutcome.Superseded -> Unit
                }
            }
            val deadline = giveUpAt ?: (clock() + SUPERSEDED_WINDOW_MILLIS)
            giveUpAt = deadline
            if (clock() >= deadline) return SessionRenewal.Unavailable
            val ceiling = minOf(SUPERSEDED_MAX_DELAY_MILLIS, SUPERSEDED_BASE_DELAY_MILLIS shl minOf(superseded, 4))
            superseded += 1
            pause((ceiling * jitter()).toLong())
        }
    }

    companion object {
        const val SUPERSEDED_WINDOW_MILLIS = 5_000L
        const val SUPERSEDED_BASE_DELAY_MILLIS = 200L
        const val SUPERSEDED_MAX_DELAY_MILLIS = 2_000L

        const val RENEWAL_MARGIN_MILLIS = 60_000L

        fun expiryMillis(accessToken: String): Long? {
            val parts = accessToken.split('.')
            if (parts.size != 3) return null
            return try {
                val payload = String(Base64.getUrlDecoder().decode(parts[1].trimEnd('=')), Charsets.UTF_8)
                val exp = JSONObject(payload).opt("exp") as? Number ?: return null
                (exp.toDouble() * 1_000).toLong()
            } catch (_: IllegalArgumentException) {
                null
            } catch (_: JSONException) {
                null
            }
        }

        fun randomRefreshKey(): String {
            val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
            return bytes.joinToString("") { "%02x".format(it) }
        }
    }
}
