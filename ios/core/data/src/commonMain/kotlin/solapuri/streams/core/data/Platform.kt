@file:OptIn(ExperimentalMultiplatform::class)

package solapuri.streams.core.data

/*
 * Small platform pieces the shared data code needs. Android: the same Java calls the app always used
 * (Platform.android.kt); iOS: Foundation / CommonCrypto (Platform.ios.kt).
 */

/** Current time in epoch ms (Android: System.currentTimeMillis). */
expect fun nowMs(): Long

/** Thread-safe map (Android: ConcurrentHashMap). */
internal expect fun <K : Any, V : Any> concurrentMapOf(): MutableMap<K, V>

/** Thread-safe set (Android: ConcurrentHashMap.newKeySet()). */
internal expect fun <E : Any> concurrentSetOf(): MutableSet<E>

/** Atomic get-or-create on a map from [concurrentMapOf]: two callers never get different values. */
internal expect fun <K : Any, V : Any> MutableMap<K, V>.getOrPutConcurrent(key: K, create: () -> V): V

/** Random UUID, lowercase ("3f2b…"). */
internal expect fun randomUuid(): String

/** Lowercase hex digest of [text] as UTF-8; [algorithm] is "MD5" or "SHA-256". */
internal expect fun digestHex(algorithm: String, text: String): String

internal expect fun pbkdf2HmacSha1(password: String, salt: ByteArray, iterations: Int, keyBits: Int): ByteArray

internal expect fun secureRandomBytes(count: Int): ByteArray

/** Unicode canonical decomposition (NFD): accents become separate marks. */
internal expect fun normalizeNfd(text: String): String

/** Compatibility decomposition (NFKD): also splits letters that only look joined. */
internal expect fun normalizeNfkd(text: String): String

/** The device's time zone id ("Asia/Kolkata"). */
internal expect fun defaultTimeZoneId(): String

/** UTC offset in ms of time zone [id] (the device's when null) at [epochMs]; null when [id] is not a known zone id. */
internal expect fun timeZoneOffsetMs(id: String?, epochMs: Long): Int?

/** Parses [text] with [pattern] ("yyyy-MM-dd HH:mm:ss" or "yyyy-MM-dd") in zone [zoneId] (device's when null). */
internal expect fun parseDateTime(text: String, pattern: String, zoneId: String?): Long?

/** A lock for short, non-suspending work on maps used from several threads. */
internal expect class PlatformLock() {
    fun lock()
    fun unlock()
}

internal inline fun <T> PlatformLock.withLock(block: () -> T): T {
    lock()
    try {
        return block()
    } finally {
        unlock()
    }
}

/** Small texts kept by the app (Android: SharedPreferences, iOS: NSUserDefaults). */
interface TextStore {
    fun get(key: String): String?
    fun put(key: String, value: String)
}

/** Runs [sql] (row number and name of the titles of playlist ?1) and hands over every row: number, letters, how many. */
internal expect suspend fun readNames(db: solapuri.streams.core.database.StreamsDatabase, sql: String, playlistId: Long, row: (Long, CharArray, Int) -> Unit)

/** "%02x" of every byte. */
internal fun ByteArray.toHex(): String = joinToString("") { (it.toInt() and 0xFF).toString(16).padStart(2, '0') }

/**
 * JVM `@Synchronized` on Android. shortcut: no lock on iOS, where these methods (sync/guide start) are called from the
 * main thread; add a lock if a background caller appears.
 */
@OptionalExpectation
@Target(AnnotationTarget.FUNCTION)
expect annotation class JvmSynchronized()
