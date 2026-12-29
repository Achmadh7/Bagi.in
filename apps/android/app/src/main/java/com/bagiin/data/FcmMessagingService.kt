package com.bagiin.data

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.bagiin.MainActivity
import com.bagiin.R
import com.bagiin.BagiInApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class FcmMessagingService : FirebaseMessagingService() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val prefs = SecurePrefs(applicationContext)
        prefs.putString(SecurePrefs.KEY_FCM_TOKEN, token)
        val accessToken = prefs.getString(SecurePrefs.KEY_ACCESS_TOKEN) ?: return
        val label = "${Build.MANUFACTURER} ${Build.MODEL}".take(80)
        serviceScope.launch {
            runCatching {
                BagiInApi().registerDeviceToken(accessToken, token, label)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val title = message.notification?.title ?: message.data["title"] ?: "Bagi.in"
        val body = message.notification?.body ?: message.data["body"] ?: "Ada pembaruan tagihan."
        val billId = message.data["billId"]
        val tag = message.data["tag"] ?: billId ?: "bagiin"

        showHeadsUpNotification(title, body, billId, tag)
    }

    private fun showHeadsUpNotification(
        title: String,
        body: String,
        billId: String?,
        tag: String,
    ) {
        val notificationId = (System.currentTimeMillis() and 0x7fffffff).toInt()
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (billId != null) putExtra("billId", billId)
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(this, BagiInApp.URGENT_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setVibrate(longArrayOf(0, 200, 100, 200))
            .setOnlyAlertOnce(false)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        val manager = getSystemService(NotificationManager::class.java)
        manager?.notify(tag, notificationId, notification)
    }
}
