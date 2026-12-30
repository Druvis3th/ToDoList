import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles/theme.css";
import "./styles/mobile.css";
import { api, subscribeSnapshot } from "./api";
import type { AppSnapshot } from "./types";
import {
  canDrawAndroidOverlays,
  consumePendingAndroidOverlayActions,
  dismissAndroidOverlayForTask,
  showAndroidOverlayForItem,
  syncAndroidOverlayState,
} from "./utils/androidOverlay";
import {
  cancelScheduledMobileNotifications,
  ensureNotificationPermission,
  syncMobileNotifications,
} from "./utils/mobileNotifications";
import { DesktopWidget } from "./views/DesktopWidget";
import { ReminderPopup } from "./views/ReminderPopup";
import { SettingsWindow } from "./views/SettingsWindow";

const INITIAL_MOBILE_GUESS = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
document.documentElement.dataset.platform = INITIAL_MOBILE_GUESS ? "mobile" : "desktop";

function MobileApp() {
  const [page, setPage] = useState<"home" | "settings">("home");
  const syncTimerRef = useRef<number | null>(null);
  const drainingRef = useRef<boolean>(false);
  const pushedOverlayKeysRef = useRef<Set<string>>(new Set());
  const prevPopupIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let active = true;

    const scheduleReminderSync = (snap: AppSnapshot) => {
      // Dismiss any native overlay for tasks that were completed/snoozed inside the app
      const currentPopupIds = new Set(snap.popup.items.map((item) => item.task_id));
      for (const prevId of prevPopupIdsRef.current) {
        if (!currentPopupIds.has(prevId)) {
          dismissAndroidOverlayForTask(prevId);
        }
      }
      prevPopupIdsRef.current = currentPopupIds;

      // If app is backgrounded while Rust's 1s ticker fires a due reminder, show native overlay
      if (document.visibilityState !== "visible" && canDrawAndroidOverlays()) {
        for (const item of snap.popup.items) {
          const key = `${item.task_id}:${item.snooze_count}:${item.reminder_time}`;
          if (!pushedOverlayKeysRef.current.has(key)) {
            if (showAndroidOverlayForItem(item)) {
              pushedOverlayKeysRef.current.add(key);
            }
          }
        }
      } else if (snap.popup.items.length === 0) {
        pushedOverlayKeysRef.current.clear();
      }

      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(async () => {
        if (!active) return;
        try {
          const upcoming = await api.getUpcomingNotifications();
          if (!active) return;

          // Native Android AlarmManager + OverlayService handles both floating bubble cards
          // and high-priority fallback notifications when overlay permission is missing.
          const handledByNative = syncAndroidOverlayState(snap, upcoming);
          if (handledByNative) {
            await cancelScheduledMobileNotifications();
            return;
          }

          const mascotName =
            snap.mascots.find((m) => m.id === snap.settings.active_mascot_id)?.name ?? "大肥鱼";
          await syncMobileNotifications(upcoming, mascotName, snap.settings.sound_enabled);
        } catch {
          // ignore sync errors
        }
      }, 250);
    };

    const drainAndSync = async () => {
      if (!active || drainingRef.current) return;
      drainingRef.current = true;
      try {
        const updatedFromNative = await consumePendingAndroidOverlayActions({
          completeReminder: (taskId) => api.completeReminder(taskId),
          snoozeReminder: (taskId, minutes) => api.snoozeReminder(taskId, minutes),
        });
        if (!active) return;
        const snap = updatedFromNative ?? (await api.getSnapshot());
        if (active) scheduleReminderSync(snap);
      } catch {
        // ignore transient errors
      } finally {
        drainingRef.current = false;
      }
    };

    ensureNotificationPermission()
      .then(() => drainAndSync())
      .catch(() => drainAndSync());

    const unlistenPromise = subscribeSnapshot((snap) => {
      if (active) scheduleReminderSync(snap);
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void drainAndSync();
      }
    };
    const onNativeAction = () => {
      void drainAndSync();
    };
    const onNativeResume = () => {
      void drainAndSync();
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("desktodo-native-action", onNativeAction);
    window.addEventListener("desktodo-native-resume", onNativeResume);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("desktodo-native-action", onNativeAction);
      window.removeEventListener("desktodo-native-resume", onNativeResume);
      unlistenPromise.then((u) => u());
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, []);

  return (
    <div className="mobile-app-frame">
      {page === "settings" ? (
        <SettingsWindow isMobile onBack={() => setPage("home")} />
      ) : (
        <DesktopWidget isMobile onOpenSettings={() => setPage("settings")} />
      )}
      <ReminderPopup isMobile />
    </div>
  );
}

function RootRouter() {
  const [mobile, setMobile] = useState<boolean>(INITIAL_MOBILE_GUESS);

  useEffect(() => {
    let active = true;
    api
      .isMobile()
      .then((res) => {
        if (!active) return;
        document.documentElement.dataset.platform = res ? "mobile" : "desktop";
        setMobile(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  if (mobile) {
    return <MobileApp />;
  }

  const hash = window.location.hash || "#desktop";
  if (hash === "#popup") {
    return <ReminderPopup />;
  }
  if (hash === "#settings") {
    return <SettingsWindow />;
  }
  return <DesktopWidget />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootRouter />
  </StrictMode>
);
