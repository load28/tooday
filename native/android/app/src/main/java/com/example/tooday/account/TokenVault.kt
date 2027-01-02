package com.example.tooday.account

import java.io.File
import java.io.FileOutputStream
import java.security.GeneralSecurityException
import java.security.ProviderException

data class AppTokens(val accessToken: String, val refreshToken: String)

interface SecretCipher {
    fun encrypt(plain: ByteArray): ByteArray
    fun decrypt(sealed: ByteArray): ByteArray
}

class TokenVault(private val cipher: SecretCipher, private val directory: File) {
    private val lock = Any()

    fun tokens(): AppTokens? = synchronized(lock) {
        val parts = read(TOKENS_FILE)?.split('\n') ?: return null
        if (parts.size != 3 || parts[0] != FORMAT || parts[1].isEmpty() || parts[2].isEmpty()) return null
        AppTokens(parts[1], parts[2])
    }

    fun save(tokens: AppTokens) = synchronized(lock) {
        require('\n' !in tokens.accessToken && '\n' !in tokens.refreshToken)
        write(TOKENS_FILE, "$FORMAT\n${tokens.accessToken}\n${tokens.refreshToken}")
    }

    fun pendingRefreshKey(): String? = synchronized(lock) { read(REFRESH_KEY_FILE)?.takeIf { it.isNotEmpty() } }

    fun savePendingRefreshKey(key: String) = synchronized(lock) { write(REFRESH_KEY_FILE, key) }

    fun discardPendingRefreshKey() = synchronized(lock) { delete(REFRESH_KEY_FILE) }

    fun clear() = synchronized(lock) {
        delete(TOKENS_FILE)
        delete(REFRESH_KEY_FILE)
    }

    private fun read(name: String): String? {
        val file = File(directory, name)
        if (!file.exists()) return null
        return try {
            cipher.decrypt(file.readBytes()).toString(Charsets.UTF_8)
        } catch (_: GeneralSecurityException) {
            file.delete()
            null
        } catch (_: ProviderException) {
            file.delete()
            null
        }
    }

    private fun write(name: String, value: String) {
        directory.mkdirs()
        val sealed = cipher.encrypt(value.toByteArray(Charsets.UTF_8))
        val temporary = File(directory, "$name.tmp")
        FileOutputStream(temporary).use { stream ->
            stream.write(sealed)
            stream.fd.sync()
        }
        if (!temporary.renameTo(File(directory, name))) {
            temporary.delete()
            throw java.io.IOException("could not replace $name")
        }
    }

    private fun delete(name: String) {
        File(directory, name).delete()
    }

    companion object {
        const val TOKENS_FILE = "app-tokens"
        const val REFRESH_KEY_FILE = "pending-refresh-key"
        private const val FORMAT = "v1"
    }
}
