package com.example.tooday.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class AppVersionTest {
    @Test
    fun comparesEachPartAsANumber() {
        val cases = listOf(
            Triple("0.1.0", "0.2.0", true),
            Triple("0.1.0", "0.1.0", false),
            Triple("0.2.0", "0.1.0", false),
            Triple("9.0.0", "10.0.0", true),
            Triple("10.0.0", "9.99.99", false),
            Triple("1.2.3", "1.10.0", true),
            Triple("1.0.0", "10000.0.0", true),
            Triple("99999.0.0", "10000.0.0", false),
        )
        for ((running, minimum, tooOld) in cases) assertEquals("$running < $minimum", tooOld, AppVersion.isTooOld(running, minimum))
    }

    @Test
    fun neverBlocksWhenAVersionCannotBeRead() {
        val cases = listOf(null to "1.0.0", "1.0.0" to null, "1.0" to "2.0.0", "1.0.0" to "2.0.x", "1.0.0" to "123456.0.0", "1.0.0" to "2..0", "1.0.0" to "-1.0.0")
        for ((running, minimum) in cases) assertFalse("$running / $minimum", AppVersion.isTooOld(running, minimum))
    }
}
