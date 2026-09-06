import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { AuthProvider } from "./app/AuthContext";
import { RouterProvider } from "./app/router";
import "./styles.css";
import "./obsidian-gold.css";
import "./scroll-reveal.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RouterProvider>
      <AuthProvider><App /></AuthProvider>
    </RouterProvider>
  </React.StrictMode>,
);
