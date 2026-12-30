package com.desktodo.desktop

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

object ReminderAlarmScheduler {
    const val ACTION_FIRE_REMINDER = "com.desktodo.desktop.ACTION_FIRE_REMINDER"
    const val EXTRA_REMINDER_JSON = "extra_reminder_json"
    private const val MAX_ALARMS = 32

    fun canScheduleExactAlarms(context: Context): Boolean {
        val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            am.canScheduleExactAlarms()
        } else {
            true
        }
    }

    @Synchronized
    fun syncSchedule(context: Context, reminders: List<NativeReminderItem>) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return

        // Cancel previously registered alarms
        val oldCodes = ReminderStore.loadAlarmCodes(appCtx)
        for (code in oldCodes) {
            cancelAlarmByCode(appCtx, am, code)
        }

        val now = System.currentTimeMillis()
        val future = reminders
            .filter { it.triggerAtMs > now + 1_000L }
            .sortedBy { it.triggerAtMs }
            .take(MAX_ALARMS)

        ReminderStore.saveScheduledReminders(appCtx, future)

        val newCodes = LinkedHashSet<Int>()
        for (item in future) {
            val code = scheduleSingleAlarm(appCtx, am, item)
            if (code != null) {
                newCodes.add(code)
            }
        }
        ReminderStore.saveAlarmCodes(appCtx, newCodes)
    }

    @Synchronized
    fun scheduleOneShotSnooze(context: Context, item: NativeReminderItem, minutes: Int) {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return

        val clampedMins = minutes.coerceIn(1, 120)
        val triggerAt = System.currentTimeMillis() + clampedMins * 60_000L
        val snoozed = item.copy(
            triggerAtMs = triggerAt,
            isSnooze = true,
            snoozeCount = item.snoozeCount + 1,
            isTest = false,
        )

        val stored = ReminderStore.loadScheduledReminders(appCtx)
        stored.removeAll { it.taskId == item.taskId && it.isSnooze }
        stored.add(snoozed)
        ReminderStore.saveScheduledReminders(appCtx, stored)

        val code = scheduleSingleAlarm(appCtx, am, snoozed)
        if (code != null) {
            val codes = ReminderStore.loadAlarmCodes(appCtx).toMutableSet()
            codes.add(code)
            ReminderStore.saveAlarmCodes(appCtx, codes)
        }
        if (ReminderGuardService.isRunning) {
            ReminderGuardService.startOrUpdate(appCtx, ReminderGuardService.formatNextSummary(stored))
        }
    }

    @Synchronized
    fun scheduleOneShotTest(context: Context, item: NativeReminderItem, delayMs: Long): Boolean {
        val appCtx = context.applicationContext
        val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return false
        val now = System.currentTimeMillis()
        val triggerAt = if (item.triggerAtMs > now + 200L) {
            item.triggerAtMs
        } else {
            now + delayMs.coerceIn(500L, 60_000L)
        }
        val testItem = item.copy(
            triggerAtMs = triggerAt,
            isTest = true,
        )
        return scheduleSingleAlarm(appCtx, am, testItem) != null
    }

    @Synchronized
    fun rescheduleAllFromStore(context: Context) {
        val stored = ReminderStore.loadScheduledReminders(context)
        syncSchedule(context, stored)
    }

    private fun scheduleSingleAlarm(
        context: Context,
        am: AlarmManager,
        item: NativeReminderItem,
    ): Int? {
        val reqCode = ReminderStore.hashStableId("${item.taskId}:${item.triggerAtMs}")
        val fireIntent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_FIRE_REMINDER
            putExtra(EXTRA_REMINDER_JSON, item.toJson().toString())
        }
        val operation = PendingIntent.getBroadcast(
            context,
            reqCode,
            fireIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return try {
            // setAlarmClock has the highest reliability on Android & OEM ROMs (bypasses Doze)
            val showIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            val showPi = PendingIntent.getActivity(
                context,
                reqCode,
                showIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val clockInfo = AlarmManager.AlarmClockInfo(item.triggerAtMs, showPi)
            am.setAlarmClock(clockInfo, operation)
            reqCode
        } catch (_: SecurityException) {
            scheduleFallbackAlarm(am, item.triggerAtMs, operation, reqCode)
        } catch (_: Throwable) {
            scheduleFallbackAlarm(am, item.triggerAtMs, operation, reqCode)
        }
    }

    private fun scheduleFallbackAlarm(
        am: AlarmManager,
        triggerAtMs: Long,
        operation: PendingIntent,
        reqCode: Int,
    ): Int? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operation)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operation)
            }
            reqCode
        } catch (_: Throwable) {
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, operation)
                reqCode
            } catch (_: Throwable) {
                null
            }
        }
    }

    private fun cancelAlarmByCode(context: Context, am: AlarmManager, reqCode: Int) {
        val intent = Intent(context, ReminderAlarmReceiver::class.java).apply {
            action = ACTION_FIRE_REMINDER
        }
        val pi = PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
        )
        if (pi != null) {
            am.cancel(pi)
            pi.cancel()
        }
    }
}
