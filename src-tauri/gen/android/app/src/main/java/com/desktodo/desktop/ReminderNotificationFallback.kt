package com.desktodo.desktop

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat

object ReminderNotificationFallback {
    const val CHANNEL_SILENT = "desktodo_reminders_silent"
    const val CHANNEL_SOUND = "desktodo_reminders_sound"

    fun ensureChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return

        if (nm.getNotificationChannel(CHANNEL_SILENT) == null) {
            val silentChannel = NotificationChannel(
                CHANNEL_SILENT,
                "待办提醒（静音）",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "静默弹出 DeskTodo 定时待办提醒"
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                enableVibration(true)
                enableLights(true)
                setSound(null, null)
            }
            nm.createNotificationChannel(silentChannel)
        }

        if (nm.getNotificationChannel(CHANNEL_SOUND) == null) {
            val soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
            val soundChannel = NotificationChannel(
                CHANNEL_SOUND,
                "待办提醒（提示音）",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "带提示音弹出 DeskTodo 定时待办提醒"
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                enableVibration(true)
                enableLights(true)
                setSound(soundUri, attrs)
            }
            nm.createNotificationChannel(soundChannel)
        }
    }

    fun showFallbackNotification(
        context: Context,
        item: NativeReminderItem,
        config: OverlayConfig,
    ) {
        ensureChannels(context)
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            ?: return

        val channelId = if (config.soundEnabled) CHANNEL_SOUND else CHANNEL_SILENT
        val title = if (item.isSnooze || item.snoozeCount > 0) {
            "${config.mascotName}再次提醒：${item.title}"
        } else {
            "${config.mascotName}提醒：${item.title}"
        }
        val line = if (item.isSnooze || item.snoozeCount > 0) {
            ReminderStore.pickLine(
                config.snoozeLines,
                "${item.taskId}:${item.snoozeCount}",
                "推迟的时间到啦，点击打开 DeskTodo 打卡完成～",
            )
        } else {
            ReminderStore.pickLine(
                config.initialLines,
                item.taskId,
                "计划时间 ${item.reminderTime}，点击打开 DeskTodo 处理",
            )
        }

        val launchIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val notifId = ReminderStore.hashStableId("${item.taskId}:${item.triggerAtMs}")
        val pi = PendingIntent.getActivity(
            context,
            notifId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(line)
            .setStyle(NotificationCompat.BigTextStyle().bigText(line))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(pi)

        if (!config.soundEnabled) {
            builder.setSound(null)
        }

        try {
            nm.notify(notifId, builder.build())
        } catch (_: SecurityException) {
            // POST_NOTIFICATIONS not granted
        }
    }
}
