import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { AuthProvider } from "./app/AuthContext";
import { RouterProvider } from "./app/router";
import "./styles.css";
import "./obsidian-gold.css";
import "./scroll-reveal.css";
import "./story-design.css";
import { PublicLanguageProvider } from "./i18n/PublicLanguage";
import { bootstrapPublicLanguage } from "./i18n/bootstrap";

void bootstrapPublicLanguage().then(initialLanguage => {
  document.documentElement.lang = initialLanguage;
  createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <PublicLanguageProvider initialLanguage={initialLanguage}>
        <RouterProvider>
          <AuthProvider><App /></AuthProvider>
        </RouterProvider>
      </PublicLanguageProvider>
    </React.StrictMode>,
  );
});
