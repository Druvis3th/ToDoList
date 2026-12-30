package com.desktodo.desktop

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

data class NativeReminderItem(
    val taskId: String,
    val title: String,
    val reminderTime: String,
    val triggerAtMs: Long,
    val isSnooze: Boolean = false,
    val snoozeCount: Int = 0,
    val isOverdue: Boolean = false,
    val isTest: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("task_id", taskId)
        put("title", title)
        put("reminder_time", reminderTime)
        put("trigger_at_ms", triggerAtMs)
        put("is_snooze", isSnooze)
        put("snooze_count", snoozeCount)
        put("is_overdue", isOverdue)
        put("is_test", isTest)
    }

    companion object {
        fun fromJson(obj: JSONObject): NativeReminderItem? {
            val taskId = obj.optString("task_id", "").trim()
            val title = obj.optString("title", "").trim()
            if (taskId.isEmpty() || title.isEmpty()) return null
            return NativeReminderItem(
                taskId = taskId,
                title = title,
                reminderTime = obj.optString("reminder_time", ""),
                triggerAtMs = obj.optLong("trigger_at_ms", 0L),
                isSnooze = obj.optBoolean("is_snooze", false),
                snoozeCount = obj.optInt("snooze_count", 0),
                isOverdue = obj.optBoolean("is_overdue", false),
                isTest = obj.optBoolean("is_test", false),
            )
        }
    }
}

data class OverlayConfig(
    val mascotId: String = "dafeiyu",
    val mascotName: String = "大肥鱼",
    val mascotImageSource: String = "builtin:dafeiyu",
    val initialLines: List<String> = listOf("到点啦！别忘了处理这件事哦～"),
    val snoozeLines: List<String> = listOf("已经推迟过啦，快去处理吧！"),
    val completeLines: List<String> = listOf("太棒啦！任务完成～"),
    val popupStyle: String = "mascot",
    val theme: String = "light",
    val soundEnabled: Boolean = false,
    val defaultSnoozeMinutes: Int = 5,
    val popupMascotSize: Int = 112,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("mascot_id", mascotId)
        put("mascot_name", mascotName)
        put("mascot_image_source", mascotImageSource)
        put("initial_lines", JSONArray(initialLines))
        put("snooze_lines", JSONArray(snoozeLines))
        put("complete_lines", JSONArray(completeLines))
        put("popup_style", popupStyle)
        put("theme", theme)
        put("sound_enabled", soundEnabled)
        put("default_snooze_minutes", defaultSnoozeMinutes)
        put("popup_mascot_size", popupMascotSize)
    }

    companion object {
        private fun parseStringList(arr: JSONArray?): List<String> {
            if (arr == null) return emptyList()
            val out = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val s = arr.optString(i, "").trim()
                if (s.isNotEmpty()) out.add(s)
            }
            return out
        }

        fun fromJson(raw: String?): OverlayConfig {
            if (raw.isNullOrBlank()) return OverlayConfig()
            return try {
                val obj = JSONObject(raw)
                OverlayConfig(
                    mascotId = obj.optString("mascot_id", "dafeiyu").ifBlank { "dafeiyu" },
                    mascotName = obj.optString("mascot_name", "大肥鱼").ifBlank { "大肥鱼" },
                    mascotImageSource = obj.optString("mascot_image_source", "builtin:dafeiyu")
                        .ifBlank { "builtin:dafeiyu" },
                    initialLines = parseStringList(obj.optJSONArray("initial_lines"))
                        .ifEmpty { listOf("到点啦！别忘了处理这件事哦～") },
                    snoozeLines = parseStringList(obj.optJSONArray("snooze_lines"))
                        .ifEmpty { listOf("已经推迟过啦，快去处理吧！") },
                    completeLines = parseStringList(obj.optJSONArray("complete_lines"))
                        .ifEmpty { listOf("太棒啦！任务完成～") },
                    popupStyle = obj.optString("popup_style", "mascot").ifBlank { "mascot" },
                    theme = obj.optString("theme", "light").ifBlank { "light" },
                    soundEnabled = obj.optBoolean("sound_enabled", false),
                    defaultSnoozeMinutes = obj.optInt("default_snooze_minutes", 5).coerceIn(1, 120),
                    popupMascotSize = obj.optInt("popup_mascot_size", 112).coerceIn(72, 180),
                )
            } catch (_: Exception) {
                OverlayConfig()
            }
        }
    }
}

