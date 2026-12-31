package solapuri.streams.core.data

import java.io.FileNotFoundException
import java.io.IOException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** No network, or one that does not reach the internet (Wi-Fi on, but the router has no connection). */
internal fun android.content.Context.isOffline(): Boolean {
    val manager = getSystemService(android.net.ConnectivityManager::class.java) ?: return false
    val network = manager.activeNetwork ?: return true
    return manager.getNetworkCapabilities(network)?.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED) == false
}

internal actual fun Throwable.platformUserMessage(): String = when (this) {
    is UnknownHostException -> noInternet() ?: "Server not found. Check the address."
    is SSLException -> "Secure connection failed. Try http:// instead of https://, or check the address."
    is FileNotFoundException -> "The playlist file could not be opened."
    is IOException -> noInternet() ?: "Network error. Check the server address and your connection."
    else -> "Something went wrong (${javaClass.simpleName})."
}
