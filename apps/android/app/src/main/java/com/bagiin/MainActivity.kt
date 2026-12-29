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
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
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
                    onDeleteAllData = {
                        val active = session ?: return@ProfileTabScreen null
                        val result = api.deleteMyData(active.accessToken)
                        groups = runCatching { api.listGroups(active.accessToken) }.getOrDefault(emptyList())
                        result
                    },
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
    val isDark = isSystemInDarkTheme()
    val primaryAction = if (isDark) Color(0xFF1A8CFF) else Color(0xFF0062CC)
    val onPrimary = if (isDark) Color.Black else Color.White

    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp, vertical = 20.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentAlignment = Alignment.Center,
        ) {
            OpeningWalletGateHero(isDark = isDark)
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(primaryAction),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "B",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = onPrimary,
                        )
                    }
                    Text(
                        text = "Bagi.in",
                        style = COUITheme.textStyles.bodyM,
                        fontWeight = FontWeight.Bold,
                        color = primaryAction,
                    )
                }

                Text(
                    text = "Bagi tagihan tanpa selisih",
                    style = COUITheme.textStyles.headlineS,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "Masuk dengan Google untuk membuat grup, foto struk, dan pantau pembayaran.",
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
private fun OpeningWalletGateHero(isDark: Boolean) {
    val transition = rememberInfiniteTransition(label = "walletGate")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 5200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "gateCycle",
    )

    val doorFraction = when {
        progress < 0.16f -> 0f
        progress < 0.45f -> EaseOutStrong.transform((progress - 0.16f) / 0.29f)
        progress < 0.74f -> 1f
        else -> 1f - EaseOutStrong.transform((progress - 0.74f) / 0.26f)
    }

    val primaryAction = if (isDark) Color(0xFF1A8CFF) else Color(0xFF0062CC)
    val onPrimary = if (isDark) Color.Black else Color.White
    val cardColor = if (isDark) Color(0xFF1C1C1E) else Color.White
    val borderColor = if (isDark) Color.White.copy(alpha = 0.16f) else Color.Black.copy(alpha = 0.12f)
    val rippleColor = if (isDark) Color(0xFF5C9DFF) else Color(0xFF0080FF)
    val successColor = if (isDark) Color(0xFF5CD669) else Color(0xFF007A0E)
    val cameraDist = 12f * LocalDensity.current.density

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(260.dp),
        contentAlignment = Alignment.Center,
    ) {
        // 4 concentric ripple rings behind the opening gate
        for (i in 0 until 4) {
            val phase = (progress + i * 0.25f) % 1f
            val ringScale = 0.9f + EaseOutStrong.transform(phase) * 1.9f
            val ringAlpha = (1f - phase) * 0.52f
            Box(
                modifier = Modifier
                    .size(112.dp)
                    .graphicsLayer {
                        scaleX = ringScale
                        scaleY = ringScale
                        alpha = ringAlpha
                    }
                    .border(
                        width = 1.5.dp,
                        color = rippleColor,
                        shape = RoundedCornerShape(999.dp),
                    ),
            )
        }

        // Center brand core + two hinged doors
        Box(
            modifier = Modifier.size(width = 152.dp, height = 120.dp),
            contentAlignment = Alignment.Center,
        ) {
            val coreScale = 0.92f + doorFraction * 0.14f
            val coreAlpha = 0.72f + doorFraction * 0.28f
            Box(
                modifier = Modifier
                    .size(68.dp)
                    .graphicsLayer {
                        scaleX = coreScale
                        scaleY = coreScale
                        alpha = coreAlpha
                    }
                    .shadow(elevation = 10.dp, shape = RoundedCornerShape(20.dp))
                    .clip(RoundedCornerShape(20.dp))
                    .background(primaryAction),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "B",
                    fontSize = 30.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = onPrimary,
                )
            }

            Row(modifier = Modifier.fillMaxSize()) {
                val leftShape = RoundedCornerShape(
                    topStart = 18.dp,
                    bottomStart = 18.dp,
                    topEnd = 6.dp,
                    bottomEnd = 6.dp,
                )
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxSize()
                        .graphicsLayer {
                            rotationY = -122f * doorFraction
                            transformOrigin = TransformOrigin(0f, 0.5f)
                            cameraDistance = cameraDist
                        }
                        .shadow(elevation = 6.dp, shape = leftShape)
                        .clip(leftShape)
                        .background(cardColor)
                        .border(1.dp, borderColor, leftShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "Rp",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = primaryAction,
                    )
                }

                val rightShape = RoundedCornerShape(
                    topStart = 6.dp,
                    bottomStart = 6.dp,
                    topEnd = 18.dp,
                    bottomEnd = 18.dp,
                )
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxSize()
                        .graphicsLayer {
                            rotationY = 122f * doorFraction
                            transformOrigin = TransformOrigin(1f, 0.5f)
                            cameraDistance = cameraDist
                        }
                        .shadow(elevation = 6.dp, shape = rightShape)
                        .clip(rightShape)
                        .background(cardColor)
                        .border(1.dp, borderColor, rightShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = "✓",
                        fontSize = 18.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = successColor,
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
    val scope = rememberCoroutineScope()
    var captureUri by remember { mutableStateOf<Uri?>(null) }
    var lastReceiptUri by remember { mutableStateOf<Uri?>(null) }
    var scanning by remember { mutableStateOf(false) }
    var scanError by remember { mutableStateOf<String?>(null) }
    var scanResult by remember { mutableStateOf<com.bagiin.data.ScannedReceiptResult?>(null) }

    val takePicture = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture(),
    ) { success ->
        if (success) {
            lastReceiptUri = captureUri
            scanResult = null
            scanError = null
        }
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
                    text = "Ambil foto struk lalu pindai teks otomatis (on-device gratis) sebelum membagikan tautan klaim ke grup.",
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
                    TextButton(
                        text = if (scanning) "Memindai struk..." else "Scan Struk (OCR)",
                        enabled = !scanning,
                        colors = ButtonDefaults.textButtonColors(),
                        onClick = {
                            val targetUri = lastReceiptUri ?: return@TextButton
                            scanning = true
                            scanError = null
                            scope.launch {
                                runCatching { com.bagiin.data.ReceiptScanner.scanReceiptUri(context, targetUri) }
                                    .onSuccess { scanResult = it }
                                    .onFailure { scanError = it.message ?: "Gagal memindai struk." }
                                scanning = false
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (scanError != null) {
                    Text(
                        text = scanError!!,
                        style = COUITheme.textStyles.bodyS,
                        color = COUITheme.colorScheme.error,
                    )
                }
            }
        }

        scanResult?.let { result ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "Hasil Scan (${result.items.size} item)",
                        style = COUITheme.textStyles.headlineXS,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        text = "Periksa kembali angka hasil pindai sebelum disimpan.",
                        style = COUITheme.textStyles.bodyS,
                        color = COUITheme.colorScheme.labelSecondary,
                    )
                    if (result.items.isEmpty()) {
                        Text(
                            text = "Item belum terbaca jelas. Coba foto lebih terang dan dekat.",
                            style = COUITheme.textStyles.bodyM,
                            color = COUITheme.colorScheme.labelSecondary,
                        )
                    } else {
                        result.items.forEach { item ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = "${item.quantity}x ${item.name}",
                                    style = COUITheme.textStyles.bodyM,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = SplitPreviewCalculator.formatRupiah(
                                        BigInteger.valueOf(item.unitPriceMinor),
                                    ),
                                    style = COUITheme.textStyles.bodyM,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                    result.discountMinor?.let { disc ->
                        Text(
                            text = "Diskon: ${SplitPreviewCalculator.formatRupiah(BigInteger.valueOf(disc))}",
                            style = COUITheme.textStyles.bodyS,
                            color = COUITheme.colorScheme.labelSecondary,
                        )
                    }
                    result.servicePercent?.let { svc ->
                        Text(
                            text = "Service: $svc%",
                            style = COUITheme.textStyles.bodyS,
                            color = COUITheme.colorScheme.labelSecondary,
                        )
                    }
                    result.taxPercent?.let { tax ->
                        Text(
                            text = "Pajak/PB1: $tax%",
                            style = COUITheme.textStyles.bodyS,
                            color = COUITheme.colorScheme.labelSecondary,
                        )
                    }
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
    onDeleteAllData: suspend () -> com.bagiin.data.DeleteMyDataResultDto?,
    onSignOut: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var confirmingDelete by remember { mutableStateOf(false) }
    var deletingData by remember { mutableStateOf(false) }
    var feedback by remember { mutableStateOf<String?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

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

        if (errorMsg != null) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = errorMsg!!,
                    style = COUITheme.textStyles.bodyS,
                    color = COUITheme.colorScheme.error,
                )
            }
        }

        if (feedback != null) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = feedback!!,
                    style = COUITheme.textStyles.bodyS,
                    color = COUITheme.colorScheme.labelSecondary,
                )
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Sesi Akun",
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                )
                TextButton(
                    text = "Keluar dari Akun",
                    colors = ButtonDefaults.textButtonColors(),
                    onClick = onSignOut,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }

        Card(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Hapus Semua Data",
                    style = COUITheme.textStyles.headlineXS,
                    fontWeight = FontWeight.SemiBold,
                    color = COUITheme.colorScheme.error,
                )
                Text(
                    text = "Menghapus rekening/QRIS, token notifikasi, draf, dan grup pribadi tanpa anggota lain. Grup bersama tetap dijaga agar perhitungan teman tidak rusak.",
                    style = COUITheme.textStyles.bodyS,
                    color = COUITheme.colorScheme.labelSecondary,
                )
                if (confirmingDelete) {
                    TextButton(
                        text = if (deletingData) "Menghapus..." else "Ya, Hapus Semua Data",
                        enabled = !deletingData,
                        colors = ButtonDefaults.textButtonColorsPrimary(),
                        onClick = {
                            deletingData = true
                            errorMsg = null
                            feedback = null
                            scope.launch {
                                runCatching { onDeleteAllData() }
                                    .onSuccess { res ->
                                        confirmingDelete = false
                                        if (res != null) {
                                            val kept = if (res.keptSharedGroups > 0) {
                                                " ${res.keptSharedGroups} grup bersama dipertahankan."
                                            } else {
                                                ""
                                            }
                                            feedback = "Data dihapus (${res.deletedSoloGroups} grup pribadi, ${res.deletedSoloBills + res.deletedDraftBills} tagihan/draf, ${res.deletedPaymentMethods} rekening/QRIS, ${res.deletedDeviceTokens} token).$kept"
                                        }
                                    }
                                    .onFailure { errorMsg = it.message ?: "Gagal menghapus data." }
                                deletingData = false
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    TextButton(
                        text = "Batal",
                        enabled = !deletingData,
                        colors = ButtonDefaults.textButtonColors(),
                        onClick = { confirmingDelete = false },
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    TextButton(
                        text = "Hapus Semua Data",
                        colors = ButtonDefaults.textButtonColors(),
                        onClick = { confirmingDelete = true },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}