data class PendingNativeAction(
    val actionId: String,
    val taskId: String,
    val action: String, // "complete" | "snooze"
    val snoozeMinutes: Int,
    val timestampMs: Long,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("action_id", actionId)
        put("task_id", taskId)
        put("action", action)
        put("snooze_minutes", snoozeMinutes)
        put("timestamp_ms", timestampMs)
    }

    companion object {
        fun fromJson(obj: JSONObject): PendingNativeAction? {
            val taskId = obj.optString("task_id", "").trim()
            val action = obj.optString("action", "").trim()
            if (taskId.isEmpty() || action.isEmpty()) return null
            return PendingNativeAction(
                actionId = obj.optString("action_id", UUID.randomUUID().toString()),
                taskId = taskId,
                action = action,
                snoozeMinutes = obj.optInt("snooze_minutes", 5),
                timestampMs = obj.optLong("timestamp_ms", System.currentTimeMillis()),
            )
        }
    }
}

object ReminderStore {
    private const val PREFS_NAME = "desktodo_native_overlay"
    private const val KEY_CONFIG = "overlay_config"
    private const val KEY_REMINDERS = "scheduled_reminders"
    private const val KEY_ALARM_CODES = "registered_alarm_codes"
    private const val KEY_PENDING_ACTIONS = "pending_actions"
    private const val KEY_DIAG_LOG = "diag_log"
    private const val KEY_LAST_FIRED_KEY = "last_fired_key"
    private const val KEY_LAST_FIRED_AT = "last_fired_at"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun saveConfig(context: Context, configJson: String) {
        prefs(context).edit().putString(KEY_CONFIG, configJson).apply()
    }

    @Synchronized
    fun loadConfig(context: Context): OverlayConfig {
        return OverlayConfig.fromJson(prefs(context).getString(KEY_CONFIG, null))
    }

    @Synchronized
    fun saveScheduledReminders(context: Context, items: List<NativeReminderItem>) {
        val arr = JSONArray()
        for (item in items) {
            arr.put(item.toJson())
        }
        prefs(context).edit().putString(KEY_REMINDERS, arr.toString()).apply()
    }

