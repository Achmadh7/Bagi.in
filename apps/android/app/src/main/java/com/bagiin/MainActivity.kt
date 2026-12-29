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
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

private enum class AppTab {
    GROUPS,
    NEW_BILL,
    PROFILE,
}

private val EaseOutStrong = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)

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
    var currentTab by remember { mutableStateOf(AppTab.GROUPS) }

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

    val showBottomBar = notificationStatus == NotificationStatus.ENABLED && session != null
    val topBarTitle = when {
        !showBottomBar -> "Bagi.in"
        currentTab == AppTab.GROUPS -> "Bagi.in"
        currentTab == AppTab.NEW_BILL -> "Buat Bill"
        else -> "Profil"
    }

    Scaffold(
        topBar = {
            SmallTopAppBar(
                title = topBarTitle,
                subtitle = session?.displayName ?: "Tema ColorOS 17 (COUI)",
            )
        },
        bottomBar = {
            if (showBottomBar) {
                BagiInBottomBar(
                    currentTab = currentTab,
                    onSelectTab = { currentTab = it },
                )
            }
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
            when (currentTab) {
                AppTab.GROUPS -> GroupsTabScreen(
                    modifier = Modifier.padding(paddingValues),
                    groups = groups,
                    errorMessage = errorMessage,
                )
                AppTab.NEW_BILL -> NewBillTabScreen(
                    modifier = Modifier.padding(paddingValues),
                )
                AppTab.PROFILE -> ProfileTabScreen(
                    modifier = Modifier.padding(paddingValues),
                    session = session!!,
                    onSignOut = {
                        scope.launch {
                            authRepo.signOut()
                            groups = emptyList()
                            errorMessage = null
                            currentTab = AppTab.GROUPS
                            session = null
                        }
                    },
                )
            }
        }
    }
}

@Composable
private fun BagiInBottomBar(
    currentTab: AppTab,
    onSelectTab: (AppTab) -> Unit,
) {
    val isDark = isSystemInDarkTheme()
    val barColor = if (isDark) Color(0xFF1A1A1C) else Color(0xFFFAFAFA)
    val dividerColor = if (isDark) Color.White.copy(alpha = 0.16f) else Color.Black.copy(alpha = 0.12f)
    val primaryAction = if (isDark) Color(0xFF1A8CFF) else Color(0xFF0062CC)
    val onPrimary = if (isDark) Color.Black else Color.White
    val activeText = if (isDark) Color(0xFF5C9DFF) else Color(0xFF0062CC)
    val inactiveText = if (isDark) Color.White.copy(alpha = 0.62f) else Color.Black.copy(alpha = 0.56f)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(barColor)
            .navigationBarsPadding(),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(dividerColor),
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            BottomNavTabItem(
                modifier = Modifier.weight(1f),
                label = "Grup",
                selected = currentTab == AppTab.GROUPS,
                activeColor = activeText,
                inactiveColor = inactiveText,
                onClick = { onSelectTab(AppTab.GROUPS) },
                icon = { tint, isSelected ->
                    Canvas(modifier = Modifier.size(21.dp)) {
                        val stroke = Stroke(width = if (isSelected) 2.1.dp.toPx() else 1.75.dp.toPx(), cap = StrokeCap.Round)
                        drawCircle(color = tint, radius = size.minDimension * 0.16f, center = Offset(size.width * 0.38f, size.height * 0.33f), style = stroke)
                        drawArc(
                            color = tint,
                            startAngle = 195f,
                            sweepAngle = 150f,
                            useCenter = false,
                            topLeft = Offset(size.width * 0.10f, size.height * 0.56f),
                            size = androidx.compose.ui.geometry.Size(size.width * 0.56f, size.height * 0.44f),
                            style = stroke,
                        )
                        drawCircle(color = tint, radius = size.minDimension * 0.12f, center = Offset(size.width * 0.72f, size.height * 0.38f), style = stroke)
                        drawArc(
                            color = tint,
                            startAngle = 225f,
                            sweepAngle = 110f,
                            useCenter = false,
                            topLeft = Offset(size.width * 0.56f, size.height * 0.60f),
                            size = androidx.compose.ui.geometry.Size(size.width * 0.36f, size.height * 0.36f),
                            style = stroke,
                        )
                    }
                },
            )

            // Raised center primary action button (+) matching Option 3 PWA dock
            val fabInteraction = remember { MutableInteractionSource() }
            val fabPressed by fabInteraction.collectIsPressedAsState()
            val fabScale by animateFloatAsState(
                targetValue = if (fabPressed) 0.93f else 1f,
                animationSpec = tween(durationMillis = 140, easing = EaseOutStrong),
                label = "fabScale",
            )
            val fabShape = RoundedCornerShape(17.dp)
            Box(
                modifier = Modifier
                    .offset(y = (-8).dp)
                    .size(50.dp)
                    .graphicsLayer {
                        scaleX = fabScale
                        scaleY = fabScale
                    }
                    .shadow(elevation = 6.dp, shape = fabShape, clip = false)
                    .clip(fabShape)
                    .background(primaryAction)
                    .semantics {
                        contentDescription = "Buat bill baru"
                        selected = currentTab == AppTab.NEW_BILL
                    }
                    .clickable(
                        interactionSource = fabInteraction,
                        indication = null,
                        role = Role.Tab,
                        onClick = { onSelectTab(AppTab.NEW_BILL) },
                    ),
                contentAlignment = Alignment.Center,
            ) {
                Canvas(modifier = Modifier.size(22.dp)) {
                    val strokeWidth = 2.4.dp.toPx()
                    drawLine(
                        color = onPrimary,
                        start = Offset(size.width / 2f, size.height * 0.16f),
                        end = Offset(size.width / 2f, size.height * 0.84f),
                        strokeWidth = strokeWidth,
                        cap = StrokeCap.Round,
                    )
                    drawLine(
                        color = onPrimary,
                        start = Offset(size.width * 0.16f, size.height / 2f),
                        end = Offset(size.width * 0.84f, size.height / 2f),
                        strokeWidth = strokeWidth,
                        cap = StrokeCap.Round,
                    )
                }
            }

            BottomNavTabItem(
                modifier = Modifier.weight(1f),
                label = "Profil",
                selected = currentTab == AppTab.PROFILE,
                activeColor = activeText,
                inactiveColor = inactiveText,
                onClick = { onSelectTab(AppTab.PROFILE) },
                icon = { tint, isSelected ->
                    Canvas(modifier = Modifier.size(21.dp)) {
                        val stroke = Stroke(width = if (isSelected) 2.1.dp.toPx() else 1.75.dp.toPx(), cap = StrokeCap.Round)
                        drawCircle(color = tint, radius = size.minDimension * 0.18f, center = Offset(size.width * 0.50f, size.height * 0.34f), style = stroke)
                        drawArc(
                            color = tint,
                            startAngle = 195f,
                            sweepAngle = 150f,
                            useCenter = false,
                            topLeft = Offset(size.width * 0.16f, size.height * 0.58f),
                            size = androidx.compose.ui.geometry.Size(size.width * 0.68f, size.height * 0.44f),
                            style = stroke,
                        )
                    }
                },
            )
        }
    }
}

