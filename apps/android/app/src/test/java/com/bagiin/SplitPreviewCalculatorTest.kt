package com.bagiin

import com.bagiin.data.SplitPreviewCalculator
import org.junit.Assert.assertEquals
import org.junit.Test
import java.math.BigInteger

class SplitPreviewCalculatorTest {
    @Test
    fun splits100000Among3Deterministically() {
        val shares = SplitPreviewCalculator.allocateLargestRemainder(
            BigInteger.valueOf(100_000L),
            listOf("c", "a", "b"),
        )
        assertEquals(BigInteger.valueOf(33_334L), shares["a"])
        assertEquals(BigInteger.valueOf(33_333L), shares["b"])
        assertEquals(BigInteger.valueOf(33_333L), shares["c"])
    }

    @Test
    fun formatsRupiahCorrectly() {
        assertEquals("Rp150.000", SplitPreviewCalculator.formatRupiah(BigInteger.valueOf(150_000L)))
        assertEquals("-Rp5.000", SplitPreviewCalculator.formatRupiah(BigInteger.valueOf(-5_000L)))
    }
}
