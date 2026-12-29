package com.bagiin.data

import android.content.Context
import android.net.Uri
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

data class ScannedReceiptItem(
    val name: String,
    val quantity: Int,
    val unitPriceMinor: Long,
)

data class ScannedReceiptResult(
    val items: List<ScannedReceiptItem>,
    val discountMinor: Long? = null,
    val servicePercent: String? = null,
    val taxPercent: String? = null,
    val rawText: String,
)

object ReceiptScanner {
    private val skipRe = Regex(
        "\\b(sub[\\s-]?total|grand[\\s-]?total|^total|total\\b|bayar|tunai|cash|kembali|change|debit|kredit|credit|qris|gopay|ovo|dana|shopeepay|bca|mandiri|bri|bni|no\\.?\\s*nota|invoice|receipt|kasir|cashier|tanggal|date|terima\\s*kasih|thank\\s*you|jl\\.|telp|npwp|meja|table|order)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val discountRe = Regex("\\b(diskon|discount|disc|promo|voucher|potongan)\\b", RegexOption.IGNORE_CASE)
    private val serviceRe = Regex("\\b(service|servis|layanan)\\b", RegexOption.IGNORE_CASE)
    private val taxRe = Regex("\\b(pb1|ppn|tax|pajak)\\b", RegexOption.IGNORE_CASE)
    private val priceEndRe = Regex("(?:rp\\.?\\s*)?(\\d{1,3}(?:[.,]\\d{3})+|\\d{4,})(?:[.,]\\d{2})?\\s*$", RegexOption.IGNORE_CASE)
    private val percentRe = Regex("(\\d{1,2}(?:[.,]\\d{1,2})?)\\s*%")
    private val leadQtyRe = Regex("^(\\d{1,2})\\s*[xX*]?\\s+(.+)$")
    private val trailQtyRe = Regex("^(.+?)\\s+[xX*](\\d{1,2})$")

    suspend fun scanReceiptUri(context: Context, uri: Uri): ScannedReceiptResult {
        val image = InputImage.fromFilePath(context, uri)
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        val recognized = suspendCancellableCoroutine<String> { cont ->
            recognizer.process(image)
                .addOnSuccessListener { result ->
                    if (cont.isActive) cont.resume(result.text)
                }
                .addOnFailureListener { err ->
                    if (cont.isActive) cont.resumeWithException(err)
                }
            cont.invokeOnCancellation { recognizer.close() }
        }
        recognizer.close()
        return parseText(recognized)
    }

    private fun parseMoney(raw: String): Long {
        val cleaned = raw.replace("\\s+".toRegex(), "").replace("^rp\\.?".toRegex(RegexOption.IGNORE_CASE), "")
        val withoutCents = cleaned.replace("[.,]\\d{2}$".toRegex(), "")
        val digits = withoutCents.replace("[^\\d]".toRegex(), "")
        val value = digits.toLongOrNull() ?: return 0L
        return if (value in 100L..500_000_000L) value else 0L
    }

    fun parseText(text: String): ScannedReceiptResult {
        val lines = text.lineSequence().map { it.replace("\\s+".toRegex(), " ").trim() }.filter { it.length >= 3 }.toList()
        val items = mutableListOf<ScannedReceiptItem>()
        var discountMinor: Long? = null
        var servicePercent: String? = null
        var taxPercent: String? = null

        for (line in lines) {
            if (discountRe.containsMatchIn(line)) {
                priceEndRe.find(line)?.let { m ->
                    val valRp = parseMoney(m.groupValues[1])
                    if (valRp > 0) discountMinor = valRp
                }
                continue
            }
            if (serviceRe.containsMatchIn(line)) {
                percentRe.find(line)?.let { m -> servicePercent = m.groupValues[1].replace(',', '.') }
                continue
            }
            if (taxRe.containsMatchIn(line)) {
                percentRe.find(line)?.let { m -> taxPercent = m.groupValues[1].replace(',', '.') }
                continue
            }
            if (skipRe.containsMatchIn(line)) continue

            val priceMatch = priceEndRe.find(line) ?: continue
            val lineTotal = parseMoney(priceMatch.groupValues[1])
            if (lineTotal <= 0L) continue

            var label = line.substring(0, priceMatch.range.first).trim().trimEnd('-', '–', '—', ':', '.')
            if (label.length < 2 || !label.any { it.isLetter() }) continue

            var quantity = 1
            val lead = leadQtyRe.matchEntire(label)
            val trail = trailQtyRe.matchEntire(label)
            if (lead != null) {
                quantity = lead.groupValues[1].toIntOrNull()?.coerceAtLeast(1) ?: 1
                label = lead.groupValues[2].trim()
            } else if (trail != null) {
                quantity = trail.groupValues[2].toIntOrNull()?.coerceAtLeast(1) ?: 1
                label = trail.groupValues[1].trim()
            }
            if (label.length < 2) continue
            val unitPrice = (lineTotal / quantity).coerceAtLeast(1L)
            items.add(ScannedReceiptItem(label.take(80), quantity, unitPrice))
        }

        return ScannedReceiptResult(
            items = items.take(40),
            discountMinor = discountMinor,
            servicePercent = servicePercent,
            taxPercent = taxPercent,
            rawText = text,
        )
    }
}