@Composable
private fun BottomNavTabItem(
    modifier: Modifier = Modifier,
    label: String,
    selected: Boolean,
    activeColor: Color,
    inactiveColor: Color,
    onClick: () -> Unit,
    icon: @Composable (tint: Color, isSelected: Boolean) -> Unit,
) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.94f else 1f,
        animationSpec = tween(durationMillis = 140, easing = EaseOutStrong),
        label = "tabScale",
    )
    val tint = if (selected) activeColor else inactiveColor

    Column(
        modifier = modifier
            .height(48.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .clip(RoundedCornerShape(14.dp))
            .semantics { this.selected = selected }
            .clickable(
                interactionSource = interaction,
                indication = null,
                role = Role.Tab,
                onClick = onClick,
            ),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        icon(tint, selected)
        Spacer(modifier = Modifier.height(2.dp))
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            color = tint,
        )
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
private fun GroupsTabScreen(
    modifier: Modifier = Modifier,
    groups: List<GroupSummaryDto>,
    errorMessage: String?,
) {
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
    }
}

@Composable
private fun NewBillTabScreen(
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    var captureUri by remember { mutableStateOf<Uri?>(null) }
    var lastReceiptUri by remember { mutableStateOf<Uri?>(null) }

    val takePicture = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        if (success) lastReceiptUri = captureUri
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Buat Tagihan Baru",
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = "Ambil foto struk sebagai acuan sebelum membagikan tautan klaim ke grup.",
                    style = COUITheme.textStyles.bodyM,
                    color = COUITheme.colorScheme.labelSecondary,
                )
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
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Bagikan Tautan Tagihan",
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                )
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
            }
        }
    }
}

@Composable
private fun ProfileTabScreen(
    modifier: Modifier = Modifier,
    session: UserSession,
    onSignOut: () -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = session.displayName,
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                )
                if (!session.email.isNullOrBlank()) {
                    Text(
                        text = session.email,
                        style = COUITheme.textStyles.bodyM,
                        color = COUITheme.colorScheme.labelSecondary,
                    )
                }
            }
        }

        TextButton(
            text = "Keluar (${session.email ?: session.displayName})",
            colors = ButtonDefaults.textButtonColors(),
            onClick = onSignOut,
            modifier = Modifier.fillMaxWidth(),
        )
    }
}
