import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/theme.css";
import { DesktopWidget } from "./views/DesktopWidget";

function RootRouter() {
  const hash = window.location.hash || "#desktop";
  if (hash === "#desktop") {
    return <DesktopWidget />;
  }
  return <DesktopWidget />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootRouter />
  </StrictMode>
);
