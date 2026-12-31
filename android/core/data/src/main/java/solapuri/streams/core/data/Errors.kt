package solapuri.streams.core.data

import solapuri.streams.source.xtream.XtreamException
import java.io.FileNotFoundException
import java.io.IOException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** Problems the user can act on (bad input, unreachable server, wrong password). */
class UserFacingException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** What to say when something fails while this device has no internet at all; null when it has. */
fun noInternet(): String? = if (offline()) "No internet connection. Check your Wi-Fi or mobile data." else null

/** Set by [AppGraph.onAppStart]. */
internal var offline: () -> Boolean = { false }

/** No network, or one that does not reach the internet (Wi-Fi on, but the router has no connection). */
internal fun android.content.Context.isOffline(): Boolean {
    val manager = getSystemService(android.net.ConnectivityManager::class.java) ?: return false
    val network = manager.activeNetwork ?: return true
    return manager.getNetworkCapabilities(network)?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED) == false
}

/** A short, user-readable explanation. Never includes URLs (they may contain credentials). */
fun Throwable.userMessage(): String = when (this) {
    is UserFacingException -> message ?: "Something went wrong."
    is XtreamException -> message ?: "The server returned an error."
    is UnknownHostException -> noInternet() ?: "Server not found. Check the address."
    is SSLException -> "Secure connection failed. Try http:// instead of https://, or check the address."
    is FileNotFoundException -> "The playlist file could not be opened."
    is IOException -> noInternet() ?: "Network error. Check the server address and your connection."
    else -> "Something went wrong (${javaClass.simpleName})."
}
