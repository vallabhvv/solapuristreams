package solapuri.streams.core.data

import solapuri.streams.source.xtream.XtreamException
import java.io.FileNotFoundException
import java.io.IOException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

/** Problems the user can act on (bad input, unreachable server, wrong password). */
class UserFacingException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** A short, user-readable explanation. Never includes URLs (they may contain credentials). */
fun Throwable.userMessage(): String = when (this) {
    is UserFacingException -> message ?: "Something went wrong."
    is XtreamException -> message ?: "The server returned an error."
    is UnknownHostException -> "Server not found. Check the address."
    is SSLException -> "Secure connection failed. Try http:// instead of https://, or check the address."
    is FileNotFoundException -> "The playlist file could not be opened."
    is IOException -> "Network error. Check the server address and your connection."
    else -> "Something went wrong (${javaClass.simpleName})."
}
