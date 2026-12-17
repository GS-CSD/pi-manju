import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";
import { BootBoundary } from "./BootBoundary";
import "./styles.css";
import "./creativeStudio.css";
import "./videoStudio/canvas/canvasWorkspace.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <BootBoundary>
      <App />
    </BootBoundary>
  </React.StrictMode>
);
