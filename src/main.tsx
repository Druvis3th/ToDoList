import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/theme.css";
import { DesktopWidget } from "./views/DesktopWidget";
import { ReminderPopup } from "./views/ReminderPopup";
import { SettingsWindow } from "./views/SettingsWindow";

function RootRouter() {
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
