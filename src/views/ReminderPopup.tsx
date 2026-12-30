import { useEffect, useMemo, useRef, useState } from "react";
import { api, subscribeSnapshot } from "../api";
import { IconBell, IconCheck } from "../components/Icons";
import { MascotAvatar, mascotTheme } from "../components/MascotAvatar";
import type { ActiveReminderItem, AppSnapshot, Mascot } from "../types";
import { shouldFadeAndDismissAfterPraise } from "../utils/popupLifecycle";
import "../styles/popup.css";

function pickLine(lines: string[], seed: string, fallback: string): string {
  if (!lines.length) return fallback;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return lines[hash % lines.length] || fallback;
}

interface ReminderPopupProps {
  isMobile?: boolean;
}

export function ReminderPopup({ isMobile = false }: ReminderPopupProps = {}) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [praiseText, setPraiseText] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  const [pulsing, setPulsing] = useState(false);
  const [busy, setBusy] = useState(false);

  const praiseItemRef = useRef<ActiveReminderItem | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const praiseTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const latestQueueLenRef = useRef<number>(0);
  const busyRef = useRef<boolean>(false);

  const clearTransitionTimers = () => {
    if (praiseTimerRef.current) {
      window.clearTimeout(praiseTimerRef.current);
      praiseTimerRef.current = null;
    }
    if (fadeTimerRef.current) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  };

  useEffect(() => {
    let active = true;
    api.getSnapshot().then((snap) => {
      if (active) {
        latestQueueLenRef.current = snap.popup.items.length;
        setSnapshot(snap);
      }
    });
    const unlisten = subscribeSnapshot((snap) => {
      if (active) {
        latestQueueLenRef.current = snap.popup.items.length;
        setSnapshot(snap);
      }
    });
    return () => {
      active = false;
      unlisten.then((u) => u());
      clearTransitionTimers();
    };
  }, []);

  // Recover immediately if a new reminder arrives while fading out
  useEffect(() => {
    const len = snapshot?.popup.items.length ?? 0;
    latestQueueLenRef.current = len;
    if (fading && len > 0) {
      clearTransitionTimers();
      praiseItemRef.current = null;
      busyRef.current = false;
      setFading(false);
      setPraiseText(null);
      setBusy(false);
    }
  }, [snapshot?.popup.items.length, fading]);

  useEffect(() => {
    if (!snapshot) return;
    document.documentElement.dataset.theme = snapshot.settings.theme;
    const mid = snapshot.settings.active_mascot_id;
    document.documentElement.dataset.mascotTheme = mascotTheme(mid);
  }, [snapshot?.settings.theme, snapshot?.settings.active_mascot_id]);

  const currentItem: ActiveReminderItem | null = useMemo(() => {
    if (praiseText && praiseItemRef.current) return praiseItemRef.current;
    return snapshot?.popup.items[0] ?? null;
  }, [snapshot?.popup.items, praiseText]);

  const activeMascot: Mascot | undefined = useMemo(() => {
    if (!snapshot) return undefined;
    return (
      snapshot.mascots.find((m) => m.id === snapshot.settings.active_mascot_id) ??
      snapshot.mascots[0]
    );
  }, [snapshot]);

  // Trigger gentle silent breathing border if unacknowledged for 2 minutes
  useEffect(() => {
    setPulsing(false);
    if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    if (!currentItem || praiseText) return;
    pulseTimerRef.current = window.setTimeout(() => {
      setPulsing(true);
    }, 120_000);
    return () => {
      if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    };
  }, [currentItem?.task_id, currentItem?.snooze_count, praiseText]);

  if (!snapshot || !currentItem) {
    return null;
  }

  const queueCount = snapshot.popup.items.length;
  const isMascotMode = snapshot.settings.popup_style === "mascot";
  const snoozeOptions = Array.from(
    new Set([snapshot.settings.default_snooze_minutes, 5, 10, 15])
  )
    .sort((a, b) => a - b)
    .slice(0, 3);

  const dialogueLine = praiseText
    ? praiseText
    : currentItem.snooze_count >= 1
      ? pickLine(
          activeMascot?.lines.snooze ?? [],
          `${currentItem.task_id}:${currentItem.snooze_count}`,
          "已经推迟过啦，快去处理吧！"
        )
      : pickLine(
          activeMascot?.lines.initial ?? [],
          currentItem.task_id,
          "到点啦！别忘了处理这件事哦～"
        );

  const handleComplete = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const completedItem = currentItem;
    praiseItemRef.current = completedItem;

    try {
      const next = await api.completeReminder(completedItem.task_id);
      latestQueueLenRef.current = next.popup.items.length;
      setSnapshot(next);

      if (isMascotMode) {
        const line = pickLine(
          activeMascot?.lines.complete ?? [],
          `${completedItem.task_id}:done`,
          "太棒啦！任务完成～"
        );
        setPraiseText(line);
        clearTransitionTimers();
        praiseTimerRef.current = window.setTimeout(() => {
          praiseTimerRef.current = null;
          if (shouldFadeAndDismissAfterPraise(latestQueueLenRef.current)) {
            setFading(true);
            fadeTimerRef.current = window.setTimeout(() => {
              fadeTimerRef.current = null;
              if (shouldFadeAndDismissAfterPraise(latestQueueLenRef.current)) {
                api.dismissTestOrEmptyPopup().catch(() => {});
              }
              praiseItemRef.current = null;
              busyRef.current = false;
              setFading(false);
              setPraiseText(null);
              setBusy(false);
            }, 240);
          } else {
            praiseItemRef.current = null;
            busyRef.current = false;
            setPraiseText(null);
            setBusy(false);
          }
        }, 1200);
      } else {
        praiseItemRef.current = null;
        if (shouldFadeAndDismissAfterPraise(latestQueueLenRef.current)) {
          await api.dismissTestOrEmptyPopup();
        }
        busyRef.current = false;
        setBusy(false);
      }
    } catch {
      praiseItemRef.current = null;
      busyRef.current = false;
      setPraiseText(null);
      setBusy(false);
    }
  };

  const handleSnooze = async (minutes: number) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const next = await api.snoozeReminder(currentItem.task_id, minutes);
      latestQueueLenRef.current = next.popup.items.length;
      setSnapshot(next);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const wrapMobile = (content: React.ReactNode) =>
    isMobile ? (
      <div className="mobile-popup-backdrop">
        <div className="mobile-popup-sheet">{content}</div>
      </div>
    ) : (
      content
    );

  if (!isMascotMode) {
    return wrapMobile(
      <div className={`popup-root ${fading ? "fading" : ""}`}>
        <div className={`popup-minimal-card ${pulsing ? "pulsing" : ""}`}>
          <div className="popup-bubble-header">
            <span className="popup-mascot-name">
              <IconBell />
              定时提醒
            </span>
            <div className="popup-badges">
              {currentItem.is_overdue && <span className="popup-badge overdue">已逾期</span>}
              {currentItem.is_test && <span className="popup-badge">预览</span>}
              {queueCount > 1 && <span className="popup-badge queue">1 / {queueCount}</span>}
            </div>
          </div>

          <div className="popup-task-box">
            <span className="popup-task-title" title={currentItem.title}>
              {currentItem.title}
            </span>
            {currentItem.reminder_time && (
              <span className="popup-task-time">{currentItem.reminder_time}</span>
            )}
          </div>

          <div className="popup-actions">
            <button
              type="button"
              className="popup-btn-primary"
              disabled={busy}
              onClick={handleComplete}
            >
              <IconCheck />
              已完成
            </button>
            <div className="popup-snooze-group">
              {snoozeOptions.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  className="popup-btn-snooze"
                  disabled={busy}
                  onClick={() => handleSnooze(mins)}
                >
                  {mins}分后
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return wrapMobile(
    <div className={`popup-root ${fading ? "fading" : ""}`}>
      <div className="popup-mascot-layout">
        <div className={`popup-mascot-figure ${praiseText ? "celebrate" : ""}`}>
          <MascotAvatar mascot={activeMascot} size={snapshot.settings.popup_mascot_size ?? 136} />
        </div>

        <div className={`popup-bubble ${pulsing ? "pulsing" : ""}`}>
          <div className="popup-bubble-header">
            <span className="popup-mascot-name">{activeMascot?.name ?? "大肥鱼"}</span>
            <div className="popup-badges">
              {currentItem.is_overdue && <span className="popup-badge overdue">已逾期</span>}
              {currentItem.is_test && <span className="popup-badge">预览</span>}
              {queueCount > 1 && <span className="popup-badge queue">1 / {queueCount}</span>}
            </div>
          </div>

          <div className={`popup-dialogue ${praiseText ? "praise" : ""}`}>{dialogueLine}</div>

          <div className="popup-task-box">
            <span className="popup-task-title" title={currentItem.title}>
              {currentItem.title}
            </span>
            {currentItem.reminder_time && (
              <span className="popup-task-time">{currentItem.reminder_time}</span>
            )}
          </div>

          {!praiseText && (
            <div className="popup-actions">
              <button
                type="button"
                className="popup-btn-primary"
                disabled={busy}
                onClick={handleComplete}
              >
                <IconCheck />
                已完成
              </button>
              <div className="popup-snooze-group">
                {snoozeOptions.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    className="popup-btn-snooze"
                    disabled={busy}
                    onClick={() => handleSnooze(mins)}
                  >
                    {mins}分后
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
