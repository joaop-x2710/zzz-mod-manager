import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "framer-motion";
// Subset files carry no unicode-range; latin is imported last so it wins for basic Latin.
import "@fontsource/inter-tight/latin-ext-400.css";
import "@fontsource/inter-tight/latin-ext-500.css";
import "@fontsource/inter-tight/latin-ext-600.css";
import "@fontsource/inter-tight/latin-ext-700.css";
import "@fontsource/inter-tight/latin-400.css";
import "@fontsource/inter-tight/latin-500.css";
import "@fontsource/inter-tight/latin-600.css";
import "@fontsource/inter-tight/latin-700.css";
import "@fontsource/jetbrains-mono/latin-ext-400.css";
import "@fontsource/jetbrains-mono/latin-ext-500.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/header.css";
import "./styles/library.css";
import "./styles/browse.css";
import "./styles/modals.css";
import "./styles/settings.css";
import App from "./App";

// Once at load, never on resize: Chromium shrinks screen.width on Ctrl+ and would cancel the zoom.
document.documentElement.style.setProperty("--screen-w", `${screen.width}px`);

// Focus modality: a key press marks the page so focus rings show; a pointer press clears it (base.css html:not([data-kbd])).
addEventListener("keydown", () => (document.documentElement.dataset.kbd = ""), true);
addEventListener("pointerdown", () => delete document.documentElement.dataset.kbd, true);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </React.StrictMode>,
);
