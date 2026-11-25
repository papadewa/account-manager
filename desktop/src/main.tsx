import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { applyAppearance, readStoredAppearance } from "./theme/themeEngine";

// Apply the last appearance before the first paint so the window never flashes
// the default palette; settings loaded from Electron reconcile right after.
applyAppearance(readStoredAppearance());
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>
);
