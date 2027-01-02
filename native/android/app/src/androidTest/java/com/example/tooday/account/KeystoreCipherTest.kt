package com.example.tooday.account

import androidx.test.ext.junit.runners.AndroidJUnit4
import java.security.KeyStore
import javax.crypto.AEADBadTagException
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class KeystoreCipherTest {
    private val alias = "tooday.account.test"
    private val cipher = KeystoreCipher(alias)

    @After
    fun dropKey() {
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.deleteEntry(alias)
    }

    @Test
    fun sealsAndOpensWithAFreshIvEachTime() {
        val plain = "secret".toByteArray()
        val first = cipher.encrypt(plain)
        val second = cipher.encrypt(plain)
        assertFalse(first.contentEquals(second))
        assertArrayEquals(plain, cipher.decrypt(first))
        assertArrayEquals(plain, cipher.decrypt(second))
    }

    @Test
    fun rejectsTamperedBytes() {
        val sealed = cipher.encrypt("secret".toByteArray())
        sealed[sealed.size - 1] = (sealed.last().toInt() xor 1).toByte()
        assertThrows(AEADBadTagException::class.java) { cipher.decrypt(sealed) }
    }
}
