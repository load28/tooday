package com.example.tooday.account

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import org.json.JSONException
import org.json.JSONObject

data class HttpReply(val status: Int, val body: String)

interface HttpClient {
    @Throws(IOException::class)
    fun post(url: String, headers: Map<String, String>, body: String?): HttpReply

    @Throws(IOException::class)
    fun get(url: String, headers: Map<String, String>): HttpReply
}

class UrlConnectionHttpClient(private val timeoutMillis: Int = 30_000) : HttpClient {
    override fun post(url: String, headers: Map<String, String>, body: String?): HttpReply = send("POST", url, headers, body)

    override fun get(url: String, headers: Map<String, String>): HttpReply = send("GET", url, headers, null)

    private fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
        val connection = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = timeoutMillis
            connection.readTimeout = timeoutMillis
            connection.useCaches = false
            connection.instanceFollowRedirects = false
            headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
            if (body != null) {
                connection.doOutput = true
                connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            return HttpReply(status, stream?.use { it.readBytes().toString(Charsets.UTF_8) } ?: "")
        } finally {
            connection.disconnect()
        }
    }
}

sealed class AccountApiException(message: String) : Exception(message) {
    data class Rejected(val status: Int, val code: String?) : AccountApiException("rejected $status $code")
    object Unavailable : AccountApiException("unavailable") {
        private fun readResolve(): Any = Unavailable
    }
    object Malformed : AccountApiException("malformed") {
        private fun readResolve(): Any = Malformed
    }
}

data class SignUpRequest(val name: String, val email: String, val password: String, val key: String)

sealed class RefreshOutcome {
    data class Renewed(val tokens: AppTokens) : RefreshOutcome()
    object SignedOut : RefreshOutcome()
    object Superseded : RefreshOutcome()
    object Unavailable : RefreshOutcome()
}

class AccountApi(bffOrigin: String, private val http: HttpClient) : AccountService {
    private val base = bffOrigin.trimEnd('/')

    override fun login(email: String, password: String): AppTokens =
        tokensFrom(mutate("auth.login", JSONObject().put("email", email).put("password", password)))

    override fun signUp(request: SignUpRequest): AppTokens =
        tokensFrom(
            mutate(
                "auth.signup",
                JSONObject().put("name", request.name).put("email", request.email).put("password", request.password).put("signupKey", request.key),
            ),
        )

    fun minimumAndroidVersion(): String? =
        try {
            val reply = http.get("$base/trpc/pub.appConfig", mapOf("X-Client" to "native"))
            if (reply.status !in 200..299) {
                null
            } else {
                JSONObject(reply.body).getJSONObject("result").getJSONObject("data")
                    .getJSONObject("minSupportedAppVersion").opt("android") as? String
            }
        } catch (_: IOException) {
            null
        } catch (_: JSONException) {
            null
        }

    override fun refresh(refreshToken: String, refreshKey: String): RefreshOutcome =
        try {
            RefreshOutcome.Renewed(
                tokensFrom(mutate("auth.refresh", JSONObject().put("refreshToken", refreshToken).put("refreshKey", refreshKey))),
            )
        } catch (error: AccountApiException.Rejected) {
            when {
                error.status == 401 -> RefreshOutcome.SignedOut
                error.status == 409 && error.code == "REFRESH_SUPERSEDED" -> RefreshOutcome.Superseded
                else -> RefreshOutcome.Unavailable
            }
        } catch (_: AccountApiException) {
            RefreshOutcome.Unavailable
        }

    override fun issueWebTicket(accessToken: String): String {
        val data = mutate("auth.issueWebTicket", null, accessToken)
        val ticket = data.text("ticket") ?: throw AccountApiException.Malformed
        if (!TICKET.matches(ticket)) throw AccountApiException.Malformed
        return ticket
    }

    override fun logout(accessToken: String, refreshToken: String) {
        mutate("auth.logout", JSONObject().put("refreshToken", refreshToken), accessToken)
    }

    override fun changePassword(accessToken: String, current: String, new: String): AppTokens {
        val data = mutate("auth.changePassword", JSONObject().put("currentPassword", current).put("newPassword", new), accessToken)
        return tokensFrom(data.optJSONObject("tokens") ?: throw AccountApiException.Malformed)
    }

    override fun deleteAccount(accessToken: String, password: String) {
        mutate("auth.deleteAccount", JSONObject().put("password", password), accessToken)
    }

    private fun mutate(procedure: String, input: JSONObject?, accessToken: String? = null): JSONObject {
        val headers = buildMap {
            put("X-Client", "native")
            put("Content-Type", "application/json")
            if (accessToken != null) put("Authorization", "Bearer $accessToken")
        }
        val reply =
            try {
                http.post("$base/trpc/$procedure", headers, input?.toString())
            } catch (_: IOException) {
                throw AccountApiException.Unavailable
            }
        if (reply.status in 200..299) {
            return try {
                JSONObject(reply.body).getJSONObject("result").getJSONObject("data")
            } catch (_: JSONException) {
                throw AccountApiException.Malformed
            }
        }
        if (reply.status >= 500 && reply.status != 503) throw AccountApiException.Unavailable
        val details =
            try {
                JSONObject(reply.body).getJSONObject("error").optJSONObject("data")
            } catch (_: JSONException) {
                null
            }
        val code = details?.text("appCode") ?: details?.text("code")
        throw AccountApiException.Rejected(reply.status, code)
    }

    private fun tokensFrom(data: JSONObject): AppTokens {
        val access = data.text("accessToken")
        val refresh = data.text("refreshToken")
        if (access == null || refresh == null) throw AccountApiException.Malformed
        return AppTokens(access, refresh)
    }

    private fun JSONObject.text(name: String): String? = (opt(name) as? String)?.takeIf { it.isNotEmpty() }

    companion object {
        private val TICKET = Regex("^[0-9a-f]{64}$")
    }
}
