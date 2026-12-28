package com.bagiin

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.DisposableEffect
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.bagiin.data.AuthRepository
import com.bagiin.data.GroupSummaryDto
import com.bagiin.data.BagiInApi
import com.bagiin.data.SplitPreviewCalculator
import com.bagiin.data.UserSession
import com.bagiin.ui.BagiInTheme
import io.github.suqi8.coui.kmp.basic.ButtonDefaults
import io.github.suqi8.coui.kmp.basic.Card
import io.github.suqi8.coui.kmp.basic.Scaffold
import io.github.suqi8.coui.kmp.basic.SmallTopAppBar
import io.github.suqi8.coui.kmp.basic.Text
import io.github.suqi8.coui.kmp.basic.TextButton
import io.github.suqi8.coui.kmp.theme.COUITheme
import kotlinx.coroutines.launch
import java.io.File
import java.math.BigInteger

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            BagiInTheme {
                BagiInRoot(activity = this)
            }
        }
    }
}

private fun createTempReceiptUri(context: Context): Uri {
    val dir = File(context.cacheDir, "receipts").apply { mkdirs() }
    val file = File(dir, "receipt_${System.currentTimeMillis()}.jpg")
    return FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
}

private fun shareBillLink(context: Context, title: String, shareUrl: String) {
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, "$title: $shareUrl")
    }
    context.startActivity(Intent.createChooser(intent, "Bagikan tautan tagihan"))
}

private enum class NotificationStatus {
    ENABLED,
    PERMISSION_MISSING,
    APP_DISABLED,
    CHANNEL_DISABLED,
}

private fun checkNotificationStatus(context: Context): NotificationStatus {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val granted = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) return NotificationStatus.PERMISSION_MISSING
    }
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
        return NotificationStatus.APP_DISABLED
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = manager?.getNotificationChannel(BagiInApp.URGENT_CHANNEL_ID)
        if (channel != null && channel.importance == NotificationManager.IMPORTANCE_NONE) {
            return NotificationStatus.CHANNEL_DISABLED
        }
    }
    return NotificationStatus.ENABLED
}

private fun openNotificationSettings(context: Context, status: NotificationStatus) {
    val intent = if (status == NotificationStatus.CHANNEL_DISABLED && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            putExtra(Settings.EXTRA_CHANNEL_ID, BagiInApp.URGENT_CHANNEL_ID)
        }
    } else {
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
    }
    context.startActivity(intent)
}

@Composable
private fun BagiInRoot(activity: ComponentActivity) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val authRepo = remember { AuthRepository(context.applicationContext) }
    val api = remember { BagiInApi() }
    val uiPrefs = remember { context.getSharedPreferences("bagiin_ui", Context.MODE_PRIVATE) }

    var notificationStatus by remember { mutableStateOf(checkNotificationStatus(context)) }
    var session by remember { mutableStateOf(authRepo.currentSession()) }
    var groups by remember { mutableStateOf<List<GroupSummaryDto>>(emptyList()) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    val notificationPermission = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { _ ->
        notificationStatus = checkNotificationStatus(context)
        if (notificationStatus == NotificationStatus.ENABLED) {
            session?.let { s -> scope.launch { authRepo.syncFcmToken(s.accessToken) } }
        }
    }

    // Re-check whenever user returns from system notification settings.
    DisposableEffect(activity) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                notificationStatus = checkNotificationStatus(context)
            }
        }
        activity.lifecycle.addObserver(observer)
        onDispose { activity.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(session?.accessToken, notificationStatus) {
        val active = session ?: return@LaunchedEffect
        if (notificationStatus != NotificationStatus.ENABLED) return@LaunchedEffect
        runCatching { authRepo.syncFcmToken(active.accessToken) }
        runCatching { api.listGroups(active.accessToken) }
            .onSuccess { groups = it }
            .onFailure { errorMessage = it.message }
    }

    Scaffold(
        topBar = {
            SmallTopAppBar(
                title = "Bagi.in",
                subtitle = session?.displayName ?: "Tema ColorOS 17 (COUI)",
            )
        },
    ) { paddingValues ->
        if (notificationStatus != NotificationStatus.ENABLED) {
            NotificationRequiredScreen(
                modifier = Modifier.padding(paddingValues),
                status = notificationStatus,
                onEnable = {
                    val askedBefore = uiPrefs.getBoolean("asked_notif_permission", false)
                    val canAskRuntime = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                        notificationStatus == NotificationStatus.PERMISSION_MISSING &&
                        (!askedBefore || ActivityCompat.shouldShowRequestPermissionRationale(
                            activity,
                            Manifest.permission.POST_NOTIFICATIONS,
                        ))
                    if (canAskRuntime) {
                        uiPrefs.edit().putBoolean("asked_notif_permission", true).apply()
                        notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        openNotificationSettings(context, notificationStatus)
                    }
                },
                onRecheck = { notificationStatus = checkNotificationStatus(context) },
            )
        } else if (session == null) {
            LoginScreen(
                modifier = Modifier.padding(paddingValues),
                busy = busy,
                errorMessage = errorMessage,
                onGoogleSignIn = {
                    busy = true
                    errorMessage = null
                    scope.launch {
                        runCatching { authRepo.signInWithGoogle(activity) }
                            .onSuccess { session = it }
                            .onFailure { errorMessage = it.message ?: "Login Google gagal." }
                        busy = false
                    }
                },
            )
        } else {
            HomeScreen(
                modifier = Modifier.padding(paddingValues),
                session = session!!,
                groups = groups,
                errorMessage = errorMessage,
                onSignOut = {
                    scope.launch {
                        authRepo.signOut()
                        groups = emptyList()
                        errorMessage = null
                        session = null
                    }
                },
            )
        }
    }
}

