package app.rokafa.anytime

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BoardFilesTest {
    private val key = "board/12345678-1234-4567-8123-1234567890ab.jpg"
    private val calls = mutableListOf<String>()

    private fun mock(open: Boolean = true, allowed: Boolean = true, objectKey: String = key,
                     resultId: String = "p"): MemberApi =
        MemberApi("demo-local", "mock", { url, token, body ->
            val endpoint = url.substringAfterLast('/').substringBefore('?')
            calls.add(endpoint)
            if (endpoint != "accounts:lookup") assertEquals("mock", token)
            when (endpoint) {
                "accounts:lookup" -> 200 to JSONObject("""{"users":[{"localId":"demo"}]}""")
                "searchSharedUsers" -> 200 to JSONObject("""{"result":[]}""")
                "documents:batchGet" -> {
                    val name = body.getJSONArray("documents").getString(0)
                    assertTrue(name.endsWith("/config/app"))
                    200 to JSONObject("""{"rows":[{"readTime":"2026-01-05T00:00:00Z","found":{"name":"$name",
                        "fields":{"boardOpen":{"booleanValue":$open}}}}]}""")
                }
                "getPost" -> {
                    assertFalse(body.getJSONObject("data").getBoolean("view"))
                    assertEquals("p", body.getJSONObject("data").getString("postId"))
                    if (!allowed) 403 to JSONObject()
                    else 200 to JSONObject().put("result", JSONObject().put("id", resultId).put("content", "sample")
                        .put("images", JSONArray().put(JSONObject().put("objectKey", key.removeSuffix(".jpg") + ".png"))
                            .put(JSONObject().put("objectKey", objectKey))))
                }
                "p:runQuery" -> 200 to JSONObject("""{"rows":[]}""")
                else -> error("Unexpected endpoint")
            }
        }, existing = true)

    @Test fun readByIndexRequiresFreshGates() {
        val api = mock()
        assertEquals(2, api.library("mock", "thread", "p").items.single().attachments)
        calls.clear()
        assertEquals(key, api.existingImage("mock", "p", 1))
        assertEquals(listOf("accounts:lookup", "searchSharedUsers", "documents:batchGet", "getPost"), calls)
        calls.clear()
        assertThrows(MemberError::class.java) { mock(open = false).existingImage("mock", "p", 1) }
        assertFalse(calls.contains("getPost"))
        assertThrows(MemberError::class.java) { mock(allowed = false).existingImage("mock", "p", 1) }
        assertThrows(IllegalArgumentException::class.java) { mock(resultId = "q").existingImage("mock", "p", 1) }
        assertThrows(IllegalArgumentException::class.java) { api.existingImage("mock", "../p", 1) }
        assertThrows(IllegalArgumentException::class.java) { api.existingImage("mock", "p", 10) }
        assertThrows(org.json.JSONException::class.java) { api.existingImage("mock", "p", 2) }
        assertThrows(IllegalArgumentException::class.java) {
            MemberApi("demo-local", "mock", { _, _, _ -> error("No fallback") }).existingImage("mock", "p", 0)
        }
    }

    @Test fun rejectForgedKeysAndOrigins() {
        fun response(value: String, status: String = "OK") =
            JSONObject().put("status", status).put("key", value).toString().toByteArray()
        assertEquals(key, uploadKey(response(key)))
        for (bad in listOf("https://example.invalid/a", "$key.thumb", "$key?x", "board/../$key", "$key\n", "board/a.jpg")) {
            assertThrows(IllegalArgumentException::class.java) { mock(objectKey = bad).existingImage("mock", "p", 1) }
            assertThrows(IllegalArgumentException::class.java) { uploadKey(response(bad)) }
        }
        assertThrows(IllegalArgumentException::class.java) { uploadKey(response(key, "DENIED")) }
        for (host in listOf("", "https://example.invalid", "https://a@b.invalid", "http://a.invalid", "https://a.invalid/"))
            assertNull(pinnedBoardOrigin(host))
    }

    @Test fun boundedStreamsAndJpeg() {
        val bytes = ByteArray(imageLimit) { 1 }
        assertArrayEquals(bytes, bytes.inputStream().boundedBytes(imageLimit))
        assertThrows(IllegalArgumentException::class.java) { bytes.inputStream().boundedBytes(imageLimit - 1) }
        assertThrows(IllegalArgumentException::class.java) { ByteArray(0).inputStream().boundedBytes(10) }
        val jpeg = byteArrayOf(-1, -40, -1)
        assertThrows(IllegalArgumentException::class.java) { BoardPhoto(bytes, jpeg) }
        assertThrows(IllegalArgumentException::class.java) { BoardPhoto(jpeg, jpeg.copyOf(thumbLimit + 1)) }
    }
}
