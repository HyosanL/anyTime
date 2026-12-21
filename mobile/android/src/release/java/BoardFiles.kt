package app.rokafa.anytime

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.CookieHandler
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.UUID
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

internal const val imageLimit = 2 * 1024 * 1024
internal const val thumbLimit = 256 * 1024

internal class BoardPhoto(val file: ByteArray, val thumb: ByteArray) {
    init {
        require(file.size in 1..imageLimit && thumb.size in 1..thumbLimit)
        require(jpeg(file) && jpeg(thumb))
    }
    private fun jpeg(bytes: ByteArray) = bytes.size >= 3 && bytes[0] == (-1).toByte() &&
        bytes[1] == 0xd8.toByte() && bytes[2] == (-1).toByte()
}

internal fun pinnedBoardOrigin(value: String): String? {
    if (!value.matches(Regex("""https://[a-z0-9.-]{4,253}"""))) return null
    val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
    return value.takeIf { java.math.BigInteger(1, digest).toString(16) ==
        "dda0dff5a691b26a3025e30cee34c1899c35518b2eaa0a117aec051cda01b318" }
}

internal fun InputStream.boundedBytes(limit: Int): ByteArray {
    val out = ByteArrayOutputStream()
    val chunk = ByteArray(8192)
    while (true) {
        check(!Thread.currentThread().isInterrupted)
        val n = read(chunk, 0, minOf(chunk.size, limit - out.size() + 1))
        if (n < 0) break
        require(n > 0 && out.size() + n <= limit)
        out.write(chunk, 0, n)
    }
    require(out.size() > 0)
    return out.toByteArray()
}

internal fun uploadKey(response: ByteArray): String {
    val result = JSONObject(response.toString(Charsets.UTF_8))
    val key = result.get("key")
    require(result.get("status") == "OK" && key is String && boardObjectKey.matches(key) && key.endsWith(".jpg"))
    return key
}

internal class BoardFiles(origin: String) {
    private val base = requireNotNull(pinnedBoardOrigin(origin))

    fun download(token: String, post: String, key: String): Pair<String, ByteArray> {
        require(boardPostId.matches(post) && boardObjectKey.matches(key))
        val path = "/api/board-image?post=" + URLEncoder.encode(post, "UTF-8") +
            "&key=" + URLEncoder.encode(key, "UTF-8")
        return request(token, path, null)
    }

    fun upload(token: String, photo: BoardPhoto): String =
        uploadKey(request(token, "/api/board-upload", photo).second)

    private fun request(token: String, path: String, photo: BoardPhoto?): Pair<String, ByteArray> {
        require(token.matches(Regex("""[A-Za-z0-9._-]+""")))
        check(CookieHandler.getDefault() == null && !Thread.currentThread().isInterrupted)
        val connection = URL(base + path).openConnection() as HttpsURLConnection
        try {
            with(connection) {
                instanceFollowRedirects = false
                useCaches = false
                connectTimeout = 10000
                readTimeout = 15000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("Cache-Control", "no-store")
                setRequestProperty("Accept-Encoding", "identity")
                if (photo != null) {
                    val boundary = UUID.randomUUID().toString()
                    fun header(name: String) = ("--$boundary\r\nContent-Disposition: form-data; " +
                        "name=\"$name\"; filename=\"$name.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").toByteArray()
                    val parts = listOf(header("file"), photo.file, "\r\n".toByteArray(), header("thumb"),
                        photo.thumb, "\r\n--$boundary--\r\n".toByteArray())
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                    setFixedLengthStreamingMode(parts.sumOf { it.size })
                    outputStream.use { stream ->
                        for (part in parts) {
                            check(!Thread.currentThread().isInterrupted)
                            stream.write(part)
                        }
                    }
                }
                when (responseCode) {
                    200 -> Unit
                    401 -> throw MemberError(Issue.SESSION)
                    403 -> throw MemberError(Issue.RESTRICTED)
                    429 -> throw MemberError(Issue.BUSY)
                    else -> throw MemberError(Issue.NETWORK)
                }
                val mime = getHeaderField("Content-Type").orEmpty().substringBefore(';').trim().lowercase()
                if (photo == null) require(mime in setOf("image/jpeg", "image/png", "image/webp"))
                else require(mime == "application/json")
                val limit = if (photo == null) imageLimit else 4096
                require(contentLengthLong <= limit)
                return mime to inputStream.use { it.boundedBytes(limit) }
            }
        } finally {
            connection.disconnect()
        }
    }
}
