import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@anr/design-system/styles.css";
import "./shell.css";
import { App } from "./App.js";

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
