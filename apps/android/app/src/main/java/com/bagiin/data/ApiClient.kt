package com.bagiin.data

import com.bagiin.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.ConnectionPool
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

@Serializable
data class GroupSummaryDto(
    val id: String,
    val name: String,
    val role: String,
)

@Serializable
data class GroupsResponseDto(
    val groups: List<GroupSummaryDto>,
)

@Serializable
data class SignedUploadResponseDto(
    val storagePath: String,
    val signedUrl: String,
)

@Serializable
private data class DeviceTokenPayload(
    val token: String,
    val platform: String = "android",
    val deviceLabel: String? = null,
)

@Serializable
private data class UnregisterDeviceTokenPayload(
    val token: String,
)

@Serializable
private data class SupabaseIdTokenPayload(
    val provider: String = "google",
    val id_token: String,
    val nonce: String? = null,
)

@Serializable
data class DeleteMyDataResultDto(
    val ok: Boolean = false,
    val deletedPaymentMethods: Int = 0,
    val deletedDeviceTokens: Int = 0,
    val deletedDraftBills: Int = 0,
    val deletedSoloBills: Int = 0,
    val deletedSoloGroups: Int = 0,
    val keptSharedGroups: Int = 0,
)

@Serializable
data class SupabaseUserDto(
    val id: String,
    val email: String? = null,
    val user_metadata: Map<String, String>? = null,
)

@Serializable
data class SupabaseSessionDto(
    val access_token: String,
    val refresh_token: String,
    val user: SupabaseUserDto? = null,
)

class BagiInApi(
    private val baseUrl: String = BuildConfig.API_BASE_URL.trimEnd('/'),
    private val supabaseUrl: String = BuildConfig.SUPABASE_URL.trimEnd('/'),
    private val supabaseAnonKey: String = BuildConfig.SUPABASE_ANON_KEY,
    private val http: OkHttpClient = sharedHttpClient,
) {
    companion object {
        // Share one pooled OkHttpClient across repositories/screens to reuse HTTP/2 & TLS connections.
        val sharedHttpClient: OkHttpClient = OkHttpClient.Builder()
            .connectionPool(ConnectionPool(5, 5, TimeUnit.MINUTES))
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .callTimeout(25, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    suspend fun exchangeGoogleIdToken(idToken: String, rawNonce: String): SupabaseSessionDto =
        withContext(Dispatchers.IO) {
            val payload = json.encodeToString(
                SupabaseIdTokenPayload(provider = "google", id_token = idToken, nonce = rawNonce),
            )
            val req = Request.Builder()
                .url("$supabaseUrl/auth/v1/token?grant_type=id_token")
                .header("apikey", supabaseAnonKey)
                .header("Content-Type", "application/json")
                .post(payload.toRequestBody(jsonMedia))
                .build()
            http.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                check(res.isSuccessful) { "Login Google gagal (HTTP ${res.code}): $body" }
                json.decodeFromString<SupabaseSessionDto>(body)
            }
        }

    suspend fun registerDeviceToken(
        accessToken: String,
        fcmToken: String,
        deviceLabel: String? = null,
    ) = withContext(Dispatchers.IO) {
        val payload = json.encodeToString(
            DeviceTokenPayload(token = fcmToken, platform = "android", deviceLabel = deviceLabel),
        )
        val req = Request.Builder()
            .url("$baseUrl/me/device-tokens")
            .header("Authorization", "Bearer $accessToken")
            .post(payload.toRequestBody(jsonMedia))
            .build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            check(res.isSuccessful) { "Registrasi FCM gagal (HTTP ${res.code}): $body" }
        }
    }

    suspend fun unregisterDeviceToken(accessToken: String, fcmToken: String) =
        withContext(Dispatchers.IO) {
            val payload = json.encodeToString(UnregisterDeviceTokenPayload(token = fcmToken))
            val req = Request.Builder()
                .url("$baseUrl/me/device-tokens/unregister")
                .header("Authorization", "Bearer $accessToken")
                .post(payload.toRequestBody(jsonMedia))
                .build()
            http.newCall(req).execute().use { res ->
                // Best-effort unregister during sign-out
                res.close()
            }
        }

    suspend fun listGroups(accessToken: String): List<GroupSummaryDto> = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("$baseUrl/groups")
            .header("Authorization", "Bearer $accessToken")
            .get()
            .build()

        var lastError: Throwable? = null
        for (attempt in 0..1) {
            var retryStatusCode = false
            try {
                http.newCall(req).execute().use { res ->
                    val body = res.body?.string().orEmpty()
                    if (attempt == 0 && (res.code == 502 || res.code == 503 || res.code == 504)) {
                        retryStatusCode = true
                    } else {
                        check(res.isSuccessful) { "HTTP ${res.code}: $body" }
                        return@withContext json.decodeFromString<GroupsResponseDto>(body).groups
                    }
                }
            } catch (err: IOException) {
                lastError = err
                if (attempt == 1) throw err
            }
            if (retryStatusCode || lastError != null) {
                kotlinx.coroutines.delay(350)
            }
        }
        throw lastError ?: IOException("Koneksi gagal. Coba muat ulang.")
    }

    suspend fun requestReceiptUploadUrl(
        accessToken: String,
        sizeBytes: Int,
    ): SignedUploadResponseDto = withContext(Dispatchers.IO) {
        val payload = """{"bucket":"receipts","mimeType":"image/jpeg","sizeBytes":$sizeBytes}"""
        val req = Request.Builder()
            .url("$baseUrl/storage/signed-upload-url")
            .header("Authorization", "Bearer $accessToken")
            .header("Idempotency-Key", UUID.randomUUID().toString())
            .post(payload.toRequestBody(jsonMedia))
            .build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string().orEmpty()
            check(res.isSuccessful) { "HTTP ${res.code}: $body" }
            json.decodeFromString<SignedUploadResponseDto>(body)
        }
    }

    suspend fun deleteMyData(accessToken: String): DeleteMyDataResultDto =
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$baseUrl/me/data")
                .header("Authorization", "Bearer $accessToken")
                .delete()
                .build()
            http.newCall(req).execute().use { res ->
                val body = res.body?.string().orEmpty()
                check(res.isSuccessful) { "Gagal menghapus data (HTTP ${res.code}): $body" }
                json.decodeFromString<DeleteMyDataResultDto>(body)
            }
        }

    suspend fun uploadJpegToSignedUrl(signedUrl: String, jpegBytes: ByteArray) =
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url(signedUrl)
                .put(jpegBytes.toRequestBody("image/jpeg".toMediaType()))
                .build()
            http.newCall(req).execute().use { res ->
                check(res.isSuccessful) { "Upload gagal: HTTP ${res.code}" }
            }
        }
}
