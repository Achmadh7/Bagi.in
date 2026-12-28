# Bagi.in Android (Kotlin / Jetpack Compose + COUI 17)

Aplikasi Android native yang mengonsumsi kontrak REST API (`docs/openapi.json`) yang sama dengan Web PWA (`apps/web`).

## Fitur yang Sudah Terpasang
- Tema **ColorOS 17 (`io.github.suqi8.coui.kmp:coui-ui:2.3.0`)** dari `https://github.com/suqi8/coui` (light & dark otomatis).
- **Login dengan Google** via Android **Credential Manager** (`androidx.credentials` + `googleid`) → Supabase Auth `grant_type=id_token`.
- Sesi terenkripsi via **Android Keystore AES-256-GCM** (`SecurePrefs.kt`, tanpa `EncryptedSharedPreferences` deprecated).
- **Notifikasi pop-up FCM tanpa delay**: channel `bagiin_urgent` (`IMPORTANCE_HIGH`, suara, getar, `VISIBILITY_PUBLIC`), `FcmMessagingService` (`PRIORITY_MAX`), registrasi token otomatis ke `POST /me/device-tokens` dan unregister saat logout.
- Kamera `FileProvider` foto struk, `ImageCompressor`, `SplitPreviewCalculator` (`Largest Remainder`), dan Share Intent WhatsApp.

## Konfigurasi Wajib Sebelum Rilis
1. Isi `API_BASE_URL`, `WEB_APP_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, dan **`GOOGLE_WEB_CLIENT_ID`** (OAuth 2.0 Web Client ID dari Google Cloud Console yang juga aktif di Supabase Auth → Providers → Google) di `app/build.gradle.kts`.
2. Daftarkan **SHA-1** debug/release APK di Google Cloud Console (OAuth Android client dengan package `com.bagiin`) dan di Firebase Console.
3. Letakkan file **`google-services.json`** di `apps/android/app/google-services.json` (plugin `com.google.gms.google-services` otomatis aktif jika file tersebut ada; build lokal tetap jalan tanpa file ini).
4. Set `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, dan `FCM_PRIVATE_KEY` (dari Service Account JSON Firebase) pada env `apps/api` di Vercel.
