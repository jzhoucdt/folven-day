package io.dailyos.app

import android.Manifest
import android.app.AlarmManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.core.app.NotificationManagerCompat
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    private var lastBackPressAt = 0L
    private val notificationPermissionCallbacks = mutableListOf<(Boolean) -> Unit>()
    private var notificationRationaleBeforeRequest = false
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted || (notificationRationaleBeforeRequest && !shouldShowNotificationPermissionRationale())) {
            DailyOSStore.prefs(this).edit().putBoolean(NOTIFICATION_PERMISSION_DENIED, !granted).apply()
        }
        val callbacks = notificationPermissionCallbacks.toList()
        notificationPermissionCallbacks.clear()
        callbacks.forEach { it(granted) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(DailyNotificationPlugin::class.java)
        registerPlugin(AndroidUpdateBridge::class.java)
        registerPlugin(HapticsPlugin::class.java)
        registerPlugin(OidcBrowserPlugin::class.java)
        registerPlugin(FileExportPlugin::class.java)
        super.onCreate(savedInstanceState)
        OidcBrowserPlugin.captureIntent(intent)

        if (Build.VERSION.SDK_INT >= 31 && getSystemService(AlarmManager::class.java)?.canScheduleExactAlarms() == false) {
            ReminderSchedule.restore(this)
        }

        val contentView = findViewById<View>(android.R.id.content)
        val initialPaddingLeft = contentView.paddingLeft
        val initialPaddingTop = contentView.paddingTop
        val initialPaddingRight = contentView.paddingRight
        val initialPaddingBottom = contentView.paddingBottom

        ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
            val systemBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(
                initialPaddingLeft + systemBars.left,
                initialPaddingTop + systemBars.top,
                initialPaddingRight + systemBars.right,
                initialPaddingBottom + maxOf(systemBars.bottom, ime.bottom),
            )
            consumeSystemBarInsets(insets)
        }
        ViewCompat.requestApplyInsets(contentView)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView == null) {
                    handleExitBackPress()
                    return
                }

                webView.evaluateJavascript(
                    "(function(){ return typeof window.__dailyosHandleBack === 'function' ? String(Boolean(window.__dailyosHandleBack())) : 'false'; })()",
                ) { result ->
                    runOnUiThread {
                        if (result?.contains("true") == true) {
                            return@runOnUiThread
                        }
                        handleExitBackPress()
                    }
                }
            }
        })

        if (Build.VERSION.SDK_INT >= 33 && !NotificationManagerCompat.from(this).areNotificationsEnabled() &&
            !DailyOSStore.prefs(this).getBoolean(NOTIFICATION_PERMISSION_REQUESTED, false) &&
            !shouldShowNotificationPermissionRationale()
        ) {
            requestRuntimeNotificationPermission()
        }

        checkWebViewVersion()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        OidcBrowserPlugin.captureIntent(intent)
    }

    internal fun notificationPermissionPermanentlyDenied(): Boolean =
        DailyOSStore.prefs(this).getBoolean(NOTIFICATION_PERMISSION_DENIED, false) &&
            !shouldShowNotificationPermissionRationale()

    internal fun requestRuntimeNotificationPermission(onResult: (Boolean) -> Unit = {}) {
        notificationPermissionCallbacks.add(onResult)
        if (notificationPermissionCallbacks.size > 1) return

        notificationRationaleBeforeRequest = shouldShowNotificationPermissionRationale()
        DailyOSStore.prefs(this).edit().putBoolean(NOTIFICATION_PERMISSION_REQUESTED, true).apply()
        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun shouldShowNotificationPermissionRationale(): Boolean =
        shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)

    private fun handleExitBackPress() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastBackPressAt <= 2_000L) {
            moveTaskToBack(true)
            return
        }

        lastBackPressAt = now
        Toast.makeText(this, R.string.press_back_to_exit, Toast.LENGTH_SHORT).show()
    }

    private fun checkWebViewVersion() {
        val webViewPackage = try {
            WebViewCompat.getCurrentWebViewPackage(this)
        } catch (_: Throwable) {
            null
        } ?: return

        val versionName = webViewPackage.versionName
        if (!isWebViewVersionOutdated(versionName)) return
        if (isFinishing || isDestroyed) return

        val packageName = webViewPackage.packageName.ifBlank { DEFAULT_WEBVIEW_PACKAGE }
        AlertDialog.Builder(this)
            .setTitle(R.string.webview_outdated_title)
            .setMessage(getString(R.string.webview_outdated_message, versionName))
            .setPositiveButton(R.string.webview_outdated_update) { _, _ ->
                openWebViewUpdatePage(packageName)
            }
            .setNegativeButton(R.string.webview_outdated_continue, null)
            .setCancelable(true)
            .show()
    }

    private fun openWebViewUpdatePage(packageName: String) {
        val marketIntent = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName"))
        try {
            startActivity(marketIntent)
            return
        } catch (_: Throwable) {
            // Fall back to Play Store web URL when no store client handles market://.
        }
        try {
            val webIntent = Intent(
                Intent.ACTION_VIEW,
                Uri.parse("https://play.google.com/store/apps/details?id=$packageName"),
            )
            startActivity(webIntent)
        } catch (_: Throwable) {
            // Non-fatal if no browser is available on the device.
        }
    }

    internal companion object {
        const val MIN_SUPPORTED_WEBVIEW_MAJOR_VERSION = 80
        private const val DEFAULT_WEBVIEW_PACKAGE = "com.google.android.webview"
        private const val NOTIFICATION_PERMISSION_REQUESTED = "notification_permission_requested"
        private const val NOTIFICATION_PERMISSION_DENIED = "notification_permission_permanently_denied"

        internal fun consumeSystemBarInsets(insets: WindowInsetsCompat): WindowInsetsCompat =
            WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.NONE)
                .setInsetsIgnoringVisibility(WindowInsetsCompat.Type.systemBars(), Insets.NONE)
                .build()

        internal fun parseWebViewMajorVersion(versionName: String?): Int? {
            if (versionName.isNullOrBlank()) return null
            val majorToken = versionName.trim().substringBefore('.')
            if (majorToken.isEmpty() || !majorToken.all { it in '0'..'9' }) return null
            val major = majorToken.toIntOrNull() ?: return null
            return if (major > 0) major else null
        }

        internal fun isWebViewVersionOutdated(
            versionName: String?,
            minMajorVersion: Int = MIN_SUPPORTED_WEBVIEW_MAJOR_VERSION,
        ): Boolean {
            val major = parseWebViewMajorVersion(versionName) ?: return false
            return major < minMajorVersion
        }
    }
}
