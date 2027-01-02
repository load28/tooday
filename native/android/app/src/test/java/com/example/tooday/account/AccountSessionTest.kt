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
        @Volatile var failWrites = false

        override fun encrypt(plain: ByteArray): ByteArray {
            if (failWrites) throw java.io.IOException("disk full")
            return plain
        }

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
        var gatePerCall = false
        val callGates = CopyOnWriteArrayList<CountDownLatch>()
        var onLogout: () -> Unit = {}
        var ticketGate: CountDownLatch? = null
        val ticketWaiting = AtomicInteger()

        override fun login(email: String, password: String) = loginResult()

        val signUps = CopyOnWriteArrayList<SignUpRequest>()

        override fun signUp(request: SignUpRequest): AppTokens {
            signUps += request
            return loginResult()
        }

        override fun refresh(refreshToken: String, refreshKey: String): RefreshOutcome {
            refreshes += refreshToken to refreshKey
            onRefresh(refreshes.size)
            if (gatePerCall) {
                val gate = CountDownLatch(1)
                callGates += gate
                waiting.incrementAndGet()
                gate.await(10, TimeUnit.SECONDS)
            }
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

        val changeAnswers = ArrayDeque<() -> AppTokens>()
        val deleteAnswers = ArrayDeque<() -> Unit>()
        val changes = CopyOnWriteArrayList<List<String>>()
        val deletions = CopyOnWriteArrayList<Pair<String, String>>()
        var changeGate: CountDownLatch? = null
        var deleteGate: CountDownLatch? = null
        val actionWaiting = AtomicInteger()

        override fun changePassword(accessToken: String, current: String, new: String): AppTokens {
            changes += listOf(accessToken, current, new)
            changeGate?.let {
                actionWaiting.incrementAndGet()
                it.await(10, TimeUnit.SECONDS)
            }
            return (synchronized(changeAnswers) { changeAnswers.removeFirstOrNull() } ?: { throw AccountApiException.Unavailable })()
        }

        override fun deleteAccount(accessToken: String, password: String) {
            deletions += accessToken to password
            deleteGate?.let {
                actionWaiting.incrementAndGet()
                it.await(10, TimeUnit.SECONDS)
            }
            (synchronized(deleteAnswers) { deleteAnswers.removeFirstOrNull() } ?: { throw AccountApiException.Unavailable })()
        }
    }

    private val directory: File = Files.createTempDirectory("session").toFile()
    private val cipher = PlainCipher()
    private val vault = TokenVault(cipher, directory)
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
    fun signUpSavesTheTokensAndDropsAnOldKey() {
        vault.savePendingRefreshKey("stale")
        val request = SignUpRequest("하나", "e", "p", "k")
        session().signUp(request)
        assertEquals(old, vault.tokens())
        assertNull(vault.pendingRefreshKey())
        assertEquals(listOf(request), api.signUps.toList())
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
        waitFor { second.state == Thread.State.WAITING || second.state == Thread.State.TIMED_WAITING }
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
    fun signingUpDuringARenewalKeepsTheNewAccount() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.loginResult = { AppTokens("b1", "s1") }
        api.refreshGate = CountDownLatch(1)
        val session = session()
        val renewing = thread { session.renew() }
        waitFor { api.waiting.get() == 1 }
        session.signUp(SignUpRequest("둘", "two@example.com", "password-2", "k"))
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
    fun aVaultFailureEndsTheRenewalAsUnavailableAndFreesTheNextOne() {
        vault.save(old)
        api.refreshAnswers += listOf(RefreshOutcome.Renewed(new), RefreshOutcome.Renewed(new))
        val session = session()
        cipher.failWrites = true
        assertEquals(SessionRenewal.Unavailable, session.renew())
        cipher.failWrites = false
        var second: SessionRenewal? = null
        val again = thread { second = session.renew() }
        again.join(5_000)
        assertFalse(again.isAlive)
        assertEquals(SessionRenewal.Renewed, second)
    }

    @Test
    fun aTicketFromBeforeASignOutAndANewSignInIsNotHandedOut() {
        vault.save(old)
        api.ticketAnswers += listOf({ throw AccountApiException.Rejected(401, "UNAUTHORIZED") }, { "new-account-ticket" })
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.loginResult = { AppTokens("b1", "s1") }
        api.refreshGate = CountDownLatch(1)
        val session = session()
        var result: WebTicketResult? = null
        val asking = thread { result = session.webTicket() }
        waitFor { api.waiting.get() == 1 }
        session.signOut()
        session.signIn("other", "p")
        api.refreshGate!!.countDown()
        asking.join(5_000)
        assertEquals(WebTicketResult.SignedOut, result)
        assertEquals(listOf("a1"), api.tickets.toList())
    }

    @Test
    fun anOldRenewalFinishingDoesNotFreeTheNewOne() {
        vault.save(old)
        api.refreshAnswers += listOf(RefreshOutcome.Renewed(new), RefreshOutcome.Renewed(AppTokens("b2", "s2")), RefreshOutcome.Renewed(new))
        api.loginResult = { AppTokens("b1", "s1") }
        api.gatePerCall = true
        val session = session()
        val oldRenewal = thread { session.renew() }
        waitFor { api.callGates.size == 1 }
        session.signIn("other", "p")
        val newRenewal = thread { session.renew() }
        waitFor { api.callGates.size == 2 }
        api.callGates[0].countDown()
        oldRenewal.join(5_000)
        var joined: SessionRenewal? = null
        val third = thread { joined = session.renew() }
        waitFor { third.state == Thread.State.WAITING || third.state == Thread.State.TIMED_WAITING || api.callGates.size == 3 }
        api.callGates.forEach { it.countDown() }
        newRenewal.join(5_000)
        third.join(5_000)
        assertEquals(SessionRenewal.Renewed, joined)
        assertEquals(2, api.refreshes.size)
    }

    @Test
    fun aSecondTicketAskedBeforeASignOutIsNotHandedOut() {
        vault.save(old)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        api.ticketAnswers += listOf(
            { throw AccountApiException.Rejected(401, "UNAUTHORIZED") },
            {
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
                "ticket"
            },
        )
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        val session = session()
        var result: WebTicketResult? = null
        val asking = thread { result = session.webTicket() }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        session.signOut()
        release.countDown()
        asking.join(5_000)
        assertEquals(WebTicketResult.SignedOut, result)
    }

    private fun token(exp: Long?): String {
        val claims = if (exp == null) """{"sub":"u"}""" else """{"sub":"u","exp":$exp}"""
        val payload = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(claims.toByteArray())
        return "header.$payload.signature"
    }

    @Test
    fun readsTheAccessTokenExpiry() {
        assertEquals(1_700_000_000_000L, AccountSession.expiryMillis(token(1_700_000_000)))
        assertNull(AccountSession.expiryMillis(token(null)))
        assertNull(AccountSession.expiryMillis("not-a-jwt"))
        assertNull(AccountSession.expiryMillis("a.%%%.c"))
        assertNull(AccountSession.expiryMillis("a.${java.util.Base64.getUrlEncoder().encodeToString("[1]".toByteArray())}.c"))
    }

    @Test
    fun leavesAFreshAccessTokenAlone() {
        vault.save(AppTokens(token(1_000_061), "r1"))
        assertNull(session().renewIfExpiring(1_000_000_000))
        assertTrue(api.refreshes.isEmpty())
    }

    @Test
    fun renewsAnAccessTokenThatIsEndingOrUnreadable() {
        for (exp in listOf<Long?>(1_000_060, 999_999, null)) {
            vault.save(AppTokens(token(exp), "r1"))
            api.refreshAnswers += RefreshOutcome.Renewed(new)
            assertEquals(exp.toString(), SessionRenewal.Renewed, session().renewIfExpiring(1_000_000_000))
        }
        assertEquals(3, api.refreshes.size)
    }

    @Test
    fun doesNotRenewWithoutTokens() {
        assertNull(session().renewIfExpiring(1_000_000_000))
        assertTrue(api.refreshes.isEmpty())
    }

    @Test
    fun aRandomKeyHasTheRefreshKeyShape() {
        val key = AccountSession.randomRefreshKey()
        assertTrue(Regex("^[0-9a-f]{64}$").matches(key))
        assertFalse(key == AccountSession.randomRefreshKey())
    }

    private val changed = AppTokens("a3", "r3")
    private val unauthorized: () -> Nothing = { throw AccountApiException.Rejected(401, "UNAUTHORIZED") }

    @Test
    fun changingThePasswordKeepsTheNewTokensAndDropsAnOldKey() {
        vault.save(old)
        vault.savePendingRefreshKey("stale")
        api.changeAnswers += { changed }
        session().changePassword("old-pass", "new-pass-1")
        assertEquals(listOf(listOf("a1", "old-pass", "new-pass-1")), api.changes.toList())
        assertEquals(changed, vault.tokens())
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun aRejectedChangeKeepsTheTokens() {
        vault.save(old)
        api.changeAnswers += { throw AccountApiException.Rejected(403, "INVALID_PASSWORD") }
        val error = assertThrows(AccountApiException.Rejected::class.java) { session().changePassword("wrong", "new-pass-1") }
        assertEquals(AccountApiException.Rejected(403, "INVALID_PASSWORD"), error)
        assertEquals(old, vault.tokens())
    }

    @Test
    fun anExpiredAccessTokenIsRenewedAndTheChangeIsSentOnceMore() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.changeAnswers += unauthorized
        api.changeAnswers += { changed }
        session().changePassword("old-pass", "new-pass-1")
        assertEquals(listOf("a1", "a2"), api.changes.map { it[0] })
        assertEquals(changed, vault.tokens())
    }

    @Test
    fun aRenewalThatSignsOutEndsTheChange() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.SignedOut
        api.changeAnswers += unauthorized
        assertThrows(AccountSignedOutException::class.java) { session().changePassword("old-pass", "new-pass-1") }
        assertNull(vault.tokens())
        assertEquals(1, api.changes.size)
    }

    @Test
    fun aRenewalThatSignsOutEndsTheDeletion() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.SignedOut
        api.deleteAnswers += unauthorized
        assertThrows(AccountSignedOutException::class.java) { session().deleteAccount("pass") }
        assertNull(vault.tokens())
        assertEquals(1, api.deletions.size)
    }

    @Test
    fun aRenewalThatCannotReachTheServerIsUnavailable() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Unavailable
        api.deleteAnswers += unauthorized
        assertThrows(AccountApiException.Unavailable::class.java) { session().deleteAccount("pass") }
        assertEquals(old, vault.tokens())
    }

    @Test
    fun aSecond401AfterTheRenewalIsUnavailable() {
        vault.save(old)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.changeAnswers += unauthorized
        api.changeAnswers += unauthorized
        assertThrows(AccountApiException.Unavailable::class.java) { session().changePassword("old-pass", "new-pass-1") }
        assertEquals(listOf("a1", "a2"), api.changes.map { it[0] })
        assertEquals(new, vault.tokens())
    }

    @Test
    fun aSignInDuringTheRenewalStopsTheRetry() {
        vault.save(old)
        api.refreshGate = CountDownLatch(1)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.changeAnswers += unauthorized
        api.changeAnswers += { changed }
        api.loginResult = { AppTokens("b1", "s1") }
        val session = session()
        var failure: Throwable? = null
        val changing = thread { failure = runCatching { session.changePassword("old-pass", "new-pass-1") }.exceptionOrNull() }
        waitFor { api.waiting.get() == 1 }
        session.signIn("other@example.com", "p")
        api.refreshGate?.countDown()
        changing.join(10_000)
        assertTrue(failure is AccountSignedOutException)
        assertEquals(listOf("a1"), api.changes.map { it[0] })
        assertEquals(AppTokens("b1", "s1"), vault.tokens())
    }

    @Test
    fun aSignInDuringTheFirstRequestSkipsTheRenewal() {
        vault.save(old)
        api.changeGate = CountDownLatch(1)
        api.changeAnswers += unauthorized
        api.loginResult = { AppTokens("b1", "s1") }
        val session = session()
        var failure: Throwable? = null
        val changing = thread { failure = runCatching { session.changePassword("old-pass", "new-pass-1") }.exceptionOrNull() }
        waitFor { api.actionWaiting.get() == 1 }
        session.signIn("other@example.com", "p")
        api.changeGate?.countDown()
        changing.join(10_000)
        assertTrue(failure is AccountSignedOutException)
        assertTrue(api.refreshes.isEmpty())
        assertEquals(AppTokens("b1", "s1"), vault.tokens())
    }

    @Test
    fun aSignOutDuringTheChangeDropsAndRevokesTheNewTokens() {
        vault.save(old)
        api.changeGate = CountDownLatch(1)
        api.changeAnswers += { changed }
        val session = session()
        var failure: Throwable? = null
        val changing = thread { failure = runCatching { session.changePassword("old-pass", "new-pass-1") }.exceptionOrNull() }
        waitFor { api.actionWaiting.get() == 1 }
        session.signOut()
        api.changeGate?.countDown()
        changing.join(10_000)
        assertTrue(failure is AccountSignedOutException)
        assertNull(vault.tokens())
        assertEquals(listOf("a1" to "r1", "a3" to "r3"), api.logouts.toList())
    }

    @Test
    fun aRenewalThatEndsAfterTheChangeCannotUndoIt() {
        vault.save(old)
        api.refreshGate = CountDownLatch(1)
        api.refreshAnswers += RefreshOutcome.SignedOut
        api.changeAnswers += { changed }
        val session = session()
        var result: SessionRenewal? = null
        val renewing = thread { result = session.renew() }
        waitFor { api.waiting.get() == 1 }
        session.changePassword("old-pass", "new-pass-1")
        api.refreshGate?.countDown()
        renewing.join(10_000)
        assertEquals(SessionRenewal.Renewed, result)
        assertEquals(changed, vault.tokens())
    }

    @Test
    fun deletingTheAccountForgetsTheTokensWithoutALogout() {
        vault.save(old)
        vault.savePendingRefreshKey("stale")
        api.deleteAnswers += {}
        val session = session()
        session.deleteAccount("pass")
        assertEquals(listOf("a1" to "pass"), api.deletions.toList())
        assertNull(vault.tokens())
        assertNull(vault.pendingRefreshKey())
        assertTrue(api.logouts.isEmpty())
        assertFalse(session.isSignedIn)
    }

    @Test
    fun aRenewalThatEndsAfterTheDeletionCannotBringTheTokensBack() {
        vault.save(old)
        api.refreshGate = CountDownLatch(1)
        api.refreshAnswers += RefreshOutcome.Renewed(new)
        api.deleteAnswers += {}
        val session = session()
        val renewing = thread { session.renew() }
        waitFor { api.waiting.get() == 1 }
        session.deleteAccount("pass")
        api.refreshGate?.countDown()
        renewing.join(10_000)
        assertNull(vault.tokens())
    }

    @Test
    fun aSignInDuringTheDeletionKeepsTheNewAccount() {
        vault.save(old)
        api.deleteGate = CountDownLatch(1)
        api.deleteAnswers += {}
        api.loginResult = { AppTokens("b1", "s1") }
        val session = session()
        val deleting = thread { session.deleteAccount("pass") }
        waitFor { api.actionWaiting.get() == 1 }
        session.signIn("other@example.com", "p")
        api.deleteGate?.countDown()
        deleting.join(10_000)
        assertEquals(AppTokens("b1", "s1"), vault.tokens())
    }

    @Test
    fun aRejectedDeletionKeepsTheTokens() {
        vault.save(old)
        api.deleteAnswers += { throw AccountApiException.Rejected(429, "RATE_LIMITED") }
        assertThrows(AccountApiException.Rejected::class.java) { session().deleteAccount("pass") }
        assertEquals(old, vault.tokens())
    }

    @Test
    fun anActionWithoutTokensIsSignedOut() {
        assertThrows(AccountSignedOutException::class.java) { session().deleteAccount("pass") }
        assertTrue(api.deletions.isEmpty())
    }

}
