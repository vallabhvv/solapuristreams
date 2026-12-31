package solapuri.streams.core.data

import java.io.IOException
import java.net.UnknownHostException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

class NoInternetTest {
    @After
    fun online() {
        offline = { false }
    }

    @Test
    fun theDevicesOwnConnectionIsNamedFirst() {
        assertEquals("Server not found. Check the address.", UnknownHostException().userMessage())
        offline = { true }
        val text = "No internet connection. Check your Wi-Fi or mobile data."
        assertEquals(listOf(text, text), listOf(UnknownHostException(), IOException()).map { it.userMessage() })
        // A reason that has nothing to do with the connection stays.
        assertEquals("Enter the username.", UserFacingException("Enter the username.").userMessage())
    }
}