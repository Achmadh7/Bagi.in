package com.bagiin.data

import java.math.BigInteger

object SplitPreviewCalculator {
    private fun compareIds(a: String, b: String): Int = a.compareTo(b)

    fun allocateLargestRemainder(total: BigInteger, ids: List<String>): Map<String, BigInteger> {
        require(total >= BigInteger.ZERO) { "Total cannot be negative" }
        require(ids.isNotEmpty()) { "At least one participant is required" }

        val sorted = ids.distinct().sortedWith(::compareIds)
        val count = BigInteger.valueOf(sorted.size.toLong())
        val base = total.divide(count)
        val remainder = total.remainder(count).toInt()

        val result = linkedMapOf<String, BigInteger>()
        sorted.forEachIndexed { index, id ->
            val extra = if (index < remainder) BigInteger.ONE else BigInteger.ZERO
            result[id] = base.add(extra)
        }
        return result
    }

    fun formatRupiah(minor: BigInteger): String {
        val negative = minor < BigInteger.ZERO
        val digits = minor.abs().toString()
        val grouped = digits.reversed().chunked(3).joinToString(".").reversed()
        return if (negative) "-Rp$grouped" else "Rp$grouped"
    }
}
