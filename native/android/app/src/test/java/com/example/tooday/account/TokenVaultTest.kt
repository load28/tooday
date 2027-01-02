package com.example.tooday.account

import java.io.File
import java.nio.file.Files
import java.security.ProviderException
import javax.crypto.AEADBadTagException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class TokenVaultTest {
    private class FlipCipher : SecretCipher {
        var broken = false
        var providerFails = false

        override fun encrypt(plain: ByteArray) = byteArrayOf(MARK) + plain.map { (it.toInt() xor 0x5a).toByte() }

        override fun decrypt(sealed: ByteArray): ByteArray {
            if (providerFails) throw ProviderException("keystore failed")
            if (broken || sealed.firstOrNull() != MARK) throw AEADBadTagException("tampered")
            return sealed.drop(1).map { (it.toInt() xor 0x5a).toByte() }.toByteArray()
        }

        companion object {
            const val MARK: Byte = 7
        }
    }

    private val directory: File = Files.createTempDirectory("vault").toFile()
    private val cipher = FlipCipher()
    private val vault = TokenVault(cipher, File(directory, "account"))
    private val tokens = AppTokens("access", "refresh")

    @After
    fun cleanUp() {
        directory.deleteRecursively()
    }

    @Test
    fun savesAndReadsTokens() {
        vault.save(tokens)
        assertEquals(tokens, vault.tokens())
    }

    @Test
    fun readsNothingBeforeSaving() {
        assertNull(vault.tokens())
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun storesOnlySealedBytes() {
        vault.save(tokens)
        vault.savePendingRefreshKey("key-1")
        val stored = File(directory, "account").listFiles()!!.map { it.readBytes().toString(Charsets.ISO_8859_1) }
        assertEquals(2, stored.size)
        assertTrue(stored.none { "access" in it || "refresh" in it || "key-1" in it })
    }

    @Test
    fun treatsUnreadableTokensAsNoneAndDropsThem() {
        vault.save(tokens)
        cipher.broken = true
        assertNull(vault.tokens())
        assertFalse(File(File(directory, "account"), TokenVault.TOKENS_FILE).exists())
    }

    @Test
    fun treatsAKeystoreFailureLikeAnUnreadableFile() {
        vault.save(tokens)
        cipher.providerFails = true
        assertNull(vault.tokens())
        assertFalse(File(File(directory, "account"), TokenVault.TOKENS_FILE).exists())
    }

    private fun storeRecord(record: String) {
        File(directory, "account").mkdirs()
        File(File(directory, "account"), TokenVault.TOKENS_FILE).writeBytes(cipher.encrypt(record.toByteArray()))
    }

    @Test
    fun treatsAMalformedRecordAsNone() {
        for (record in listOf("v1\nonly-one", "v2\naccess\nrefresh", "v1\n\nrefresh", "v1\naccess\n", "v1\na\nr\nextra")) {
            storeRecord(record)
            assertNull(record, vault.tokens())
        }
    }

    @Test
    fun refusesTokensThatWouldBreakTheRecord() {
        assertThrows(IllegalArgumentException::class.java) { vault.save(AppTokens("a\nb", "r")) }
        assertThrows(IllegalArgumentException::class.java) { vault.save(AppTokens("a", "r\nx")) }
        assertNull(vault.tokens())
    }

    @Test
    fun treatsAnEmptyRefreshKeyAsNone() {
        vault.savePendingRefreshKey("")
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun keepsThePendingRefreshKeyUntilDiscarded() {
        vault.savePendingRefreshKey("key-1")
        assertEquals("key-1", vault.pendingRefreshKey())
        vault.discardPendingRefreshKey()
        assertNull(vault.pendingRefreshKey())
    }

    @Test
    fun overwritesTheRecord() {
        vault.save(tokens)
        vault.save(AppTokens("a2", "r2"))
        assertEquals(AppTokens("a2", "r2"), vault.tokens())
        assertEquals(listOf(TokenVault.TOKENS_FILE), File(directory, "account").list()!!.toList())
    }

    @Test
    fun clearRemovesTokensAndRefreshKey() {
        vault.save(tokens)
        vault.savePendingRefreshKey("key-1")
        vault.clear()
        assertNull(vault.tokens())
        assertNull(vault.pendingRefreshKey())
        assertTrue(File(directory, "account").list()!!.isEmpty())
    }
}
