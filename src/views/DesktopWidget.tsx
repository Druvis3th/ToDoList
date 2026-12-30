import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";
import { api, subscribeSnapshot } from "../api";
import {
  IconBell,
  IconCheck,
  IconChevron,
  IconEdit,
  IconLock,
  IconPin,
  IconPlus,
  IconSettings,
  IconSparkles,
  IconTrash,
} from "../components/Icons";
import { MascotAvatar, mascotTheme } from "../components/MascotAvatar";
import type { AppSnapshot, RepeatRule, Task } from "../types";
import {
  canDrawAndroidOverlays,
  hasAndroidOverlayBridge,
  requestAndroidOverlayPermission,
} from "../utils/androidOverlay";
import { formatRepeatLabel, isTaskOverdue, partitionTasks } from "../utils/taskGrouping";
import "../styles/desktop.css";

const WEEKDAY_LABELS = [
  { day: 1, label: "一" },
  { day: 2, label: "二" },
  { day: 3, label: "三" },
  { day: 4, label: "四" },
  { day: 5, label: "五" },
  { day: 6, label: "六" },
  { day: 7, label: "日" },
];

function formatHeaderDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  const wds = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${m}月${d}日 ${wds[dt.getDay()]}`;
}

type RepeatChoice = "none" | "cn_workday" | "daily" | "weekly";

function buildRepeatRule(choice: RepeatChoice, weeklyDays: number[]): RepeatRule {
  switch (choice) {
    case "daily":
      return { type: "daily" };
    case "cn_workday":
      return { type: "cn_workday" };
    case "weekly":
      return { type: "weekly", days: weeklyDays.length ? weeklyDays : [1, 2, 3, 4, 5] };
    default:
      return { type: "none" };
  }
}

interface DesktopWidgetProps {
  isMobile?: boolean;
  onOpenSettings?: () => void;
}

export function DesktopWidget({ isMobile = false, onOpenSettings }: DesktopWidgetProps = {}) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [title, setTitle] = useState("");
  const [showSchedule, setShowSchedule] = useState(false);
  const [reminderTime, setReminderTime] = useState("");
  const [reminderDate, setReminderDate] = useState("");
  const [repeatChoice, setRepeatChoice] = useState<RepeatChoice>("cn_workday");
  const [weeklyDays, setWeeklyDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [hint, setHint] = useState<{ text: string; isError?: boolean } | null>(null);
  const [busyIds, setBusyIds] = useState<Record<string, boolean>>({});
  const [plannedOpen, setPlannedOpen] = useState(false);
  const [completedOpen, setCompletedOpen] = useState(false);
  const [mascotBubble, setMascotBubble] = useState<string | null>(null);
  const [showOverlayPrompt, setShowOverlayPrompt] = useState(false);
  const [overlayPromptDismissed, setOverlayPromptDismissed] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editTime, setEditTime] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editRepeat, setEditRepeat] = useState<RepeatChoice>("none");
  const [editWeeklyDays, setEditWeeklyDays] = useState<number[]>([1, 2, 3, 4, 5]);

  const inputRef = useRef<HTMLInputElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const taskListRef = useRef<HTMLDivElement>(null);
  const editBoxRef = useRef<HTMLDivElement>(null);
  const boundsTimerRef = useRef<number | null>(null);
  const bubbleTimerRef = useRef<number | null>(null);
  const autoGrowingRef = useRef(false);
  const busyIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let active = true;
    api.getSnapshot().then((snap) => {
      if (active) setSnapshot(snap);
    });

    const unlistenStatePromise = subscribeSnapshot((snap) => {
      if (active) setSnapshot(snap);
    });

    const unlistenFocusPromise = listen("focus-quick-add", () => {
      inputRef.current?.focus();
    });

    if (isMobile) {
      const checkOverlayPrompt = () => {
        if (!active) return;
        setShowOverlayPrompt(hasAndroidOverlayBridge() && !canDrawAndroidOverlays());
      };
      checkOverlayPrompt();
      const onResume = () => checkOverlayPrompt();
      const onVis = () => {
        if (document.visibilityState === "visible") checkOverlayPrompt();
      };
      window.addEventListener("desktodo-native-resume", onResume);
      document.addEventListener("visibilitychange", onVis);
      return () => {
        active = false;
        window.removeEventListener("desktodo-native-resume", onResume);
        document.removeEventListener("visibilitychange", onVis);
        unlistenStatePromise.then((u) => u());
        unlistenFocusPromise.then((u) => u());
        if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
      };
    }

    const win = getCurrentWindow();
    const scheduleSaveBounds = () => {
      if (boundsTimerRef.current) window.clearTimeout(boundsTimerRef.current);
      boundsTimerRef.current = window.setTimeout(async () => {
        try {
          const [pos, size] = await Promise.all([win.outerPosition(), win.outerSize()]);
          if (size.width >= 200 && size.height >= 200) {
            await api.saveWidgetBounds({
              x: pos.x,
              y: pos.y,
              width: size.width,
              height: size.height,
            });
          }
        } catch {
          // ignore transient window move errors
        }
      }, 400);
    };

    const unlistenMove = win.onMoved(scheduleSaveBounds);
    const unlistenResize = win.onResized(scheduleSaveBounds);

    return () => {
      active = false;
      unlistenStatePromise.then((u) => u());
      unlistenFocusPromise.then((u) => u());
      unlistenMove.then((u) => u());
      unlistenResize.then((u) => u());
      if (boundsTimerRef.current) window.clearTimeout(boundsTimerRef.current);
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!snapshot) return;
    document.documentElement.dataset.theme = snapshot.settings.theme;
    const mid = snapshot.settings.active_mascot_id;
    document.documentElement.dataset.mascotTheme = mascotTheme(mid);
    document.documentElement.style.setProperty(
      "--card-opacity",
      String(snapshot.settings.opacity)
    );
  }, [
    snapshot?.settings.theme,
    snapshot?.settings.opacity,
    snapshot?.settings.active_mascot_id,
  ]);

  const activeMascot = useMemo(() => {
    if (!snapshot) return undefined;
    return (
      snapshot.mascots.find((m) => m.id === snapshot.settings.active_mascot_id) ??
      snapshot.mascots[0]
    );
  }, [snapshot]);

  const grouped = useMemo(() => {
    if (!snapshot) return { todayActive: [], plannedOffDay: [], todayCompleted: [] };
    return partitionTasks(snapshot.tasks, snapshot.today, snapshot.holidays);
  }, [snapshot]);

  const desktopMascotSize = snapshot?.settings.desktop_mascot_size ?? 76;
  const visualStyle = snapshot?.settings.visual_style ?? "floating_pills";
  const mascotPos = snapshot?.settings.desktop_mascot_position ?? "bottom_right";
  const showMascot = Boolean(snapshot?.settings.show_desktop_mascot && activeMascot);

  // Content-driven auto-grow: when tasks/editor/schedule/mascot expand beyond the
  // current viewport height, extend the desktop window downward (up to monitor work area)
  // so items never get clipped or pushed behind the mascot.
  const contentGrowthKey = snapshot
    ? [
        grouped.todayActive.length,
        grouped.plannedOffDay.length,
        grouped.todayCompleted.length,
        editingId ?? "",
        showSchedule ? `s:${repeatChoice}` : "",
        editRepeat,
        plannedOpen ? "p1" : "p0",
        completedOpen ? "c1" : "c0",
        showMascot ? `m:${mascotPos}:${desktopMascotSize}` : "m0",
        visualStyle,
        hint ? "h1" : "h0",
      ].join("|")
    : "";

  useEffect(() => {
    if (isMobile || !contentGrowthKey) return;
    let cancelled = false;
    const rafId = window.requestAnimationFrame(() => {
      if (cancelled || autoGrowingRef.current) return;
      const listEl = taskListRef.current;
      const cardEl = cardRef.current;
      if (!listEl || !cardEl) return;

      let neededCardHeight = 0;
      for (const child of Array.from(cardEl.children) as HTMLElement[]) {
        if (child === listEl) {
          neededCardHeight += listEl.scrollHeight;
        } else {
          neededCardHeight += child.offsetHeight;
        }
      }
      const overflow = Math.ceil(neededCardHeight - cardEl.clientHeight);

      if (overflow > 3) {
        const curW = Math.round(window.innerWidth);
        const curH = Math.round(window.innerHeight);
        const targetH = Math.min(960, curH + overflow + 6);
        if (curW >= 260 && targetH > curH + 2) {
          autoGrowingRef.current = true;
          api
            .resizeDesktopWidget(curW, targetH)
            .catch(() => {})
            .finally(() => {
              autoGrowingRef.current = false;
              if (!cancelled && editingId) {
                editBoxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
              }
            });
          return;
        }
      }

      if (editingId) {
        editBoxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [contentGrowthKey, editingId]);

  const showTempHint = (text: string, isError = false) => {
    setHint({ text, isError });
    window.setTimeout(() => {
      setHint((prev) => (prev?.text === text ? null : prev));
    }, 2600);
  };

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isMobile || !snapshot || snapshot.settings.locked) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.button === 0) {
      getCurrentWindow().startDragging().catch(() => {});
    }
  };

  const handleResizeStart = (dir: ResizeDirection) => (e: React.MouseEvent) => {
    if (isMobile || !snapshot || snapshot.settings.locked || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    getCurrentWindow().startResizeDragging(dir).catch(() => {});
  };

  const handleToggleLock = async () => {
    if (!snapshot) return;
    const next = await api.updateSettings({
      ...snapshot.settings,
      locked: !snapshot.settings.locked,
    });
    setSnapshot(next);
  };

  const handleToggleVisualStyle = async () => {
    if (!snapshot) return;
    const nextStyle =
      snapshot.settings.visual_style === "anime_card" ? "floating_pills" : "anime_card";
    const next = await api.updateSettings({
      ...snapshot.settings,
      visual_style: nextStyle,
    });
    setSnapshot(next);
  };

  const handleMascotClick = () => {
    if (!activeMascot) return;
    const pool = activeMascot.lines.initial;
    const line = pool[Math.floor(Math.random() * pool.length)] || "今天也要准点完成哦～";
    setMascotBubble(`${activeMascot.name}：${line}`);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => setMascotBubble(null), 3200);
  };

  const handleCreateTask = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!snapshot) return;
    const clean = title.trim();
    if (!clean) {
      showTempHint("请输入待办内容", true);
      return;
    }

    const useTime = showSchedule && reminderTime.trim() ? reminderTime.trim() : null;
    const rule: RepeatRule = useTime
      ? buildRepeatRule(repeatChoice, weeklyDays)
      : { type: "none" };
    const useDate =
      rule.type === "none" && showSchedule && reminderDate.trim() ? reminderDate.trim() : null;

    try {
      const next = await api.createTask({
        title: clean,
        reminderTime: useTime,
        reminderDate: useDate,
        repeat: rule,
        pinned: false,
      });
      setSnapshot(next);
      setTitle("");
      setShowSchedule(false);
      setReminderTime("");
      setReminderDate("");

      const created = next.tasks[next.tasks.length - 1];
      if (created) {
        const nextGrouped = partitionTasks(next.tasks, next.today, next.holidays);
        if (nextGrouped.plannedOffDay.some((t) => t.id === created.id)) {
          setPlannedOpen(true);
          showTempHint("已加入「计划中 / 非今日」");
        }
      }
    } catch (err) {
      showTempHint(String(err), true);
    }
  };

  const handleToggleComplete = async (id: string) => {
    if (busyIdsRef.current.has(id)) return;
    busyIdsRef.current.add(id);
    setBusyIds((prev) => ({ ...prev, [id]: true }));
    try {
      const next = await api.toggleTaskComplete(id);
      setSnapshot(next);
    } finally {
      busyIdsRef.current.delete(id);
      setBusyIds((prev) => ({ ...prev, [id]: false }));
    }
  };

  const startEdit = (task: Task) => {
    setEditingId(task.id);
    setEditTitle(task.title);
    setEditTime(task.reminder_time ?? "");
    setEditDate(task.reminder_date ?? "");
    setEditRepeat(task.repeat.type);
    setEditWeeklyDays(task.repeat.type === "weekly" ? task.repeat.days : [1, 2, 3, 4, 5]);
  };

  const handleSaveEdit = async (task: Task) => {
    const clean = editTitle.trim();
    if (!clean) {
      showTempHint("标题不能为空", true);
      return;
    }
    const cleanTime = editTime.trim() || null;
    const rule: RepeatRule = cleanTime
      ? buildRepeatRule(editRepeat, editWeeklyDays)
      : { type: "none" };
    const cleanDate = rule.type === "none" && editDate.trim() ? editDate.trim() : null;

    try {
      const next = await api.updateTask({
        id: task.id,
        title: clean,
        reminderTime: cleanTime,
        reminderDate: cleanDate,
        repeat: rule,
        pinned: task.pinned,
      });
      setSnapshot(next);
      setEditingId(null);
    } catch (err) {
      showTempHint(String(err), true);
    }
  };

  const toggleDay = (days: number[], setDays: (v: number[]) => void, day: number) => {
    if (days.includes(day)) {
      if (days.length > 1) setDays(days.filter((d) => d !== day));
    } else {
      setDays([...days, day].sort((a, b) => a - b));
    }
  };

  if (!snapshot) {
    return null;
  }

  const renderTaskRow = (task: Task, allowCheck: boolean) => {
    if (editingId === task.id) {
      return (
        <div key={task.id} ref={editBoxRef} className="task-edit-box">
          <input
            className="mini-input"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSaveEdit(task);
              if (e.key === "Escape") setEditingId(null);
            }}
            autoFocus
          />
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="time"
              className="mini-input"
              value={editTime}
              onChange={(e) => setEditTime(e.target.value)}
            />
            {editTime && (
              <select
                className="mini-select"
                value={editRepeat}
                onChange={(e) => setEditRepeat(e.target.value as RepeatChoice)}
              >
                <option value="cn_workday">工作日</option>
                <option value="daily">每天</option>
                <option value="weekly">每周几</option>
                <option value="none">单次</option>
              </select>
            )}
            {editTime && editRepeat === "none" && (
              <input
                type="date"
                className="mini-input"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
              />
            )}
          </div>
          {editTime && editRepeat === "weekly" && (
            <div className="weekday-picker">
              {WEEKDAY_LABELS.map((w) => (
                <button
                  key={w.day}
                  type="button"
                  className={`weekday-chip ${editWeeklyDays.includes(w.day) ? "selected" : ""}`}
                  onClick={() => toggleDay(editWeeklyDays, setEditWeeklyDays, w.day)}
                >
                  {w.label}
                </button>
              ))}
            </div>
          )}
          <div className="task-edit-actions">
            <button type="button" className="btn-xs" onClick={() => setEditingId(null)}>
              取消
            </button>
            <button type="button" className="btn-xs primary" onClick={() => handleSaveEdit(task)}>
              保存
            </button>
          </div>
        </div>
      );
    }

    const overdue = isTaskOverdue(task, snapshot.today);
    const repeatLabel = formatRepeatLabel(task.repeat, task.reminder_date);

    return (
      <div key={task.id} className={`task-item ${task.completed ? "completed" : ""}`}>
        {allowCheck ? (
          <button
            type="button"
            className={`task-check ${task.completed ? "checked" : ""}`}
            disabled={!!busyIds[task.id]}
            onClick={() => handleToggleComplete(task.id)}
            aria-label={task.completed ? "标为未完成" : "标为已完成"}
          >
            {task.completed && <IconCheck />}
          </button>
        ) : (
          <span className="task-dot-planned" title="非今日循环任务" />
        )}

        <div
          className="task-content"
          onDoubleClick={() => startEdit(task)}
          title="双击编辑待办"
        >
          <div className="task-title">{task.title}</div>
          {(task.reminder_time || repeatLabel || overdue || task.pinned) && (
            <div className="task-meta">
              {task.pinned && <span className="pill pinned">置顶</span>}
              {overdue && <span className="pill overdue">已逾期</span>}
              {task.reminder_time && (
                <span className="pill">
                  <IconBell />
                  {task.reminder_time}
                  {repeatLabel ? ` · ${repeatLabel}` : ""}
                </span>
              )}
              {!task.reminder_time && repeatLabel && <span className="pill">{repeatLabel}</span>}
            </div>
          )}
        </div>

        <div className="task-actions">
          {!task.completed && (
            <button
              type="button"
              className={`icon-btn ${task.pinned ? "active" : ""}`}
              title={task.pinned ? "取消置顶" : "置顶"}
              onClick={() => api.toggleTaskPin(task.id).then(setSnapshot)}
            >
              <IconPin filled={task.pinned} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title="编辑"
            onClick={() => startEdit(task)}
          >
            <IconEdit />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            title="删除"
            onClick={() => api.deleteTask(task.id).then(setSnapshot)}
          >
            <IconTrash />
          </button>
        </div>
      </div>
    );
  };

  const dockMascotInline =
    showMascot && mascotPos === "bottom_right" && visualStyle === "floating_pills";
  const overlayMascot = showMascot && !dockMascotInline;

  const shellStyle =
    showMascot && mascotPos === "top"
      ? { paddingTop: Math.max(42, Math.round(desktopMascotSize * 0.90)) }
      : undefined;

  return (
    <div className="desktop-shell" data-visual-style={visualStyle} style={shellStyle}>
      {!isMobile && !snapshot.settings.locked && (
        <>
          <div className="resize-edge resize-n" onMouseDown={handleResizeStart("North")} />
          <div className="resize-edge resize-s" onMouseDown={handleResizeStart("South")} />
          <div className="resize-edge resize-e" onMouseDown={handleResizeStart("East")} />
          <div className="resize-edge resize-w" onMouseDown={handleResizeStart("West")} />
          <div className="resize-edge resize-nw" onMouseDown={handleResizeStart("NorthWest")} />
          <div className="resize-edge resize-ne" onMouseDown={handleResizeStart("NorthEast")} />
          <div className="resize-edge resize-sw" onMouseDown={handleResizeStart("SouthWest")} title="拖动调整窗口大小" />
          <div className="resize-edge resize-se" onMouseDown={handleResizeStart("SouthEast")} />
        </>
      )}

      {overlayMascot && activeMascot && (
        <div
          className={`desktop-mascot-overlay ${
            mascotPos === "top" ? "pos-top" : "pos-bottom-right"
          }`}
        >
          {mascotBubble && <div className="desktop-mascot-bubble">{mascotBubble}</div>}
          <button
            type="button"
            className="desktop-mascot-btn"
            title={`${activeMascot.name}（点击互动，可在设置里调整位置与大小）`}
            onClick={handleMascotClick}
          >
            <MascotAvatar mascot={activeMascot} size={desktopMascotSize} />
          </button>
        </div>
      )}

      <div ref={cardRef} className="desktop-card">
        <div
          className={`desktop-header ${snapshot.settings.locked ? "locked" : ""}`}
          onMouseDown={handleHeaderMouseDown}
        >
          <div className="desktop-title-group">
            <span className="desktop-title">
              今日清单
              {visualStyle === "anime_card" && activeMascot && (
                <span className="anime-mascot-chip">
                  {activeMascot.id === "hajimi" ? "★" : "✦"} {activeMascot.name}
                </span>
              )}
            </span>
            <span className="desktop-date">{formatHeaderDate(snapshot.today)}</span>
          </div>
          <div className="desktop-header-actions">
            <button
              type="button"
              className={`icon-btn ${visualStyle === "anime_card" ? "active" : ""}`}
              title={
                visualStyle === "anime_card"
                  ? "当前：角色手账卡片（点击切到无框悬浮胶囊）"
                  : "当前：无框悬浮胶囊（点击切到角色手账卡片）"
              }
              onClick={handleToggleVisualStyle}
            >
              <IconSparkles />
            </button>
            {!isMobile && (
              <button
                type="button"
                className={`icon-btn ${snapshot.settings.locked ? "active" : ""}`}
                title={snapshot.settings.locked ? "已锁定位置（点击解锁）" : "锁定桌面位置"}
                onClick={handleToggleLock}
              >
                <IconLock locked={snapshot.settings.locked} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              title="打开设置"
              onClick={() => {
                if (isMobile && onOpenSettings) {
                  onOpenSettings();
                } else {
                  api.openSettingsWindow();
                }
              }}
            >
              <IconSettings />
            </button>
          </div>
        </div>

        {isMobile && showOverlayPrompt && !overlayPromptDismissed && (
          <div className="mobile-overlay-banner">
            <span className="mobile-overlay-banner-text">
              开启悬浮窗权限，到点直接弹在其他 App 和桌面壁纸上方
            </span>
            <div className="mobile-overlay-banner-actions">
              <button
                type="button"
                className="mobile-overlay-banner-btn"
                onClick={() => requestAndroidOverlayPermission()}
              >
                去开启
              </button>
              <button
                type="button"
                className="mobile-overlay-banner-close"
                aria-label="关闭提示"
                onClick={() => setOverlayPromptDismissed(true)}
              >
                ×
              </button>
            </div>
          </div>
        )}

        <form className="quick-add" onSubmit={handleCreateTask}>
          <div className="quick-add-row">
            <input
              ref={inputRef}
              className="quick-add-input"
              placeholder="记一件事，回车添加..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <button
              type="button"
              className={`icon-btn ${showSchedule ? "active" : ""}`}
              title="设置定时提醒"
              onClick={() => {
                setShowSchedule((v) => !v);
                if (!showSchedule && !reminderTime) {
                  setReminderTime("18:00");
                }
              }}
            >
              <IconBell />
            </button>
            <button type="submit" className="quick-add-submit" title="添加">
              <IconPlus />
            </button>
          </div>

          {showSchedule && (
            <div className="quick-add-schedule">
              <input
                type="time"
                className="mini-input"
                value={reminderTime}
                onChange={(e) => setReminderTime(e.target.value)}
              />
              <select
                className="mini-select"
                value={repeatChoice}
                onChange={(e) => setRepeatChoice(e.target.value as RepeatChoice)}
              >
                <option value="cn_workday">工作日（含调休）</option>
                <option value="daily">每天</option>
                <option value="weekly">每周几</option>
                <option value="none">单次</option>
              </select>
              {repeatChoice === "none" && (
                <input
                  type="date"
                  className="mini-input"
                  value={reminderDate || snapshot.today}
                  onChange={(e) => setReminderDate(e.target.value)}
                />
              )}
              {repeatChoice === "weekly" && (
                <div className="weekday-picker">
                  {WEEKDAY_LABELS.map((w) => (
                    <button
                      key={w.day}
                      type="button"
                      className={`weekday-chip ${weeklyDays.includes(w.day) ? "selected" : ""}`}
                      onClick={() => toggleDay(weeklyDays, setWeeklyDays, w.day)}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </form>

        {hint && <div className={`inline-hint ${hint.isError ? "error" : ""}`}>{hint.text}</div>}

        <div ref={taskListRef} className="task-list-body scroller">
          {grouped.todayActive.length === 0 ? (
            <div className="empty-state">
              今天还没有待办，试试加一条「18:00 工作日 打下班卡」吧～
            </div>
          ) : (
            grouped.todayActive.map((t) => renderTaskRow(t, true))
          )}

          {grouped.plannedOffDay.length > 0 && (
            <div className="collapsible-section">
              <button
                type="button"
                className="collapsible-toggle"
                onClick={() => setPlannedOpen((v) => !v)}
              >
                <IconChevron open={plannedOpen} />
                <span>计划中 / 非今日 ({grouped.plannedOffDay.length})</span>
              </button>
              {plannedOpen &&
                grouped.plannedOffDay.map((t) => renderTaskRow(t, t.repeat.type === "none"))}
            </div>
          )}

          {grouped.todayCompleted.length > 0 && (
            <div className="collapsible-section">
              <button
                type="button"
                className="collapsible-toggle"
                onClick={() => setCompletedOpen((v) => !v)}
              >
                <IconChevron open={completedOpen} />
                <span>今日已完成 ({grouped.todayCompleted.length})</span>
              </button>
              {completedOpen && grouped.todayCompleted.map((t) => renderTaskRow(t, true))}
            </div>
          )}
        </div>

        {dockMascotInline && activeMascot && (
          <div className="desktop-mascot-dock">
            {mascotBubble && <div className="desktop-mascot-bubble">{mascotBubble}</div>}
            <button
              type="button"
              className="desktop-mascot-btn"
              title={`${activeMascot.name}（点击互动，可在设置里调整位置与大小）`}
              onClick={handleMascotClick}
            >
              <MascotAvatar mascot={activeMascot} size={desktopMascotSize} />
            </button>
          </div>
        )}

        {overlayMascot && mascotPos === "bottom_right" && (
          <div
            className="anime-mascot-spacer"
            style={{ height: Math.max(40, desktopMascotSize - 4) }}
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );
}
