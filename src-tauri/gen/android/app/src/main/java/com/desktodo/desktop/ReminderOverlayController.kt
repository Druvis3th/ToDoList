package com.desktodo.desktop

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.LayerDrawable
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.TextUtils
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.animation.AccelerateDecelerateInterpolator
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs

/**
 * Direct WindowManager overlay controller (no ForegroundService required).
 * Renders a v1-faithful anime mascot bubble card directly over any app or launcher wallpaper,
 * bypassing Android 12-17 background ForegroundService start restrictions.
 */
object ReminderOverlayController {
    private data class Palette(
        val cardBg: Int,
        val border: Int,
        val popShadow: Int,
        val accent: Int,
        val accentSoftBg: Int,
        val textPrimary: Int,
        val textSecondary: Int,
        val successText: Int,
        val taskBoxBg: Int,
        val badgeNeutralBg: Int,
        val badgeNeutralText: Int,
        val snoozeBorder: Int,
        val snoozeText: Int,
        val overdueBg: Int,
        val overdueText: Int,
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private val queue = mutableListOf<NativeReminderItem>()

    private var appContext: Context? = null
    private var windowManager: WindowManager? = null
    private var overlayRoot: View? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private var activeConfig: OverlayConfig = OverlayConfig()
    private var praiseText: String? = null
    private var praiseItem: NativeReminderItem? = null
    private var busy = false
    private var praiseRunnable: Runnable? = null
    private var floatAnimator: ObjectAnimator? = null

    @Volatile
    var lastError: String = ""
        private set

    fun showReminder(context: Context, item: NativeReminderItem): Boolean {
        val ctx = context.applicationContext
        if (!Settings.canDrawOverlays(ctx)) {
            lastError = "未开启「显示在其他应用上层」悬浮窗权限"
            return false
        }

        val runOnMain = Runnable {
            showReminderOnMain(ctx, item)
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runOnMain.run()
        } else {
            mainHandler.post(runOnMain)
        }
        return true
    }

    fun dismissTask(taskId: String) {
        if (taskId.isBlank()) return
        val runOnMain = Runnable {
            queue.removeAll { it.taskId == taskId }
            if (praiseItem?.taskId == taskId) {
                clearPraise()
            }
            if (queue.isEmpty() && praiseItem == null) {
                closeOverlay()
            } else {
                renderCurrentCard(animateEntrance = false)
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runOnMain.run()
        } else {
            mainHandler.post(runOnMain)
        }
    }

    private fun showReminderOnMain(ctx: Context, item: NativeReminderItem) {
        appContext = ctx
        if (windowManager == null) {
            windowManager = ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        }
        activeConfig = ReminderStore.loadConfig(ctx)

        val wasEmpty = overlayRoot == null
        val existingIdx = queue.indexOfFirst { it.taskId == item.taskId }
        if (existingIdx >= 0) {
            queue[existingIdx] = item
        } else {
            queue.add(item)
        }

        if (praiseText != null && queue.isNotEmpty()) {
            clearPraise()
        }

        val ok = renderCurrentCard(animateEntrance = wasEmpty)
        if (ok) {
            lastError = ""
            if (activeConfig.soundEnabled) {
                playSubtleSound(ctx)
            }
        } else {
            ReminderNotificationFallback.showFallbackNotification(ctx, item, activeConfig)
        }
    }

    private fun resolvePalette(config: OverlayConfig): Palette {
        val dark = config.theme == "dark"
        val neutralSurface = if (dark) Color.parseColor("#14FFFFFF") else Color.parseColor("#0F0F172A")
        val textPrimary = if (dark) Color.parseColor("#F2F5FD") else Color.parseColor("#141C2C")
        val textSecondary = if (dark) Color.parseColor("#AEBBD2") else Color.parseColor("#4C5C74")
        val snoozeBorder = if (dark) Color.parseColor("#29FFFFFF") else Color.parseColor("#220F172A")
        val overdueBg = if (dark) Color.parseColor("#38E5484D") else Color.parseColor("#28E5484D")
        val overdueText = Color.parseColor("#E5484D")
        val successText = Color.parseColor("#1FA36B")

        return when (config.mascotId) {
            "hajimi" -> if (dark) {
                Palette(
                    cardBg = Color.parseColor("#F51C1630"),
                    border = Color.parseColor("#A78BFA"),
                    popShadow = Color.parseColor("#42F5B83D"),
                    accent = Color.parseColor("#7C5CFA"),
                    accentSoftBg = Color.parseColor("#2B7C5CFA"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            } else {
                Palette(
                    cardBg = Color.parseColor("#F7FCF9FF"),
                    border = Color.parseColor("#8968F8"),
                    popShadow = Color.parseColor("#408968F8"),
                    accent = Color.parseColor("#7C5CFA"),
                    accentSoftBg = Color.parseColor("#2B7C5CFA"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            }

            "xiaozhan" -> if (dark) {
                Palette(
                    cardBg = Color.parseColor("#F5112328"),
                    border = Color.parseColor("#79D9BD"),
                    popShadow = Color.parseColor("#3DF7BE58"),
                    accent = Color.parseColor("#16766F"),
                    accentSoftBg = Color.parseColor("#2916766F"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            } else {
                Palette(
                    cardBg = Color.parseColor("#F7F7FDF9"),
                    border = Color.parseColor("#328B83"),
                    popShadow = Color.parseColor("#3B328B83"),
                    accent = Color.parseColor("#16766F"),
                    accentSoftBg = Color.parseColor("#2916766F"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            }

            "dafeiyu" -> if (dark) {
                Palette(
                    cardBg = Color.parseColor("#F5131B2E"),
                    border = Color.parseColor("#5E97FF"),
                    popShadow = Color.parseColor("#4738BDF8"),
                    accent = Color.parseColor("#356CF6"),
                    accentSoftBg = Color.parseColor("#29356CF6"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            } else {
                Palette(
                    cardBg = Color.parseColor("#F7F7FBFF"),
                    border = Color.parseColor("#4B7CF5"),
                    popShadow = Color.parseColor("#3D356CF6"),
                    accent = Color.parseColor("#356CF6"),
                    accentSoftBg = Color.parseColor("#29356CF6"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            }

            else -> if (dark) {
                Palette(
                    cardBg = Color.parseColor("#F51C1826"),
                    border = Color.parseColor("#F472B6"),
                    popShadow = Color.parseColor("#42F472B6"),
                    accent = Color.parseColor("#EC5B8C"),
                    accentSoftBg = Color.parseColor("#29EC5B8C"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            } else {
                Palette(
                    cardBg = Color.parseColor("#F7FFFBFD"),
                    border = Color.parseColor("#E879A4"),
                    popShadow = Color.parseColor("#38EC5B8C"),
                    accent = Color.parseColor("#EC5B8C"),
                    accentSoftBg = Color.parseColor("#29EC5B8C"),
                    textPrimary = textPrimary,
                    textSecondary = textSecondary,
                    successText = successText,
                    taskBoxBg = neutralSurface,
                    badgeNeutralBg = neutralSurface,
                    badgeNeutralText = textSecondary,
                    snoozeBorder = snoozeBorder,
                    snoozeText = textSecondary,
                    overdueBg = overdueBg,
                    overdueText = overdueText,
                )
            }
        }
    }

    private fun buildAnimeCardBackground(ctx: Context, palette: Palette, cornerDp: Int): LayerDrawable {
        val radius = dp(ctx, cornerDp).toFloat()
        val shadowLayer = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radius
            setColor(palette.popShadow)
        }
        val cardLayer = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = radius
            setColor(palette.cardBg)
            setStroke(dpF(ctx, 1.5f), palette.border)
        }
        return LayerDrawable(arrayOf(shadowLayer, cardLayer)).apply {
            // Offset shadow layer 4dp right, 5dp bottom (matches theme.css pop shadow)
            setLayerInset(0, dp(ctx, 4), dp(ctx, 5), 0, 0)
            setLayerInset(1, 0, 0, dp(ctx, 4), dp(ctx, 5))
        }
    }

    private fun renderCurrentCard(animateEntrance: Boolean): Boolean {
        val baseCtx = appContext ?: return false
        val current = praiseItem ?: queue.firstOrNull()
        if (current == null) {
            closeOverlay()
            return true
        }

        val ctx = ContextThemeWrapper(baseCtx, R.style.Theme_desktodo)
        val config = activeConfig
        val palette = resolvePalette(config)
        val isMascotMode = config.popupStyle != "minimal"
        val screenWidth = ctx.resources.displayMetrics.widthPixels
        val cardWidth = (screenWidth - dp(ctx, 28)).coerceAtMost(dp(ctx, 376))

        stopFloatAnimation()

        val root = FrameLayout(ctx).apply {
            clipChildren = false
            clipToPadding = false
            setPadding(dp(ctx, 6), dp(ctx, 6), dp(ctx, 6), dp(ctx, 8))
        }

        val stack = FrameLayout(ctx).apply {
            clipChildren = false
            clipToPadding = false
            layoutParams = FrameLayout.LayoutParams(cardWidth, FrameLayout.LayoutParams.WRAP_CONTENT)
        }

        val mascotDp = config.popupMascotSize.coerceIn(96, 156)
        val mascotPx = dp(ctx, mascotDp)
        val overlapPx = dp(ctx, 18)

        // Main bubble card (1:1 visual styling of v1 mobile popup)
        val card = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                if (isMascotMode) {
                    topMargin = mascotPx - overlapPx
                }
            }
            val topPad = if (isMascotMode) dp(ctx, 20) else dp(ctx, 14)
            setPadding(dp(ctx, 16), topPad, dp(ctx, 20), dp(ctx, 19))
            elevation = dp(ctx, 8).toFloat()
            background = if (isMascotMode) {
                buildAnimeCardBackground(ctx, palette, 22)
            } else {
                GradientDrawable().apply {
                    shape = GradientDrawable.RECTANGLE
                    cornerRadius = dp(ctx, 18).toFloat()
                    setColor(
                        if (config.theme == "dark") Color.parseColor("#F5161C2A")
                        else Color.parseColor("#F7FFFFFF"),
                    )
                    setStroke(
                        dpF(ctx, 1.5f),
                        if (config.theme == "dark") Color.parseColor("#29FFFFFF")
                        else Color.parseColor("#D9FFFFFF"),
                    )
                }
            }
        }

        // Header row: clean mascot name text (left) + subtle badges (right)
        val headerRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            )
        }

        val nameText = TextView(ctx).apply {
            text = if (isMascotMode) config.mascotName else "定时提醒"
            setTextColor(palette.accent)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTypeface(typeface, Typeface.BOLD)
        }
        headerRow.addView(nameText)

        headerRow.addView(View(ctx).apply {
            layoutParams = LinearLayout.LayoutParams(0, 1, 1f)
        })

        if (current.isOverdue) {
            headerRow.addView(buildBadge(ctx, "已逾期", palette.overdueBg, palette.overdueText))
        }
        if (current.isTest) {
            headerRow.addView(buildBadge(ctx, "预览", palette.badgeNeutralBg, palette.badgeNeutralText))
        }
        if (queue.size > 1) {
            headerRow.addView(buildBadge(ctx, "1 / ${queue.size}", palette.accentSoftBg, palette.accent))
        }

        card.addView(headerRow)

        // Dialogue line
        if (isMascotMode) {
            val dialogue = praiseText ?: if (current.isSnooze || current.snoozeCount >= 1) {
                ReminderStore.pickLine(
                    config.snoozeLines,
                    "${current.taskId}:${current.snoozeCount}",
                    "已经推迟过啦，快去处理吧！",
                )
            } else {
                ReminderStore.pickLine(
                    config.initialLines,
                    current.taskId,
                    "到点啦！别忘了处理这件事哦～",
                )
            }
            val dialogueView = TextView(ctx).apply {
                text = dialogue
                setTextColor(if (praiseText != null) palette.successText else palette.textSecondary)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setLineSpacing(0f, 1.35f)
                if (praiseText != null) {
                    setTypeface(typeface, Typeface.BOLD)
                }
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    topMargin = dp(ctx, 7)
                }
            }
            card.addView(dialogueView)
        }

        // Task box (matches .popup-task-box)
        val taskBox = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(ctx, 11), dp(ctx, 8), dp(ctx, 11), dp(ctx, 8))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = dp(ctx, 8)
            }
            background = GradientDrawable().apply {
                cornerRadius = dp(ctx, 10).toFloat()
                setColor(palette.taskBoxBg)
            }
        }

        val titleView = TextView(ctx).apply {
            text = current.title
            setTextColor(palette.textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14.5f)
            setTypeface(typeface, Typeface.BOLD)
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        taskBox.addView(titleView)

        if (current.reminderTime.isNotBlank()) {
            val timeView = TextView(ctx).apply {
                text = current.reminderTime
                setTextColor(palette.accent)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setTypeface(typeface, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    marginStart = dp(ctx, 8)
                }
            }
            taskBox.addView(timeView)
        }
        card.addView(taskBox)

        // Action row: primary filled button (flex 1) + 3 clean outlined snooze pills (matches v1)
        if (praiseText == null) {
            val actionsRow = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply {
                    topMargin = dp(ctx, 10)
                }
            }

            val completeBtn = TextView(ctx).apply {
                text = "✓ 已完成"
                gravity = Gravity.CENTER
                maxLines = 1
                isSingleLine = true
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                setTypeface(typeface, Typeface.BOLD)
                setPadding(dp(ctx, 10), dp(ctx, 10), dp(ctx, 10), dp(ctx, 10))
                background = GradientDrawable().apply {
                    cornerRadius = dp(ctx, 9).toFloat()
                    setColor(palette.accent)
                }
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    marginEnd = dp(ctx, 6)
                }
                setOnClickListener { handleComplete(current) }
            }
            actionsRow.addView(completeBtn)

            val snoozeOptions = ReminderStore.resolveSnoozeOptions(config.defaultSnoozeMinutes)
            for (mins in snoozeOptions) {
                val snoozeBtn = TextView(ctx).apply {
                    text = "${mins}分后"
                    gravity = Gravity.CENTER
                    maxLines = 1
                    isSingleLine = true
                    setTextColor(palette.snoozeText)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
                    setPadding(dp(ctx, 8), dp(ctx, 9), dp(ctx, 8), dp(ctx, 9))
                    background = GradientDrawable().apply {
                        cornerRadius = dp(ctx, 8).toFloat()
                        setColor(Color.TRANSPARENT)
                        setStroke(dp(ctx, 1), palette.snoozeBorder)
                    }
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                    ).apply {
                        marginStart = dp(ctx, 4)
                    }
                    setOnClickListener { handleSnooze(current, mins) }
                }
                actionsRow.addView(snoozeBtn)
            }

            card.addView(actionsRow)
        }

        stack.addView(card)

        // Add mascot AFTER card in FrameLayout so it naturally renders on top with zero rectangular shadow artifacts
        var mascotImage: ImageView? = null
        if (isMascotMode) {
            mascotImage = ImageView(ctx).apply {
                layoutParams = FrameLayout.LayoutParams(mascotPx, mascotPx).apply {
                    gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                }
                scaleType = ImageView.ScaleType.FIT_CENTER
                translationZ = dp(ctx, 12).toFloat()
                outlineProvider = null
                contentDescription = config.mascotName
                ReminderStore.loadMascotBitmap(ctx, config.mascotImageSource, mascotPx)
                    ?.let { setImageBitmap(it) }
            }
            if (praiseText != null) {
                mascotImage.animate()
                    .scaleX(1.08f)
                    .scaleY(1.08f)
                    .translationY(-dp(ctx, 6).toFloat())
                    .setDuration(220L)
                    .start()
            } else {
                startFloatAnimation(ctx, mascotImage)
            }
            stack.addView(mascotImage)
        }

        root.addView(stack)

        // Allow dragging from mascot figure, header, or task box
        mascotImage?.let { attachDragListener(ctx, it) }
        attachDragListener(ctx, headerRow)
        attachDragListener(ctx, taskBox)

        return mountOrUpdateOverlay(ctx, root, animateEntrance, if (isMascotMode) mascotPx - overlapPx else 0)
    }

    private fun startFloatAnimation(ctx: Context, target: View) {
        val anim = ObjectAnimator.ofFloat(target, "translationY", 0f, -dp(ctx, 4).toFloat(), 0f).apply {
            duration = 3400L
            repeatCount = ValueAnimator.INFINITE
            interpolator = AccelerateDecelerateInterpolator()
            start()
        }
        floatAnimator = anim
    }

    private fun stopFloatAnimation() {
        floatAnimator?.cancel()
        floatAnimator = null
    }

    private fun buildBadge(ctx: Context, label: String, bgColor: Int, textColor: Int): TextView {
        return TextView(ctx).apply {
            text = label
            setTextColor(textColor)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(ctx, 7), dp(ctx, 2), dp(ctx, 7), dp(ctx, 2))
            background = GradientDrawable().apply {
                cornerRadius = dp(ctx, 99).toFloat()
                setColor(bgColor)
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                marginStart = dp(ctx, 5)
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun attachDragListener(ctx: Context, handleView: View) {
        var initialX = 0
        var initialY = 0
        var downRawX = 0f
        var downRawY = 0f
        var dragging = false

        handleView.setOnTouchListener { _, event ->
            val lp = layoutParams ?: return@setOnTouchListener false
            val root = overlayRoot ?: return@setOnTouchListener false
            val wm = windowManager ?: return@setOnTouchListener false
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initialX = lp.x
                    initialY = lp.y
                    downRawX = event.rawX
                    downRawY = event.rawY
                    dragging = false
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - downRawX).toInt()
                    val dy = (event.rawY - downRawY).toInt()
                    if (!dragging && (abs(dx) > dp(ctx, 4) || abs(dy) > dp(ctx, 4))) {
                        dragging = true
                    }
                    if (dragging) {
                        val halfW = (ctx.resources.displayMetrics.widthPixels / 2) - dp(ctx, 60)
                        val halfH = (ctx.resources.displayMetrics.heightPixels / 2) - dp(ctx, 100)
                        lp.x = (initialX + dx).coerceIn(-halfW, halfW)
                        lp.y = (initialY + dy).coerceIn(-halfH, halfH)
                        try {
                            wm.updateViewLayout(root, lp)
                        } catch (_: Throwable) {
                            // ignore
                        }
                    }
                    true
                }

                else -> dragging
            }
        }
    }

    private fun mountOrUpdateOverlay(
        ctx: Context,
        newRoot: View,
        animateEntrance: Boolean,
        mascotProtrusionPx: Int,
    ): Boolean {
        val wm = windowManager ?: return false
        val currentParams = layoutParams ?: createLayoutParams(mascotProtrusionPx).also { layoutParams = it }
        val prev = overlayRoot
        if (prev != null) {
            try {
                wm.removeViewImmediate(prev)
            } catch (_: Throwable) {
                // ignore
            }
        }
        overlayRoot = newRoot
        return try {
            wm.addView(newRoot, currentParams)
            ReminderStore.recordDiag(ctx, "overlay_add_ok guard=${ReminderGuardService.isRunning}")
            if (animateEntrance) {
                newRoot.alpha = 0f
                newRoot.translationY = -dp(ctx, 14).toFloat()
                newRoot.scaleX = 0.96f
                newRoot.scaleY = 0.96f
                newRoot.animate()
                    .alpha(1f)
                    .translationY(0f)
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(220L)
                    .setInterpolator(DecelerateInterpolator())
                    .start()
            }
            true
        } catch (t: Throwable) {
            lastError = "${t.javaClass.simpleName}: ${t.message}"
            ReminderStore.recordDiag(ctx, "overlay_add_err: $lastError")
            overlayRoot = null
            false
        }
    }

    private fun createLayoutParams(mascotProtrusionPx: Int): WindowManager.LayoutParams {
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }
        return WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.CENTER
            x = 0
            // Shift up by half of the top mascot protrusion so the card box itself is vertically centered
            y = -(mascotProtrusionPx / 2)
        }
    }

    private fun handleComplete(item: NativeReminderItem) {
        if (busy) return
        val ctx = appContext ?: return
        busy = true

        queue.removeAll { it.taskId == item.taskId }
        if (!item.isTest) {
            ReminderStore.enqueuePendingAction(ctx, item.taskId, "complete", 0)
            AndroidReminderBridge.notifyWebViewPendingActions()
        }

        if (activeConfig.popupStyle != "minimal") {
            praiseItem = item
            praiseText = ReminderStore.pickLine(
                activeConfig.completeLines,
                "${item.taskId}:done",
                "太棒啦！任务完成～",
            )
            renderCurrentCard(animateEntrance = false)
            clearPraiseTimerOnly()
            val runnable = Runnable {
                praiseRunnable = null
                praiseText = null
                praiseItem = null
                busy = false
                if (queue.isEmpty()) {
                    fadeOutAndClose()
                } else {
                    renderCurrentCard(animateEntrance = false)
                }
            }
            praiseRunnable = runnable
            mainHandler.postDelayed(runnable, 1200L)
        } else {
            busy = false
            if (queue.isEmpty()) {
                closeOverlay()
            } else {
                renderCurrentCard(animateEntrance = false)
            }
        }
    }

    private fun handleSnooze(item: NativeReminderItem, minutes: Int) {
        if (busy) return
        val ctx = appContext ?: return
        busy = true

        queue.removeAll { it.taskId == item.taskId }
        if (!item.isTest) {
            ReminderStore.enqueuePendingAction(ctx, item.taskId, "snooze", minutes)
            ReminderAlarmScheduler.scheduleOneShotSnooze(ctx, item, minutes)
            AndroidReminderBridge.notifyWebViewPendingActions()
        }

        busy = false
        if (queue.isEmpty()) {
            closeOverlay()
        } else {
            renderCurrentCard(animateEntrance = false)
        }
    }

    private fun fadeOutAndClose() {
        val root = overlayRoot
        if (root == null) {
            closeOverlay()
            return
        }
        root.animate()
            .alpha(0f)
            .translationY(dp(root.context, 6).toFloat())
            .scaleX(0.97f)
            .scaleY(0.97f)
            .setDuration(220L)
            .withEndAction {
                if (queue.isEmpty() && praiseItem == null) {
                    closeOverlay()
                } else {
                    root.alpha = 1f
                    root.translationY = 0f
                    root.scaleX = 1f
                    root.scaleY = 1f
                    renderCurrentCard(animateEntrance = false)
                }
            }
            .start()
    }

    private fun playSubtleSound(ctx: Context) {
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
            val ringtone = RingtoneManager.getRingtone(ctx, uri)
            ringtone?.play()
        } catch (_: Throwable) {
            // ignore
        }
    }

    private fun clearPraiseTimerOnly() {
        praiseRunnable?.let { mainHandler.removeCallbacks(it) }
        praiseRunnable = null
    }

    private fun clearPraise() {
        clearPraiseTimerOnly()
        praiseText = null
        praiseItem = null
        busy = false
    }

    private fun closeOverlay() {
        stopFloatAnimation()
        clearPraise()
        val root = overlayRoot
        overlayRoot = null
        layoutParams = null
        if (root != null) {
            try {
                windowManager?.removeViewImmediate(root)
            } catch (_: Throwable) {
                // ignore
            }
        }
    }

    private fun dp(ctx: Context, value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            ctx.resources.displayMetrics,
        ).toInt()
    }

    private fun dpF(ctx: Context, value: Float): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            ctx.resources.displayMetrics,
        ).toInt().coerceAtLeast(1)
    }
}
