package com.example.tooday.account

import java.io.IOException
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class AccountApiTest {
    private class Request(val url: String, val headers: Map<String, String>, val body: String?)

    private class StubHttp : HttpClient {
        var reply = HttpReply(200, "{}")
        var failure: IOException? = null
        val requests = mutableListOf<Request>()

        override fun post(url: String, headers: Map<String, String>, body: String?): HttpReply {
            requests += Request(url, headers, body)
            failure?.let { throw it }
            return reply
        }

        val gets = mutableListOf<String>()

        override fun get(url: String, headers: Map<String, String>): HttpReply {
            gets += url
            requests += Request(url, headers, null)
            failure?.let { throw it }
            return reply
        }
    }

    private val http = StubHttp()
    private val api = AccountApi("https://bff.example.com/", http)
    private val ticket = "ab".repeat(32)

    private fun error(status: Int, code: String, appCode: String? = null): String {
        val data = JSONObject().put("code", code).put("httpStatus", status)
        if (appCode != null) data.put("appCode", appCode)
        return JSONObject().put("error", JSONObject().put("message", "x").put("code", -32001).put("data", data)).toString()
    }

    private fun body(index: Int = 0) = JSONObject(http.requests[index].body!!)

    @Test
    fun logsInAsANativeClientAndReturnsTheTokens() {
        http.reply = HttpReply(200, """{"result":{"data":{"user":{"id":"u"},"accessToken":"a1","refreshToken":"r1"}}}""")
        assertEquals(AppTokens("a1", "r1"), api.login("one@example.com", "secret"))
        val request = http.requests.single()
        assertEquals("https://bff.example.com/trpc/auth.login", request.url)
        assertEquals("native", request.headers["X-Client"])
        assertEquals("application/json", request.headers["Content-Type"])
        assertNull(request.headers["Authorization"])
        assertEquals("one@example.com", body().getString("email"))
        assertEquals("secret", body().getString("password"))
    }

    @Test
    fun signsUpWithTheKeyAndReturnsTheTokens() {
        http.reply = HttpReply(200, """{"result":{"data":{"user":{"id":"u"},"accessToken":"a1","refreshToken":"r1"}}}""")
        assertEquals(AppTokens("a1", "r1"), api.signUp(SignUpRequest("하나", "one@example.com", "password-1", "k-1")))
        assertEquals("https://bff.example.com/trpc/auth.signup", http.requests.single().url)
        assertEquals("하나", body().getString("name"))
        assertEquals("one@example.com", body().getString("email"))
        assertEquals("password-1", body().getString("password"))
        assertEquals("k-1", body().getString("signupKey"))
    }

    @Test
    fun readsTheMinimumAndroidVersionWithAGet() {
        http.reply = HttpReply(200, """{"result":{"data":{"version":"0.0.0","minSupportedAppVersion":{"ios":"1.2.0","android":"2.0.0"},"features":{"projects":true,"timeline":true}}}}""")
        assertEquals("2.0.0", api.minimumAndroidVersion())
        assertEquals(listOf("https://bff.example.com/trpc/pub.appConfig"), http.gets)
        assertEquals("native", http.requests.single().headers["X-Client"])
    }

    @Test
    fun readsNoMinimumWhenTheAnswerIsUnusable() {
        for (reply in listOf(HttpReply(500, """{"result":{"data":{"minSupportedAppVersion":{"android":"2.0.0"}}}}"""), HttpReply(200, "not json"), HttpReply(200, """{"result":{"data":{}}}"""), HttpReply(200, """{"result":{"data":{"minSupportedAppVersion":{"android":2}}}}"""))) {
            http.reply = reply
            assertNull(reply.toString(), api.minimumAndroidVersion())
        }
        http.failure = IOException("offline")
        assertNull(api.minimumAndroidVersion())
    }

    @Test
    fun treatsMissingOrEmptyTokensAsMalformed() {
        val bodies = listOf(
            """{"user":{}}""",
            """{"accessToken":"","refreshToken":"r"}""",
            """{"accessToken":"a","refreshToken":""}""",
            """{"accessToken":1,"refreshToken":2}""",
            """{"accessToken":null,"refreshToken":null}""",
            """{"accessToken":"a","refreshToken":true}""",
        )
        for (data in bodies) {
            http.reply = HttpReply(200, """{"result":{"data":$data}}""")
            assertThrows(AccountApiException.Malformed::class.java) { api.login("e", "p") }
        }
    }

    @Test
    fun reportsTheDomainCodeFirst() {
        http.reply = HttpReply(401, error(401, "UNAUTHORIZED", appCode = "INVALID_CREDENTIALS"))
        val error = assertThrows(AccountApiException.Rejected::class.java) { api.login("e", "p") }
        assertEquals(AccountApiException.Rejected(401, "INVALID_CREDENTIALS"), error)
    }

    @Test
    fun fallsBackToTheTrpcCode() {
        http.reply = HttpReply(403, error(403, "FORBIDDEN"))
        assertEquals(AccountApiException.Rejected(403, "FORBIDDEN"), assertThrows(AccountApiException.Rejected::class.java) { api.login("e", "p") })
    }

    @Test
    fun keepsABusyAnswerButHidesOtherServerErrors() {
        http.reply = HttpReply(503, error(503, "SERVICE_UNAVAILABLE", appCode = "SERVER_BUSY"))
        assertEquals(AccountApiException.Rejected(503, "SERVER_BUSY"), assertThrows(AccountApiException.Rejected::class.java) { api.login("e", "p") })
        for (status in listOf(500, 502)) {
            http.reply = HttpReply(status, "oops")
            assertThrows(AccountApiException.Unavailable::class.java) { api.login("e", "p") }
        }
    }

    @Test
    fun reportsNetworkFailuresAsUnavailable() {
        http.failure = IOException("offline")
        assertThrows(AccountApiException.Unavailable::class.java) { api.login("e", "p") }
    }

    @Test
    fun refreshSendsTheTokenAndKey() {
        http.reply = HttpReply(200, """{"result":{"data":{"ok":true,"accessToken":"a2","refreshToken":"r2"}}}""")
        assertEquals(RefreshOutcome.Renewed(AppTokens("a2", "r2")), api.refresh("r1", "key"))
        assertEquals("https://bff.example.com/trpc/auth.refresh", http.requests.single().url)
        assertEquals("r1", body().getString("refreshToken"))
        assertEquals("key", body().getString("refreshKey"))
    }

    @Test
    fun refreshSortsTheAnswer() {
        val cases = listOf(
            HttpReply(401, error(401, "UNAUTHORIZED")) to RefreshOutcome.SignedOut,
            HttpReply(409, error(409, "CONFLICT", appCode = "REFRESH_SUPERSEDED")) to RefreshOutcome.Superseded,
            HttpReply(409, error(409, "CONFLICT")) to RefreshOutcome.Unavailable,
            HttpReply(429, error(429, "TOO_MANY_REQUESTS")) to RefreshOutcome.Unavailable,
            HttpReply(503, error(503, "SERVICE_UNAVAILABLE", appCode = "SERVER_BUSY")) to RefreshOutcome.Unavailable,
            HttpReply(500, "oops") to RefreshOutcome.Unavailable,
            HttpReply(200, """{"result":{"data":{"ok":true}}}""") to RefreshOutcome.Unavailable,
        )
        for ((reply, expected) in cases) {
            http.reply = reply
            assertEquals(reply.toString(), expected, api.refresh("r1", "key"))
        }
    }

    @Test
    fun issuesAWebTicketWithTheBearerTokenAndNoBody() {
        http.reply = HttpReply(200, """{"result":{"data":{"ticket":"$ticket"}}}""")
        assertEquals(ticket, api.issueWebTicket("a1"))
        val request = http.requests.single()
        assertEquals("https://bff.example.com/trpc/auth.issueWebTicket", request.url)
        assertEquals("Bearer a1", request.headers["Authorization"])
        assertEquals("application/json", request.headers["Content-Type"])
        assertNull(request.body)
    }

    @Test
    fun rejectsATicketOfTheWrongShape() {
        for (value in listOf("short", "AB".repeat(32), "zz".repeat(32), "ab".repeat(33))) {
            http.reply = HttpReply(200, """{"result":{"data":{"ticket":"$value"}}}""")
            assertThrows(value, AccountApiException.Malformed::class.java) { api.issueWebTicket("a1") }
        }
    }

    @Test
    fun rejectsATicketThatIsNotText() {
        for (value in listOf("null", "1", "[\"$ticket\"]")) {
            http.reply = HttpReply(200, """{"result":{"data":{"ticket":$value}}}""")
            assertThrows(value, AccountApiException.Malformed::class.java) { api.issueWebTicket("a1") }
        }
    }

    @Test
    fun readsOnlyTextErrorCodes() {
        http.reply = HttpReply(409, """{"error":{"data":{"code":"CONFLICT","appCode":null}}}""")
        assertEquals(AccountApiException.Rejected(409, "CONFLICT"), assertThrows(AccountApiException.Rejected::class.java) { api.login("e", "p") })
        http.reply = HttpReply(400, """{"error":{"data":{"code":7}}}""")
        assertEquals(AccountApiException.Rejected(400, null), assertThrows(AccountApiException.Rejected::class.java) { api.login("e", "p") })
    }

    @Test
    fun handlesAnErrorBodyThatIsNotJson() {
        http.reply = HttpReply(429, "<html>Too Many Requests</html>")
        assertEquals(AccountApiException.Rejected(429, null), assertThrows(AccountApiException.Rejected::class.java) { api.login("e", "p") })
        assertEquals(RefreshOutcome.Unavailable, api.refresh("r1", "key"))
    }

    @Test
    fun treatsAnUnreadableBodyAsMalformed() {
        http.reply = HttpReply(200, "not json")
        assertThrows(AccountApiException.Malformed::class.java) { api.issueWebTicket("a1") }
    }

    @Test
    fun changesThePasswordWithTheBearerTokenAndReturnsTheNewTokens() {
        http.reply = HttpReply(200, """{"result":{"data":{"ok":true,"tokens":{"accessToken":"a3","refreshToken":"r3"}}}}""")
        assertEquals(AppTokens("a3", "r3"), api.changePassword("a1", "old-pass", "new-pass-1"))
        val request = http.requests.single()
        assertEquals("https://bff.example.com/trpc/auth.changePassword", request.url)
        assertEquals("Bearer a1", request.headers["Authorization"])
        assertEquals("native", request.headers["X-Client"])
        assertEquals("old-pass", body().getString("currentPassword"))
        assertEquals("new-pass-1", body().getString("newPassword"))
    }

    @Test
    fun treatsAChangeWithoutTokensAsMalformed() {
        for (value in listOf("""{"ok":true}""", """{"ok":true,"tokens":{"accessToken":"","refreshToken":"r3"}}""", """{"ok":true,"tokens":"a3"}""")) {
            http.reply = HttpReply(200, """{"result":{"data":$value}}""")
            assertThrows(value, AccountApiException.Malformed::class.java) { api.changePassword("a1", "old-pass", "new-pass-1") }
        }
    }

    @Test
    fun reportsARejectedChangeWithItsAppCode() {
        http.reply = HttpReply(422, """{"error":{"data":{"code":"UNPROCESSABLE_CONTENT","appCode":"PASSWORD_UNCHANGED"}}}""")
        assertEquals(
            AccountApiException.Rejected(422, "PASSWORD_UNCHANGED"),
            assertThrows(AccountApiException.Rejected::class.java) { api.changePassword("a1", "same", "same") },
        )
    }

    @Test
    fun deletesTheAccountWithTheBearerTokenAndThePassword() {
        http.reply = HttpReply(200, """{"result":{"data":{"ok":true}}}""")
        api.deleteAccount("a1", "pass")
        val request = http.requests.single()
        assertEquals("https://bff.example.com/trpc/auth.deleteAccount", request.url)
        assertEquals("Bearer a1", request.headers["Authorization"])
        assertEquals("pass", body().getString("password"))
    }

    @Test
    fun logsOutWithTheRefreshToken() {
        http.reply = HttpReply(200, """{"result":{"data":{"ok":true}}}""")
        api.logout("a1", "r1")
        val request = http.requests.single()
        assertEquals("https://bff.example.com/trpc/auth.logout", request.url)
        assertEquals("Bearer a1", request.headers["Authorization"])
        assertEquals("r1", body().getString("refreshToken"))
    }
}