    @Synchronized
    fun loadScheduledReminders(context: Context): MutableList<NativeReminderItem> {
        val raw = prefs(context).getString(KEY_REMINDERS, null) ?: return mutableListOf()
        val out = mutableListOf<NativeReminderItem>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                NativeReminderItem.fromJson(obj)?.let { out.add(it) }
            }
        } catch (_: Exception) {
            // ignore corrupted json
        }
        return out
    }

    @Synchronized
    fun parseRemindersJson(raw: String?): List<NativeReminderItem> {
        if (raw.isNullOrBlank()) return emptyList()
        val out = mutableListOf<NativeReminderItem>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                NativeReminderItem.fromJson(obj)?.let { out.add(it) }
            }
        } catch (_: Exception) {
            // ignore invalid json
        }
        return out
    }

    @Synchronized
    fun loadAlarmCodes(context: Context): Set<Int> {
        val set = prefs(context).getStringSet(KEY_ALARM_CODES, emptySet()) ?: emptySet()
        return set.mapNotNull { it.toIntOrNull() }.toSet()
    }

    @Synchronized
    fun saveAlarmCodes(context: Context, codes: Set<Int>) {
        val strSet = codes.map { it.toString() }.toSet()
        prefs(context).edit().putStringSet(KEY_ALARM_CODES, strSet).apply()
    }

    @Synchronized
    fun enqueuePendingAction(
        context: Context,
        taskId: String,
        action: String,
        snoozeMinutes: Int = 5,
    ) {
        val list = loadPendingActionsInternal(context)
        // Deduplicate stale actions for the same task so the latest user decision wins
        list.removeAll { it.taskId == taskId }
        list.add(
            PendingNativeAction(
                actionId = UUID.randomUUID().toString(),
                taskId = taskId,
                action = action,
                snoozeMinutes = snoozeMinutes,
                timestampMs = System.currentTimeMillis(),
            )
        )
        val arr = JSONArray()
        for (item in list) arr.put(item.toJson())
        prefs(context).edit().putString(KEY_PENDING_ACTIONS, arr.toString()).apply()
    }

    @Synchronized
    fun drainPendingActionsJson(context: Context): String {
        val list = loadPendingActionsInternal(context)
        prefs(context).edit().remove(KEY_PENDING_ACTIONS).apply()
        val arr = JSONArray()
        for (item in list) arr.put(item.toJson())
        return arr.toString()
    }

    @Synchronized
    fun recordDiag(context: Context, message: String) {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        val existing = prefs(context).getString(KEY_DIAG_LOG, "").orEmpty()
        val lines = existing.split("\n").filter { it.isNotBlank() }.toMutableList()
        lines.add("[$ts] $message")
        val trimmed = if (lines.size > 8) lines.takeLast(8) else lines
        prefs(context).edit().putString(KEY_DIAG_LOG, trimmed.joinToString("\n")).apply()
    }

    @Synchronized
    fun getDiagLog(context: Context): String {
        return prefs(context).getString(KEY_DIAG_LOG, "").orEmpty()
    }

    @Synchronized
    fun claimFireSlot(context: Context, key: String, windowMs: Long = 15_000L): Boolean {
        val now = System.currentTimeMillis()
        val p = prefs(context)
        val lastKey = p.getString(KEY_LAST_FIRED_KEY, null)
        val lastAt = p.getLong(KEY_LAST_FIRED_AT, 0L)
        if (lastKey == key && now - lastAt < windowMs) {
            return false
        }
        p.edit()
            .putString(KEY_LAST_FIRED_KEY, key)
            .putLong(KEY_LAST_FIRED_AT, now)
            .apply()
        return true
    }

    @Synchronized
    fun hasPendingAction(context: Context, taskId: String, action: String): Boolean {
        return loadPendingActionsInternal(context).any { it.taskId == taskId && it.action == action }
    }

    private fun loadPendingActionsInternal(context: Context): MutableList<PendingNativeAction> {
        val raw = prefs(context).getString(KEY_PENDING_ACTIONS, null) ?: return mutableListOf()
        val out = mutableListOf<PendingNativeAction>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                PendingNativeAction.fromJson(obj)?.let { out.add(it) }
            }
        } catch (_: Exception) {
            // ignore
        }
        return out
    }

    fun pickLine(lines: List<String>, seed: String, fallback: String): String {
        if (lines.isEmpty()) return fallback
        var hash = 0L
        for (ch in seed) {
            hash = (hash * 31L + ch.code.toLong()) and 0xFFFFFFFFL
        }
        val idx = (hash % lines.size.toLong()).toInt()
        return lines.getOrNull(idx)?.takeIf { it.isNotBlank() } ?: fallback
    }

    fun resolveSnoozeOptions(defaultMinutes: Int): List<Int> {
        val set = LinkedHashSet<Int>()
        set.add(defaultMinutes.coerceIn(1, 120))
        set.add(5)
        set.add(10)
        set.add(15)
        return set.sorted().take(3)
    }

    fun hashStableId(seed: String): Int {
        var hash = 2166136261L
        for (ch in seed) {
            hash = hash xor ch.code.toLong()
            hash = (hash * 16777619L) and 0xFFFFFFFFL
        }
        val positive = (hash ushr 1).toInt()
        return if (positive == 0) 1 else positive
    }

    fun loadMascotBitmap(context: Context, imageSource: String, targetPx: Int): Bitmap? {
        val resId = when (imageSource) {
            "builtin:hajimi" -> R.drawable.mascot_hajimi
            "builtin:xiaozhan" -> R.drawable.mascot_xiaozhan
            "builtin:dafeiyu" -> R.drawable.mascot_dafeiyu
            else -> null
        }

        if (resId == null) {
            val file = File(imageSource)
            if (file.exists() && file.isFile) {
                try {
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeFile(file.absolutePath, bounds)
                    val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
                    var sample = 1
                    val req = targetPx.coerceAtLeast(192)
                    while (maxDim / (sample * 2) >= req) {
                        sample *= 2
                    }
                    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                    BitmapFactory.decodeFile(file.absolutePath, opts)?.let { return it }
                } catch (_: Throwable) {
                    // fallback to builtin dafeiyu
                }
            }
        }

        val fallbackRes = resId ?: R.drawable.mascot_dafeiyu
        return try {
            BitmapFactory.decodeResource(context.resources, fallbackRes)
        } catch (_: Throwable) {
            null
        }
    }
}
