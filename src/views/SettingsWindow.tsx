import { useEffect, useMemo, useRef, useState } from "react";
import { api, subscribeSnapshot } from "../api";
import { MascotAvatar, mascotTheme } from "../components/MascotAvatar";
import {
  canDrawAndroidOverlays,
  canScheduleAndroidExactAlarms,
  getAndroidDiagnosticLog,
  getLastAndroidOverlayError,
  hasAndroidOverlayBridge,
  isAndroidGuardServiceRunning,
  isAndroidIgnoringBatteryOptimizations,
  openAndroidAppDetailsSettings,
  openAndroidOppoAutoStartSettings,
  requestAndroidExactAlarmPermission,
  requestAndroidIgnoreBatteryOptimizations,
  requestAndroidOverlayPermission,
  syncAndroidOverlayState,
  triggerAndroidTestOverlay,
} from "../utils/androidOverlay";
import {
  checkNotificationPermission,
  ensureNotificationPermission,
  sendTestMobileNotification,
} from "../utils/mobileNotifications";
import type {
  AppSnapshot,
  DesktopLayerMode,
  DesktopMascotPosition,
  Mascot,
  PopupPosition,
  PopupStyle,
  Settings,
  ThemeMode,
  VisualStyle,
} from "../types";
import "../styles/settings.css";

type SettingsTab = "reminder" | "mascots" | "desktop" | "system";

interface SettingsWindowProps {
  isMobile?: boolean;
  onBack?: () => void;
}

