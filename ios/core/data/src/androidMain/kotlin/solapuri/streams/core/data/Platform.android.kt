package solapuri.streams.core.data

import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentMap
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

actual fun nowMs(): Long = System.currentTimeMillis()

internal actual fun <K : Any, V : Any> concurrentMapOf(): MutableMap<K, V> = ConcurrentHashMap()

internal actual fun <E : Any> concurrentSetOf(): MutableSet<E> = ConcurrentHashMap.newKeySet()

internal actual fun <K : Any, V : Any> MutableMap<K, V>.getOrPutConcurrent(key: K, create: () -> V): V =
    (this as ConcurrentMap<K, V>).getOrPut(key, create)

internal actual fun randomUuid(): String = UUID.randomUUID().toString()

internal actual fun digestHex(algorithm: String, text: String): String =
    MessageDigest.getInstance(algorithm).digest(text.toByteArray()).toHex()

internal actual fun pbkdf2HmacSha1(password: String, salt: ByteArray, iterations: Int, keyBits: Int): ByteArray {
    val spec = PBEKeySpec(password.toCharArray(), salt, iterations, keyBits)
    try {
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA1").generateSecret(spec).encoded
    } finally {
        spec.clearPassword()
    }
}

internal actual fun secureRandomBytes(count: Int): ByteArray = ByteArray(count).also { SecureRandom().nextBytes(it) }

internal actual fun normalizeNfd(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFD)

internal actual fun normalizeNfkd(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFKD)

internal actual class PlatformLock {
    private val lock = java.util.concurrent.locks.ReentrantLock()
    actual fun lock() = lock.lock()
    actual fun unlock() = lock.unlock()
}

/** The letters go straight from the database into one buffer: no text object per title (100,000 of them on a slow TV). */
internal actual suspend fun readNames(db: solapuri.streams.core.database.StreamsDatabase, sql: String, playlistId: Long, row: (Long, CharArray, Int) -> Unit) {
    val name = android.database.CharArrayBuffer(256)
    db.query(sql, arrayOf<Any?>(playlistId)).use { rows ->
        while (rows.moveToNext()) {
            rows.copyStringToBuffer(1, name)
            row(rows.getLong(0), name.data, name.sizeCopied)
        }
    }
}

internal actual fun defaultTimeZoneId(): String = TimeZone.getDefault().id

internal actual fun timeZoneOffsetMs(id: String?, epochMs: Long): Int? {
    val zone = if (id == null) TimeZone.getDefault() else TimeZone.getTimeZone(id).takeIf { it.id == id } ?: return null
    return zone.getOffset(epochMs)
}

internal actual fun parseDateTime(text: String, pattern: String, zoneId: String?): Long? = runCatching {
    java.text.SimpleDateFormat(pattern, java.util.Locale.US)
        .apply { if (zoneId != null) timeZone = TimeZone.getTimeZone(zoneId) }
        .parse(text)?.time
}.getOrNull()

internal actual typealias JvmSynchronized = kotlin.jvm.Synchronized
