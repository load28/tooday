package com.example.tooday.account

import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountSessionTest {
    private class PlainCipher : SecretCipher {
        override fun encrypt(plain: ByteArray) = plain
        override fun decrypt(sealed: ByteArray) = sealed
    }

    private class FakeService : AccountService {
        var loginResult: () -> AppTokens = { AppTokens("a1", "r1") }
        val refreshAnswers = ArrayDeque<RefreshOutcome>()
        val ticketAnswers = ArrayDeque<() -> String>()
        val refreshes = CopyOnWriteArrayList<Pair<String, String>>()
        val tickets = CopyOnWriteArrayList<String>()
        val logouts = CopyOnWriteArrayList<Pair<String, String>>()
        var onRefresh: (Int) -> Unit = {}
        var refreshGate: CountDownLatch? = null
        val waiting = AtomicInteger()
        var onLogout: () -> Unit = {}
        var ticketGate: CountDownLatch? = null
        val ticketWaiting = AtomicInteger()

        override fun login(email: String, password: String) = loginResult()

        override fun refresh(refreshToken: String, refreshKey: String): RefreshOutcome {
            refreshes += refreshToken to refreshKey
            onRefresh(refreshes.size)
            refreshGate?.let {
                waiting.incrementAndGet()
                it.await(10, TimeUnit.SECONDS)
            }
            return synchronized(refreshAnswers) { refreshAnswers.removeFirstOrNull() } ?: RefreshOutcome.Unavailable
        }

        override fun issueWebTicket(accessToken: String): String {
            tickets += accessToken
            ticketGate?.let {
                ticketWaiting.incrementAndGet()
                it.await(10, TimeUnit.SECONDS)
            }
            return (synchronized(ticketAnswers) { ticketAnswers.removeFirstOrNull() } ?: { throw AccountApiException.Unavailable })()
        }

        override fun logout(accessToken: String, refreshToken: String) {
            onLogout()
            logouts += accessToken to refreshToken
        }
    }

    private val directory: File = Files.createTempDirectory("session").toFile()
    private val vault = TokenVault(PlainCipher(), directory)
    private val api = FakeService()
    private val old = AppTokens("a1", "r1")
    private val new = AppTokens("a2", "r2")
    private val direct = Executor { it.run() }

    @After
    fun cleanUp() {
        directory.deleteRecursively()
    }

    private fun session(revoker: Executor = direct, keys: List<String> = listOf("key-1", "key-2")): AccountSession {
        val supply = ArrayDeque(keys)
        return AccountSession(api, vault, revoker = revoker, pause = {}, newRefreshKey = { synchronized(supply) { supply.removeFirst() } })
    }

    private fun waitFor(condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!condition()) {
            check(System.currentTimeMillis() < deadline) { "timed out" }
            Thread.sleep(5)
        }
    }

    @Test
    fun signInSavesTheTokensAndDropsAnOldKey() {
        vault.savePendingRefreshKey("stale")
        val session = session()
        session.signIn("e", "p")
        assertEquals(old, vault.tokens())
        assertNull(vault.pendingRefreshKey())
        assertTrue(session.isSignedIn)
    }

    @Test
    fun aFailedSignInKeepsNothing() {
        api.loginResult = { throw AccountApiException.Rejected(401, "INVALID_CREDENTIALS") }
        assertThrows(AccountApiException.Rejected::class.java) { session().signIn("e", "p") }
        assertNull(vault.tokens())
    }

    @Test
    fun renewWritesTheKeyBeforeSendingAndDropsItAfterSuccess() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        val keyAtSend = AtomicBoolean()
        api.onRefresh = { keyAtSend.set(vault.pendingRefreshKey() == "key-1") }
        assertEquals(SessionRenewal.Renewed, session().renew())
        assertTrue(keyAtSend.get())
        assertEquals(listOf("r1" to "key-1"), api.refreshes.toList())
        assertEquals(new, vault.tokens())
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun renewKeepsTheKeyWhenTheAnswerIsLostAndSendsItAgain() {
        vault.save(old)
        api.refreshAnswers += listOf(RefreshOutcome.Unavailable, RefreshOutcome.Renewed(new))
        val session = session()
        assertEquals(SessionRenewal.Unavailable, session.renew())
        assertEquals("key-1", vault.pendingRefreshKey())
        assertEquals(old, vault.tokens())
        assertEquals(SessionRenewal.Renewed, session.renew())
        assertEquals(listOf("key-1", "key-1"), api.refreshes.map { it.second })
    }

    @Test
    fun renewSignsOutAndClearsEverythingOn401() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.SignedOut
        assertEquals(SessionRenewal.SignedOut, session().renew())
        assertNull(vault.tokens())
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun renewRetriesASupersededAnswerWithTheLatestTokensAndTheSameKey() {
        vault.save(old)
        api.refreshAnswers += listOf(RefreshOutcome.Superseded, RefreshOutcome.Renewed(new))
        api.onRefresh = { count -> if (count == 1) vault.save(AppTokens("a9", "r9")) }
        assertEquals(SessionRenewal.Renewed, session().renew())
        assertEquals(listOf("r1" to "key-1", "r9" to "key-1"), api.refreshes.toList())
        assertEquals(new, vault.tokens())
    }

    @Test
    fun aSupersededRenewalGivesUpAfterTheWindowCountedFromTheFirstConflict() {
        vault.save(old)
        repeat(100) { api.refreshAnswers += RefreshOutcome.Superseded }
        var now = 0L
        val pauses = mutableListOf<Long>()
        api.onRefresh = { count -> if (count == 1) now += 2_000 }
        val session = AccountSession(
            api, vault, revoker = direct,
            pause = { pauses += it; now += it },
            newRefreshKey = { "key" }, jitter = { 0.5 }, clock = { now },
        )
        assertEquals(SessionRenewal.Unavailable, session.renew())
        assertTrue(now >= 7_000)
        assertEquals(100L, pauses.first())
        assertEquals("key", vault.pendingRefreshKey())
    }

    @Test
    fun renewWithoutTokensIsSignedOut() {
        assertEquals(SessionRenewal.SignedOut, session().renew())
        assertTrue(api.refreshes.isEmpty())
    }

    @Test
    fun concurrentRenewsSendOneRefresh() {
        vault.save(old)
        api.refreshAnswers += listOf(RefreshOutcome.Renewed(new), RefreshOutcome.Renewed(new))
        api.refreshGate = CountDownLatch(1)
        val session = session()
        val results = CopyOnWriteArrayList<SessionRenewal>()
        val first = thread { results += session.renew() }
        waitFor { api.waiting.get() == 1 }
        val second = thread { results += session.renew() }
        Thread.sleep(100)
        api.refreshGate!!.countDown()
        first.join(5_000)
        second.join(5_000)
        assertEquals(listOf(SessionRenewal.Renewed, SessionRenewal.Renewed), results.toList())
        assertEquals(1, api.refreshes.size)
    }

    @Test
    fun webTicketUsesTheAccessToken() {
        vault.save(old)
        api.ticketAnswers += { "ticket" }
        assertEquals(WebTicketResult.Ticket("ticket"), session().webTicket())
        assertEquals(listOf("a1"), api.tickets.toList())
    }

    @Test
    fun webTicketRenewsOnceAfterA401() {
        vault.save(old)
        api.ticketAnswers += listOf({ throw AccountApiException.Rejected(401, "UNAUTHORIZED") }, { "ticket" })
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        assertEquals(WebTicketResult.Ticket("ticket"), session().webTicket())
        assertEquals(listOf("a1", "a2"), api.tickets.toList())
    }

    @Test
    fun webTicketIsSignedOutWhenRenewalIsRejected() {
        vault.save(old)
        api.ticketAnswers += { throw AccountApiException.Rejected(401, "UNAUTHORIZED") }
        api.refreshAnswers += RefreshOutcome.SignedOut
        assertEquals(WebTicketResult.SignedOut, session().webTicket())
    }

    @Test
    fun webTicketIsUnavailableOnOtherFailures() {
        vault.save(old)
        api.ticketAnswers += { throw AccountApiException.Rejected(429, "TOO_MANY_REQUESTS") }
        assertEquals(WebTicketResult.Unavailable, session().webTicket())
        assertTrue(api.refreshes.isEmpty())
    }

    @Test
    fun webTicketWithoutTokensIsSignedOut() {
        assertEquals(WebTicketResult.SignedOut, session().webTicket())
    }

    @Test
    fun signOutClearsFirstAndRevokesWithTheOldTokensInTheBackground() {
        vault.save(old)
        vault.savePendingRefreshKey("key")
        val emptyAtLogout = AtomicBoolean()
        api.onLogout = { emptyAtLogout.set(vault.tokens() == null) }
        val queued = mutableListOf<Runnable>()
        val session = session(revoker = { queued += it })
        session.signOut()
        assertNull(vault.tokens())
        assertNull(vault.pendingRefreshKey())
        assertTrue(api.logouts.isEmpty())
        queued.single().run()
        assertTrue(emptyAtLogout.get())
        assertEquals(listOf("a1" to "r1"), api.logouts.toList())
    }

    @Test
    fun signingOutDuringARenewalKeepsTheVaultEmpty() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.refreshGate = CountDownLatch(1)
        val session = session()
        var result: SessionRenewal? = null
        val renewing = thread { result = session.renew() }
        waitFor { api.waiting.get() == 1 }
        session.signOut()
        api.refreshGate!!.countDown()
        renewing.join(5_000)
        assertEquals(SessionRenewal.SignedOut, result)
        assertNull(vault.tokens())
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun signingInDuringARenewalKeepsTheNewAccount() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.loginResult = { AppTokens("b1", "s1") }
        api.refreshGate = CountDownLatch(1)
        val session = session()
        val renewing = thread { session.renew() }
        waitFor { api.waiting.get() == 1 }
        session.signIn("other", "p")
        api.refreshGate!!.countDown()
        renewing.join(5_000)
        assertEquals(AppTokens("b1", "s1"), vault.tokens())
    }

    @Test
    fun aTicketFromBeforeASignOutIsNotHandedOut() {
        vault.save(old)
        api.ticketAnswers += { throw AccountApiException.Rejected(401, "UNAUTHORIZED") }
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.refreshGate = CountDownLatch(1)
        val session = session()
        var result: WebTicketResult? = null
        val asking = thread { result = session.webTicket() }
        waitFor { api.waiting.get() == 1 }
        session.signOut()
        api.refreshGate!!.countDown()
        asking.join(5_000)
        assertEquals(WebTicketResult.SignedOut, result)
        assertEquals(listOf("a1"), api.tickets.toList())
    }

    @Test
    fun aTicketAskedBeforeASignOutIsNotHandedOut() {
        vault.save(old)
        api.ticketAnswers += { "ticket" }
        api.ticketGate = CountDownLatch(1)
        val session = session()
        var result: WebTicketResult? = null
        val asking = thread { result = session.webTicket() }
        waitFor { api.ticketWaiting.get() == 1 }
        session.signOut()
        api.ticketGate!!.countDown()
        asking.join(5_000)
        assertEquals(WebTicketResult.SignedOut, result)
    }

    @Test
    fun aRandomKeyHasTheRefreshKeyShape() {
        val key = AccountSession.randomRefreshKey()
        assertTrue(Regex("^[0-9a-f]{64}$").matches(key))
        assertFalse(key == AccountSession.randomRefreshKey())
    }
}
