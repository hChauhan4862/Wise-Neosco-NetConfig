import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import App from "./App";
import { applyAppearance } from "./ui/theme";
import { initNativeLinks } from "./platform/links";
import { installDebugCapture } from "./ui/debugCapture";
import "./styles.css";

installDebugCapture();
applyAppearance();
initNativeLinks();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
