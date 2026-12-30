package com.desktodo.desktop

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.PowerManager
import android.provider.Settings
import org.json.JSONObject

class ReminderAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ReminderAlarmScheduler.ACTION_FIRE_REMINDER) return
        val raw = intent.getStringExtra(ReminderAlarmScheduler.EXTRA_REMINDER_JSON) ?: return
        val item = try {
            NativeReminderItem.fromJson(JSONObject(raw))
        } catch (_: Exception) {
            null
        } ?: return

        val appCtx = context.applicationContext
        if (!item.isTest && ReminderStore.hasPendingAction(appCtx, item.taskId, "complete")) {
            return
        }

        val fireKey = "${item.taskId}:${item.triggerAtMs}"
        if (!ReminderStore.claimFireSlot(appCtx, fireKey)) {
            return
        }

        ReminderStore.recordDiag(
            appCtx,
            "alarm_recv test=${item.isTest} overlay=${Settings.canDrawOverlays(appCtx)} guard=${ReminderGuardService.isRunning}",
        )

        val pm = appCtx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val wakeLock = try {
            pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DeskTodo:ReminderOverlayWake")?.apply {
                setReferenceCounted(false)
                acquire(5_000L)
            }
        } catch (_: Throwable) {
            null
        }

        try {
            val config = ReminderStore.loadConfig(appCtx)
            if (Settings.canDrawOverlays(appCtx)) {
                val shown = ReminderOverlayController.showReminder(appCtx, item)
                if (shown) {
                    return
                }
            }
            ReminderNotificationFallback.showFallbackNotification(appCtx, item, config)
        } finally {
            try {
                if (wakeLock?.isHeld == true) {
                    wakeLock.release()
                }
            } catch (_: Throwable) {
                // ignore
            }
        }
    }
}
