package solapuri.streams.core.data

import solapuri.streams.source.xtream.XtreamException

/** Problems the user can act on (bad input, unreachable server, wrong password). */
class UserFacingException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** What to say when something fails while this device has no internet at all; null when it has. */
fun noInternet(): String? = if (offline()) "No internet connection. Check your Wi-Fi or mobile data." else null

/** Set when the app starts (Android: AppGraph, iOS: IosAppGraph). */
internal var offline: () -> Boolean = { false }

/** A short, user-readable explanation. Never includes URLs (they may contain credentials). */
fun Throwable.userMessage(): String = when (this) {
    is UserFacingException -> message ?: "Something went wrong."
    is XtreamException -> message ?: "The server returned an error."
    else -> platformUserMessage()
}

/** Network/file errors of the platform, else "Something went wrong (<error type>)." */
internal expect fun Throwable.platformUserMessage(): String
