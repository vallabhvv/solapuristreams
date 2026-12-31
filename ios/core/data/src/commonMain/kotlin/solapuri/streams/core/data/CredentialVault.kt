package solapuri.streams.core.data

/** Encrypts small secrets (passwords, private playlist URLs) before they are stored. */
interface CredentialVault {
    fun encrypt(plain: String): String
    fun decrypt(sealed: String): String

    /** [sealed] is not needed any more (iOS keeps the secret itself in the Keychain). */
    fun forget(sealed: String) {}
}
