package com.bagiin.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

object ImageCompressor {
    private const val MAX_DIM = 1600
    private const val MAX_BYTES = 5 * 1024 * 1024

    // Re-encoding bitmap strips EXIF GPS/device metadata and caps upload size under 5 MB.
    fun compressToJpeg(context: Context, uri: Uri): ByteArray {
        val raw = context.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) }
            ?: error("Gagal membaca gambar struk.")

        val longest = max(raw.width, raw.height)
        val scale = min(1f, MAX_DIM.toFloat() / longest.toFloat())
        val targetW = max(1, (raw.width * scale).roundToInt())
        val targetH = max(1, (raw.height * scale).roundToInt())
        val scaled = if (scale < 1f) Bitmap.createScaledBitmap(raw, targetW, targetH, true) else raw

        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 80, out)
        val bytes = out.toByteArray()
        require(bytes.size <= MAX_BYTES) { "Ukuran foto melebihi 5 MB." }
        return bytes
    }
}
