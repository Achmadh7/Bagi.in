package com.bagiin

import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build

class BagiInApp : Application() {
    override fun onCreate() {
        super.onCreate()
        createUrgentNotificationChannel()
    }

    private fun createUrgentNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        // IMPORTANCE_HIGH is required on Android 8+ for instant heads-up pop-up banners.
        val channel = NotificationChannel(
            URGENT_CHANNEL_ID,
            "Notifikasi Tagihan",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Peringatan langsung untuk klaim item, tagihan dikunci, dan pembayaran."
            enableLights(true)
            enableVibration(true)
            setShowBadge(true)
            setSound(soundUri, audioAttrs)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        }

        val manager = getSystemService(NotificationManager::class.java)
        manager?.createNotificationChannel(channel)
    }

    companion object {
        const val URGENT_CHANNEL_ID = "bagiin_urgent"
    }
}
