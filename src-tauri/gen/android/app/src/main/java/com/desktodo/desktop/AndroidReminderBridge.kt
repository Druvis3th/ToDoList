package com.desktodo.desktop

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.lang.ref.WeakReference

class AndroidReminderBridge(
    private val activity: Activity,
    webView: WebView,
) {
    companion object {
        @Volatile
        private var webViewRef: WeakReference<WebView>? = null
        private val mainHandler = Handler(Looper.getMainLooper())

        fun attachWebView(webView: WebView) {
            webViewRef = WeakReference(webView)
        }

        fun detachWebView(webView: WebView?) {
            val current = webViewRef?.get()
            if (current == null || current === webView) {
                webViewRef = null
            }
        }

        fun notifyWebViewPendingActions() {
            dispatchEvent("desktodo-native-action")
        }

        fun notifyWebViewResume() {
            dispatchEvent("desktodo-native-resume")
        }

        private fun dispatchEvent(eventName: String) {
            val wv = webViewRef?.get() ?: return
            mainHandler.post {
                try {
                    wv.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('$eventName'));",
                        null,
                    )
                } catch (_: Throwable) {
                    // WebView might be destroyed or detached
                }
            }
        }
    }

    init {
        attachWebView(webView)
    }

    @JavascriptInterface
    fun isAvailable(): Boolean = true

    @JavascriptInterface
    fun canDrawOverlays(): Boolean = Settings.canDrawOverlays(activity)

    @JavascriptInterface
    fun requestOverlayPermission(): Boolean {
        return try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:${activity.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Throwable) {
            try {
                val fallback = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(fallback)
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    @JavascriptInterface
    fun isIgnoringBatteryOptimizations(): Boolean {
        val pm = activity.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isIgnoringBatteryOptimizations(activity.packageName)
    }

    @SuppressLint("BatteryLife")
    @JavascriptInterface
    fun requestIgnoreBatteryOptimizations(): Boolean {
        return try {
            val intent = Intent(
                Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:${activity.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Throwable) {
            openAppDetailsSettings()
        }
    }

    @JavascriptInterface
    fun isGuardServiceRunning(): Boolean = ReminderGuardService.isRunning

    @JavascriptInterface
    fun openOppoAutoStartSettings(): Boolean {
        val candidates = listOf(
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            ComponentName("com.oplus.safecenter", "com.oplus.safecenter.permission.startup.StartupAppListActivity"),
            ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.floatwindow.FloatWindowListActivity"),
        )
        for (cn in candidates) {
            try {
                val intent = Intent().apply {
                    component = cn
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
                return true
            } catch (_: Throwable) {
                // try next OEM activity
            }
        }
        return openAppDetailsSettings()
    }

    @JavascriptInterface
    fun openAppDetailsSettings(): Boolean {
        return try {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${activity.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun getLastOverlayError(): String = ReminderOverlayController.lastError

    @JavascriptInterface
    fun getDiagnosticLog(): String = ReminderStore.getDiagLog(activity)

    @JavascriptInterface
    fun canScheduleExactAlarms(): Boolean {
        return ReminderAlarmScheduler.canScheduleExactAlarms(activity)
    }

    @JavascriptInterface
    fun requestExactAlarmPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        return try {
            val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                data = Uri.parse("package:${activity.packageName}")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            true
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun syncOverlayState(configJson: String, remindersJson: String) {
        ReminderStore.saveConfig(activity, configJson)
        val reminders = ReminderStore.parseRemindersJson(remindersJson)
        ReminderAlarmScheduler.syncSchedule(activity, reminders)

        // Start foreground guard while app is in foreground so ColorOS/MIUI won't freeze us in background
        if (reminders.isNotEmpty() && Settings.canDrawOverlays(activity)) {
            ReminderGuardService.startOrUpdate(
                activity.applicationContext,
                ReminderGuardService.formatNextSummary(reminders),
            )
        } else if (
            reminders.isEmpty() &&
            ReminderGuardService.isRunning &&
            !ReminderGuardService.hasActiveTest()
        ) {
            ReminderGuardService.stop(activity.applicationContext)
        }
    }

    @JavascriptInterface
    fun showOverlayNow(itemJson: String): Boolean {
        val item = try {
            NativeReminderItem.fromJson(JSONObject(itemJson))
        } catch (_: Exception) {
            null
        } ?: return false
        return ReminderOverlayController.showReminder(activity.applicationContext, item)
    }

    @JavascriptInterface
    fun scheduleTestOverlay(delayMs: Long, itemJson: String): Boolean {
        if (!Settings.canDrawOverlays(activity)) return false
        val rawItem = try {
            NativeReminderItem.fromJson(JSONObject(itemJson))
        } catch (_: Exception) {
            null
        } ?: return false
        val clampedDelay = delayMs.coerceIn(0L, 60_000L)
        if (clampedDelay == 0L) {
            return ReminderOverlayController.showReminder(activity.applicationContext, rawItem)
        }

        val triggerAt = System.currentTimeMillis() + clampedDelay
        val testItem = rawItem.copy(triggerAtMs = triggerAt, isTest = true)

        // Dual path with shared claimFireSlot deduplication:
        // 1) Start foreground guard service NOW (while in foreground!) and arm exact delay inside guard
        // 2) Also schedule AlarmManager.setAlarmClock as backup
        val guardOk = ReminderGuardService.scheduleTestInGuard(activity.applicationContext, clampedDelay, testItem)
        val alarmOk = ReminderAlarmScheduler.scheduleOneShotTest(activity.applicationContext, testItem, clampedDelay)
        ReminderStore.recordDiag(activity, "test_armed delay=${clampedDelay}ms guard=$guardOk alarm=$alarmOk")
        return guardOk || alarmOk
    }

    @JavascriptInterface
    fun dismissOverlayForTask(taskId: String) {
        if (taskId.isNotBlank()) {
            ReminderOverlayController.dismissTask(taskId)
        }
    }

    @JavascriptInterface
    fun drainPendingActions(): String {
        return ReminderStore.drainPendingActionsJson(activity)
    }
}