@Composable
private fun NotificationRequiredScreen(
    modifier: Modifier = Modifier,
    status: NotificationStatus,
    onEnable: () -> Unit,
    onRecheck: () -> Unit,
) {
    val description = when (status) {
        NotificationStatus.CHANNEL_DISABLED ->
            "Channel Notifikasi Tagihan sedang dimatikan. Aktifkan kembali agar peringatan pop-up masuk tanpa delay."
        NotificationStatus.APP_DISABLED ->
            "Notifikasi Bagi.in sedang dimatikan di Pengaturan HP. Aktifkan notifikasi untuk melanjutkan."
        else ->
            "Bagi.in mewajibkan notifikasi pop-up aktif agar klaim item, tagihan dikunci, dan konfirmasi bayar langsung masuk tanpa delay."
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "Aktifkan Notifikasi Wajib",
                    style = COUITheme.textStyles.headlineS,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = description,
                    style = COUITheme.textStyles.bodyM,
                    color = COUITheme.colorScheme.labelSecondary,
                )
                TextButton(
                    text = if (status == NotificationStatus.PERMISSION_MISSING) {
                        "Aktifkan Notifikasi"
                    } else {
                        "Buka Pengaturan Notifikasi"
                    },
                    colors = ButtonDefaults.textButtonColorsPrimary(),
                    onClick = onEnable,
                    modifier = Modifier.fillMaxWidth(),
                )
                TextButton(
                    text = "Cek Lagi",
                    colors = ButtonDefaults.textButtonColors(),
                    onClick = onRecheck,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

@Composable
private fun LoginScreen(
    modifier: Modifier = Modifier,
    busy: Boolean,
    errorMessage: String?,
    onGoogleSignIn: () -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "Masuk ke Bagi.in",
                    style = COUITheme.textStyles.headlineS,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "Gunakan akun Google Anda untuk membuat grup, foto struk, dan menerima notifikasi instan saat teman mengklaim atau membayar.",
                    style = COUITheme.textStyles.bodyM,
                    color = COUITheme.colorScheme.labelSecondary,
                )
                TextButton(
                    text = if (busy) "Menghubungkan..." else "Lanjutkan dengan Google",
                    enabled = !busy,
                    colors = ButtonDefaults.textButtonColorsPrimary(),
                    onClick = onGoogleSignIn,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (errorMessage != null) {
                    Text(
                        text = errorMessage,
                        style = COUITheme.textStyles.bodyS,
                        color = COUITheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

@Composable
private fun HomeScreen(
    modifier: Modifier = Modifier,
    session: UserSession,
    groups: List<GroupSummaryDto>,
    errorMessage: String?,
    onSignOut: () -> Unit,
) {
    val context = LocalContext.current
    var captureUri by remember { mutableStateOf<Uri?>(null) }
    var lastReceiptUri by remember { mutableStateOf<Uri?>(null) }

    val takePicture = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        if (success) lastReceiptUri = captureUri
    }

    val sampleShares = remember {
        SplitPreviewCalculator.allocateLargestRemainder(
            BigInteger.valueOf(100_000L),
            listOf("a", "b", "c"),
        )
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        if (errorMessage != null) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = errorMessage,
                    style = COUITheme.textStyles.bodyS,
                    color = COUITheme.colorScheme.error,
                )
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = "Grup Aktif (${groups.size})",
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                )
                if (groups.isEmpty()) {
                    Text(
                        text = "Belum ada grup atau API belum terkonfigurasi.",
                        style = COUITheme.textStyles.bodyS,
                        color = COUITheme.colorScheme.labelSecondary,
                    )
                } else {
                    groups.forEach { group ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(text = group.name, style = COUITheme.textStyles.bodyL)
                            Text(
                                text = group.role,
                                style = COUITheme.textStyles.bodyS,
                                color = COUITheme.colorScheme.labelSecondary,
                            )
                        }
                    }
                }
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = "Pratinjau Pembulatan (Rp100.000 / 3)",
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                )
                sampleShares.forEach { (id, amount) ->
                    Text(
                        text = "Peserta $id: ${SplitPreviewCalculator.formatRupiah(amount)}",
                        style = COUITheme.textStyles.bodyM,
                        color = COUITheme.colorScheme.labelSecondary,
                    )
                }
            }
        }

        TextButton(
            text = "Ambil Foto Struk",
            colors = ButtonDefaults.textButtonColorsPrimary(),
            onClick = {
                val uri = createTempReceiptUri(context)
                captureUri = uri
                takePicture.launch(uri)
            },
            modifier = Modifier.fillMaxWidth(),
        )

        if (lastReceiptUri != null) {
            Text(
                text = "Foto struk sementara: ${lastReceiptUri?.lastPathSegment}",
                style = COUITheme.textStyles.bodyS,
                color = COUITheme.colorScheme.labelSecondary,
            )
        }

        TextButton(
            text = "Uji Share Intent WhatsApp",
            colors = ButtonDefaults.textButtonColors(),
            onClick = {
                shareBillLink(
                    context,
                    "Tagihan Bagi.in",
                    "${BuildConfig.WEB_APP_URL}/b/CONTOH_TOKEN",
                )
            },
            modifier = Modifier.fillMaxWidth(),
        )

        Spacer(modifier = Modifier.height(4.dp))

        TextButton(
            text = "Keluar (${session.email ?: session.displayName})",
            colors = ButtonDefaults.textButtonColors(),
            onClick = onSignOut,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
