package com.example.tooday.bridge

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import kotlin.concurrent.thread

class DispatcherTest {
    private fun examples(): JSONObject {
        var directory: File? = File("").absoluteFile
        while (directory != null && !File(directory, "packages/shared/src/native-bridge.examples.json").exists()) directory = directory.parentFile
        return JSONObject(File(directory, "packages/shared/src/native-bridge.examples.json").readText())
    }

    private fun answer(dispatcher: Dispatcher, text: String): JSONObject? {
        var answer: String? = null
        dispatcher.receive(text) { answer = it }
        return answer?.let(::JSONObject)
    }

    private fun request(method: String, id: String = "1", params: String = "{}") =
        """{"jsonrpc":"2.0","id":"$id","method":"$method","params":$params}"""

    @Test
    fun answersEveryExampleRequestWithItsId() {
        val dispatcher = Dispatcher(emptyList())
        val examples = examples()
        val requests = examples.getJSONArray("requests")
        val notFound = (0 until examples.getJSONArray("errors").length())
            .map { examples.getJSONArray("errors").getJSONObject(it) }
            .first { it.getString("name") == "methodNotFound" }
            .getJSONObject("message")
        assertTrue(requests.length() >= 2)
        for (index in 0 until requests.length()) {
            val message = requests.getJSONObject(index).getJSONObject("message")
            val answer = answer(dispatcher, message.toString())!!
            assertEquals(message.getString("id"), answer.getString("id"))
            if (message.getString("method") == "initialize") {
                assertEquals(1, answer.getJSONObject("result").getInt("protocol"))
                assertEquals(0, answer.getJSONObject("result").getJSONArray("capabilities").length())
            } else {
                assertEquals(notFound.getJSONObject("error").toString(), answer.getJSONObject("error").toString())
            }
            assertTrue(answer.has("result") != answer.has("error"))
        }
    }

    @Test
    fun eventsGetNoAnswer() {
        val events = examples().getJSONArray("webToNativeEvents")
        assertTrue(events.length() > 0)
        for (index in 0 until events.length()) assertNull(answer(Dispatcher(emptyList()), events.getJSONObject(index).toString()))
    }

    @Test
    fun runsTheEventHandlerForAnExampleEventWithoutAnswering() {
        val examples = examples().getJSONArray("webToNativeEvents")
        val cookies = (0 until examples.length()).map { examples.getJSONObject(it) }.first { it.getString("method") == "cookies.changed" }
        val heard = mutableListOf<Any?>()
        val dispatcher = Dispatcher(emptyList(), mapOf("cookies.changed" to { params -> heard += params }))
        assertNull(answer(dispatcher, cookies.toString()))
        assertEquals(1, heard.size)
        assertEquals("{}", heard.single().toString())
    }

    @Test
    fun ignoresUnknownEventsAndEventsWithAnId() {
        var heard = 0
        val dispatcher = Dispatcher(emptyList(), mapOf("cookies.changed" to { _ -> heard += 1 }))
        assertNull(answer(dispatcher, """{"jsonrpc":"2.0","method":"future.event","params":{}}"""))
        assertNull(answer(dispatcher, """{"jsonrpc":"2.0","id":1,"method":"cookies.changed","params":{}}"""))
        assertNull(answer(dispatcher, """{"jsonrpc":"2.0","id":null,"method":"cookies.changed","params":{}}"""))
        val answered = answer(dispatcher, """{"jsonrpc":"2.0","id":"1","method":"cookies.changed","params":{}}""")
        assertEquals(-32601, answered!!.getJSONObject("error").getInt("code"))
        assertNull(answer(dispatcher, """{"jsonrpc":"1.0","method":"cookies.changed","params":{}}"""))
        assertEquals(0, heard)
    }

    @Test
    fun errorCodesMatchTheContract() {
        val errors = examples().getJSONArray("errors")
        assertEquals(6, errors.length())
        for (index in 0 until errors.length()) {
            val example = errors.getJSONObject(index)
            val error = example.getJSONObject("message").getJSONObject("error")
            val code = BridgeError.entries.single { it.code == error.getInt("code") }
            assertEquals(example.getString("name"), code.name.replaceFirstChar { it.lowercase() })
            assertEquals(error.getString("message"), code.message)
        }
    }

    @Test
    fun advertisesItsHandlers() {
        val dispatcher = Dispatcher(listOf(BridgeHandler("session.renew") { _, _ -> }, BridgeHandler("session.end") { _, _ -> }))
        val result = answer(dispatcher, request("initialize", params = """{"protocol":1}"""))!!.getJSONObject("result")
        assertEquals(JSONArray(listOf("session.renew", "session.end")).toString(), result.getJSONArray("capabilities").toString())
    }

