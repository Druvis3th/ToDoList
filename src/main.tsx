import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./styles/theme.css";
import "./styles/mobile.css";
import { api, subscribeSnapshot } from "./api";
import type { AppSnapshot } from "./types";
import {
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

  useEffect(() => {
    let active = true;

    const scheduleNotificationSync = (snap: AppSnapshot) => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = window.setTimeout(async () => {
        if (!active) return;
        try {
          const upcoming = await api.getUpcomingNotifications();
          if (!active) return;
          const mascotName =
            snap.mascots.find((m) => m.id === snap.settings.active_mascot_id)?.name ?? "大肥鱼";
          await syncMobileNotifications(upcoming, mascotName, snap.settings.sound_enabled);
        } catch {
          // ignore sync errors
        }
      }, 300);
    };

    ensureNotificationPermission()
      .then(() => api.getSnapshot())
      .then((snap) => {
        if (active) scheduleNotificationSync(snap);
      })
      .catch(() => {});

    const unlistenPromise = subscribeSnapshot((snap) => {
      if (active) scheduleNotificationSync(snap);
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        api
          .getSnapshot()
          .then((snap) => {
            if (active) scheduleNotificationSync(snap);
          })
          .catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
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
