package io.dailyos.app

import android.content.Intent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.lang.ref.WeakReference
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets

data class OidcCallbackPayload(
    val code: String? = null,
    val error: String? = null,
    val state: String? = null,
) {
    fun toJSObject(): JSObject = JSObject().apply {
        code?.let { put("code", it) }
        error?.let { put("error", it) }
        state?.let { put("state", it) }
    }
}

@CapacitorPlugin(name = "OidcBrowser")
class OidcBrowserPlugin : Plugin() {
    override fun load() {
        synchronized(lock) {
            activePlugin = WeakReference(this)
        }
    }

    @PluginMethod
    fun startAuth(call: PluginCall) {
        val rawUrl = call.getString("url")
        if (!isValidAuthUrl(rawUrl)) {
            call.reject("Invalid authentication URL")
            return
        }

        val currentActivity = activity
        if (currentActivity == null) {
            call.reject("Authentication browser activity is unavailable")
            return
        }

        val uri = URI(rawUrl)
        synchronized(lock) {
            pendingCallback = null
            authInFlight = true
        }

        currentActivity.runOnUiThread {
            val launched = launchCustomTab(uri)
            if (!launched) {
                synchronized(lock) { authInFlight = false }
                call.reject("Unable to launch authentication browser")
            } else {
                call.resolve(JSObject().put("launched", true))
            }
        }
    }

    @PluginMethod
    fun consumePendingCallback(call: PluginCall) {
        val callback = synchronized(lock) {
            pendingCallback.also { pendingCallback = null }
        }
        val result = JSObject().put("pending", callback != null)
        callback?.let {
            it.code?.let { value -> result.put("code", value) }
            it.error?.let { value -> result.put("error", value) }
            it.state?.let { value -> result.put("state", value) }
        }
        call.resolve(result)
    }

    @PluginMethod
    fun cancelAuth(call: PluginCall) {
        synchronized(lock) {
            authInFlight = false
            pendingCallback = null
        }
        call.resolve(JSObject())
    }

    override fun handleOnResume() {
        val shouldNotify = synchronized(lock) {
            if (authInFlight && pendingCallback == null) {
                authInFlight = false
                true
            } else {
                false
            }
        }
        if (shouldNotify) notifyListeners("browserResumed", JSObject())
    }

    private fun launchCustomTab(uri: URI): Boolean {
        val activity = activity ?: return false
        val androidUri = android.net.Uri.parse(uri.toString())
        val packageName = try {
            CustomTabsClient.getPackageName(activity, null)
        } catch (_: Throwable) {
            null
        }

        if (packageName != null) {
            try {
                val intent = CustomTabsIntent.Builder().setShowTitle(true).build()
                intent.intent.setPackage(packageName)
                intent.launchUrl(activity, androidUri)
                return true
            } catch (_: Throwable) {
                // Try the platform-selected Custom Tabs handler below.
            }
        }

        try {
            CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(activity, androidUri)
            return true
        } catch (_: Throwable) {
            // Try a regular browser intent as the final fallback.
        }

        return try {
            val intent = Intent(Intent.ACTION_VIEW, androidUri).addCategory(Intent.CATEGORY_BROWSABLE)
            activity.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    companion object {
        private val lock = Any()
        private var pendingCallback: OidcCallbackPayload? = null
        private var activePlugin: WeakReference<OidcBrowserPlugin>? = null
        private var authInFlight = false

        fun isValidAuthUrl(rawUrl: String?): Boolean {
            if (rawUrl.isNullOrBlank() || rawUrl.any { it <= '\u001f' || it == '\u007f' }) return false
            return try {
                val uri = URI(rawUrl)
                val scheme = uri.scheme ?: return false
                val host = uri.host ?: return false
                if (host.isBlank() || uri.userInfo != null) return false

                when {
                    scheme.equals("https", ignoreCase = true) -> true
                    scheme.equals("http", ignoreCase = true) -> host.lowercase() in LOCAL_DEV_HOSTS
                    else -> false
                }
            } catch (_: Exception) {
                false
            }
        }

        fun parseCallbackUri(rawUri: String?): OidcCallbackPayload? {
            if (rawUri.isNullOrBlank() || rawUri.any { it <= '\u001f' || it == '\u007f' }) return null
            val uri = try {
                URI(rawUri)
            } catch (_: Exception) {
                return null
            }
            if (uri.scheme != "folvenday" || uri.host != "oidc" || uri.path != "/callback" ||
                uri.userInfo != null || uri.port != -1
            ) return null

            val params = try {
                uri.rawQuery.orEmpty().split('&').filter { it.isNotEmpty() }.associate { component ->
                    val separator = component.indexOf('=')
                    val rawKey = if (separator < 0) component else component.substring(0, separator)
                    val rawValue = if (separator < 0) "" else component.substring(separator + 1)
                    URLDecoder.decode(rawKey, StandardCharsets.UTF_8.name()) to
                        URLDecoder.decode(rawValue, StandardCharsets.UTF_8.name())
                }
            } catch (_: Exception) {
                return null
            }
            val code = params["oidc_code"]
            val error = params["oidc_error"]
            val state = params["desktop_state"]
            if (code == null && error == null && state == null) return null
            return OidcCallbackPayload(code = code, error = error, state = state)
        }

        fun captureIntent(intent: Intent?): Boolean {
            if (intent == null || (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 ||
                intent.action != Intent.ACTION_VIEW
            ) return false
            val callback = parseCallbackUri(intent.dataString) ?: return false
            val plugin = synchronized(lock) {
                pendingCallback = callback
                authInFlight = false
                activePlugin?.get()
            }
            intent.data = null
            plugin?.notifyListeners("oidcCallback", callback.toJSObject())
            return true
        }

        private val LOCAL_DEV_HOSTS = setOf("10.0.2.2", "127.0.0.1", "localhost", "::1", "[::1]")
    }
}
