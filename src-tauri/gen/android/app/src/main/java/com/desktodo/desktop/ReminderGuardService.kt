package com.desktodo.desktop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Lightweight foreground guard service started while the app is in foreground.
 * Keeps the process at FOREGROUND_SERVICE importance so aggressive OEM ROMs
 * (OPPO ColorOS / MIUI / OriginOS) do not freeze the process or block
 * TYPE_APPLICATION_OVERLAY when the user switches to launcher or other apps.
 */
class ReminderGuardService : Service() {
    companion object {
        const val CHANNEL_GUARD = "desktodo_guard_channel"
        const val NOTIFICATION_ID = 42010
        const val ACTION_START_OR_UPDATE = "com.desktodo.desktop.GUARD_START_OR_UPDATE"
        const val ACTION_SCHEDULE_TEST = "com.desktodo.desktop.GUARD_SCHEDULE_TEST"
        const val ACTION_STOP = "com.desktodo.desktop.GUARD_STOP"
        const val EXTRA_NEXT_SUMMARY = "extra_next_summary"
        const val EXTRA_TEST_DELAY_MS = "extra_test_delay_ms"
        const val EXTRA_TEST_ITEM_JSON = "extra_test_item_json"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        private var testArmedUntilMs: Long = 0L

        fun hasActiveTest(): Boolean = System.currentTimeMillis() < testArmedUntilMs

        fun startOrUpdate(context: Context, nextSummary: String): Boolean {
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, ReminderGuardService::class.java).apply {
                action = ACTION_START_OR_UPDATE
                putExtra(EXTRA_NEXT_SUMMARY, nextSummary)
            }
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ContextCompat.startForegroundService(appCtx, intent)
                } else {
                    appCtx.startService(intent)
                }
                true
            } catch (t: Throwable) {
                ReminderStore.recordDiag(appCtx, "guard_start_err: ${t.javaClass.simpleName}: ${t.message}")
                false
            }
        }

        fun scheduleTestInGuard(context: Context, delayMs: Long, item: NativeReminderItem): Boolean {
            val appCtx = context.applicationContext
            val clamped = delayMs.coerceIn(500L, 60_000L)
            // Arm protection BEFORE dispatching intent so concurrent syncOverlayState cannot stop us
            testArmedUntilMs = System.currentTimeMillis() + clamped + 10_000L
            val intent = Intent(appCtx, ReminderGuardService::class.java).apply {
                action = ACTION_SCHEDULE_TEST
                putExtra(EXTRA_TEST_DELAY_MS, clamped)
                putExtra(EXTRA_TEST_ITEM_JSON, item.toJson().toString())
            }
            return try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ContextCompat.startForegroundService(appCtx, intent)
                } else {
                    appCtx.startService(intent)
                }
                true
            } catch (t: Throwable) {
                ReminderStore.recordDiag(appCtx, "guard_test_err: ${t.javaClass.simpleName}: ${t.message}")
                false
            }
        }

        fun stop(context: Context) {
            if (!isRunning || hasActiveTest()) return
            val appCtx = context.applicationContext
            val intent = Intent(appCtx, ReminderGuardService::class.java).apply {
                action = ACTION_STOP
            }
            try {
                appCtx.startService(intent)
            } catch (_: Throwable) {
                // ignore
            }
        }

        fun formatNextSummary(reminders: List<NativeReminderItem>): String {
            val now = System.currentTimeMillis()
            val next = reminders.filter { it.triggerAtMs > now }.minByOrNull { it.triggerAtMs }
                ?: return "正在守护定时悬浮提醒（点击打开清单）"
            val timeStr = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(next.triggerAtMs))
            return "下次提醒 $timeStr · ${next.title}"
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var foregroundActive = false
    private var pendingTestRunnable: Runnable? = null
    private var pendingNextRunnable: Runnable? = null

    override fun onCreate() {
        super.onCreate()
        isRunning = true
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == ACTION_STOP) {
            if (hasActiveTest() || pendingTestRunnable != null) {
                ReminderStore.recordDiag(this, "guard_stop_skipped_active_test")
                val reminders = ReminderStore.loadScheduledReminders(this)
                promoteToForeground(formatNextSummary(reminders))
                return START_STICKY
            }
            cancelPendingTest()
            cancelPendingNext()
            if (foregroundActive) {
                try {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } catch (_: Throwable) {
                    // ignore
                }
                foregroundActive = false
            }
            stopSelf()
            return START_NOT_STICKY
        }

        val reminders = ReminderStore.loadScheduledReminders(this)
        val summary = intent?.getStringExtra(EXTRA_NEXT_SUMMARY)
            ?: formatNextSummary(reminders)
        promoteToForeground(summary)
        scheduleNextReminderInGuard(reminders)

        if (action == ACTION_SCHEDULE_TEST) {
            val delayMs = intent.getLongExtra(EXTRA_TEST_DELAY_MS, 3000L).coerceIn(500L, 60_000L)
            val raw = intent.getStringExtra(EXTRA_TEST_ITEM_JSON)
            val item = raw?.let {
                try {
                    NativeReminderItem.fromJson(JSONObject(it))
                } catch (_: Exception) {
                    null
                }
            }
            if (item != null) {
                cancelPendingTest()
                testArmedUntilMs = System.currentTimeMillis() + delayMs + 10_000L
                val fireKey = "${item.taskId}:${item.triggerAtMs}"
                ReminderStore.recordDiag(this, "guard_test_armed delay=${delayMs}ms")
                val r = Runnable {
                    pendingTestRunnable = null
                    testArmedUntilMs = 0L
                    if (!ReminderStore.claimFireSlot(this, fireKey)) return@Runnable
                    ReminderStore.recordDiag(this, "guard_test_fire")
                    val shown = ReminderOverlayController.showReminder(applicationContext, item)
                    ReminderStore.recordDiag(
                        this,
                        "guard_test_done shown=$shown err=${ReminderOverlayController.lastError}",
                    )
                }
                pendingTestRunnable = r
                mainHandler.postDelayed(r, delayMs)
            }
        }

        return START_STICKY
    }

    override fun onDestroy() {
        cancelPendingTest()
        cancelPendingNext()
        isRunning = false
        foregroundActive = false
        super.onDestroy()
    }

    private fun cancelPendingTest() {
        pendingTestRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingTestRunnable = null
    }

    private fun cancelPendingNext() {
        pendingNextRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingNextRunnable = null
    }

    private fun scheduleNextReminderInGuard(reminders: List<NativeReminderItem>) {
        cancelPendingNext()
        val now = System.currentTimeMillis()
        val next = reminders.filter { it.triggerAtMs > now + 500L }.minByOrNull { it.triggerAtMs }
            ?: return
        val delay = (next.triggerAtMs - now).coerceAtMost(24L * 60L * 60L * 1000L)
        val r = Runnable {
            pendingNextRunnable = null
            val currentList = ReminderStore.loadScheduledReminders(this)
            val fresh = currentList.firstOrNull {
                it.taskId == next.taskId && it.triggerAtMs == next.triggerAtMs
            } ?: return@Runnable
            if (ReminderStore.hasPendingAction(this, fresh.taskId, "complete")) {
                scheduleNextReminderInGuard(currentList)
                return@Runnable
            }
            val fireKey = "${fresh.taskId}:${fresh.triggerAtMs}"
            if (ReminderStore.claimFireSlot(this, fireKey)) {
                ReminderStore.recordDiag(this, "guard_due_fire task=${fresh.title}")
                val shown = ReminderOverlayController.showReminder(applicationContext, fresh)
                if (!shown) {
                    val cfg = ReminderStore.loadConfig(this)
                    ReminderNotificationFallback.showFallbackNotification(this, fresh, cfg)
                }
            }
            val remaining = ReminderStore.loadScheduledReminders(this)
            promoteToForeground(formatNextSummary(remaining))
            scheduleNextReminderInGuard(remaining)
        }
        pendingNextRunnable = r
        mainHandler.postDelayed(r, delay)
    }

    private fun ensureGuardChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_GUARD) == null) {
            val ch = NotificationChannel(
                CHANNEL_GUARD,
                "定时提醒后台守护",
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = "保持 DeskTodo 定时悬浮窗准时弹出，不被系统后台冻结"
                setShowBadge(false)
                enableVibration(false)
                enableLights(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildGuardNotification(summary: String): Notification {
        ensureGuardChannel()
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_GUARD)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("DeskTodo 提醒守护中")
            .setContentText(summary)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setContentIntent(pi)
            .build()
    }

    private fun promoteToForeground(summary: String) {
        val notif = buildGuardNotification(summary)
        try {
            if (!foregroundActive) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    startForeground(
                        NOTIFICATION_ID,
                        notif,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notif)
                }
                foregroundActive = true
            } else {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                nm?.notify(NOTIFICATION_ID, notif)
            }
        } catch (t: Throwable) {
            ReminderStore.recordDiag(this, "guard_fgs_err: ${t.javaClass.simpleName}: ${t.message}")
        }
    }
}
