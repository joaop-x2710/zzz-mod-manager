import React from "react";
import ReactDOM from "react-dom/client";
// Subset files carry no unicode-range; latin is imported last so it wins for basic Latin.
import "@fontsource/m-plus-rounded-1c/latin-ext-500.css";
import "@fontsource/m-plus-rounded-1c/latin-ext-700.css";
import "@fontsource/m-plus-rounded-1c/latin-500.css";
import "@fontsource/m-plus-rounded-1c/latin-700.css";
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

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