export function SettingsWindow({ isMobile = false, onBack }: SettingsWindowProps = {}) {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [tab, setTab] = useState<SettingsTab>("reminder");
  const [banner, setBanner] = useState<{ text: string; isError?: boolean } | null>(null);
  const [notifGranted, setNotifGranted] = useState<boolean>(false);
  const [overlaySupported, setOverlaySupported] = useState<boolean>(false);
  const [overlayGranted, setOverlayGranted] = useState<boolean>(false);
  const [batteryExempt, setBatteryExempt] = useState<boolean>(true);
  const [guardRunning, setGuardRunning] = useState<boolean>(false);
  const [exactAlarmGranted, setExactAlarmGranted] = useState<boolean>(true);
  const [lastOverlayError, setLastOverlayError] = useState<string>("");
  const [diagLog, setDiagLog] = useState<string>("");
  const [localOpacity, setLocalOpacity] = useState<number>(0.34);
  const [localDesktopSize, setLocalDesktopSize] = useState<number>(76);
  const [localPopupSize, setLocalPopupSize] = useState<number>(136);
  const [localWinW, setLocalWinW] = useState<number>(340);
  const [localWinH, setLocalWinH] = useState<number>(480);
  const opacityTimerRef = useRef<number | null>(null);
  const desktopSizeTimerRef = useRef<number | null>(null);
  const popupSizeTimerRef = useRef<number | null>(null);
  const winSizeTimerRef = useRef<number | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const holidayInputRef = useRef<HTMLInputElement>(null);

  // Mascot editing state
  const [selectedMascotId, setSelectedMascotId] = useState<string>("dafeiyu");
  const [editName, setEditName] = useState("");
  const [editInitial, setEditInitial] = useState("");
  const [editSnooze, setEditSnooze] = useState("");
  const [editComplete, setEditComplete] = useState("");

  // New custom mascot form
  const [showAddMascot, setShowAddMascot] = useState(false);
  const [newName, setNewName] = useState("");
  const [newImagePath, setNewImagePath] = useState("");
  const [newImagePayload, setNewImagePayload] = useState<{
    name: string;
    ext: string;
    bytes: number[];
  } | null>(null);
  const [newInitial, setNewInitial] = useState("到点啦！快去处理这件事哦～");
  const [newSnooze, setNewSnooze] = useState("已经推迟过啦，这次别再忘咯！");
  const [newComplete, setNewComplete] = useState("太棒啦，顺利完成！");

  useEffect(() => {
    let active = true;
    api.getSnapshot().then((snap) => {
      if (active) {
        setSnapshot(snap);
        setSelectedMascotId(snap.settings.active_mascot_id);
      }
    });
    const refreshMobilePermissions = () => {
      if (!isMobile) return;
      checkNotificationPermission().then((ok) => {
        if (active) setNotifGranted(ok);
      });
      if (active) {
        setOverlaySupported(hasAndroidOverlayBridge());
        setOverlayGranted(canDrawAndroidOverlays());
        setBatteryExempt(isAndroidIgnoringBatteryOptimizations());
        setGuardRunning(isAndroidGuardServiceRunning());
        setExactAlarmGranted(canScheduleAndroidExactAlarms());
        setLastOverlayError(getLastAndroidOverlayError());
        setDiagLog(getAndroidDiagnosticLog());
      }
    };

    refreshMobilePermissions();

    const onMobileResume = () => refreshMobilePermissions();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refreshMobilePermissions();
    };
    if (isMobile) {
      window.addEventListener("desktodo-native-resume", onMobileResume);
      document.addEventListener("visibilitychange", onVisibilityChange);
    }

    const unlisten = subscribeSnapshot((snap) => {
      if (active) setSnapshot(snap);
    });
    return () => {
      active = false;
      if (isMobile) {
        window.removeEventListener("desktodo-native-resume", onMobileResume);
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      unlisten.then((u) => u());
    };
  }, [isMobile]);

  useEffect(() => {
    if (!snapshot) return;
    document.documentElement.dataset.theme = snapshot.settings.theme;
    const mid = snapshot.settings.active_mascot_id;
    document.documentElement.dataset.mascotTheme = mascotTheme(mid);
    setLocalOpacity(snapshot.settings.opacity);
    setLocalDesktopSize(snapshot.settings.desktop_mascot_size ?? 76);
    setLocalPopupSize(snapshot.settings.popup_mascot_size ?? 136);
    if (snapshot.settings.widget_bounds) {
      const dpr = window.devicePixelRatio || 1;
      setLocalWinW(
        Math.max(260, Math.min(720, Math.round(snapshot.settings.widget_bounds.width / dpr)))
      );
      setLocalWinH(
        Math.max(280, Math.min(960, Math.round(snapshot.settings.widget_bounds.height / dpr)))
      );
    }
  }, [
    snapshot?.settings.theme,
    snapshot?.settings.opacity,
    snapshot?.settings.desktop_mascot_size,
    snapshot?.settings.popup_mascot_size,
    snapshot?.settings.active_mascot_id,
    snapshot?.settings.widget_bounds,
  ]);

  useEffect(() => {
    return () => {
      if (opacityTimerRef.current) window.clearTimeout(opacityTimerRef.current);
      if (desktopSizeTimerRef.current) window.clearTimeout(desktopSizeTimerRef.current);
      if (popupSizeTimerRef.current) window.clearTimeout(popupSizeTimerRef.current);
      if (winSizeTimerRef.current) window.clearTimeout(winSizeTimerRef.current);
    };
  }, []);

  const editingMascot: Mascot | undefined = useMemo(() => {
    if (!snapshot) return undefined;
    return (
      snapshot.mascots.find((m) => m.id === selectedMascotId) ?? snapshot.mascots[0]
    );
  }, [snapshot, selectedMascotId]);

  useEffect(() => {
    if (!editingMascot) return;
    setEditName(editingMascot.name);
    setEditInitial(editingMascot.lines.initial.join("\n"));
    setEditSnooze(editingMascot.lines.snooze.join("\n"));
    setEditComplete(editingMascot.lines.complete.join("\n"));
  }, [editingMascot?.id]);

  const flash = (text: string, isError = false) => {
    setBanner({ text, isError });
    window.setTimeout(() => {
      setBanner((prev) => (prev?.text === text ? null : prev));
    }, 3000);
  };

  if (!snapshot) return null;

  const patchSettings = async (patch: Partial<Settings>) => {
    try {
      const next = await api.updateSettings({ ...snapshot.settings, ...patch });
      setSnapshot(next);
    } catch (err) {
      flash(String(err), true);
    }
  };

  const handleSaveMascot = async () => {
    if (!editingMascot) return;
    try {
      const next = await api.updateMascot({
        ...editingMascot,
        name: editName,
        lines: {
          initial: editInitial.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          snooze: editSnooze.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
          complete: editComplete.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        },
      });
      setSnapshot(next);
      flash(`已保存「${editName}」的台词设置`);
    } catch (err) {
      flash(String(err), true);
    }
  };

  const handlePickImage = async () => {
    if (isMobile) {
      imageInputRef.current?.click();
      return;
    }
    const picked = await api.pickFile("选择角色立绘图片", "角色图片", ["png", "gif", "webp"]);
    if (picked) {
      setNewImagePath(picked);
    }
  };

  const handleMobileImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    if (!["png", "gif", "webp"].includes(ext)) {
      flash("仅支持 PNG、GIF 或 WebP 图片文件", true);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      flash("图片体积不能超过 15 MB", true);
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      setNewImagePayload({
        name: file.name,
        ext,
        bytes: Array.from(new Uint8Array(buf)),
      });
      setNewImagePath(file.name);
    } catch (err) {
      flash(`读取图片失败: ${String(err)}`, true);
    }
  };

  const handleCreateMascot = async () => {
    if (!newName.trim() || (!isMobile && !newImagePath.trim()) || (isMobile && !newImagePayload)) {
      flash("请填写角色名称并选择本地 PNG/GIF/WebP 图片", true);
      return;
    }
    try {
      const linesPayload = {
        initial: newInitial.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        snooze: newSnooze.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
        complete: newComplete.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
      };
      const next =
        isMobile && newImagePayload
          ? await api.addCustomMascotBytes(
              newName.trim(),
              newImagePayload.ext,
              newImagePayload.bytes,
              linesPayload
            )
          : await api.addCustomMascot(newName.trim(), newImagePath.trim(), linesPayload);
      setSnapshot(next);
      setSelectedMascotId(next.settings.active_mascot_id);
      setShowAddMascot(false);
      setNewName("");
      setNewImagePath("");
      setNewImagePayload(null);
      flash("自定义角色导入成功并已设为当前角色！");
    } catch (err) {
      flash(String(err), true);
    }
  };

  const handleDeleteMascot = async (id: string) => {
    try {
      const next = await api.deleteMascot(id);
      setSnapshot(next);
      setSelectedMascotId(next.settings.active_mascot_id);
      flash("已删除自定义角色");
    } catch (err) {
      flash(String(err), true);
    }
  };

  const handleImportHolidays = async () => {
    if (isMobile) {
      holidayInputRef.current?.click();
      return;
    }
    const picked = await api.pickFile("选择中国法定节假日 JSON 文件", "节假日 JSON", ["json"]);
    if (picked) {
      try {
        const next = await api.importHolidayCalendar(picked);
        setSnapshot(next);
        flash(`节假日日历已更新：${next.holidays.label}`);
      } catch (err) {
        flash(String(err), true);
      }
    }
  };

  const handleMobileHolidayChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const raw = await file.text();
      const next = await api.importHolidayCalendarContent(raw);
      setSnapshot(next);
      flash(`节假日日历已更新：${next.holidays.label}`);
    } catch (err) {
      flash(String(err), true);
    }
  };

  const handleRequestOverlayPermission = () => {
    const opened = requestAndroidOverlayPermission();
    if (opened) {
      flash("已跳转系统设置，请打开「允许显示在其他应用上层」后返回");
    } else {
      flash("无法打开系统悬浮窗设置，请手动前往手机设置开启", true);
    }
  };

  const handleRequestExactAlarmPermission = () => {
    const opened = requestAndroidExactAlarmPermission();
    if (opened) {
      flash("已跳转系统设置，请允许「闹钟和提醒」以确保准时弹出");
    } else {
      flash("无法打开精确闹钟设置，请手动前往应用权限中开启", true);
    }
  };

  const handleTestNativeOverlay = async (delayMs: number) => {
    const granted = canDrawAndroidOverlays();
    setOverlayGranted(granted);
    if (!granted) {
      flash("请先开启「显示在其他应用上层」悬浮窗权限", true);
      return;
    }
    try {
      const upcoming = await api.getUpcomingNotifications();
      syncAndroidOverlayState(snapshot, upcoming);
    } catch {
      // ignore sync error before preview
    }
    const ok = triggerAndroidTestOverlay(delayMs);
    if (!ok) {
      flash("悬浮窗启动失败，请确认已在系统设置中开启悬浮窗权限", true);
      return;
    }
    flash(
      delayMs > 0
        ? `将在 ${Math.round(delayMs / 1000)} 秒后弹出跨应用悬浮气泡，现在可以切回桌面或其他 App 查看！`
        : "已弹出系统级悬浮气泡卡片，可拖动位置并点击按钮体验"
    );
  };

  const handleRequestNotifPermission = async () => {
    const ok = await ensureNotificationPermission();
    setNotifGranted(ok);
    flash(
      ok ? "系统通知权限已开启，后台定时提醒已生效" : "未获得系统通知权限，请在手机系统设置中开启",
      !ok
    );
  };

  const handleSendTestNotif = async () => {
    const activeMascotName =
      snapshot.mascots.find((m) => m.id === snapshot.settings.active_mascot_id)?.name ?? "大肥鱼";
    const ok = await sendTestMobileNotification(activeMascotName, snapshot.settings.sound_enabled);
    setNotifGranted(ok);
    flash(
      ok ? "已发送一条测试系统通知，请查看手机通知栏" : "发送失败：请先开启通知权限",
      !ok
    );
  };

  const navTabs: [SettingsTab, string][] = [
    ["reminder", "提醒与弹窗"],
    ["mascots", "角色与台词"],
    ["desktop", isMobile ? "外观风格" : "桌面外观"],
    ["system", isMobile ? "节假日" : "系统与节假日"],
  ];

  return (
    <div className="settings-shell">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/gif,image/webp"
        style={{ display: "none" }}
        onChange={handleMobileImageChange}
      />
      <input
        ref={holidayInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={handleMobileHolidayChange}
      />

      <nav className="settings-nav">
        {isMobile ? (
          <>
            <div className="settings-mobile-topbar">
              {onBack && (
                <button type="button" className="settings-back-btn" onClick={onBack}>
                  ← 返回
                </button>
              )}
              <div className="settings-brand">DeskTodo 设置</div>
            </div>
            <div className="settings-tabs-strip">
              {navTabs.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`settings-nav-btn ${tab === key ? "active" : ""}`}
                  onClick={() => setTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="settings-brand">DeskTodo 设置</div>
            {navTabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`settings-nav-btn ${tab === key ? "active" : ""}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </>
        )}
      </nav>

      <main className="settings-content scroller">
        {banner && (
          <div className={`status-banner ${banner.isError ? "error" : ""}`}>
            {banner.text}
          </div>
        )}

        {tab === "reminder" && (
          <>
            <h2 className="settings-section-title">提醒与弹窗</h2>
            <div className="settings-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>提醒卡片样式</strong>
                  <span>切换二次元角色气泡或极简纯卡片</span>
                </div>
                <div className="segmented">
                  {(
                    [
                      ["mascot", "二次元气泡"],
                      ["minimal", "极简卡片"],
                    ] as [PopupStyle, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={snapshot.settings.popup_style === val ? "active" : ""}
                      onClick={() => patchSettings({ popup_style: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {!isMobile && (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>弹窗出现位置</strong>
                    <span>置顶显示且不强抢键盘焦点</span>
                  </div>
                  <div className="segmented">
                    {(
                      [
                        ["bottom_right", "右下角"],
                        ["top_center", "顶部居中"],
                        ["center", "屏幕正中"],
                      ] as [PopupPosition, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={snapshot.settings.popup_position === val ? "active" : ""}
                        onClick={() => patchSettings({ popup_position: val })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {isMobile && overlaySupported && (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>跨应用悬浮气泡弹窗（推荐开启）</strong>
                    <span>
                      {overlayGranted
                        ? `悬浮窗已授权 · 电池无限制：${batteryExempt ? "已开启" : "未开启"} · 后台守护：${guardRunning ? "运行中" : "待启动"}`
                        : "未开启：授予「显示在其他应用上层」权限后，到点才能直接弹在眼前"}
                      {lastOverlayError ? `（错误：${lastOverlayError}）` : ""}
                    </span>
                    <span style={{ display: "block", marginTop: 4, opacity: 0.85 }}>
                      OPPO / ColorOS 请确认同时开启：① 悬浮窗 ② 忽略电池优化（允许完全后台行为） ③ 自启动管理
                    </span>
                    {diagLog && (
                      <pre
                        style={{
                          marginTop: 6,
                          padding: "6px 8px",
                          borderRadius: 8,
                          background: "var(--surface-hover)",
                          fontSize: 10.5,
                          lineHeight: 1.35,
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-all",
                          maxHeight: 96,
                          overflow: "auto",
                        }}
                      >
                        {diagLog}
                      </pre>
                    )}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <button
                      type="button"
                      className={overlayGranted ? "btn-outline" : "btn-primary"}
                      onClick={handleRequestOverlayPermission}
                    >
                      {overlayGranted ? "① 悬浮窗权限(已开)" : "① 开启悬浮窗权限"}
                    </button>
                    <button
                      type="button"
                      className={batteryExempt ? "btn-outline" : "btn-primary"}
                      onClick={() => {
                        requestAndroidIgnoreBatteryOptimizations();
                        flash("请在弹窗中选择「允许」忽略电池优化，防止切后台被冻结");
                      }}
                    >
                      {batteryExempt ? "② 电池无限制(已开)" : "② 允许后台无限制"}
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => {
                        openAndroidOppoAutoStartSettings();
                        flash("请开启「自启动」与「允许后台活动 / 后台弹出界面」");
                      }}
                    >
                      ③ 自启动与后台权限
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => openAndroidAppDetailsSettings()}
                    >
                      应用详情
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => handleTestNativeOverlay(0)}
                    >
                      立即测试悬浮窗
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => handleTestNativeOverlay(3000)}
                    >
                      3秒后弹出（切桌面测）
                    </button>
                  </div>
                </div>
              )}

              {isMobile && overlaySupported && !exactAlarmGranted && (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>精确闹钟权限</strong>
                    <span>未开启：开启后可确保锁屏或退后台时按分钟精准弹出悬浮窗</span>
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleRequestExactAlarmPermission}
                  >
                    开启精确闹钟
                  </button>
                </div>
              )}

              {isMobile && (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>手机系统通知权限（兜底与通道）</strong>
                    <span>
                      {notifGranted
                        ? "已开启：未开悬浮窗时自动降级通知提醒，并支持后台服务通道"
                        : "未开启：建议同时开启作为未授悬浮窗权限时的兜底提醒"}
                    </span>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <button
                      type="button"
                      className={notifGranted ? "btn-outline" : "btn-primary"}
                      onClick={handleRequestNotifPermission}
                    >
                      {notifGranted ? "重新检查权限" : "开启通知权限"}
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={handleSendTestNotif}
                    >
                      测试通知栏
                    </button>
                  </div>
                </div>
              )}

              <div className="setting-row">
                <div className="setting-label">
                  <strong>默认稍后提醒时长</strong>
                  <span>弹窗中一键推迟的默认分钟数</span>
                </div>
                <div className="segmented">
                  {[5, 10, 15].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className={
                        snapshot.settings.default_snooze_minutes === mins ? "active" : ""
                      }
                      onClick={() => patchSettings({ default_snooze_minutes: mins })}
                    >
                      {mins} 分钟
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>轻提示音</strong>
                  <span>默认关闭（办公室静音防社死），开启后弹出时轻响一声系统提示音</span>
                </div>
                <input
                  type="checkbox"
                  checked={snapshot.settings.sound_enabled}
                  onChange={(e) => patchSettings({ sound_enabled: e.target.checked })}
                />
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>实时预览弹窗效果</strong>
                  <span>
                    {isMobile && overlaySupported && overlayGranted
                      ? "立刻弹出系统级悬浮气泡卡片，查看当前角色与主题效果"
                      : "立刻弹出一次测试卡片查看当前角色与位置"}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    if (isMobile && overlaySupported && overlayGranted) {
                      void handleTestNativeOverlay(0);
                    } else {
                      void api.triggerTestReminder();
                    }
                  }}
                >
                  测试提醒弹窗
                </button>
              </div>
            </div>
          </>
        )}

        {tab === "mascots" && (
          <>
            <div className="setting-row">
              <h2 className="settings-section-title">角色与台词</h2>
              <button
                type="button"
                className="btn-primary"
                onClick={() => setShowAddMascot((v) => !v)}
              >
                {showAddMascot ? "收起导入" : "+ 导入自定义角色"}
              </button>
            </div>

            {showAddMascot && (
              <div className="settings-card">
                <div className="field-group">
                  <label>角色名称</label>
                  <input
                    className="text-input"
                    placeholder="例如：我的桌宠 / 摸鱼猫"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label>立绘图片（支持透明 PNG / 动图 GIF / WebP，最大 15MB）</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      className="text-input"
                      readOnly
                      placeholder="点击右侧按钮选择本地图片..."
                      value={newImagePath}
                    />
                    <button type="button" className="btn-outline" onClick={handlePickImage}>
                      选择文件
                    </button>
                  </div>
                </div>
                <div className="field-group">
                  <label>首次提醒台词（每行一句）</label>
                  <textarea
                    className="text-area"
                    value={newInitial}
                    onChange={(e) => setNewInitial(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label>推迟后再弹催促台词（每行一句）</label>
                  <textarea
                    className="text-area"
                    value={newSnooze}
                    onChange={(e) => setNewSnooze(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label>点击「已完成」夸奖台词（每行一句）</label>
                  <textarea
                    className="text-area"
                    value={newComplete}
                    onChange={(e) => setNewComplete(e.target.value)}
                  />
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button
                    type="button"
                    className="btn-outline"
                    onClick={() => setShowAddMascot(false)}
                  >
                    取消
                  </button>
                  <button type="button" className="btn-primary" onClick={handleCreateMascot}>
                    确认导入并启用
                  </button>
                </div>
              </div>
            )}

            <div className="mascot-grid">
              {snapshot.mascots.map((m) => {
                const isActive = snapshot.settings.active_mascot_id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`mascot-card ${isActive ? "active" : ""}`}
                    onClick={() => {
                      setSelectedMascotId(m.id);
                      patchSettings({ active_mascot_id: m.id });
                    }}
                  >
                    <MascotAvatar mascot={m} size={68} />
                    <span className="mascot-card-name">{m.name}</span>
                    <span className="mascot-card-tag">
                      {isActive ? "当前使用中" : m.builtin ? "内置角色" : "自定义"}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="settings-card">
              <div className="setting-row">
                <strong>二次元形象位置与尺寸</strong>
                <button
                  type="button"
                  className="btn-outline"
                  onClick={() => {
                    setLocalDesktopSize(76);
                    setLocalPopupSize(136);
                    patchSettings({
                      desktop_mascot_position: "bottom_right",
                      desktop_mascot_size: 76,
                      popup_mascot_size: 136,
                    });
                  }}
                >
                  恢复默认
                </button>
              </div>
              <div className="setting-row">
                <div className="setting-label">
                  <strong>桌面挂件位置</strong>
                  <span>均置于最顶层不裁切：「右下角（推荐）」贴合角落，「顶部」趴在卡片上边</span>
                </div>
                <div className="segmented">
                  {(
                    [
                      ["bottom_right", "右下角"],
                      ["top", "顶部"],
                    ] as [DesktopMascotPosition, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={
                        (snapshot.settings.desktop_mascot_position ?? "bottom_right") === val
                          ? "active"
                          : ""
                      }
                      onClick={() => patchSettings({ desktop_mascot_position: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-label">
                  <strong>桌面清单挂件大小</strong>
                  <span>当前 {localDesktopSize} px（拖动实时预览）</span>
                </div>
                <div className="range-row">
                  <input
                    type="range"
                    min={44}
                    max={180}
                    step={2}
                    value={localDesktopSize}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setLocalDesktopSize(val);
                      if (desktopSizeTimerRef.current)
                        window.clearTimeout(desktopSizeTimerRef.current);
                      desktopSizeTimerRef.current = window.setTimeout(() => {
                        desktopSizeTimerRef.current = null;
                        patchSettings({ desktop_mascot_size: val });
                      }, 90);
                    }}
                    onPointerUp={() => {
                      if (desktopSizeTimerRef.current) {
                        window.clearTimeout(desktopSizeTimerRef.current);
                        desktopSizeTimerRef.current = null;
                        patchSettings({ desktop_mascot_size: localDesktopSize });
                      }
                    }}
                  />
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-label">
                  <strong>提醒弹窗立绘大小</strong>
                  <span>当前 {localPopupSize} px（弹窗会自动适配不裁切）</span>
                </div>
                <div className="range-row">
                  <input
                    type="range"
                    min={88}
                    max={240}
                    step={4}
                    value={localPopupSize}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setLocalPopupSize(val);
                      if (popupSizeTimerRef.current)
                        window.clearTimeout(popupSizeTimerRef.current);
                      popupSizeTimerRef.current = window.setTimeout(() => {
                        popupSizeTimerRef.current = null;
                        patchSettings({ popup_mascot_size: val });
                      }, 100);
                    }}
                    onPointerUp={() => {
                      if (popupSizeTimerRef.current) {
                        window.clearTimeout(popupSizeTimerRef.current);
                        popupSizeTimerRef.current = null;
                        patchSettings({ popup_mascot_size: localPopupSize });
                      }
                    }}
                  />
                </div>
              </div>
            </div>

            {editingMascot && (
              <div className="settings-card">
                <div className="setting-row">
                  <strong>编辑「{editingMascot.name}」的台词</strong>
                  <div style={{ display: "flex", gap: 8 }}>
                    {!editingMascot.builtin && (
                      <button
                        type="button"
                        className="btn-danger-outline"
                        onClick={() => handleDeleteMascot(editingMascot.id)}
                      >
                        删除角色
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-outline"
                      onClick={() => api.triggerTestReminder()}
                    >
                      预览效果
                    </button>
                  </div>
                </div>
                <div className="field-group">
                  <label>显示名称</label>
                  <input
                    className="text-input"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label>首次提醒台词（每行一句，随机轮播）</label>
                  <textarea
                    className="text-area"
                    value={editInitial}
                    onChange={(e) => setEditInitial(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label>推迟后催促台词（每行一句）</label>
                  <textarea
                    className="text-area"
                    value={editSnooze}
                    onChange={(e) => setEditSnooze(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label>完成后夸奖台词（每行一句）</label>
                  <textarea
                    className="text-area"
                    value={editComplete}
                    onChange={(e) => setEditComplete(e.target.value)}
                  />
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="button" className="btn-primary" onClick={handleSaveMascot}>
                    保存台词修改
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {tab === "desktop" && (
          <>
            <h2 className="settings-section-title">桌面外观与交互</h2>
            <div className="settings-card">
              <div className="setting-row">
                <div className="setting-label">
                  <strong>桌面视觉风格</strong>
                  <span>「无框悬浮胶囊」彻底去大框更通透；「角色联动手账」随所选角色自动换色</span>
                </div>
                <div className="segmented">
                  {(
                    [
                      ["floating_pills", "无框悬浮胶囊"],
                      ["anime_card", "角色联动手账"],
                    ] as [VisualStyle, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={
                        (snapshot.settings.visual_style ?? "floating_pills") === val ? "active" : ""
                      }
                      onClick={() => patchSettings({ visual_style: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-label">
                  <strong>明暗配色模式</strong>
                  <span>浅色（清爽/奶油纸感）或深色（夜空/暗色胶囊）</span>
                </div>
                <div className="segmented">
                  {(
                    [
                      ["light", "浅色"],
                      ["dark", "深色"],
                    ] as [ThemeMode, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={snapshot.settings.theme === val ? "active" : ""}
                      onClick={() => patchSettings({ theme: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {!isMobile && (
                <>
                  <div className="setting-row">
                    <div className="setting-label">
                      <strong>卡片 / 胶囊不透明度</strong>
                      <span>当前 {Math.round(localOpacity * 100)}%（悬浮胶囊建议 55%–85%，手账卡片建议 82%–96%）</span>
                    </div>
                    <div className="range-row">
                      <input
                        type="range"
                        min={0.15}
                        max={0.98}
                        step={0.02}
                        value={localOpacity}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setLocalOpacity(val);
                          if (opacityTimerRef.current) window.clearTimeout(opacityTimerRef.current);
                          opacityTimerRef.current = window.setTimeout(() => {
                            opacityTimerRef.current = null;
                            patchSettings({ opacity: val });
                          }, 100);
                        }}
                        onPointerUp={() => {
                          if (opacityTimerRef.current) {
                            window.clearTimeout(opacityTimerRef.current);
                            opacityTimerRef.current = null;
                            patchSettings({ opacity: localOpacity });
                          }
                        }}
                      />
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-label">
                      <strong>桌面组件宽度</strong>
                      <span>当前 {localWinW} px（也可解锁后直接拖动清单四条边缘/角落缩放）</span>
                    </div>
                    <div className="range-row">
                      <input
                        type="range"
                        min={260}
                        max={640}
                        step={10}
                        value={localWinW}
                        onChange={(e) => {
                          const w = Number(e.target.value);
                          setLocalWinW(w);
                          if (winSizeTimerRef.current) window.clearTimeout(winSizeTimerRef.current);
                          winSizeTimerRef.current = window.setTimeout(() => {
                            winSizeTimerRef.current = null;
                            api.resizeDesktopWidget(w, localWinH).then(setSnapshot).catch(() => {});
                          }, 80);
                        }}
                      />
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-label">
                      <strong>桌面组件高度</strong>
                      <span>当前 {localWinH} px</span>
                    </div>
                    <div className="range-row">
                      <input
                        type="range"
                        min={300}
                        max={860}
                        step={10}
                        value={localWinH}
                        onChange={(e) => {
                          const h = Number(e.target.value);
                          setLocalWinH(h);
                          if (winSizeTimerRef.current) window.clearTimeout(winSizeTimerRef.current);
                          winSizeTimerRef.current = window.setTimeout(() => {
                            winSizeTimerRef.current = null;
                            api.resizeDesktopWidget(localWinW, h).then(setSnapshot).catch(() => {});
                          }, 80);
                        }}
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="setting-row setting-row-inline">
                <div className="setting-label">
                  <strong>{isMobile ? "清单小角色挂件" : "桌面清单小角色挂件"}</strong>
                  <span>在清单页面显示当前角色的迷你立绘</span>
                </div>
                <input
                  type="checkbox"
                  checked={snapshot.settings.show_desktop_mascot}
                  onChange={(e) =>
                    patchSettings({ show_desktop_mascot: e.target.checked })
                  }
                />
              </div>

              {!isMobile && (
                <>
                  <div className="setting-row">
                    <div className="setting-label">
                      <strong>锁定桌面位置</strong>
                      <span>锁定后不可拖动标题栏，防止点击桌面图标时误触</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={snapshot.settings.locked}
                      onChange={(e) => patchSettings({ locked: e.target.checked })}
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-label">
                      <strong>桌面底层常驻策略</strong>
                      <span>推荐「桌面锚定」可防 Win+D 最小化；如遇系统兼容异常可切换「仅置底」</span>
                    </div>
                    <div className="segmented">
                      {(
                        [
                          ["desktop_pin", "桌面锚定"],
                          ["bottom_only", "仅置底"],
                        ] as [DesktopLayerMode, string][]
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          className={
                            snapshot.settings.desktop_layer_mode === val ? "active" : ""
                          }
                          onClick={() => patchSettings({ desktop_layer_mode: val })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {tab === "system" && (
          <>
            <h2 className="settings-section-title">
              {isMobile ? "节假日与调休表" : "系统与节假日"}
            </h2>
            <div className="settings-card">
              {!isMobile && (
                <div className="setting-row">
                  <div className="setting-label">
                    <strong>开机自动启动</strong>
                    <span>登录 Windows 后自动在桌面底层加载清单</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={snapshot.settings.auto_start}
                    onChange={(e) => patchSettings({ auto_start: e.target.checked })}
                  />
                </div>
              )}

              <div className="setting-row">
                <div className="setting-label">
                  <strong>中国法定节假日与调休表</strong>
                  <span>
                    {snapshot.holidays.label}（已收录 {snapshot.holidays.off_days.length} 天休假 /{" "}
                    {snapshot.holidays.work_days.length} 天调休补班）
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-outline"
                  onClick={handleImportHolidays}
                >
                  导入 JSON 更新
                </button>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