    @Test
    fun rejectsInitializeWithoutAProtocol() {
        val answer = answer(Dispatcher(emptyList()), request("initialize", params = "{}"))!!
        assertEquals(-32602, answer.getJSONObject("error").getInt("code"))
    }

    @Test
    fun answersWhenTheHandlerReplies() {
        val dispatcher = Dispatcher(listOf(BridgeHandler("session.end") { _, reply -> reply(BridgeReply.Result(JSONObject().put("status", "ended"))) }))
        val answer = answer(dispatcher, request("session.end", id = "7"))!!
        assertEquals(setOf("jsonrpc", "id", "result"), answer.keys().asSequence().toSet())
        assertEquals("2.0", answer.getString("jsonrpc"))
        assertEquals("7", answer.getString("id"))
        assertEquals("ended", answer.getJSONObject("result").getString("status"))
    }

    @Test
    fun answersLaterWhenTheHandlerIsAsynchronous() {
        var later: ((BridgeReply) -> Unit)? = null
        val dispatcher = Dispatcher(listOf(BridgeHandler("session.renew") { _, reply -> later = reply }))
        val answers = mutableListOf<String>()
        dispatcher.receive(request("session.renew")) { answers += it }
        assertTrue(answers.isEmpty())
        later!!(BridgeReply.Failure(BridgeError.Unavailable))
        later!!(BridgeReply.Result(JSONObject()))
        assertEquals(1, answers.size)
        assertEquals(1, JSONObject(answers.single()).getJSONObject("error").getInt("code"))
    }

    @Test
    fun answersOnceWhenTwoThreadsReplyTogether() {
        repeat(500) {
            var later: ((BridgeReply) -> Unit)? = null
            val dispatcher = Dispatcher(listOf(BridgeHandler("session.renew") { _, reply -> later = reply }))
            val answers = CopyOnWriteArrayList<String>()
            dispatcher.receive(request("session.renew")) { answers += it }
            val start = CountDownLatch(1)
            val threads = List(2) {
                thread {
                    start.await()
                    later!!(BridgeReply.Result(JSONObject().put("status", "renewed")))
                }
            }
            start.countDown()
            threads.forEach { it.join() }
            assertEquals(1, answers.size)
        }
    }

    @Test
    fun turnsAThrowingHandlerIntoAnInternalError() {
        val dispatcher = Dispatcher(listOf(BridgeHandler("session.end") { _, _ -> throw IllegalStateException("boom") }))
        assertEquals(-32603, answer(dispatcher, request("session.end"))!!.getJSONObject("error").getInt("code"))
    }

    @Test
    fun ignoresMessagesThatAreNotRequests() {
        val dispatcher = Dispatcher(emptyList())
        val ignored = listOf(
            "not json",
            """{"jsonrpc":"1.0","id":"1","method":"initialize","params":{"protocol":1}}""",
            """{"jsonrpc":"2.0","method":"initialize","params":{"protocol":1}}""",
            """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocol":1}}""",
            """{"jsonrpc":"2.0","id":"1","params":{}}""",
        )
        for (text in ignored) assertNull(text, answer(dispatcher, text))
    }

    @Test
    fun answersUpToTheByteLimitCountedInUtf8() {
        val dispatcher = Dispatcher(emptyList())
        val base = """{"jsonrpc":"2.0","id":"1","method":"initialize","params":{"protocol":1,"pad":""}}"""
        val room = Dispatcher.MAX_MESSAGE_BYTES - base.toByteArray().size
        val fits = base.replace("\"pad\":\"\"", "\"pad\":\"${"a".repeat(room)}\"")
        val over = base.replace("\"pad\":\"\"", "\"pad\":\"${"가".repeat(room / 3 + 1)}\"")
        assertEquals(Dispatcher.MAX_MESSAGE_BYTES, fits.toByteArray().size)
        assertTrue(answer(dispatcher, fits) != null)
        assertNull(answer(dispatcher, over))
    }

    @Test
    fun refusesAConflictingHandler() {
        assertThrows(IllegalArgumentException::class.java) { Dispatcher(listOf(BridgeHandler("initialize") { _, _ -> })) }
        assertThrows(IllegalArgumentException::class.java) {
            Dispatcher(listOf(BridgeHandler("session.end") { _, _ -> }, BridgeHandler("session.end") { _, _ -> }))
        }
    }
}
