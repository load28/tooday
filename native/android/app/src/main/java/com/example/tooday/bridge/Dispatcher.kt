package com.example.tooday.bridge

import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

enum class BridgeError(val code: Int, val message: String) {
    MethodNotFound(-32601, "Method not found"),
    InvalidParams(-32602, "Invalid params"),
    Internal(-32603, "Internal error"),
    Unavailable(1, "Not available on this device"),
    Denied(2, "Permission denied"),
    Busy(3, "Already open"),
}

sealed class BridgeReply {
    data class Result(val value: JSONObject) : BridgeReply()
    data class Failure(val error: BridgeError) : BridgeReply()
}

class BridgeHandler(val method: String, val handle: (params: Any?, reply: (BridgeReply) -> Unit) -> Unit)

class Dispatcher(handlers: List<BridgeHandler>, private val events: Map<String, (params: Any?) -> Unit> = emptyMap()) {
    private val capabilities = handlers.map { it.method }
    private val handlers: Map<String, BridgeHandler>

    init {
        val conflict = conflictingMethod(capabilities)
        require(conflict == null) { "Bridge handler method is initialize or registered twice: $conflict" }
        val initialize = BridgeHandler("initialize") { params, reply ->
            val protocol = (params as? JSONObject)?.opt("protocol")
            if (protocol !is Int) {
                reply(BridgeReply.Failure(BridgeError.InvalidParams))
            } else {
                reply(BridgeReply.Result(JSONObject().put("protocol", PROTOCOL_VERSION).put("capabilities", JSONArray(capabilities))))
            }
        }
        this.handlers = (listOf(initialize) + handlers).associateBy { it.method }
    }

    fun receive(text: String, answer: (String) -> Unit) {
        if (text.toByteArray(Charsets.UTF_8).size > MAX_MESSAGE_BYTES) return
        val request = try {
            JSONObject(text)
        } catch (_: JSONException) {
            return
        }
        if (request.opt("jsonrpc") != "2.0") return
        val method = request.opt("method") as? String ?: return
        if (!request.has("id")) {
            events[method]?.invoke(request.opt("params").takeUnless { it == JSONObject.NULL })
            return
        }
        val id = request.opt("id") as? String ?: return
        val params = request.opt("params").takeUnless { it == JSONObject.NULL }
        val handler = handlers[method]
        if (handler == null) {
            answer(encode(id, BridgeReply.Failure(BridgeError.MethodNotFound)))
            return
        }
        val answered = AtomicBoolean(false)
        val reply = { outcome: BridgeReply ->
            if (answered.compareAndSet(false, true)) answer(encode(id, outcome))
        }
        try {
            handler.handle(params, reply)
        } catch (_: Exception) {
            reply(BridgeReply.Failure(BridgeError.Internal))
        }
    }

    companion object {
        const val PROTOCOL_VERSION = 1
        const val MAX_MESSAGE_BYTES = 65_536

        fun conflictingMethod(methods: List<String>): String? =
            methods.withIndex().firstOrNull { (index, method) -> method == "initialize" || methods.subList(0, index).contains(method) }?.value

        private fun encode(id: String, outcome: BridgeReply): String {
            val answer = JSONObject().put("jsonrpc", "2.0").put("id", id)
            when (outcome) {
                is BridgeReply.Result -> answer.put("result", outcome.value)
                is BridgeReply.Failure -> answer.put("error", JSONObject().put("code", outcome.error.code).put("message", outcome.error.message))
            }
            return answer.toString()
        }
    }
}
