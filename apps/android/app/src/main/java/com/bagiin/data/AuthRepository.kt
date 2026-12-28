package com.bagiin.data

import android.content.Context
import android.os.Build
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.bagiin.BuildConfig
import kotlinx.coroutines.suspendCancellableCoroutine
import java.security.MessageDigest
import java.util.UUID
import kotlin.coroutines.resume

data class UserSession(
    val accessToken: String,
    val displayName: String,
    val email: String?,
)

class AuthRepository(
    private val context: Context,
    private val prefs: SecurePrefs = SecurePrefs(context),
    private val api: BagiInApi = BagiInApi(),
) {
    fun currentSession(): UserSession? {
        val token = prefs.getString(SecurePrefs.KEY_ACCESS_TOKEN) ?: return null
        return UserSession(
            accessToken = token,
            displayName = prefs.getString(SecurePrefs.KEY_USER_NAME) ?: "Pengguna",
            email = prefs.getString(SecurePrefs.KEY_USER_EMAIL),
        )
    }

    suspend fun signInWithGoogle(activityContext: Context): UserSession {
        val clientId = BuildConfig.GOOGLE_WEB_CLIENT_ID
        check(!clientId.startsWith("YOUR_")) {
            "Isi GOOGLE_WEB_CLIENT_ID di app/build.gradle.kts terlebih dahulu."
        }

        val rawNonce = UUID.randomUUID().toString()
        val hashedNonce = MessageDigest.getInstance("SHA-256")
            .digest(rawNonce.toByteArray())
            .joinToString("") { "%02x".format(it) }

        val googleIdOption = GetGoogleIdOption.Builder()
            .setFilterByAuthorizedAccounts(false)
            .setServerClientId(clientId)
            .setAutoSelectEnabled(false)
            .setNonce(hashedNonce)
            .build()

        val request = GetCredentialRequest.Builder()
            .addCredentialOption(googleIdOption)
            .build()

        val credentialManager = CredentialManager.create(activityContext)
        val result = credentialManager.getCredential(activityContext, request)
        val credential = result.credential
        check(
            credential is CustomCredential &&
                credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL,
        ) { "Kredensial Google tidak valid." }

        val googleIdToken = GoogleIdTokenCredential.createFrom(credential.data)
        val session = api.exchangeGoogleIdToken(googleIdToken.idToken, rawNonce)

        val displayName = session.user?.user_metadata?.get("full_name")
            ?: session.user?.user_metadata?.get("name")
            ?: googleIdToken.displayName
            ?: session.user?.email?.substringBefore("@")
            ?: "Pengguna"

        prefs.putString(SecurePrefs.KEY_ACCESS_TOKEN, session.access_token)
        prefs.putString(SecurePrefs.KEY_REFRESH_TOKEN, session.refresh_token)
        prefs.putString(SecurePrefs.KEY_USER_NAME, displayName)
        prefs.putString(SecurePrefs.KEY_USER_EMAIL, session.user?.email)

        syncFcmToken(session.access_token)
        return UserSession(session.access_token, displayName, session.user?.email)
    }

    suspend fun syncFcmToken(accessToken: String) {
        val token = prefs.getString(SecurePrefs.KEY_FCM_TOKEN) ?: fetchFcmTokenIfConfigured() ?: return
        prefs.putString(SecurePrefs.KEY_FCM_TOKEN, token)
        val label = "${Build.MANUFACTURER} ${Build.MODEL}".take(80)
        runCatching { api.registerDeviceToken(accessToken, token, label) }
    }

    suspend fun signOut() {
        val accessToken = prefs.getString(SecurePrefs.KEY_ACCESS_TOKEN)
        val fcmToken = prefs.getString(SecurePrefs.KEY_FCM_TOKEN)
        if (accessToken != null && fcmToken != null) {
            runCatching { api.unregisterDeviceToken(accessToken, fcmToken) }
        }
        prefs.clearSession()
    }

    private suspend fun fetchFcmTokenIfConfigured(): String? {
        if (FirebaseApp.getApps(context).isEmpty()) return null
        return suspendCancellableCoroutine { cont ->
            FirebaseMessaging.getInstance().token
                .addOnCompleteListener { task ->
                    if (cont.isActive) {
                        cont.resume(if (task.isSuccessful) task.result else null)
                    }
                }
        }
    }
}
